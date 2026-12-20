# Teams share Projects

Partly supersedes ADR 0008: a Project can now be shared with a Team, not only used through a Deploy. Amended by ADR 0030: a Team also has Viewers, who only open its Projects.

ADR 0008 kept every Project private to its owner and admins. People who build Pipelines together then had to pass one account around or rebuild the Project in each account. We added Teams: admins create them and choose their members, and a Project's owner can assign it to one of their Teams. The owner, every member of the Project's Team and admins can open, edit, launch and deploy it, change its settings and Project Variables, use the assistant and comment. Only the owner and admins can delete the Project or change its Team, so a member cannot take a Project away from the rest of the Team.

Access is worked out on each request from the Project's current Team and that Team's current members, never copied onto Launches or users. Removing a member or changing the Team takes effect at once, including for older Launches of the Project; a removed member still sees the Launches they started themselves.

We considered several Teams per Project and roles inside a Team. One Team per Project and no roles cover the need, and both can be added later without changing stored data.

## Consequences

- A Team is a unique name and a set of members. A user can be in any number of Teams, and only admins manage them.
- A Project has at most one Team; without one it is personal, as before. The owner picks only from Teams they belong to; admins may pick any Team.
- Project lists, Folders, Tags and stats show the user's own Projects and those of their Teams, for admins too. Admins still see other Projects only by URL.
- A Folder is stored on the Project, so every member sees a Team Project in the same Folder.
- Project titles stay unique per owner, so two members may each own a Team Project with the same title.
- A Launch is visible to whoever started it and to everyone who can open its Project.
- Deleting a Team makes its Projects personal again; deleting a user removes them from all Teams.
- Two members editing one Project at the same time are kept apart by the Project's revision, which the save writes only if it is unchanged: the second save is refused and has to reload. There is no live co-editing.
- Overridden Variables of a Team Project, including Secret Variables, can be read by the scripts of every member who edits it (ADR 0007, ADR 0009).
- Deploys, Assets and Artefacts keep their current per-user ownership.
- A Deploy made by a member keeps the Project's Pipeline and Overridden Variables, Secret Variables included, after the member leaves the Team; removing it is up to whoever may deploy the Project or an admin (ADR 0022; before it, its prefix owner).
