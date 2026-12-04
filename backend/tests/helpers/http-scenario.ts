import { vi } from "vitest";
import {
  HTTP_TEST_SECRET,
  HTTP_TEST_TIME,
  httpProjectFixture,
  httpUserFixture,
} from "../fixtures/http";
import { httpDoubles, liveStore, resetHttpDoubles } from "./http-boundaries";
import {
  ApiTokenDocument,
  hashOf,
  isActive,
  newToken,
} from "packages/api-tokens/tokens";

export function httpScenario() {
  resetHttpDoubles();
  liveStore.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(HTTP_TEST_TIME);
  vi.stubEnv("JWT_SECRET", HTTP_TEST_SECRET);

  const users = new Map([
    ["owner-user", httpUserFixture()],
    ["other-user", httpUserFixture("other-user")],
    ["admin-user", httpUserFixture("admin-user", ["admin"])],
    ["editor-user", httpUserFixture("editor-user", ["editor"])],
    // stored before #706 renamed the role; read as an editor until #707
    ["legacy-editor-user", httpUserFixture("legacy-editor-user", ["engineer"])],
  ]);
  const project = httpProjectFixture();
  const redisResponses = new Map<string, string>();
  // Match by ID or email and apply inclusive projections, as login and auth rely on both.
  httpDoubles.users.findOne.mockImplementation(async (query, options) => {
    const conditions = query.$or ?? [query];
    const user = [...users.values()].find((candidate) =>
      conditions.some(
        ({ _id, email }) =>
          (_id !== undefined && candidate._id === _id) ||
          (email !== undefined && candidate.email === email)
      )
    );
    return user ? applyProjection({ ...user }, options?.projection) : null;
  });
  httpDoubles.projects.findOne.mockImplementation(async () =>
    structuredClone(project)
  );
  httpDoubles.launches.findOne.mockResolvedValue(null);
  httpDoubles.redis.get.mockImplementation(
    async (key) => redisResponses.get(key) ?? null
  );
  const apiTokens = storeApiTokens();

  /** Stores an API Token for the user and returns the token itself. */
  function issueApiToken(
    user = "owner-user",
    changes: Partial<ApiTokenDocument> = {}
  ) {
    const _id = changes._id ?? `token-${apiTokens.size + 1}`;
    const token = newToken(_id);
    apiTokens.set(_id, {
      _id,
      user,
      name: "Test token",
      hash: hashOf(token),
      createdAt: new Date(),
      expiresAt: null,
      ...changes,
    });
    return token;
  }

  return { users, project, redisResponses, apiTokens, issueApiToken };
}

// The `apiTokens` collection in memory, for the filters the service sends.
function storeApiTokens() {
  const apiTokens = new Map<string, ApiTokenDocument>();
  const owned = (user: string) =>
    [...apiTokens.values()].filter(
      (token) => token.user === user && isActive(token, new Date())
    );

  httpDoubles.apiTokens.findOne.mockImplementation(async ({ _id }) =>
    apiTokens.has(_id) ? structuredClone(apiTokens.get(_id)) : null
  );
  httpDoubles.apiTokens.insertOne.mockImplementation(async (document) => {
    apiTokens.set(document._id, structuredClone(document));
    return { acknowledged: true, insertedId: document._id };
  });
  httpDoubles.apiTokens.countDocuments.mockImplementation(
    async ({ user }) => owned(user).length
  );
  httpDoubles.apiTokens.find.mockImplementation(({ user }) => ({
    sort: () => ({
      toArray: async () =>
        owned(user)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map(({ hash: _hash, ...rest }) => structuredClone(rest)),
    }),
  }));
  httpDoubles.apiTokens.updateOne.mockImplementation(
    async ({ _id }, { $set }) => {
      const token = apiTokens.get(_id);
      if (token) Object.assign(token, $set);
      return { matchedCount: token ? 1 : 0 };
    }
  );
  httpDoubles.apiTokens.deleteOne.mockImplementation(async ({ _id, user }) => {
    const token = apiTokens.get(_id);
    const deletedCount = token && token.user === user ? 1 : 0;
    if (deletedCount) apiTokens.delete(_id);
    return { deletedCount };
  });
  httpDoubles.apiTokens.deleteMany.mockImplementation(async ({ user }) => {
    for (const [_id, token] of apiTokens)
      if (token.user === user) apiTokens.delete(_id);
    return { deletedCount: 0 };
  });
  return apiTokens;
}

function applyProjection(
  document: object,
  projection?: Record<string, number>
) {
  if (!projection) return document;
  return Object.fromEntries(
    Object.entries(document).filter(
      ([key]) =>
        projection[key] === 1 || (key === "_id" && projection._id !== 0)
    )
  );
}
