import cli, { Command } from "app/cli";
import env from "core-kit/env";
import { createLogger } from "core-kit/packages/logger";
import { seedAuthSettings } from "packages/settings/seed-auth-settings";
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

// One-time migration from the variables that configured auth before ADR 0014;
// remove together with them once every installation has run it.
commands
  .command("seed-from-env")
  .description(
    "write the auth settings from OIDC_* and ALLOW_SIGNUP once, if none are stored"
  )
  .action(async () => {
    const result = await seedAuthSettings({
      OIDC_AUTH: env["OIDC_AUTH"],
      OIDC_ISSUER: env["OIDC_ISSUER"],
      OIDC_CLIENT_ID: env["OIDC_CLIENT_ID"],
      OIDC_CLIENT_SECRET: env["OIDC_CLIENT_SECRET"],
      OIDC_LABEL: env["OIDC_LABEL"],
      ALLOW_SIGNUP: env["ALLOW_SIGNUP"],
    });
    logger.info(`✅ Auth settings: ${result}`);
    process.exit();
  });

cli.addCommand(commands);
