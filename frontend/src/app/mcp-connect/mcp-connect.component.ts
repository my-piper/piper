import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from "@angular/core";
import { TuiButtonCopy } from "@taiga-ui/kit";
import {
  MCP_TOKEN_PLACEHOLDER,
  claudeCodeCommand,
  mcpJsonConfig,
} from "src/utils/mcp";

/**
 * How to connect an MCP client to one MCP endpoint (#514): its URL, the
 * `claude mcp add` command and the JSON config of Claude Desktop and Cursor,
 * each with a copy button. The snippets carry `<token>` until a token is given.
 */
@Component({
  selector: "app-mcp-connect",
  templateUrl: "./mcp-connect.component.html",
  styleUrls: ["./mcp-connect.component.scss"],
  imports: [TuiButtonCopy],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class McpConnectComponent {
  readonly url = input.required<string>();
  /** The server name the client lists the endpoint under. */
  readonly name = input.required<string>();
  /** The user's API token, once generated on this page. */
  readonly token = input<string | null | undefined>(null);

  private readonly shownToken = computed(
    () => this.token() || MCP_TOKEN_PLACEHOLDER,
  );

  readonly command = computed(() =>
    claudeCodeCommand(this.name(), this.url(), this.shownToken()),
  );

  readonly config = computed(() =>
    mcpJsonConfig(this.name(), this.url(), this.shownToken()),
  );
}
