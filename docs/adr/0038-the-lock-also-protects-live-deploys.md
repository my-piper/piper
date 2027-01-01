# The lock also protects the live Deploys

Agreed 2026-12-24 (#1120). Amends ADR 0019, ADR 0021, ADR 0022 and ADR 0023.

Amended by ADR 0039: a non-admin no longer sees the buttons the lock refuses, so the warning is gone.

Amended by ADR 0042: archiving the Project switches its live Deploys off, so on a locked Project only admins archive it.

An admin locks a Project because production depends on its Deploys (ADR 0019). The lock kept non-admins from replacing the live Deploy: they can't deploy, publish a Draft or make another version current. It did not keep them from deleting it, which stops the API altogether. ADR 0019 and ADR 0021 left that as a separate decision.

The rule now:

- **On a locked Project only admins delete a live Deploy** (`DELETE /api/deploys/[:prefix/]:slug`). Whoever else may deploy the Project gets 403 with the reason; a user who may not deploy it still gets 404.
- **What doesn't change the live API stays allowed**: deleting a version that isn't current, and discarding a Draft.
- **The editor says why.** A non-admin on a locked Project sees Delete deploy, Make current and Publish, and a click opens a warning that names who locked the Project and what to ask an admin for. No request is sent. Deleting a locked Project from the Projects list does the same.
- **Unlocked Projects don't change.** Their confirmations already say what an action does.

## Considered

- **Allowing the delete after a stronger warning.** The lock would then stop a rollback, which can be undone, but not a delete, which can't.
- **Warning non-admins on unlocked Projects too.** The lock is the switch that asks for an admin; a second confirmation that depends on the role would be clicked away.
- **Disabled buttons with a tooltip.** A tooltip on a disabled button is hard to reach by touch or keyboard. The Deploy button stays disabled, as the text under it already gives the reason and the next step.

## Consequences

- A non-admin can still delete the older versions of a locked Project's Deploy, and with them the versions to roll back to.
- When a Project is deleted its lock goes with it: its Deploys stay, and the owner of their prefix may delete them (ADR 0022). Only an admin can delete a locked Project.
- The lock is checked before the delete, not in one step with it, as for a deploy or a rollback: a delete already admitted when the admin locks the Project still goes through. We accept that.
- The Project of a Deploy is read from its stored address. A live copy left without one by a removal that raced a deploy follows the prefix rule of ADR 0022, not the lock. We accept that too.
