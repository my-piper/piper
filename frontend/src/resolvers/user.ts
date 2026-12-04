import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { User } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

export const userResolver = ((route) => {
  const { user } = route.params;
  return inject(HttpService)
    .get(`users/${user}`)
    .pipe(map((json) => toInstance(json as object, User)));
}) satisfies ResolveFn<User>;
