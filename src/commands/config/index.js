import BaseCommand from "../../BaseCommand.js";

/**
 * Overrides `aio config`: shows the help instead of the JSON, which may hold instance information.
 * Its topic is hidden (package.json `oclif.topics`): the aio plugin declares the same one,
 * and its description would win over ours in the root help.
 */
export default class Config extends BaseCommand {
  static description =
    "Manage your authentication file (run `acc auth` for its path), not the project acc.config.json.";

  async run() {
    await this.showTopicHelp("config");
  }
}
