import { ProjectTeam } from "src/models/project";
import { Team } from "src/models/team";
import { toInstance } from "src/utils/models";
import { User } from "src/models/user";
import { PERSONAL, pickableTeams, teamChoices } from "src/utils/team-choices";
import { TEAM_ID, USER_IDS, teamPlain, userPlain } from "../../fixtures/plain";

describe("teamChoices", () => {
  const teams = () => [toInstance(teamPlain(), Team)];

  it("puts personal first, then the user's Teams", () => {
    const choices = teamChoices(teams());

    expect(choices).toEqual([
      { value: PERSONAL, name: null },
      { value: TEAM_ID, name: "Design" },
    ]);
  });

  it("keeps the project's own Team the user isn't in", () => {
    const current = new ProjectTeam({ _id: "team_old", name: "Old" });

    const choices = teamChoices(teams(), current);

    expect(choices.map(({ value }) => value)).toEqual([
      PERSONAL,
      TEAM_ID,
      "team_old",
    ]);
  });

  it("lists a Team the user is in once", () => {
    const current = new ProjectTeam({ _id: TEAM_ID, name: "Design" });

    const choices = teamChoices(teams(), current);

    expect(choices).toHaveLength(2);
  });
});

describe("pickableTeams", () => {
  const teams = () => [
    toInstance(teamPlain(), Team),
    toInstance(
      {
        ...teamPlain("Review", ["owner"], "team_review"),
        viewers: [USER_IDS.editor],
      },
      Team,
    ),
  ];

  it("leaves out the Teams the user only views", () => {
    const user = toInstance(userPlain("editor"), User);

    const picked = pickableTeams(teams(), user);

    expect(picked.map(({ _id }) => _id)).toEqual([TEAM_ID]);
  });

  it("keeps every Team for an admin", () => {
    const admin = toInstance(userPlain("admin"), User);

    const picked = pickableTeams(teams(), admin);

    expect(picked).toHaveLength(2);
  });
});
