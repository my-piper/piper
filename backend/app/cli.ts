import { Command } from "commander";

const commander = new Command();
commander.version("1.0.0").description("Piper CLI");

export { Argument, Command } from "commander";

export default commander;
