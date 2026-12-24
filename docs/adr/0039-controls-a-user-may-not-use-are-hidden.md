# Controls a user may not use are hidden

Agreed 2026-12-24 (#1126). Amends ADR 0038.

Controls whose action the user may not do behaved in three ways: some were hidden, some disabled, and on a locked Project Publish, Make current and Delete looked usable and opened a warning (ADR 0038). An active button reads as "you may do this".

The rule now: **a control whose action the user may not do is not shown**, whether the reason is their role, their access to the Project (ADR 0030) or its lock (ADR 0019).

- On a locked Project a non-admin doesn't see Deploy, Publish, Make current, Delete deploy or, in the Projects list, Delete. Save draft, Discard and Delete version stay, as they may use them.
- A viewer of the Project's Team doesn't see Run in the Playground, Run test on a Draft or Save on the YAML tab.
- Only admins see Delete on a Project comment, as only they may delete one.
- **A control that is only unavailable for now stays, disabled**: an invalid form, a request in progress.
- **Where the next step isn't obvious, a text says it**: under the Deploy form of a locked Project, "save a draft, and an admin publishes it"; in the Playground, "Viewers can't launch". The Locked badge names who locked the Project and when.

## Considered

- **Keeping the warnings of ADR 0038.** They explain a refusal, but only after a click on a button that promised to work. The badge gives the same reason up front.
- **Disabled buttons with a tooltip.** Rejected in ADR 0038 already: hard to reach by touch or keyboard.

## Consequences

- The backend's checks don't change, and they alone protect: hiding is only presentation.
- An open page doesn't learn that its Project was locked, so it may still show a button. The backend then answers 403 with the reason, and the page shows it.
