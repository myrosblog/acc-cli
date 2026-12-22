// npm
import fs from "fs-extra";
import chalk from "chalk";
// acc
import { withSpinner } from "../../helpers/withSpinner.js";

/**
 * Base of the services running a single operation on an instance (exec,
 * queryDef, soap, info).
 *
 * @class AccInstanceService
 */
class AccInstanceService {
  /**
   * @param {AioLogger} logger - Diagnostics logger
   * @param {Client} client - Authenticated ACC client
   * @param {Function} createSpinner - Spinner factory, injected for unit tests
   */
  constructor(logger, client, createSpinner) {
    this.logger = logger;
    this.client = client;
    this.createSpinner = createSpinner;
  }

  /**
   * Returns the content of the file when one is given, the inline text otherwise.
   *
   * @param {string} [file] - File to read
   * @param {string} [inline] - Text given on the command line
   * @param {Function} FileNotFoundError - Error class thrown when the file is missing
   * @returns {string} The text to send to the instance
   */
  readSource(file, inline, FileNotFoundError) {
    if (!file) {
      return inline;
    }
    if (!fs.existsSync(file)) {
      throw new FileNotFoundError({ messageValues: [file] });
    }
    return fs.readFileSync(file, "utf8");
  }

  /**
   * Runs a task under an "Executing <name> on the server" spinner.
   *
   * @param {string} name - Name shown to the user
   * @param {Function} task - async function to run
   * @returns {Promise<*>} whatever the task resolves to
   */
  executeWithSpinner(name, task) {
    const highlightedName = chalk.bgCyan(name);
    return withSpinner(
      this.createSpinner,
      {
        text: `Executing ${highlightedName} on the server`,
        succeed: `${highlightedName} executed`,
        fail: `${highlightedName} failed`,
      },
      task,
    );
  }
}

export default AccInstanceService;
