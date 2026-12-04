import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { map } from "rxjs";
import { NodePackage } from "src/models/node-package";
import { HttpService } from "src/services/http.service";

export const nodePackageResolver = ((route) => {
  const { package: id } = route.params;
  return inject(HttpService)
    .get(`node-packages/${id}`)
    .pipe(map((json) => plainToInstance(NodePackage, json)));
}) satisfies ResolveFn<NodePackage>;
