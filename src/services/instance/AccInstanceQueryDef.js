// sdk
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
// acc
import AccInstanceService from "./AccInstanceService.js";
import { codes, wrapSdkError } from "../../helpers/AccErrors.js";
const {
  INSTANCE_QUERYDEF_FILE_NOT_FOUND,
  INSTANCE_QUERYDEF_SDK_CREATE_FAILED,
  INSTANCE_QUERYDEF_SDK_EXECUTE_FAILED,
} = codes;

/**
 * Runs a read-only queryDef on an instance (`acc instance queryDef`).
 *
 * @class AccInstanceQueryDef
 */
class AccInstanceQueryDef extends AccInstanceService {
  /**
   * Runs a full queryDef with xtk:queryDef#ExecuteQuery, as pull() does. It is
   * read-only: ExecuteQuery is a const method, select and count only read, and
   * ACLs apply. Unlike exec(), it needs no scripting right.
   *
   * @param {object} cliOptions - Command-line options
   * @param {string} [cliOptions.query] - Inline queryDef, XML or JSON (with `json`)
   * @param {string} [cliOptions.file] - File holding the queryDef, instead of `query`
   * @param {boolean} [cliOptions.json] - Use and return SimpleJson instead of XML
   * @returns {Promise<string | object>} The result collection, as XML or SimpleJson
   * @throws {INSTANCE_QUERYDEF_FILE_NOT_FOUND|INSTANCE_QUERYDEF_SDK_CREATE_FAILED|INSTANCE_QUERYDEF_SDK_EXECUTE_FAILED}
   */
  async queryDef({ query, file, json }) {
    const queryDef = this.readSource(
      file,
      query,
      INSTANCE_QUERYDEF_FILE_NOT_FOUND,
    );
    const result = await this.executeWithSpinner("queryDef", () =>
      this.adapterExecuteQueryDef(queryDef, json),
    );

    this.logger.verbose(result);
    return json ? result : DomUtil.toXMLString(result);
  }

  /**
   * Wraps xtk:queryDef#create and #ExecuteQuery, to mock them in tests and wrap
   * SDK errors. Unlike pull, it does not call selectAll: the queryDef carries
   * its own `select`. `.xml` returns the result collection as a DOM Element.
   *
   * @param {string} queryDef - The queryDef, as XML or as JSON
   * @param {boolean} jsonEnabled - Use the SimpleJson representation
   * @returns {Promise<Element>} The result collection, one child per row
   * @throws {CampaignException}
   */
  async adapterExecuteQueryDef(queryDef, jsonEnabled) {
    const { NLWS } = this.client;
    let query;
    try {
      query = jsonEnabled
        ? NLWS.json.xtkQueryDef.create(JSON.parse(queryDef))
        : NLWS.xml.xtkQueryDef.create(DomUtil.parse(queryDef));
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_QUERYDEF_SDK_CREATE_FAILED);
    }
    try {
      return await query.executeQuery();
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_QUERYDEF_SDK_EXECUTE_FAILED);
    }
  }
}

export default AccInstanceQueryDef;
