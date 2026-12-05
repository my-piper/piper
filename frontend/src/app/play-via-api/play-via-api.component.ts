import { Component, computed, inject, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { delay, finalize, map } from "rxjs";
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
import { TuiButton, TuiIcon, TuiLink, TuiDropdown } from "@taiga-ui/core";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { McpConnectComponent } from "../mcp-connect/mcp-connect.component";
import { JsonPipe, KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { SplitPipe } from "src/pipes/split";
import { OrderByPipe } from "src/pipes/order-by";

@Component({
  selector: "app-play-via-api",
  templateUrl: "./play-via-api.component.html",
  styleUrls: ["./play-via-api.component.scss"],
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiIcon,
    TuiLink,
    RouterLink,
    McpConnectComponent,
    JsonPipe,
    KeyValuePipe,
    I18nPipe,
    SplitPipe,
    OrderByPipe,
    TuiDropdown,
    TuiTextarea,
  ],
})
export class PlayViaApiComponent {
  private readonly tokens = inject(ApiTokensService);
  readonly config = inject(AppConfig);
  private readonly route = inject(ActivatedRoute);

  readonly creating = signal(false);
  readonly error = signal<AppError | null>(null);

  readonly deploy = toSignal(
    this.route.data.pipe(map(({ deploy }) => deploy as Deploy)),
    { requireSync: true },
  );

  /** The body of the call: the required inputs with the values they have. */
  readonly launchRequest = computed(() => {
    const inputs = new Map<string, Primitive>();
    const { pipeline, launchRequest } = this.deploy();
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
    return toPlain(new LaunchRequest({ inputs }));
  });

  /** The API token created here, shown once and filled into the snippets. */
  readonly token = signal<string | undefined>(undefined);

  /** MCP endpoints (#514): this Deploy alone, and all of the user's own. */
  readonly mcp = computed(() => {
    const deploy = this.deploy();
    const base = this.config.baseUrl || window.location.origin;
    return {
      deployUrl: mcpUrl(base, deploy),
      deployName: mcpServerName(deploy.slug),
      allUrl: mcpUrl(base),
    };
  });
  readonly mcpAllName = MCP_ALL_DEPLOYS_NAME;

  /** Creates a named API token for this Deploy; other tokens keep working. */
  createToken() {
    this.creating.set(true);

    const request = new ApiTokenRequest({
      name: `API · ${this.deploy().slug}`,
      expiresAt: expiryOf(DEFAULT_API_TOKEN_LIFETIME.days),
    });
    this.tokens
      .create(request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.creating.set(false)),
      )
      .subscribe({
        next: ({ token }) => this.token.set(token),
        error: (err) => this.error.set(err),
      });
  }
}
