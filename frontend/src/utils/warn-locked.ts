import { formatDate } from "@angular/common";
import { TuiDialogService } from "@taiga-ui/core";
import escape from "lodash/escape";
import type { Observable } from "rxjs";
import type { ProjectLock } from "src/models/project";
import { userLabel } from "./user-name";

/**
 * Tells a non-admin why a locked Project refuses an action (ADR 0038): who
 * locked it, when, and what to ask an admin for. It only has OK, and
 * completes when it is closed.
 *
 * `label` names the refused action; `ask` completes "Ask an admin to …".
 */
export function warnLocked(
  dialogs: TuiDialogService,
  lock: ProjectLock,
  { label, ask }: { label: string; ask: string },
): Observable<void> {
  // the dialog binds its content to innerHTML
  const name = escape(userLabel(lock.createdBy));
  const at = formatDate(lock.createdAt, "mediumDate", "en-US");
  return dialogs.open<void>(
    `This project was locked by ${name} on ${at}. Ask an admin to ${ask}.`,
    { label, size: "s" },
  );
}
