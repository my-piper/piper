# The lock also protects a Project's tests

Agreed 2026-12-30 (#1154). Amends ADR 0019 and ADR 0040.

An admin locks a Project because production depends on it (ADR 0019), and its Test Cases decide whether a Draft may go live (ADR 0040). The lock did not cover them: the owner and Team members could loosen a Check, or delete a case, which doesn't make a passed Draft stale. Deleting every case removes the gate.

The rule now:

- **On a locked Project only admins add, change and delete Test Cases**, and draft one from a launch. This includes the owner, and an API Token acts as its user. Whoever else may edit the Project gets 403 with the reason; a Team viewer still gets the 403 of a viewer, and a user without access 404.
- **Everyone who may open the Project still reads the cases, and whoever may launch it still runs and stops them.** A run never changes a case, and a Draft has to be tested before an admin publishes it.
- **The Tests tab hides what the user may not do** (ADR 0039): New and Delete are gone, a case opens read-only, and a hint gives the reason. `access.editTests` of the Project carries the rule to the client.
- **"Save as test case" stays on a launch.** The launch pages don't carry the user's access to the Project (ADR 0040), so a click shows the reason in place of the form.

## Consequences

- The Pipeline stays editable. A change that makes a case stop fitting fails that case, and only an admin can then change the case: the tests are the standard the change has to meet.
- Whoever uploaded an Asset can still delete it, also when a case uses it. The case then fails; it never passes by mistake.
- A clone is unlocked (ADR 0019), so its owner changes the copied cases freely.
- Projects that are already locked follow the rule at once, without a migration.
