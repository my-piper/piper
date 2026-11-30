import {
  ChangeDetectorRef,
  Component,
  ChangeDetectionStrategy,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { delay, finalize, map } from "rxjs";
import { AppConfig } from "src/models/app-config";
import { Authorization } from "src/models/authorisation";
import { Deploy } from "src/models/deploy";
import { AppError } from "src/models/errors";
import { LaunchRequest } from "src/models/launch-request";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { effectiveValue } from "src/utils/launch-values";
import { MCP_ALL_DEPLOYS_NAME, mcpServerName, mcpUrl } from "src/utils/mcp";
import { toInstance, toPlain } from "src/utils/models";

@Component({
  selector: "app-play-via-api",
  templateUrl: "./play-via-api.component.html",
  styleUrls: ["./play-via-api.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PlayViaApiComponent {
  progress = { generating: false };
  error!: AppError;

  deploy!: Deploy;
  launchRequest!: object;
  authorization!: Authorization;

  /** MCP endpoints (#514): this Deploy alone, and all of the user's own. */
  mcp!: { deployUrl: string; deployName: string; allUrl: string };
  readonly mcpAllName = MCP_ALL_DEPLOYS_NAME;

  constructor(
    private http: HttpService,
    public config: AppConfig,
    private route: ActivatedRoute,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.route.data.subscribe(({ deploy }) => {
      this.deploy = deploy;
      this.build();
    });
  }

  private build() {
    const inputs = new Map<string, Primitive>();
    const { pipeline, launchRequest } = this.deploy;
    for (const [key, value] of pipeline.inputs) {
      if (value.required) {
        const shown = effectiveValue(
          launchRequest.inputs?.get(key),
          value.default,
        );
        if (shown !== undefined) {
          inputs.set(key, shown);
        }
      }
    }
    this.launchRequest = toPlain(new LaunchRequest({ inputs }));
    const base = this.config.baseUrl || window.location.origin;
    this.mcp = {
      deployUrl: mcpUrl(base, this.deploy),
      deployName: mcpServerName(this.deploy.slug),
      allUrl: mcpUrl(base),
    };
    this.cd.detectChanges();
  }

  generateToken() {
    if (
      !confirm(
        $localize`:@@message.confirm_generate_api_key:Previously generated key will be invalid`,
      )
    ) {
      return;
    }

    this.progress.generating = true;
    this.cd.detectChanges();

    this.http
      .post("me/api-token/generate")
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.generating = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, Authorization)),
      )
      .subscribe({
        next: (authorization) => {
          this.authorization = authorization;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }
}
