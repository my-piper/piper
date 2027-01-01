import {
  accessOf,
  mayGoLive,
  Project,
  ProjectAccess,
  ProjectArchive,
} from "src/models/project";
import { toInstance } from "src/utils/models";
import {
  adminAccessPlain,
  lockedAccessPlain,
  Plain,
  viewerAccessPlain,
} from "../../fixtures/plain";

function project(access: Plain | null, archived = false): Project {
  return new Project({
    ...(access && { access: toInstance(access, ProjectAccess) }),
    ...(archived && { archive: new ProjectArchive() }),
  });
}

describe("mayGoLive", () => {
  it.each([
    { who: "an admin", access: adminAccessPlain(), archived: false, may: true },
    { who: "an admin", access: adminAccessPlain(), archived: true, may: false },
    {
      who: "a member while locked",
      access: lockedAccessPlain(),
      archived: false,
      may: false,
    },
    {
      who: "a viewer",
      access: viewerAccessPlain(),
      archived: false,
      may: false,
    },
    {
      who: "a Project without access",
      access: null,
      archived: false,
      may: true,
    },
  ])("is $may for $who, archived: $archived", ({ access, archived, may }) => {
    const result = mayGoLive(project(access, archived));

    expect(result).toBe(may);
  });
});

describe("accessOf", () => {
  it("leaves transferring, deleting and archiving out of a Project read without access", () => {
    const access = accessOf(project(null));

    expect(access).toMatchObject({
      edit: true,
      deploy: true,
      transfer: false,
      remove: false,
      archive: false,
      locked: false,
    });
  });
});
