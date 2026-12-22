import { Args, Flags } from "@oclif/core";
import fs from "node:fs";
import path from "node:path";
import InstanceCommand from "../../InstanceCommand.js";
import AccInstancePush from "../../services/instance/AccInstancePush.js";
import { codes } from "../../helpers/AccErrors.js";
const { INSTANCE_PUSH_FILE_NOT_FOUND } = codes;

/**
 * Pushes one decomposed file to an Adobe Campaign instance
 *
 * @class InstancePush
 * @augments InstanceCommand
 */
export default class InstancePush extends InstanceCommand {
  static description =
    "Push one decomposed file to an Adobe Campaign instance (via SOAP xtk:session#Write). Only files with 'decompose' configuration in acc.config.json can be pushed. The payload sent is saved in the dist folder.";

  static examples = [
    {
      command:
        '<%= config.bin %> instance push "Administration/Configuration/JavaScript codes/cus/myScript.js"',
      description:
        "Push a JavaScript code to the instance of the alias in acc.config.json.",
    },
    {
      command:
        '<%= config.bin %> instance push "Campaign Management/Deliveries/DM42.html" --alias staging',
      description:
        "Push the HTML source of a delivery to the staging instance.",
    },
    {
      command:
        '<%= config.bin %> instance push "Administration/Configuration/JavaScript codes/cus/myScript.js" --operation update',
      description:
        "Push a JavaScript code only if it already exists on the instance.",
    },
    {
      command:
        '<%= config.bin %> instance push "Administration/Configuration/JavaScript codes/cus/myScript.js" --force',
      description:
        "Push a JavaScript code even if it was changed on the instance since the last pull.",
    },
  ];

  static flags = {
    // Not checked: the server owns the list, so a new operation works without an update of acc
    operation: Flags.string({
      description:
        "Value of the _operation attribute sent to xtk:session#Write, e.g. insertOrUpdate, insert, update. Not checked by acc.",
      default: AccInstancePush.DEFAULT_OPERATION,
    }),
    force: Flags.boolean({
      description:
        "Overwrite an entity changed on the instance since the last pull. Without it, the push stops when the md5 of the meta file differs from the instance. Entities without md5 (e.g. deliveries) are never checked.",
      default: false,
    }),
  };

  static args = {
    file: Args.string({
      description:
        "Decomposed file to push, relative to the current directory, e.g. a .js, .html or .sql file",
      required: true,
    }),
  };

  async run() {
    const { args, flags } = await this.parse(InstancePush);

    // A typo in the path is rejected before the login round trip
    const absolutePath = path.resolve(args.file);
    if (!fs.existsSync(absolutePath)) {
      throw new INSTANCE_PUSH_FILE_NOT_FOUND({ messageValues: [args.file] });
    }

    const { client, config, flags: resolvedFlags } = await this.connect(flags);
    const accInstancePush = new AccInstancePush(
      this.logger,
      client,
      config,
      resolvedFlags,
      this.createSpinner,
    );

    // The decompose patterns are relative to the project path
    const filePath = path.relative(accInstancePush.projectPath, absolutePath);
    const pushed = await accInstancePush.push(filePath);
    if (!pushed) {
      // The reason is already reported by the service
      this.exit(1);
    }

    this.log(filePath);
    return { file: filePath };
  }
}
