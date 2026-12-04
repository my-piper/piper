import cli, { Argument, Command } from "app/cli";
import { createLogger } from "utils/logger";
import { UserRole } from "models/user";
import { add } from "packages/users/add-user";

const logger = createLogger("users");

const commands = new Command("users");

commands
  .command("add")
  .description("Adds a user with a new opaque ID")
  .argument("<email>")
  .argument("<password>")
  .addArgument(new Argument("<role>").choices(Object.values(UserRole)))
  .argument("[name]")
  .action(
    async (email: string, password: string, role: UserRole, name?: string) => {
      console.log(`Add user ${email}`);
      const { _id } = await add({ email, password, name, roles: [role] });
      logger.info(`✅ Done: ${_id}`);
      process.exit();
    }
  );

cli.addCommand(commands);
