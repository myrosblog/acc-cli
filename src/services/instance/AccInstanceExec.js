// npm
import path from "node:path";
// sdk
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
// acc
import AccInstanceService from "./AccInstanceService.js";
import { codes, wrapSdkError } from "../../helpers/AccErrors.js";
const { INSTANCE_EXEC_FILE_NOT_FOUND, INSTANCE_EXEC_SDK_EVALUATE_FAILED } =
  codes;

/**
 * Runs server-side JavaScript on an instance (`acc instance exec`).
 *
 * @class AccInstanceExec
 */
class AccInstanceExec extends AccInstanceService {
  /**
   * Runs a script with xtk:builder#EvaluateJavaScript. The script returns no
   * value: its output goes through logInfo() or the `context`, echoed back as XML.
   *
   * @param {object} cliOptions - Command-line options
   * @param {string} [cliOptions.file] - JavaScript file to run
   * @param {string} [cliOptions.script] - Inline JavaScript to run
   * @param {string} [cliOptions.name] - Script name, defaults to the file name
   * @returns {Promise<string>} The execution context, as XML
   * @throws {INSTANCE_EXEC_FILE_NOT_FOUND|INSTANCE_EXEC_SDK_EVALUATE_FAILED}
   */
  async exec(cliOptions) {
    const { file } = cliOptions;
    const script = this.readSource(
      file,
      cliOptions.script,
      INSTANCE_EXEC_FILE_NOT_FOUND,
    );
    const name = cliOptions.name || (file ? path.basename(file) : "acc-cli");

    // EvaluateJavaScript takes a `context` XML param (in/out)
    const contextXml = DomUtil.fromJSON("context", {}, "SimpleJson");
    const resultContext = await this.executeWithSpinner(name, () =>
      this.adapterEvaluateJavaScript(name, script, contextXml),
    );

    const resultXml = DomUtil.toXMLString(resultContext);
    this.logger.verbose(resultXml);
    return resultXml;
  }

  /**
   * Wraps xtk:builder#EvaluateJavaScript, to mock it in tests and wrap SDK errors.
   *
   * @param {string} name - Logical script name, sent as the `name` param
   * @param {string} script - JavaScript source to evaluate on the server
   * @param {Document} contextXml - Execution context (in/out)
   * @returns {Promise<Element>} The output `context` element
   * @throws {CampaignException}
   */
  async adapterEvaluateJavaScript(name, script, contextXml) {
    try {
      // `.xml` passes and returns the context as DOM, not re-cast from SimpleJson
      return await this.client.NLWS.xml.xtkBuilder.evaluateJavaScript(
        name,
        script,
        contextXml,
      );
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_EXEC_SDK_EVALUATE_FAILED);
    }
  }
}

export default AccInstanceExec;
