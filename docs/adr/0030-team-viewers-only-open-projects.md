# Team Viewers only open its Projects

Agreed 2026-12-20 (#999, epic #1002). Amends ADR 0012.

ADR 0012 gave every member of a Team the same rights on its Projects: open, edit, launch, deploy, change the settings. Sharing a Project with someone who should only look at it, such as a reviewer, a stakeholder or support, meant giving them all of that. ADR 0012 left roles inside a Team for later; this is the first.

A Team now has `viewers` next to `members`, both lists of user IDs managed by admins. A Viewer of a Team may open its Projects and do what doesn't change them:

- see the Pipeline on a read-only canvas, the Launches with their logs and Node states, the Errors tab, stats, calls and messages, the Deploys, Deploy versions and drafts;
- see the Project Environment as members do, with Secret Variables masked;
- comment;
- export the Project and clone it into a personal Project, without its Secret Variables, as anyone who may not move the Project does.

A Viewer may not edit, launch (also from the playground or by testing a Draft), prepare or discard a Draft, deploy, undeploy, change the settings or the lock, and may not put a Project into the Team. Interrupting or deleting a Launch they did not start now needs the right to launch its Project, not only to open it, so a Viewer reads Launches without stopping or removing them; members keep both. A folder rename by a non-admin changes only the Projects the user may edit.

The roles stay separate lists rather than a role per member, so `members` and every query on it keep their meaning and no stored Team changes. A user is a member or a Viewer of a Team, never both: saving a Team with a user in both lists is refused. The access policy (`packages/access`) still works the rule out on each request from the Project's current Team; the `view` intent accepts members and Viewers, every other intent members only.

## Consequences

- A Viewer refused an action on a Project they can open gets 403 (`You can only view this project`), not 404: they know the Project exists. Intents only the owner may use (`remove`, `transfer`) stay 404, as for members.
- Project lists, folders, tags, stats and the Deploys an MCP client can pick include the Projects of the Teams a user views.
- Team lists and reads include the Teams a user views. Only the Teams a user is a member of may be picked for a Project.
- Viewer is not a user role: the global `admin` and `editor` roles are unchanged, and a Viewer of one Team may be a member of another.
- A Viewer reaches Deploys as any logged-in user does: any user may launch any Deploy (ADR 0022).
- Deleting a user removes them from `viewers` too.
