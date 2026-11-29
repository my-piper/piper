import cli, { Command } from "app/cli";
import { createLogger } from "core-kit/packages/logger";
import { backfillOwners } from "packages/deploy";

const logger = createLogger("deploys");

const commands = new Command("deploys");

// Deploys frozen before #393 lack their Project's owner, so launches from them
// and their Child Launches carried none. Run once after upgrading; running it
// again only finds the Deploys whose Project is gone.
commands
  .command("backfill-owners")
  .description(
    "Copy the source Project's owner onto Deploys frozen without one (Mongo and Redis)"
  )
  .option("--dry-run", "only list what would change")
  .action(async ({ dryRun }: { dryRun?: boolean }) => {
    const { filled, skipped } = await backfillOwners({ dryRun: !!dryRun });
    for (const deploy of skipped) {
      logger.warn(`Deploy ${deploy} skipped: its Project no longer exists`);
    }
    logger.info(
      `${dryRun ? "Would fill" : "Filled"} the owner of ${filled.length} Deploys: ${filled.join(", ") || "-"}`
    );
    logger.info("✅ Done");
    process.exit();
  });

cli.addCommand(commands);
