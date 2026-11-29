import { Injectable, inject } from "@angular/core";
import chunk from "lodash/chunk";
import uniq from "lodash/uniq";
import { forkJoin, map, Observable, of } from "rxjs";
import { Team, TeamRequest } from "src/models/team";
import { User, USERS_IDS_MAX, UsersFilter } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { toInstance, toPlain } from "src/utils/models";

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
   * The users with these IDs, such as a Team's members, asking for at most
   * `USERS_IDS_MAX` per request; IDs of no user are left out.
   */
  users(ids: string[]): Observable<User[]> {
    const unique = uniq(ids);
    if (unique.length === 0) {
      return of([]);
    }

    return forkJoin(
      chunk(unique, USERS_IDS_MAX).map((part) =>
        this.fetchUsers(new UsersFilter({ ids: part })),
      ),
    ).pipe(map((parts) => parts.flat()));
  }

  /** The newest users whose email contains `search`, to pick members from. */
  searchUsers(search: string): Observable<User[]> {
    return this.fetchUsers(new UsersFilter({ search: search || undefined }));
  }

  private fetchUsers(filter: UsersFilter): Observable<User[]> {
    return this.http
      .get("users", toPlain(filter))
      .pipe(
        map((arr) => (arr as object[]).map((plain) => toInstance(plain, User))),
      );
  }
}
