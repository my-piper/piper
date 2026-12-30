import mongo from "app/mongo";
import { toInstance, toPlain } from "utils/transform";
import { ConflictError, DataError, NotFoundError } from "types/errors";
import { Project } from "models/project";
import { Check, TestCase, TestCaseRequest } from "models/test-case";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { MongoServerError } from "mongodb";
import { monotonicFactory, ulid } from "ulid";
import { toModels } from "utils/models";
import { hasLaunchFiles, keepInputFiles } from "./input-files";
import { fitProblems } from "./fit";

/** How many Test Cases a Project may hold: a Test Run launches every one. */
export const MAX_TEST_CASES = 50;

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 1000;

export type TestCasesQuery = {
  /** Test Cases before this cursor, newest first. */
  cursor?: string;
  /** The page size, every case of a Project by default. */
  limit?: number;
};

/** Turns the unique index's duplicate-key error into a 409. */
const NAME_TAKEN = "This project already has a test case with this name";

function nameConflict(e: unknown) {
  return e instanceof MongoServerError &&
    e.code === 11000 &&
    "name" in (e.keyPattern ?? {})
    ? new ConflictError(NAME_TAKEN)
    : e;
}

/** The checked content of a request: what a Test Case stores besides its ids. */
function cleanRequest(project: Project, request: TestCaseRequest) {
  const name = typeof request.name === "string" ? request.name.trim() : "";
  if (!name) {
    throw new DataError("A test case needs a name");
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new DataError(
      `The name is longer than ${MAX_NAME_LENGTH} characters`
    );
  }
  const description =
    typeof request.description === "string" ? request.description.trim() : "";
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new DataError(
      `The description is longer than ${MAX_DESCRIPTION_LENGTH} characters`
    );
  }
  const inputs = request.inputs ?? new Map();
  for (const [key, value] of [...inputs]) {
    // an input without a value isn't stored: it takes the pipeline default
    if (value === null || value === undefined || value === "") {
      inputs.delete(key);
    }
  }
  const sent = request.checks ?? [];
  if (!Array.isArray(sent)) {
    throw new DataError("The checks must be a list");
  }
  if (sent.some((check) => !check || typeof check !== "object")) {
    throw new DataError("A check must be an object");
  }
  const checks = sent.map(
    ({ output, kind, expected }) =>
      new Check({
        output,
        kind,
        ...(kind === "produced" ? {} : { expected }),
      })
  );

  const problems = fitProblems(project.pipeline, inputs, checks);
  if (problems.length > 0) {
    throw new DataError("The test case doesn't fit the pipeline", problems);
  }
  return { name, ...(description ? { description } : {}), inputs, checks };
}

/**
 * A page of the Test Cases of a Project the user may view, newest first. A
 * page shorter than its size is the last one (ADR 0028).
 */
export async function listTestCases(
  currentUser: User,
  project: string,
  { cursor, limit = MAX_TEST_CASES }: TestCasesQuery = {}
): Promise<TestCase[]> {
  await loadProject(currentUser, project, "view");

  return toModels(
    await mongo.testCases
      .find({ project, ...(cursor ? { _id: { $lt: cursor } } : {}) })
      .sort({ _id: -1 })
      .limit(limit)
      .toArray(),
    TestCase
  );
}

/** A Test Case of a Project the user may view. */
export async function getTestCase(
  currentUser: User,
  project: string,
  _id: string
): Promise<TestCase> {
  await loadProject(currentUser, project, "view");

  const stored = await mongo.testCases.findOne({ _id, project });
  if (!stored) {
    throw new NotFoundError();
  }
  return toInstance(stored, TestCase);
}

/**
 * Refuses a name another case of the Project has, before files are copied
 * for the save. The unique index still decides a race.
 */
async function checkNameFree(project: string, name: string, except?: string) {
  const taken = await mongo.testCases.findOne(
    { project, name, ...(except && { _id: { $ne: except } }) },
    { projection: { _id: 1 } }
  );
  if (taken) {
    throw new ConflictError(NAME_TAKEN);
  }
}

/**
 * Adds a Test Case to a Project whose tests the user may change: on a locked
 * one only an admin (ADR 0041), as for a change or a delete. It must fit the Project's
 * pipeline, its name must be free in the Project, and a Project holds at most
 * MAX_TEST_CASES.
 */
export async function addTestCase(
  currentUser: User,
  project: string,
  request: TestCaseRequest
): Promise<TestCase> {
  const loaded = await loadProject(currentUser, project, "editTests", {
    pipeline: 1,
  });
  const content = cleanRequest(loaded, request);
  if ((await mongo.testCases.countDocuments({ project })) >= MAX_TEST_CASES) {
    throw new DataError(`A project holds at most ${MAX_TEST_CASES} test cases`);
  }

  // before any file is copied for it: a copy stays when the save fails
  if (hasLaunchFiles(content.inputs)) {
    await checkNameFree(project, content.name);
  }
  content.inputs = await keepInputFiles(currentUser, project, content.inputs);

  const now = new Date();
  const testCase = new TestCase({
    _id: ulid(),
    project,
    ...content,
    createdAt: now,
    createdBy: new User({ _id: currentUser._id }),
    updatedAt: now,
  });
  try {
    await mongo.testCases.insertOne(toPlain(testCase) as { _id: string });
  } catch (e) {
    throw nameConflict(e);
  }
  return testCase;
}

/** Replaces the name, description, inputs and Checks of a Test Case. */
export async function updateTestCase(
  currentUser: User,
  project: string,
  _id: string,
  request: TestCaseRequest
): Promise<TestCase> {
  const loaded = await loadProject(currentUser, project, "editTests", {
    pipeline: 1,
  });
  const { description, ...content } = cleanRequest(loaded, request);
  // before any file is copied for it: a copy stays when the save fails
  if (hasLaunchFiles(content.inputs)) {
    if (
      !(await mongo.testCases.findOne(
        { _id, project },
        { projection: { _id: 1 } }
      ))
    ) {
      throw new NotFoundError();
    }
    await checkNameFree(project, content.name, _id);
  }
  content.inputs = await keepInputFiles(currentUser, project, content.inputs);

  const { inputs, checks } = toPlain(
    new TestCase({ inputs: content.inputs, checks: content.checks })
  ) as { inputs: object; checks: object[] };
  const changes = { name: content.name, inputs, checks, updatedAt: new Date() };
  let stored: object | null;
  try {
    stored = await mongo.testCases.findOneAndUpdate(
      { _id, project },
      description
        ? { $set: { ...changes, description } }
        : { $set: changes, $unset: { description: "" } },
      { returnDocument: "after" }
    );
  } catch (e) {
    throw nameConflict(e);
  }
  if (!stored) {
    throw new NotFoundError();
  }
  return toInstance(stored, TestCase);
}

/** Deletes a Test Case of a Project whose tests the user may change; a missing one is no error. */
export async function deleteTestCase(
  currentUser: User,
  project: string,
  _id: string
) {
  await loadProject(currentUser, project, "editTests");

  await mongo.testCases.deleteOne({ _id, project });
}

/**
 * Copies the Test Cases of a Project to its clone, owned by `owner`. The
 * clone's pipeline is the source's, so they fit as they did.
 */
export async function copyTestCases(
  source: string,
  target: string,
  owner: string
) {
  const cases = toModels(
    await mongo.testCases.find({ project: source }).sort({ _id: 1 }).toArray(),
    TestCase
  );
  if (cases.length === 0) {
    return;
  }
  const now = new Date();
  // the list sorts by id: ids that keep the source's order within one tick
  const nextId = monotonicFactory();
  await mongo.testCases.insertMany(
    cases.map(
      (testCase) =>
        toPlain(
          new TestCase({
            ...testCase,
            _id: nextId(),
            project: target,
            createdAt: now,
            createdBy: new User({ _id: owner }),
            updatedAt: now,
          })
        ) as { _id: string }
    )
  );
}

/** Deletes every Test Case of a Project that is being deleted. */
export async function deleteProjectTestCases(project: string) {
  await mongo.testCases.deleteMany({ project });
}
