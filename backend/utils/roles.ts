import { DataError, UnauthorizedError } from "core-kit/types/errors";
import { User, UserRole } from "models/user";

export function checkLogged(user: User | undefined) {
  if (!user) {
    throw new UnauthorizedError("You aren't logged");
  }
}

export function isAdmin(user: User) {
  return user.roles?.includes(UserRole.admin);
}

export function isEngineer(user: User) {
  return isAdmin(user) || user.roles?.includes(UserRole.engineer);
}

export function checkAdmin(user: User) {
  checkLogged(user);
  if (!isAdmin(user)) {
    throw new DataError("You aren't admin");
  }
}

export function checkEngineer(user: User) {
  checkLogged(user);
  if (!isEngineer(user)) {
    throw new DataError("You aren't admin");
  }
}

export function checkRoles(user: User, roles: UserRole | UserRole[]) {
  checkLogged(user);
  return (Array.isArray(roles) ? roles : [roles]).some((role) =>
    user.roles?.includes(role)
  );
}
