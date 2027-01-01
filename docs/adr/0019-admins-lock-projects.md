# Admins lock Projects against deploy and delete

Amends ADR 0012: on a locked Project, only admins may deploy or delete it.

Amended by ADR 0038: the lock also keeps non-admins from deleting its live Deploys.

Amended by ADR 0041: the lock also keeps non-admins from changing its Test Cases.

Amended by ADR 0042: on a locked Project only admins archive or unarchive it.

Some Projects back Deploys that production depends on. Under ADR 0012 their owner and, for deploys, every member of their Team can replace the live Deploy or delete the Project at any time. We added a lock: an admin locks a Project, and while it is locked only admins may deploy it (`POST /api/projects/:id/deploy`) or delete it. Everything else stays as ADR 0012 has it: the owner and Team members still open, edit, launch, clone and comment on it, and the owner may still move it to another Team. Editing is safe because nothing reaches production until someone deploys.

Only admins lock and unlock (`PUT` and `DELETE /api/projects/:id/lock`). If the owner could unlock, they could unlock and then deploy, and the lock would protect nothing.

A refused deploy or delete is answered with 403 and the reason, not with the 404 the access policy usually gives. The user can open the Project, so a 404 would be wrong and would not say why. The lock is checked only after the access policy allowed the intent, so a user without access still sees the Project as missing.

We considered also protecting the Deploys made from a locked Project. A Deploy is its own resource with prefix ownership (ADR 0008), so protecting it is a separate decision.

## Consequences

- A Project stores `lock: { createdBy, createdAt }` while it is locked and no `lock` otherwise, so existing Projects need no migration. Lists and the Project page show who locked it and when.
- Locking a locked Project keeps the first lock.
- A clone starts unlocked: it is a new Project owned by whoever cloned it.
- The lock is not copied into a Deploy.
- Deploys already made from a locked Project keep their rules: whoever may deploy the Project (ADR 0022; before it, their prefix owner) or an admin may still remove them.
- ADR 0021 lets whoever may deploy a locked Project prepare a Deploy Draft for an admin to publish.
