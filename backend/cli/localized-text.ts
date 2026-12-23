import cli, { Command } from "app/cli";
import { createLogger } from "utils/logger";
import { migrateLocalizedText } from "packages/localized-text";

const logger = createLogger("localized-text");

const commands = new Command("localized-text");

// Run once before upgrading to a version without the Localized Text parser
// (#958), and again until a run finds nothing.
commands
  .command("migrate")
  .description(
    "Rewrite stored Localized Text (en=…;ru=…) to plain English in Mongo and Redis (launch history keeps its text)"
  )
  .option("--apply", "write the changes; without it, only report them")
  .option("--verbose", "print every text that changes")
  .action(
    async ({ apply, verbose }: { apply?: boolean; verbose?: boolean }) => {
      const counts = new Map<string, number>();
      let skipped = 0;

      await migrateLocalizedText(!!apply, {
        changed: (store, id, changes) => {
          counts.set(store, (counts.get(store) ?? 0) + 1);
          logger.info(`${store} ${id}: ${changes.length} texts`);
          for (const { path, from, to, english } of changes) {
            const change = `${store} ${id} ${path}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`;
            if (!english) {
              logger.warn(`No English: ${change}`);
            } else if (verbose) {
              logger.info(change);
            }
          }
        },
        renamed: (id, wanted, title) =>
          logger.warn(
            `projects ${id}: "${wanted}" is taken or too short, named "${title}"`
          ),
        colorDropped: (tag, english) =>
          logger.warn(
            `tagColors "${tag}": its colour is dropped, "${english}" has one`
          ),
        skipped: (store, id) => {
          skipped++;
          logger.warn(`${store} ${id} changed meanwhile and was skipped`);
        },
      });

      const summary = [...counts].map(([store, n]) => `${store} ${n}`);
      logger.info(
        `${apply ? "Converted" : "Would convert"}: ${summary.join(", ") || "nothing"}`
      );
      if (skipped > 0) {
        logger.warn(`${skipped} documents were skipped: run the command again`);
      }
      logger.info(apply ? "✅ Done" : "Dry run: pass --apply to write");
      process.exit();
    }
  );

cli.addCommand(commands);
