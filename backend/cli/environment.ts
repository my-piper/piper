import cli, { Command } from "app/cli";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { decrypt } from "packages/environment/crypt-environment";
import { setGlobalVariable } from "packages/environment/global-environment";
import {
  readGlobalEnvironment,
  writeGlobalEnvironment,
} from "packages/environment/global-environment-store";
import { migrateUserEnvironments } from "packages/environment/migrate-user-environments";
import { Primitive } from "types/primitive";

const logger = createLogger("environment");

const commands = new Command("env").action(async () => {
  const environment =
    (await readGlobalEnvironment()) ??
    new Environment({
      variables: new Map<string, Primitive>(),
    });

  decrypt(environment);
  logger.info(toPlain(environment));
  process.exit();
});

commands
  .command("set <name> <value>")
  .action(async (name: string, value: string) => {
    console.log(`Set variable ${name} ${value}`);
    const stored = await readGlobalEnvironment();
    const global = await setGlobalVariable(stored ?? undefined, name, value);
    await writeGlobalEnvironment(global);
    logger.info("✅ Done");
    process.exit();
  });

commands.command("remove <name>").action(async (name: string) => {
  console.log(`Remove variable ${name}`);
  const environment =
    (await readGlobalEnvironment()) ??
    new Environment({
      variables: new Map<string, Primitive>(),
    });

  environment.variables.delete(name);
  await writeGlobalEnvironment(environment);
  logger.info("✅ Done");
  process.exit();
});

/**
 * One-off move away from User Environments, see
 * packages/environment/migrate-user-environments.ts.
 */
commands
  .command("migrate-user-environments")
  .option("--dry-run", "report what would change without writing")
  .action(async ({ dryRun }: { dryRun?: boolean }) => {
    await migrateUserEnvironments(!!dryRun, logger);
    logger.info("✅ Done");
    process.exit();
  });

cli.addCommand(commands);
