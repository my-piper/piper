import cli, { Command } from "app/cli";
import { exec } from "child_process";
import { MONGO_DB, MONGO_URL } from "consts/core";
import "utils/env";
import { createLogger } from "utils/logger";
import { clickhouseMigrationDatabase } from "packages/migrations/clickhouse-database";
import { promisify } from "util";
const run = promisify(exec);

const logger = createLogger("migration");

async function runInShell(cmd: string[]) {
  try {
    const { stdout, stderr } = await run(cmd.join(" "));
    const err = stderr?.trim();
    if (err) {
      logger.info(err);
    }

    const out = stdout?.trim();
    if (out) {
      logger.info(out);
    }
  } catch (error: any) {
    // the error's message and `cmd` carry the command line, which can hold
    // database credentials: log only what the command printed
    logger.error(
      { code: error.code, signal: error.signal },
      error.stderr?.trim() || "Command failed"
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

    await runInShell([
      "migrate",
      "-path=../migrations/clickhouse",
      `-database="${database}"`,
      "up",
    ]);
    logger.info("✅ Done");
    process.exit();
  });

  commands.command("add <name>").action(async (name: string) => {
    logger.info("Add Clickhouse migration");

    await runInShell([
      "migrate",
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
    logger.info(`Apply Mongo migrations to ${MONGO_URL}/${MONGO_DB}`);

    await runInShell([
      "migrate",
      "-path=../migrations/mongo",
      `-database=${MONGO_URL}/${MONGO_DB}`,
      "up",
    ]);
    logger.info("✅ Done");
    process.exit();
  });

  commands.command("add <name>").action(async (name: string) => {
    logger.info("Add Mongo migration");

    await runInShell([
      "migrate",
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
