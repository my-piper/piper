import { Injectable, inject } from "@angular/core";
import { map, Observable } from "rxjs";
import { ApiToken, ApiTokenRequest } from "src/models/api-token";
import { HttpService } from "src/services/http.service";
import { toInstance, toPlain } from "src/utils/models";

/** The signed-in user's API Tokens (`/api/me/api-tokens`). */
@Injectable({ providedIn: "root" })
export class ApiTokensService {
  private readonly http = inject(HttpService);

  list(): Observable<ApiToken[]> {
    return this.http
      .get("me/api-tokens")
      .pipe(
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, ApiToken)),
        ),
      );
  }

  /** The created token carries `token`, which can't be read again. */
  create(request: ApiTokenRequest): Observable<ApiToken> {
    return this.http
      .post("me/api-tokens", toPlain(request))
      .pipe(map((json) => toInstance(json as object, ApiToken)));
  }

  revoke(_id: string): Observable<unknown> {
    return this.http.delete(`me/api-tokens/${_id}`);
  }
}
