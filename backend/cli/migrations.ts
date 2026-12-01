import cli, { Command } from "app/cli";
import { execFile } from "child_process";
import { MONGO_DB, MONGO_URL } from "consts/core";
import "utils/env";
import { createLogger } from "utils/logger";
import { clickhouseMigrationDatabase } from "packages/migrations/clickhouse-database";
import { redactCredentials } from "utils/url";
import { promisify } from "util";
const run = promisify(execFile);

const logger = createLogger("migration");

// Runs `migrate` without a shell. Its arguments can hold database credentials,
// so only its output is logged, with the credentials masked.
async function migrate(args: string[]) {
  try {
    const { stdout, stderr } = await run("migrate", args);
    for (const output of [stderr, stdout]) {
      if (output?.trim()) {
        logger.info(redactCredentials(output.trim()));
      }
    }
  } catch (error: any) {
    logger.error(
      { code: error.code, signal: error.signal },
      redactCredentials(error.stderr?.trim() || "migrate failed")
    );
    process.exit(1);
  }
}

export const migrations = new Command("migrations");

{
  const commands = migrations.command("clickhouse");

  commands.command("apply").action(async () => {
    const { location, url: database } = clickhouseMigrationDatabase();
    logger.info(`Apply ClickHouse migrations to ${location}`);

    await migrate([
      "-path=../migrations/clickhouse",
      `-database=${database}`,
      "up",
    ]);
    logger.info("✅ Done");
    process.exit();
  });

  commands.command("add <name>").action(async (name: string) => {
    logger.info("Add Clickhouse migration");

    await migrate([
      "create",
      "-ext=sql",
      "-dir=../migrations/clickhouse",
      "-seq",
      name,
    ]);
    logger.info("✅ Done");
    process.exit();
  });
}

{
  const commands = migrations.command("mongo");

  commands.command("apply").action(async () => {
    logger.info(
      `Apply Mongo migrations to ${redactCredentials(`${MONGO_URL}/${MONGO_DB}`)}`
    );

    await migrate([
      "-path=../migrations/mongo",
      `-database=${MONGO_URL}/${MONGO_DB}`,
      "up",
    ]);
    logger.info("✅ Done");
    process.exit();
  });

  commands.command("add <name>").action(async (name: string) => {
    logger.info("Add Mongo migration");

    await migrate([
      "create",
      "-ext=json",
      "-dir=../migrations/mongo",
      "-seq",
      name,
    ]);
    logger.info("✅ Done");
    process.exit();
  });
}

cli.addCommand(migrations);
