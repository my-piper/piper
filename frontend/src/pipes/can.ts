import { Pipe, PipeTransform, inject } from "@angular/core";
import { User, UserRole } from "src/models/user";
import { MeManager } from "src/services/me.service";

/**
 * Whether the signed-in user has `targetRole` (admins have every role) or owns
 * the resource. Impure so it reads `MeManager.current()` on every check: the
 * read is tracked by the template, which re-renders when the user changes,
 * OnPush views included.
 */
@Pipe({
  name: "can",
  // impure: it reads `MeManager.current()`, and a pure pipe would
  // keep its answer for the same role after the user changes
  pure: false,
})
export class CanPipe implements PipeTransform {
  private readonly me = inject(MeManager);

  transform(targetRole: UserRole, owner: User | null = null): boolean {
    const user = this.me.current();
    if (!user) {
      return false;
    }
    if (owner && owner._id === user._id) {
      return true;
    }
    return !!(
      user.roles?.includes(UserRole.admin) || user.roles?.includes(targetRole)
    );
  }
}
