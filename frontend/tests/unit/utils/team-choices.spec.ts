import { ProjectTeam } from "src/models/project";
import { Team } from "src/models/team";
import { toInstance } from "src/utils/models";
import { PERSONAL, teamChoices } from "src/utils/team-choices";
import { TEAM_ID, teamPlain } from "../../fixtures/plain";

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
