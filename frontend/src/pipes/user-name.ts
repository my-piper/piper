import { Pipe, PipeTransform } from "@angular/core";
import { userLabel } from "src/utils/user-name";

/** A user's display name, or their `_id` while it is unset. */
@Pipe({ name: "userName", standalone: true })
export class UserNamePipe implements PipeTransform {
  transform(user: { _id?: string; name?: string } | null | undefined): string {
    return userLabel(user);
  }
}
