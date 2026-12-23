import { Component, computed, inject, signal, input } from "@angular/core";
import { RouterLink } from "@angular/router";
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
import { TuiButton, TuiLink } from "@taiga-ui/core";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { TuiTable } from "@taiga-ui/addon-table";
import { CodeSnippetComponent } from "../code-snippet/code-snippet.component";
import { McpConnectComponent } from "../mcp-connect/mcp-connect.component";
import { KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { SplitPipe } from "src/pipes/split";
import { OrderByPipe } from "src/pipes/order-by";

/** Stands in the snippets for the API token until one is created here. */
const API_TOKEN_PLACEHOLDER = "[YOUR_API_KEY_HERE]";

@Component({
  selector: "app-play-via-api",
  templateUrl: "./play-via-api.component.html",
  styleUrls: ["./play-via-api.component.scss"],
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiLink,
    RouterLink,
    CodeSnippetComponent,
    McpConnectComponent,
    KeyValuePipe,
    I18nPipe,
    SplitPipe,
    OrderByPipe,
    TuiTable,
    TuiTextarea,
  ],
})
export class PlayViaApiComponent {
  private readonly tokens = inject(ApiTokensService);
  readonly config = inject(AppConfig);

  readonly creating = signal(false);
  readonly error = signal<AppError | null>(null);

  readonly deploy = input.required<Deploy>();

  /**
   * The body of the call: the required inputs with the values they have. One
   * the caller must send and that has none gets a `<key>` placeholder.
   */
  readonly launchRequest = computed(() => {
    const inputs = new Map<string, Primitive>();
    const { pipeline, launchRequest, strictInputs } = this.deploy();
    for (const [key, value] of pipeline.inputs) {
      if (value.required) {
        const shown = effectiveValue(
          launchRequest.inputs?.get(key),
          value.default,
        );
        if (shown !== undefined) {
          inputs.set(key, shown);
        } else if (strictInputs) {
          inputs.set(key, `<${key}>`);
        }
      }
    }
    return toPlain(new LaunchRequest({ inputs }));
  });

  /** The API token created here, shown once and filled into the snippets. */
  readonly token = signal<string | undefined>(undefined);

  /** The header line of the curl snippets: the created token or a placeholder. */
  private readonly tokenHeader = computed(
    () => `--header 'api-token: ${this.token() || API_TOKEN_PLACEHOLDER}'`,
  );

  /** curl that launches the Deploy with `launchRequest` as its body. */
  readonly callCommand = computed(() => {
    const { prefix, slug } = this.deploy();
    const path = prefix ? `${prefix}/${slug}` : slug;
    const body = JSON.stringify(this.launchRequest(), null, 2);
    return [
      `curl --location --request POST '${this.config.baseUrl}/api/${path}/launch' \\`,
      `--header 'content-type: application/json' \\`,
      `${this.tokenHeader()} \\`,
      `--data '${body}'`,
    ].join("\n");
  });

  /** curl that reads a launch's state. */
  readonly checkCommand = computed(() =>
    [
      `curl --location --request GET '${this.config.baseUrl}/api/launches/[LAUNCH_ID]/state' \\`,
      this.tokenHeader(),
    ].join("\n"),
  );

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
