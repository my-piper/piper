# Design

Piper's interface is a working tool used for hours at a time: dense, calm, dark by default, with color reserved for meaning. The canvas works like a node editor (ComfyUI-style). Everything else frames the canvas.

The source of truth for the look is the **Piper design system** in Claude Design: https://claude.ai/artifact/4obAXWeTY4DyTpiUmjMbXg. It holds tokens for both themes, the type scale, sizes, data-type colors, and specs with previews for nodes, wires, node search, buttons, fields, tables, dialogs and the app shell. The mockups the redesign (#266) was built from are at https://claude.ai/artifact/KQQVSFg45Ck1fqHxhY6zv9.

## Where it lives in code

| What                                                                                                       | File                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Color, shadow, spacing, radius, canvas-geometry and font tokens, per theme                                 | `frontend/src/styles/themes.scss`                                                                                                    |
| Taiga's theme variables mapped onto the tokens                                                             | `frontend/src/styles/themes.scss` (`taiga-palette`)                                                                                  |
| Control heights and the text scale, read by Taiga                                                          | `frontend/src/styles/sizes.scss`                                                                                                     |
| Default size `m` for buttons and textfields                                                                | `frontend/src/app/app.config.ts` (`tuiButtonOptionsProvider`, `tuiTextfieldOptionsProvider`)                                         |
| Theme mode (dark, light, system)                                                                           | `frontend/src/services/theme.service.ts`, and the inline script in `frontend/src/index.html` that sets `data-theme` before bootstrap |
| Dialog chrome (44px header, `space-4` body, footer actions) and `.field-grid`, the two-column field layout | `frontend/src/styles/dialogs.scss`, `frontend/src/styles/layout.scss`                                                                |

Style new UI through the tokens (`var(--surface-1)`, `var(--text-muted)`, `var(--space-2)`) and Taiga components. The graphite scale (`--graphite-*`), `--page-background`, `--node-background` and the Sass color variables in `variables.scss` are legacy names that point at the tokens. Don't use them in new code.

## Rules

- **Color means something.** Surfaces are neutral graphite: `bg-app`, `surface-1` to `surface-3`, separated by a 1px `border`, not shadows.
  - Hue is only for a data type (sockets, wires), a run state, an execution type, or the one primary action per view.
  - `accent` (Piper yellow) marks the primary action, the focus ring, the selection and a running node.
  - Always pair a state color with a word or icon.
- **Both themes are first class.** Every token has a dark and a light value. Check a change in both. Never write a hex color in a component.
- **Dense, not cramped.**
  - Text: 13px body (`--tui-typography-body-m`), 12px small, 11px captions.
  - Spacing: steps of 4px.
  - Lists are tables (32px rows) rather than card grids. Details open in a drawer rather than a new page.
  - Exception: launch lists are card grids, because what a launch produced (images, video, text) is the point (#328). Each card previews an output in a 4:3 frame. The mockups are at https://claude.ai/artifact/WL8SdCEvjQdtwKXFTF38jD.
  - Assets are card grids for the same reason (#797): each card frames its image, video, audio or archive in a 4:3 box, with the format, size and date in a caption below.
- **Project tabs.** A tab page opens with `header.toolbar`: the tab's `h2` on the left, its filters, then its one primary action on the right. Below it, the page shows a skeleton on first load, an `.empty` message when there is nothing, and a load error inline as `.error`. Errors from an action (upload, delete) are notifications.
- **The Project's top bar** (#1080) never hides anything without a hint. `app-section-tabs` shows the tabs that fit, most used first, and puts the rest under "⋯"; when the open section is one of them, the button names it ("YAML ⌄"). "⋯" gets a red dot only for a collapsed `negative` badge. Occasional actions (Settings, Clone, Export) are in the "⋯" menu beside the name. What changes with every edit, like the save status, has a fixed width so that the tabs don't move.
- **Controls the user may not use are hidden** (ADR 0039), not disabled and not refused on click: by role, Project access or lock. A control that is only unavailable for now (an invalid form, a request in progress) stays, disabled. Where the next step isn't obvious, a short text says it.
- **Global section pages.** A page reached from the sidebar (`/assets`, `/environment`, …) has no heading of its own: the top bar names it. Its toolbar, if any, holds only filters and actions.
- **Menu counts** (#1135). A plain total (Pipelines) is muted text at the end of its row, and in the collapsed rail only in the tooltip. Work waiting for the user (Drafts) is an accent badge, in the rail too. Zero shows nothing.
- **Dialogs.** A 44px header, a `space-4` body and a footer with a ghost Cancel and the named primary action. A dialog with more than about four fields lays them out in `.field-grid`: two columns once the grid is 560px wide, one below. A field with `.full` (a description, an editor) spans both columns.
- **Delete comes last** (#1130). In a row of actions or a menu, the action that deletes or removes the thing is the last one, whatever its name (Delete, Remove, Revoke, Discard). A row whose user may not delete keeps no empty space for it.
- **Type.** Inter for the interface, JetBrains Mono for IDs, versions, values, durations, logs and port types.

## Dialogs

Dialogs are `tuiDialog` templates (`docs/taiga-ui-notes.md`), styled in `src/styles/dialogs.scss` (#347):

- **The title is the dialog's `label`.** Content never repeats it in an `<h1>`.
- **Child routes open in `<app-routed-dialog>`** (#348). A page that shows its child routes in a dialog renders `<app-routed-dialog>`, never its own `.modal` overlay. The dialog is open while a child route is active, and closing it navigates back to the parent. Each child route names the dialog in `data.dialogLabel` (text, or a function of the route's resolved data, from `src/utils/route-dialog.ts`). The parent sets `size` (`l` by default; a child route overrides it with `data.dialogSize`), `[closeOnClickOutside]="false"` for forms, so a stray click doesn't drop edits, and `[keepQuery]="true"` when its query is a filter. `(activate)` hands over the child component.
- **Every dialog closes on Esc** (#479), the same way its ✕ or Cancel does. Form dialogs ignore a click outside instead; a routed dialog also ignores Esc while its content reports `progress.saving`. Only signup's confirm-email message turns `dismissible` off; `frontend/scripts/check-dialog-esc.mjs` (run by `npm run lint`) lists the allowed exceptions. On the canvas, Esc closes one layer per press (#480): a dialog, dropdown or widget that handled it keeps it, then the node-editor overlay, then the most recently opened drawer, and only then the selection clears.
- **Every delete asks first** (#607). An action that deletes or removes a named thing (a project, an asset, a variable, a node input, a chat history, a connection on the canvas) opens `confirmDelete` from `src/utils/confirm-delete.ts` and acts only on its primary button. This applies whether the thing is stored on the server or is an unsaved editor change. The text names the thing in «…» when it has a name (escaped: the content is HTML). A verb other than Delete, such as Clear, Remove or Revoke, goes in its `yes` argument. Editing a form value doesn't ask: removing an item from a list input, or a new row that was never saved.
- **Sections inside the content are `<h2>`**, styled by the dialog (`heading-h6`, no margin).
- **The content root sets no padding or width.** The dialog pads it with `space-4` as a border-box block, at zero specificity, so a root's own `display: flex | grid` and `gap` apply. A root with `width: 100%` or a viewport width overflows the dialog; size wide content with the dialog's `size` instead. The side-by-side diff of a Draft's changes is the one dialog wider than size `l`, set in `dialogs.scss` (#1122).
- **Actions sit in a `<footer>` that ends the content**: a `flat-grayscale` Cancel, then the named primary action, right-aligned.

## Sizes

Taiga's size scale is remapped:

| Taiga size | Height | Use                                                               |
| ---------- | ------ | ----------------------------------------------------------------- |
| `xs`       | 20px   | icon buttons inside node title bars, inline chips                 |
| `s`        | 24px   | tables, toolbars, canvas nodes                                    |
| `m`        | 28px   | everything else; it is the default, so templates leave `size` out |
| `l`        | 32px   | sign-in and sign-up forms, the top bar's primary action           |

A size `m` textfield with a `tuiLabel` inside is 40px (`--control-labelled`), so the label fits above the value (`src/styles/sizes.scss`).

Don't set `size="m"`. Set `size="s"` only in tables, toolbars and on the canvas.

## Canvas

**Nodes**

- Geometry: 220px wide (`--node-width`), a 26px title bar (`--node-title`) and 22px port rows (`--port-row`). Inputs are on the left and outputs on the right, one per row.
- Sizing: the right edge sets the width (160–640px in 20px steps). A multi-line text widget takes 3 rows. Its bottom edge drags it taller in whole rows, up to 30, stored per input in `arrange.rows`, and everything below it moves down (#670). A double-click on either handle resets it. Read-only canvases show the stored sizes without handles, except the launch page.
- The launch page (#1085): nodes, inputs, outputs and groups can be moved and resized, and nodes collapsed, to read a run. It never saves anything: the changes last until the page is left or reloaded. Values, wires and everything else stay read-only.
- Title bar: `surface-2`, with a 3px left edge in the execution type's color (`exec-rapid`, `exec-regular`, `exec-deferred`, `exec-protracted`), the category icon, the title and up to two tools.

**Sockets and wires**

- Sockets are 10px (`--socket`), colored by the port's data type. Arrays (`string[]`, `image[]`) are hollow rings of the same hue. Unconnected optional sockets are dimmed.

| Type             | Token            |
| ---------------- | ---------------- |
| string, string[] | `--type-string`  |
| integer          | `--type-integer` |
| float            | `--type-float`   |
| boolean          | `--type-boolean` |
| json             | `--type-json`    |
| image, image[]   | `--type-image`   |
| video            | `--type-video`   |
| audio            | `--type-audio`   |
| archive          | `--type-archive` |
| unknown          | `--type-any`     |

- Wires are 2px beziers (`--wire`) in the source output's type color, 3px when hovered or selected. A wire into a running node animates a dash; with `prefers-reduced-motion` it stays solid.

**States**

| State    | Look                                                                      |
| -------- | ------------------------------------------------------------------------- |
| Selected | 1.5px `--selection` outline                                               |
| Running  | `accent` border and a 2px progress bar under the title                    |
| Done     | `success` border, briefly                                                 |
| Error    | `danger` border, an error icon and an inline message that says what to do |

**Keyboard** (the `?` key shows the list)

| Keys                         | Action               |
| ---------------------------- | -------------------- |
| Delete, Backspace            | Remove the selection |
| Ctrl/⌘ + A                   | Select all           |
| Ctrl/⌘ + Enter               | Launch               |
| Shift + drag                 | Marquee select       |
| Space + drag                 | Pan                  |
| Ctrl/⌘ + wheel or plus/minus | Zoom                 |
| Shift + 1                    | Fit to screen        |

Keys typed into fields, editors, drawers and dialogs are left alone.

## Themes

- **Mode:** `ThemeManager` stores the mode under `theme` in `localStorage` and sets `data-theme` on `<html>`. The inline script in `index.html` does the same before bootstrap, so the first paint has the right palette. The backend's OAuth redirect page (`backend/api/oauth/utils.ts`) reads the same stored mode.
- **Taiga:** Taiga's navigation header and aside force `tuiTheme="dark"`. `themes.scss` declares the tokens on `[tuiTheme]` descendants too, so they follow the app theme.
- **Monaco** follows the document theme (`applyMonacoTheme`).
- Not done yet: updating `<meta name="theme-color">` when the theme changes, and light variants of image assets.

## Copy

- Name things the way users see them: project, pipeline, node, input, output, launch, package, deploy.
- Use sentence case. Buttons are verbs ("Launch project", "Add node").
- Errors say what failed and what to do. No apologies, exclamation marks or emoji.
