import { MenuCounts } from "models/menu-counts";
import { User } from "models/user";
import { countAllDrafts } from "packages/deploy/drafts";
import { countProjects } from "packages/projects/count-projects";
import { checkLogged, isAdmin } from "utils/roles";

/** The numbers of the user's main menu; `drafts` only for admins. */
export async function getMenuCounts(
  currentUser: User | undefined
): Promise<MenuCounts> {
  checkLogged(currentUser);
  const [projects, drafts] = await Promise.all([
    countProjects(currentUser),
    isAdmin(currentUser) ? countAllDrafts(currentUser) : undefined,
  ]);
  return new MenuCounts({ projects, ...(drafts !== undefined && { drafts }) });
}
