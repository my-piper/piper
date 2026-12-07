import cli, { Command } from "app/cli";
import { createLogger } from "utils/logger";
import { backfillLaunchStatuses } from "packages/launches/backfill-statuses";

const logger = createLogger("launches");

const commands = new Command("launches");

// Launches that ended before #766 keep no status, so the lists filtered by
// status miss them. Run once after upgrading; it copies what ClickHouse still
// holds (90 days of launch_runs).
commands
  .command("backfill-statuses")
  .description(
    "Copy each stored Launch's recorded status from ClickHouse launch_runs onto it (Mongo)"
  )
  .option("--dry-run", "only count what would change")
  .action(async ({ dryRun }: { dryRun?: boolean }) => {
    const { filled, left } = await backfillLaunchStatuses({ dryRun: !!dryRun });
    logger.info(
      `${dryRun ? "Would fill" : "Filled"} the status of ${filled} launches; ${left} have no recorded run`
    );
    logger.info("✅ Done");
    process.exit();
  });

cli.addCommand(commands);
