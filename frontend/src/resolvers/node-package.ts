import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { NodePackage } from "src/models/node-package";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

export const nodePackageResolver = ((route) => {
  const { package: id } = route.params;
  return inject(HttpService)
    .get(`node-packages/${id}`)
    .pipe(map((json) => toInstance(json as object, NodePackage)));
}) satisfies ResolveFn<NodePackage>;
