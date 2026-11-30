import {
  MCP_ALL_DEPLOYS_NAME,
  claudeCodeCommand,
  mcpJsonConfig,
  mcpServerName,
  mcpUrl,
} from "src/utils/mcp";

describe("mcpUrl", () => {
  it("serves all own Deploys on /mcp", () => {
    const url = mcpUrl("https://piper.example/");

    expect(url).toBe("https://piper.example/mcp");
  });

  it("serves one Deploy under its prefix and slug", () => {
    const prefixed = mcpUrl("https://piper.example", {
      prefix: "team",
      slug: "summarize",
    });
    const plain = mcpUrl("https://piper.example", { prefix: "", slug: "demo" });

    expect(prefixed).toBe("https://piper.example/mcp/team/summarize");
    expect(plain).toBe("https://piper.example/mcp/demo");
  });
});

describe("mcpServerName", () => {
  it("keeps letters, digits, dashes and underscores in lower case", () => {
    const name = mcpServerName("My.Deploy_v2");

    expect(name).toBe("my-deploy_v2");
  });

  it("falls back to the default name for a slug with nothing usable", () => {
    const name = mcpServerName("...");

    expect(name).toBe(MCP_ALL_DEPLOYS_NAME);
  });
});

describe("MCP client snippets", () => {
  it("builds the claude mcp add command", () => {
    const command = claudeCodeCommand("demo", "https://p.test/mcp/demo", "t1");

    expect(command).toBe(
      'claude mcp add --transport http demo https://p.test/mcp/demo --header "Authorization: Bearer t1"',
    );
  });

  it("builds the mcpServers JSON config", () => {
    const config = mcpJsonConfig("demo", "https://p.test/mcp/demo", "t1");

    expect(JSON.parse(config)).toEqual({
      mcpServers: {
        demo: {
          type: "http",
          url: "https://p.test/mcp/demo",
          headers: { Authorization: "Bearer t1" },
        },
      },
    });
  });
});
