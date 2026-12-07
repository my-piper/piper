import "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { DataError } from "types/errors";
import { User, UserRole } from "models/user";
import { checkAddress } from "packages/deploy/claim";
import { beforeEach, describe, expect, it } from "vitest";

// Who may claim a Deploy address for a Project (#775): project-1 holds
// owner-user/summarizer with a Deploy and owner-user/draft-only with a Draft.
const USER = new User({ _id: "member-user" });
const MIGRATED = new User({ _id: "a1b2c3d4e5", prefix: "jane" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });

function held(project: string | undefined, slug: string) {
  return {
    _id: `owner-user_${slug}`,
    prefix: "owner-user",
    slug,
    project: project ? { _id: project } : undefined,
  };
}

beforeEach(() => {
  httpScenario();
  deployStore.clear();
  deployStore.stored.set(
    "owner-user_summarizer",
    held("project-1", "summarizer")
  );
  deployStore.drafts.set(
    "owner-user_draft-only",
    held("project-1", "draft-only")
  );
  deployStore.stored.set("owner-user_ownerless", held(undefined, "ownerless"));
  deployStore.stored.set("old_notes", {
    _id: "old_notes",
    prefix: null,
    slug: "old_notes",
    project: { _id: "project-1" },
  });
});

describe("claiming an address for a Project", () => {
  it.each([
    { user: USER, prefix: undefined, slug: "notes" },
    { user: USER, prefix: "", slug: "notes" },
    { user: USER, prefix: "member-user", slug: "notes" },
    { user: MIGRATED, prefix: "jane", slug: "notes" },
    { user: ADMIN, prefix: "owner-user", slug: "notes" },
    { user: USER, prefix: "owner-user", slug: "summarizer" },
    { user: USER, prefix: "owner-user", slug: "draft-only" },
    { user: USER, prefix: undefined, slug: "old_notes" },
    { user: ADMIN, prefix: undefined, slug: "owner-user_notes" },
  ])("lets $user._id claim $prefix/$slug", async ({ user, prefix, slug }) => {
    const result = checkAddress(user, "project-1", { prefix, slug });

    await expect(result).resolves.toBeUndefined();
  });

  it.each([
    { user: USER, project: "project-1", prefix: "owner-user", slug: "notes" },
    {
      user: USER,
      project: "project-2",
      prefix: "owner-user",
      slug: "summarizer",
    },
    {
      user: USER,
      project: "project-1",
      prefix: "owner-user",
      slug: "ownerless",
    },
    { user: USER, project: "project-1", prefix: "a1b2c3d4e5", slug: "notes" },
    {
      user: MIGRATED,
      project: "project-1",
      prefix: "a1b2c3d4e5",
      slug: "notes",
    },
  ])(
    "refuses $user._id $prefix/$slug for $project",
    async ({ user, project, prefix, slug }) => {
      const result = checkAddress(user, project, { prefix, slug });

      await expect(result).rejects.toThrow(
        new DataError(
          `Only ${prefix} or an admin can deploy at ${prefix}/${slug}`
        )
      );
    }
  );
  it("refuses a non-admin a short slug with «_», the `_id` of a prefixed address", async () => {
    const result = checkAddress(USER, "project-1", {
      prefix: undefined,
      slug: "owner-user_notes",
    });

    await expect(result).rejects.toThrow(
      new DataError(
        "A short address can't contain «_»: only an admin can deploy at owner-user_notes"
      )
    );
  });
});

describe("the holder of an address", () => {
  it.each([
    { prefix: "owner-user", slug: "summarizer", holder: "project-1" },
    { prefix: "owner-user", slug: "draft-only", holder: "project-1" },
    { prefix: "owner-user", slug: "ownerless", holder: null },
    { prefix: "owner-user", slug: "missing", holder: undefined },
    { prefix: undefined, slug: "summarizer", holder: undefined },
    { prefix: "other-user", slug: "summarizer", holder: undefined },
  ])("is $holder at $prefix/$slug", async ({ prefix, slug, holder }) => {
    const result = await deployStore.holder({ prefix, slug });

    expect(result).toBe(holder);
  });

  it("prefers the stored Deploy over a Draft at the same address", async () => {
    deployStore.drafts.set(
      "owner-user_summarizer",
      held("project-2", "summarizer")
    );

    const result = await deployStore.holder({
      prefix: "owner-user",
      slug: "summarizer",
    });

    expect(result).toBe("project-1");
  });
});
