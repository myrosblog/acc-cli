// sdk
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;

/**
 * Log data for a single entity pushed by AccInstancePush._pushEntityToServer,
 * for troubleshooting and auditing.
 * 1 instance per push attempt (no batching, unlike AccInstancePullLog).
 * @class AccInstancePushLog
 */
class AccInstancePushLog {
  /** @type {Date} */
  startTime;

  /** @type {Date} */
  endTime;

  /** @type {string} absolute path of the file that triggered the push */
  filePath;

  /** @type {string} decompose xpath whose content was pushed, relative to the entity root */
  xpath;

  /** @type {Array<{xpath: string, attributeName: string, value: string}>} reconciliation key written to the payload */
  keyValues;

  /** @type {string} xtk:session#Write operation, e.g. "update" */
  operation;

  /** @type {Document} rebuilt entity document sent to the server */
  payloadXml;

  /** @type {string} file the payload was written to, under the dist folder */
  distPath;

  /** @type {Error} */
  error;

  constructor(schemaConfig) {
    this.startTime = new Date();
    this.schemaConfig = schemaConfig;
  }

  /**
   * Build a readable summary of this push log for auditing/debugging.
   * The jsdom payloadXml document is not serializable in a readable way
   * (jsdom internals), so it is stringified here instead of being logged raw.
   * @returns {object} readable summary, safe to pass to logger.debug()
   */
  toLog() {
    return {
      schemaId: this.schemaConfig.schemaId,
      filePath: this.filePath,
      xpath: this.xpath,
      operation: this.operation,
      keyValues: this.keyValues,
      startTime: this.startTime.toISOString(),
      endTime: this.endTime ? this.endTime.toISOString() : undefined,
      durationMs: this.endTime ? this.endTime - this.startTime : undefined,
      payloadXml: this.payloadXml
        ? DomUtil.toXMLString(this.payloadXml)
        : undefined,
      distPath: this.distPath,
      error: this.error ? this.error.message || String(this.error) : undefined,
    };
  }
}

export default AccInstancePushLog;
