import cli, { Command } from "app/cli";
import { createLogger } from "utils/logger";
import { resignFailures } from "packages/launches/resign-failures";

const logger = createLogger("launches");

const commands = new Command("launches");

// Error Signatures changed what they replace (#1046: URLs are cut to their
// host and path): run once after upgrading so the stored failures group as
// new ones do. Running it again changes nothing.
commands
  .command("resign-failures")
  .description("Sign the stored Launch failures again (Error Groups)")
  .option("--dry-run", "only count what would change")
  .action(async ({ dryRun }: { dryRun?: boolean }) => {
    const { checked, changed } = await resignFailures({ dryRun: !!dryRun });
    logger.info(
      `${dryRun ? "Would re-sign" : "Re-signed"} the failures of ${changed} of ${checked} Launches`
    );
    logger.info("✅ Done");
    process.exit();
  });

cli.addCommand(commands);
