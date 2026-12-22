/**
 * Characters logged per SOAP body: a multi-MB payload would evict the history of acc.log.
 * @type {number}
 */
export const SOAP_LOG_MAX = 1000;

/**
 * Caps a string to SOAP_LOG_MAX, appending a marker with the dropped length so
 * the trace flags both that it was cut and the actual payload size.
 * @param {string} str the string to truncate
 * @param {number} [max] the maximum length (default SOAP_LOG_MAX)
 * @returns {string} the truncated string, or the original if it was already within the limit
 */
export function truncate(str, max = SOAP_LOG_MAX) {
  if (str === null || str === undefined) {
    return str;
  }
  const s = String(str);
  if (s.length <= max) {
    return s;
  }
  return `${s.slice(0, max)}…[+${s.length - max} chars]`;
}

/**
 * Builds an SDK observer that logs the SOAP calls. The SDK already redacts the secrets
 * (Util.trim): only the length is capped here.
 *
 * @param {AioLogger} logger the logger to forward SOAP traces to
 * @returns {{onSOAPCall: Function, onSOAPCallSuccess: Function, onSOAPCallFailure: Function}} serialized observer for the acc-js-sdk
 */
export default function soapLogObserver(logger) {
  return {
    onSOAPCall: (call, safeData) =>
      logger.verbose(
        `SOAP-Request⏫ ${call.urn}#${call.methodName} ${truncate(safeData)}`,
      ),
    onSOAPCallSuccess: (call, safeResponse) =>
      logger.verbose(
        `SOAP-Response⤵️ ${call.urn}#${call.methodName} ${truncate(safeResponse)}`,
      ),
    onSOAPCallFailure: (call, ex) =>
      logger.warn(`SOAP-Error❌ ${call.urn}#${call.methodName} ${ex}`),
  };
}
