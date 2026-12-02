import {
  ChangeDetectorRef,
  Component,
  ChangeDetectionStrategy,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { delay, finalize } from "rxjs";
import { AppConfig } from "src/models/app-config";
import {
  ApiTokenRequest,
  DEFAULT_API_TOKEN_LIFETIME,
  expiryOf,
} from "src/models/api-token";
import { Deploy } from "src/models/deploy";
import { AppError } from "src/models/errors";
import { LaunchRequest } from "src/models/launch-request";
import { ApiTokensService } from "src/services/api-tokens.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { effectiveValue } from "src/utils/launch-values";
import { MCP_ALL_DEPLOYS_NAME, mcpServerName, mcpUrl } from "src/utils/mcp";
import { toPlain } from "src/utils/models";

@Component({
  selector: "app-play-via-api",
  templateUrl: "./play-via-api.component.html",
  styleUrls: ["./play-via-api.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PlayViaApiComponent {
  progress = { creating: false };
  error!: AppError;

  deploy!: Deploy;
  launchRequest!: object;
  /** The API token created here, shown once and filled into the snippets. */
  token?: string;

  /** MCP endpoints (#514): this Deploy alone, and all of the user's own. */
  mcp!: { deployUrl: string; deployName: string; allUrl: string };
  readonly mcpAllName = MCP_ALL_DEPLOYS_NAME;

  constructor(
    private tokens: ApiTokensService,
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

  /** Creates a named API token for this Deploy; other tokens keep working. */
  createToken() {
    this.progress.creating = true;
    this.cd.detectChanges();

    const request = new ApiTokenRequest({
      name: `API · ${this.deploy.slug}`,
      expiresAt: expiryOf(DEFAULT_API_TOKEN_LIFETIME.days),
    });
    this.tokens
      .create(request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.creating = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: ({ token }) => {
          this.token = token;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }
}
