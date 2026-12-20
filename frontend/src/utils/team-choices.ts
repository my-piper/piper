import { ProjectTeam } from "src/models/project";
import { Team } from "src/models/team";
import { User, UserRole } from "src/models/user";

/**
 * The "no Team" choice of a Team select. Taiga shows a null select value as
 * empty, and no Team ID can collide with it.
 */
export const PERSONAL = "\u0000personal";

export type TeamChoice = { value: string; name: string | null };

/**
 * The Teams the user may put a Project into: all of them for admins,
 * otherwise those the user is a member of, not only a viewer (ADR 0030).
 */
export function pickableTeams(teams: Team[], user: User | null): Team[] {
  if (user?.roles?.includes(UserRole.admin)) {
    return teams;
  }
  return teams.filter(({ viewers }) => !viewers?.includes(user?._id ?? ""));
}

/**
 * A Team select's choices: personal first, then the user's Teams, plus the
 * Project's own Team when the user isn't in it (an owner who left it).
 */
export function teamChoices(
  teams: Team[],
  current?: ProjectTeam | null,
): TeamChoice[] {
  const choices = teams.map(({ _id, name }) => ({ value: _id, name }));
  if (current?._id && !teams.some(({ _id }) => _id === current._id)) {
    choices.push({ value: current._id, name: current.name ?? null });
  }
  return [{ value: PERSONAL, name: null }, ...choices];
}
