import { Flags } from "@oclif/core";
import InstanceCommand from "../../InstanceCommand.js";
import AccInstanceWatch from "../../services/instance/AccInstanceWatch.js";
import AccInstancePush from "../../services/instance/AccInstancePush.js";
import InstancePush from "./push.js";

/**
 * Command to watch decomposed files and push changes to Adobe Campaign instance.
 * Only files described by the "decompose" key in acc.config.json are watched.
 * When a file is edited, its content is wrapped in CDATA and pushed to the server.
 *
 * @class InstanceWatch
 * @augments InstanceCommand
 */
export default class InstanceWatch extends InstanceCommand {
  static description =
    "Watch decomposed files and push changes to Adobe Campaign instance. Only files with 'decompose' configuration in acc.config.json are watched.";

  static examples = [
    {
      command: "<%= config.bin %> instance watch --alias staging",
      description:
        "Watch decomposed files and push changes to the staging instance",
    },
    {
      command: "<%= config.bin %> instance watch --alias staging --path ./src",
      description:
        "Watch decomposed files in ./src directory and push changes to the staging instance",
    },
    {
      command: "<%= config.bin %> instance watch --alias local --debounce 500",
      description: "Watch decomposed files with a 500ms debounce delay",
    },
    {
      command:
        "<%= config.bin %> instance watch --alias local --operation update",
      description:
        "Watch decomposed files, without creating the entities missing on the instance.",
    },
  ];

  static flags = {
    debounce: Flags.integer({
      description:
        "Debounce time in milliseconds to wait after file changes before pushing (default: 300)",
      default: 300,
    }),
    operation: InstancePush.flags.operation,
    force: InstancePush.flags.force,
  };

  /**
   * AccInstanceWatch instance
   * @type {AccInstanceWatch | null}
   */
  watcher = null;

  async run() {
    const { flags } = await this.parse(InstanceWatch);

    // Get authenticated client
    const { client, config } = await this.connect(flags);

    // The watcher hands each changed file to the push service
    const accInstancePush = new AccInstancePush(
      this.logger,
      client,
      config,
      flags,
      this.createSpinner,
    );
    this.watcher = new AccInstanceWatch(
      this.logger,
      config,
      flags,
      accInstancePush,
    );

    // Set up graceful shutdown
    const shutdown = async () => {
      if (this.watcher) {
        await this.watcher.stopWatching();
        this.watcher = null;
      }
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    process.on("SIGHUP", shutdown);

    // Start watching
    try {
      await this.watcher.startWatching(flags.debounce);
    } catch (err) {
      this.logger.error(err.message);
      process.exit(1);
    }
  }
}
