import { Injectable, inject } from "@angular/core";
import { ActivatedRouteSnapshot, Resolve } from "@angular/router";
import { Team } from "src/models/team";
import { TeamsService } from "src/services/teams.service";

@Injectable({ providedIn: "root" })
export class TeamResolver implements Resolve<Team> {
  private readonly teams = inject(TeamsService);

  resolve(route: ActivatedRouteSnapshot) {
    return this.teams.get(route.params["team"]);
  }
}
