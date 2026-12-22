import { Flags } from "@oclif/core";
import BaseCommand from "../../BaseCommand.js";

export default class AuthLogin extends BaseCommand {
  static description =
    "Read credentials and login to an Adobe Campaign instance. Use it to troubleshoot `acc auth init` issues.\n" +
    "\n" +
    "This command is automatically called by `acc instance pull`.";

  static examples = [
    {
      command: "<%= config.bin %> auth login --alias local",
      description:
        "Read credentials for the json key 'local', and login. Usually for a local Adobe Campaign VM.",
    },
    {
      command: "<%= config.bin %> auth login --alias prod",
      description:
        "Read credentials for the json key 'prod', and login. Usually for a production Adobe Campaign instance.",
    },
  ];

  static flags = {
    alias: Flags.string({
      required: true,
      char: "a",
      description: "Local alias for this instance, e.g. prod, staging, local",
    }),
  };

  async run() {
    const { flags } = await this.parse(AuthLogin);
    await this.auth.login(flags, this.readSdkOptions());
  }

  /**
   * Reads the `acc-js-sdk` options of ./acc.config.json, so they apply to the login itself.
   * A missing config file is not created.
   * @returns {object} the `acc-js-sdk` options from the config file, or {} if no config file exists
   */
  readSdkOptions() {
    const config = this.makeConfig();
    if (!config.fileExists(config.defaultConfigPath)) {
      return {};
    }
    config.init(config.defaultConfigPath);
    return config.accJsSdkOptions;
  }
}
