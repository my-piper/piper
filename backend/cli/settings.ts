import cli, { Command } from "app/cli";
import { createLogger } from "core-kit/packages/logger";
import { setPasswordAuth } from "packages/settings/update-auth-settings";

const logger = createLogger("settings");

const commands = new Command("settings");

const SWITCH = ["on", "off"];

// Break-glass: an admin locked out of the app turns password sign-in back on.
commands
  .command("auth")
  .description("change the auth settings without the admin page")
  .requiredOption("--password <on|off>", "password sign-in")
  .action(async ({ password }: { password: string }) => {
    if (!SWITCH.includes(password)) {
      logger.error("--password takes on or off");
      process.exit(1);
    }
    try {
      await setPasswordAuth(password === "on", "cli");
    } catch (err) {
      logger.error((err as Error).message);
      process.exit(1);
    }
    logger.info(`✅ Password sign-in is ${password}`);
    process.exit();
  });

cli.addCommand(commands);
