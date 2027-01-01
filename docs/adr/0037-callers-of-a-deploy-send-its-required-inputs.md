# Callers of a Deploy send its required inputs

Agreed 2026-12-23 (#1110).

`required` on a Pipeline Input was only a mark: the Playground kept Run disabled while the field was empty, but a deploy call that left the input out ran anyway. It took the value typed on the canvas, which the Deploy froze, else the input's default. Callers got results for a prompt or an image they never sent.

The rule now:

- **The caller sends every required Pipeline Input.** A missing one, or one sent as `null`, is refused before anything starts; `false`, `0` and `""` are values. Neither the default nor the frozen canvas value fills it. The error is a 400 that names every missing input, with their ids in `details.missing`.
- **Every way to launch a Deploy follows it**: the HTTP API, MCP tools, Deploy nodes, Child Launches a script starts, and Draft tests. The check is in `deployLaunchRequest` (`packages/launches/origins.ts`), which all of them pass through. A Child Launch it refuses fails its Node as a user error, without a retry.
- **A Deploy keeps the rule it was frozen with.** Freezing a Project sets `strictInputs: true` on the Deploy or Draft. One without the mark, frozen before this rule, still fills required inputs as it did, and making it current again brings that back.
- **The default is not offered where it doesn't apply.** `deploySockets` leaves it out of a strict Deploy's required inputs, so a Deploy node doesn't copy it and pass it on as if its author had set it, and the MCP tool lists the input as required. The API page shows no default for it either.
- **Runs of the Project itself don't change.** The canvas and the Playground still use the canvas value, then the default. `required` on an ordinary Node input still means that the Node waits for a value.

## Considered

- **A second flag beside `required`.** Two flags with nearly one meaning are hard to tell apart, and the API page already marked `required` inputs with an asterisk.
- **Enforcing it on every Deploy at release.** It is one rule instead of two, but the pipelines imported from v1 commonly mark an input required and give it a default, so calls that work today would fail with nobody redeploying.
- **Refusing `""` too, as the Playground does.** An empty string is something the caller chose to send.

## Consequences

- Redeploying a Project can break callers that relied on a default. The deploy form lists the required inputs this concerns.
- A Deploy node placed before keeps the default it copied, and sends it, until it is refreshed from its Deploy.
- Both behaviours stay in the code until no Deploy without `strictInputs` is left.
