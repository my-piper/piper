import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { Team } from "src/models/team";
import { TeamsService } from "src/services/teams.service";

export const teamResolver = ((route) =>
  inject(TeamsService).get(route.params["team"])) satisfies ResolveFn<Team>;
