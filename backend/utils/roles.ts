import { DataError, UnauthorizedError } from "types/errors";
import { User, UserRole } from "models/user";

export function checkLogged(user: User | undefined) {
  if (!user) {
    throw new UnauthorizedError("You aren't logged");
  }
}

export function isAdmin(user: User) {
  return user.roles?.includes(UserRole.admin);
}

export function isEditor(user: User) {
  return isAdmin(user) || user.roles?.includes(UserRole.editor);
}

export function checkAdmin(user: User) {
  checkLogged(user);
  if (!isAdmin(user)) {
    throw new DataError("You aren't admin");
  }
}

export function checkEditor(user: User) {
  checkLogged(user);
  if (!isEditor(user)) {
    throw new DataError("You aren't editor");
  }
}

export function checkRoles(user: User, roles: UserRole | UserRole[]) {
  checkLogged(user);
  return (Array.isArray(roles) ? roles : [roles]).some((role) =>
    user.roles?.includes(role)
  );
}
