import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { map } from "rxjs";
import { Launch } from "src/models/launch";
import { HttpService } from "src/services/http.service";

export const launchResolver = ((route) => {
  const { id, launch } = route.params;
  return inject(HttpService)
    .get(`launches/${launch || id}`)
    .pipe(map((plain) => plainToInstance(Launch, plain as object)));
}) satisfies ResolveFn<Launch>;
