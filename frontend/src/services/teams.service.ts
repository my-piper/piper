import { Injectable, inject } from "@angular/core";
import { EMPTY, expand, map, Observable, reduce } from "rxjs";
import { Team, TeamRequest } from "src/models/team";
import { User, UsersFilter } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { mapTo, toInstance, toPlain } from "src/utils/models";

/** Page size of `GET /api/users` (backend/api/users/list.ts). */
export const USERS_PAGE_SIZE = 30;

/** The admin Teams API (`/api/teams`, ADR 0012) and the users to pick members from. */
@Injectable({ providedIn: "root" })
export class TeamsService {
  private readonly http = inject(HttpService);

  list(): Observable<Team[]> {
    return this.http
      .get("teams")
      .pipe(
        map((arr) => (arr as object[]).map((plain) => toInstance(plain, Team))),
      );
  }

  get(_id: string): Observable<Team> {
    return this.http
      .get(`teams/${_id}`)
      .pipe(map((json) => toInstance(json as object, Team)));
  }

  create(request: TeamRequest): Observable<Team> {
    return this.http
      .post("teams", toPlain(request))
      .pipe(map((json) => toInstance(json as object, Team)));
  }

  update(_id: string, request: TeamRequest): Observable<Team> {
    return this.http
      .patch(`teams/${_id}`, toPlain(request))
      .pipe(map((json) => toInstance(json as object, Team)));
  }

  delete(_id: string): Observable<unknown> {
    return this.http.delete(`teams/${_id}`);
  }

  /**
   * Every user, page by page as the Users page loads them, so members show
   * by email and the member picker searches them all.
   */
  users(): Observable<User[]> {
    const page = (cursor?: string) =>
      this.http
        .get("users", toPlain(mapTo({ cursor }, UsersFilter)))
        .pipe(
          map((arr) =>
            (arr as object[]).map((plain) => toInstance(plain, User)),
          ),
        );

    return page().pipe(
      expand((users) =>
        users.length < USERS_PAGE_SIZE ? EMPTY : page(users.at(-1).cursor),
      ),
      reduce((all, users) => [...all, ...users], [] as User[]),
    );
  }
}
