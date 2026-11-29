import cli, { Command } from "app/cli";
import { createLogger } from "core-kit/packages/logger";
import { NotFoundError } from "core-kit/types/errors";
import { REGISTRY_URL } from "consts/registry";
import { importPipeline } from "packages/pipelines";
import { rewriteRegistryImports } from "packages/registry/rewrite-registry-imports";
import { getUser } from "packages/users/get-user";

const logger = createLogger("pipelines");

const commands = new Command("pipelines");

commands
  .command("import <user> <url>")
  .action(async (forUser: string, url: string) => {
    logger.info(`Importing pipeline ${url}`);
    const user = await getUser(forUser);
    if (!user) {
      throw new NotFoundError("User not found");
    }

    await importPipeline(user, url);
    logger.info("✅ Done");
    process.exit();
  });

// Edited package scripts saved before registry imports were host-free carry
// this environment's registry URL; rewrite them to `registry:` references.
commands
  .command("registry-imports")
  .description(
    "Rewrite registry URLs in edited node scripts of projects and deploys to registry: references (launch history is left as it ran)"
  )
  .option(
    "--host <url...>",
    "other registry hosts the scripts may carry",
    [] as string[]
  )
  .option("--apply", "write the changes; without it, only report them")
  .action(async ({ host, apply }: { host: string[]; apply?: boolean }) => {
    const hosts = [REGISTRY_URL, ...host];
    logger.info(`Registry hosts: ${hosts.join(", ")}`);
    await rewriteRegistryImports(hosts, !!apply, (name, id, nodes) =>
      logger.info(`${name} ${id}: ${nodes.join(", ")}`)
    );
    logger.info(apply ? "✅ Done" : "Dry run: pass --apply to write");
    process.exit();
  });

cli.addCommand(commands);
