# Piper

Piper is a visual builder for AI pipelines: users compose Nodes on a canvas, try them in the Playground, and deploy them as APIs.

## Language

### Authoring

**Project**:
What a user owns and edits. It holds a draft Pipeline. Its owner, the members and Viewers of its Team and admins can open it, and all of them but the Viewers edit it; anyone else uses its Pipeline through a Deploy.
_Avoid_: Workspace, app, shared project, public project

**Team**:
A named set of users that admins manage. A Project assigned to a Team can be opened, edited, launched and deployed by every member, and only opened by its Viewers; only its owner and admins delete it or change its Team. A user can be in many Teams, a Project in at most one; a Project in none is personal.
_Avoid_: Group, organization, workspace, members

**Viewer**:
A user who may open the Projects of a Team without changing, launching or deploying them: they read the Pipeline, Launches, Deploys and stats, comment, export and clone into a personal Project. A user is a member or a Viewer of a Team, never both. Not a user role.
_Avoid_: Read-only member, guest, observer

**Editor**:
The user role that loads and prepares Node scripts and imports Pipelines as new Projects; admins can do both too. Nodes enter the catalog only through Node Packages (ADR 0020). Admins give it to users. It is not about Projects: anyone who can open a Project, except its Team's Viewers, edits its Pipeline, with or without the role.
_Avoid_: Engineer, developer, Project editor

**Project Lock**:
What an admin sets on a Project that production depends on. While it is set only admins deploy the Project, publish its Drafts, change its Scope, its SLA or its Test Cases, delete its live Deploys or delete the Project; everything else stays as it was, for its owner too (ADR 0019, ADR 0038, ADR 0041).
_Avoid_: Freeze, protection

**Archived Project**:
A Project put away without deleting it: the Projects list leaves it out unless asked, and calls of its Deploys are refused until it is unarchived. Whoever may deploy it archives it, on a locked Project only admins; it still opens, is edited and launched (ADR 0042).
_Avoid_: Hidden project, inactive project, disabled project, deleted project

**Folder**:
A named place in the Projects list that holds Projects and other Folders. A Project is in at most one Folder; one in none sits at the top of the list.
_Avoid_: Group, directory, category

**Tag**:
A label on a Project. A Project can have many, and picking Tags narrows the Projects list to the Projects that have all of them.
_Avoid_: Label, keyword

**Localized Text**:
A text of Piper 1 that carries a version per language (`en=…;ru=…`, or `--- ru ---` sections). Piper is English-only (ADR 0028): the v1 import and the `localized-text migrate` command turn it into plain English, and anywhere else it is an ordinary text, stored and shown as typed.
_Avoid_: Translation, i18n string

**Node Definition**:
A reusable kind of Node, published in a Node Package: its inputs, outputs and script.
_Avoid_: Node type, template

**Node**:
A Node Definition placed in a Pipeline, with its own inputs and position.
_Avoid_: Step, block, task

**Core Package**:
The `core` Node Package built into Piper: the helpers every Node script may import (results, errors, Child Launches, HTTP, downloads). Every installation has all its versions without uploading it.
_Avoid_: runtime, prelude, globals

**Node Package**:
A versioned, published collection of Node Definitions that users add to their Pipelines. Once a version is published, its code never changes; a fix is a new version.
_Avoid_: Plugin, library, module

**Package Archive**:
A zip that an admin uploads to publish one version of a Node Package. It carries the package's description, every Node Definition and either their code with its shared helpers or references to published scripts.
_Avoid_: Bundle, plugin file

**Script Override**:
An edited script belonging to one Node in a Pipeline. It leaves the published Node Definition unchanged.
_Avoid_: Package patch, package edit

**Script Node**:
A Node whose inputs, outputs and script are written by the user who places it, rather than taken from a Node Package. Every user can place one without installing anything. Each one stands alone: reusing it means publishing a Node Package.
_Avoid_: Custom node, code node, builtin node

**Isolated Node**:
A Node that runs in its own process, apart from the Launches running at the same time. A Node runs isolated only when someone marks it so; a Node Definition can carry the mark, and each Node in a Pipeline can turn it on or off.
_Avoid_: Sandboxed node, untrusted node, unsigned node

**Package Registry**:
Where Piper keeps the code of every published Node Package version, and where Nodes load it from when they run.
_Avoid_: CDN, repository, package store

**Pipeline**:
A graph of Nodes joined by Flows. It has no identity of its own and always belongs to a Project, a Deploy or a Launch.
_Avoid_: Workflow, graph

**Start Node**:
A Node that runs as soon as a Launch of its Pipeline begins, without waiting for an upstream Node. Any Node can be made a Start Node or stop being one.
_Avoid_: Entry node, trigger, first node

**Featured Input**:
A Node input shown on the Node's card on the canvas, where a Flow can be attached to it. Any other input is edited only in the Node's side panel. An input fed by a Flow takes its value from that Flow instead of the value set in the panel.
_Avoid_: Port, pinned input, exposed input

**Required Input**:
A Pipeline Input that every caller of the Deploy must send: neither its default nor the canvas value fills it (ADR 0037). Launching the Project itself still uses both. A required Node input is another thing: its Node waits until it has a value.
_Avoid_: Mandatory input, strict input

### Serving

**Deploy**:
A frozen copy of a Project's Pipeline, served as an API under a slug.
_Avoid_: Deployment, release, endpoint

**Deploy Draft**:
A Deploy prepared but not published: frozen like a Deploy, with what it changes, but never served. It is tested in Piper and published after review; on a locked Project only an admin publishes it (ADR 0021).
_Avoid_: pending deploy, staged deploy

**API Token**:
A named secret, `pip_<id>_<secret>`, that a program sends to act as the user who created it: calling Deploys, the HTTP API, sockets and MCP. A user can hold several, each with its own expiry, and revoke any one of them. Piper keeps only a hash, so the token is shown once (ADR 0018).
_Avoid_: API key, access token

### Running

**Playground**:
The place where a user tries a Project by launching it and reviewing its Launches and outputs.
_Avoid_: Sandbox, test run (a Test Run is something else)

**Test Case**:
Saved inputs of a Project's Pipeline with Checks on its outputs. It belongs to the Project, and the canvas and all its Deploy Drafts share it (ADR 0040).
_Avoid_: Test, scenario, fixture

**Check**:
One assertion of a Test Case on one pipeline output: that it is produced, or that it equals, contains or matches an expected value.
_Avoid_: Assertion, expectation, expected output

**Test Run**:
One execution of a Project's Test Cases against a target, the saved Project or one Deploy Draft. A Draft of a Project with Test Cases is published only after a Test Run in which every case passed, or by an admin's override (ADR 0040).
_Avoid_: Test launch, suite run

**Launch**:
One run of a Pipeline. It records the Project or Deploy it was started from, and it keeps its own copy of the Pipeline, so later edits do not change it.
_Avoid_: Run, execution, job

**Child Launch**:
A Launch that a Node of another Launch started from a Deploy. It runs for the same user and is part of its Parent Launch: it fails the Node that started it, and it is interrupted when its Parent Launch fails or is interrupted, when the Node that started it ends without it, or when another Child Launch of that Node fails.
_Avoid_: Nested launch, sub-pipeline, sub-launch

**Required Output**:
A pipeline output a Launch waits for: the ones its caller named, or, when it named none, every output fed by a Flow. An output set to null has a value.
_Avoid_: Mandatory output, expected output

**Launch Thumbnail**:
The pipeline output that stands for a Launch: its card in the launches list shows it first, once it has a value. A Pipeline has at most one, and need not have any; the card then shows the first output with a value. A Launch keeps the one its Pipeline had when it started.
_Avoid_: Preview, cover, main output

**Finished Launch**:
A Launch that ended as `done`: every Required Output has a value, or nothing is left to run and it set at least one pipeline output (ADR 0035, which also covers Launches with no output to set). It may lack a Required Output, for example when a branch was skipped. One that failed or was interrupted has ended, but is not finished.
_Avoid_: Completed launch, successful launch

**Stalled Launch**:
A Launch that has not ended and gave no sign of activity for `LAUNCH_STALLED_GRACE_S` past the time its last sign covers: its work was lost or is long delayed. One that stays quiet for an hour is abandoned and ends as an error.
_Avoid_: Zombie launch, stuck launch, hung launch

**SLA**:
The longest a Launch of a Project's Deploys should run, from its start to its end: waiting in the Scope doesn't count, its Child Launches do. The Project holds it, and a change applies at once to all its Deploys and judges past Launches again. Only Finished Launches of a Deploy, Child Launches included, are judged by it. A Project need not have one.
_Avoid_: Timeout, deadline, time limit, preferred execution time

**SLA Breach**:
A Finished Launch of a Deploy that ran longer than its Project's current SLA. One that ran exactly as long is within it, and one that failed is an error, not a breach.
_Avoid_: Broken SLA, violation, slow launch

**Interrupted Launch**:
A Launch that was stopped before it finished or failed. It keeps its Interrupt Cause.
_Avoid_: Cancelled, aborted, killed

**Interrupt Cause**:
Why a Launch was interrupted, one of a closed set: a user or an agent stopped it, or, for a Child Launch, its calling Node ended without it, its Parent Launch failed, was interrupted or finished, a sibling Child Launch failed, or it could not start. The first cause stays. A Launch interrupted before causes were kept has none.
_Avoid_: Interrupt reason, stop reason

**Error Signature**:
What stays the same between occurrences of one error: the message of a failure (for a failed Child Launch, its cause) with each URL cut to its host and path without the file name, and quoted strings, UUIDs, ObjectIds, hex values and numbers replaced by placeholders, trimmed and cut to 200 characters. A Launch stores it with each failure.
_Avoid_: Error fingerprint, error hash, error type

**Error Group**:
The failed Launches of a Project whose failures share a Node, an Error Signature and a kind (user or app error), as the Project's Errors tab lists them. Failures with no Node (an abandoned Launch) group under the Launch. A Child Launch's failure belongs to the Deploy Node that started it.
_Avoid_: Error cluster, issue, error type

**Suggestion**:
Advice on the Project's Suggestions tab to give a Node another execution type, because the calls of its script time out, run close to the type's time limit, or would all fit a faster type. Worked out from recent Launches; Piper never applies one.
_Avoid_: Recommendation, hint, optimization

**Parent Launch**:
The Launch whose Node started a Child Launch.
_Avoid_: Outer launch, root launch

**Scope**:
A concurrency limit that a Project's Deploys share: at most `maxConcurrent` of their Launches run at once, and the others wait in order. The Project holds it and saves it on its own, and a save applies at once (ADR 0034). A Launch keeps its place from its launch until it ends; before it starts it keeps it by its Heartbeat (ADR 0029). A Launch that leaves wakes the next one waiting (ADR 0031). The limit applies to every Launch in the Scope, waiting or running (ADR 0032). A Scope id belongs to the first Project that saves it; other Projects can't use it until that Project clears or changes it, or is deleted (ADR 0033, ADR 0034).
_Avoid_: Queue, concurrency group

**Heartbeat**:
A short-lived sign that a Launch is alive, renewed by the job waiting for its turn in its Scope and by each Node while it runs. Only a Launch that has not started can lose its place in its Scope by losing its Heartbeat.
_Avoid_: Ping, keep-alive

**Node Outcome**:
What one run of a Node comes to: start Child Launches, repeat, next (done) or an error. A script returns it as `{ __type }`; a Deploy Node gets it from the backend.
_Avoid_: Node result, handler results

**Node Log**:
The lines a Node's script writes while it runs in a Launch, each with a level (`debug`, `info`, `warn` or `error`; `console.log` is `info`) and the attempt it came from. A Launch's logs are the Node Logs of all its Nodes; a Child Launch keeps its own. Node Logs live only as long as the Launch's live state, so an old Launch can outlive its logs.
_Avoid_: Console output, messages, launch events

**Launch feed**:
The frontend module that follows one Launch live: it hears its Nodes' events, loads and polls the state of the Nodes a screen watches, and works out the Launch's state from them. The canvas, the Node cards, the Node drawers and the Node Logs read from it.
_Avoid_: Launch socket, live state, launch stream

**Launch starter**:
The frontend module that starts a Launch from the editor or the Playground: it saves the Project first (a failed save ends the Launch with an error), then asks for a Launch of the whole Pipeline from its Start Nodes or of one Node alone. It also keeps the run clock of the shown Launch.
_Avoid_: Run helper, launcher

**Launch Request values**:
The values a Project keeps for its next Launch: one per Node input or Pipeline Input set away from its default, and the outputs cached for Nodes. An input's value is the stored one, else its default; a stored value that is missing, equal to the default, or empty while the default is empty too is dropped, so the default applies. A value set to `null` is kept as no value: unlike a missing value, the default does not apply. A Flow carries a cached output into the input it feeds.
_Avoid_: Overrides, launch values, request inputs

### Configuration

**Environment**:
Named values that Nodes read when they run, such as API keys and endpoints. A Node declares each Variable it needs by name.
_Avoid_: Env, config, settings

**Variable**:
One value in an Environment, made of a name, a type (string, number or boolean) and the value itself. A Variable has no title of its own. Renaming a Variable keeps its value; no two Variables in one Environment share a name.
_Avoid_: Env var, setting, key

**Secret Variable**:
A string Variable whose value is never shown again once it is saved; it can only be replaced. Every string Variable is a Secret Variable unless it is made a Visible Variable. Turning a Secret Variable into a Visible Variable without giving a new value removes it, so a stored secret can never be revealed.
_Avoid_: Hidden variable, masked variable, encrypted variable

**Visible Variable**:
A string Variable whose value is shown to anyone who can see its Environment.
_Avoid_: Plain variable, public variable

**Global Environment**:
The one Environment shared by every Project. Everyone can see it, but only admins edit it. Every Project Variable is bound to it unless the Project overrides that Variable.
_Avoid_: Platform environment, user environment, system environment, shared environment

**Project Environment**:
One Variable for each name its Nodes declare, each either a Bound Variable or an Overridden Variable.
_Avoid_: Pipeline environment, local environment

**Bound Variable**:
A Project Variable that reads its value from a Global Variable, by default the one of the same name, though it may name another. It has no value of its own, and when that Global Variable is missing it stays unset.
_Avoid_: Linked variable, alias, reference, inherited variable

**Overridden Variable**:
A Project Variable with its own value, which the Project uses instead of the Global Environment. A Deploy keeps the value it had when it was made.
_Avoid_: Local variable, project secret

**Auth Settings**:
How users sign in to Piper: password login, self-signup, single sign-on with its provider, and whether a first SSO sign-in creates an account. Admins change them on the Settings page; they are not part of any Environment (ADR 0014).
_Avoid_: Auth config, OIDC env
