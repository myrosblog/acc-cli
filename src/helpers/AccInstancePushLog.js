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
  startTime = new Date();

  /** @type {Date} */
  endTime;

  /** @type {string} absolute path of the file that triggered the push */
  filePath;

  /** @type {string} decompose xpath whose content was pushed, relative to the entity root */
  xpath;

  /** @type {Array<{xpath: string, attributeName: string, value: string}>} reconciliation key written to the payload */
  keyValues;

  /** @type {string} xtk:session#Write operation, e.g. "insertOrUpdate" */
  operation;

  /** @type {string} md5 of the meta file, i.e. of the last pull or push */
  metaMd5;

  /** @type {string} md5 on the instance before the write, undefined when the entity is absent */
  serverMd5;

  /** @type {Document} rebuilt entity document sent to the server */
  payloadXml;

  /** @type {string} file the payload was written to, under the dist folder */
  distPath;

  /** @type {Error} */
  error;

  constructor(schemaConfig) {
    this.schemaConfig = schemaConfig;
  }

  /**
   * Builds a readable summary of the log. The payloadXml document cannot be printed as is
   * (jsdom internals), so it is converted to a string.
   * @returns {object} readable summary, safe to pass to logger.debug()
   */
  toLog() {
    return {
      schemaId: this.schemaConfig.schemaId,
      filePath: this.filePath,
      xpath: this.xpath,
      operation: this.operation,
      keyValues: this.keyValues,
      metaMd5: this.metaMd5,
      serverMd5: this.serverMd5,
      startTime: this.startTime.toISOString(),
      endTime: this.endTime?.toISOString(),
      durationMs: this.endTime && this.endTime - this.startTime,
      payloadXml: this.payloadXml && DomUtil.toXMLString(this.payloadXml),
      distPath: this.distPath,
      error: this.error && (this.error.message || String(this.error)),
    };
  }
}

export default AccInstancePushLog;
