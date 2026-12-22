// npm
import fs from "fs-extra";
import path from "node:path";
import chalk from "chalk";
// sdk
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
import { Client } from "@adobe/acc-js-sdk/src/client.js";
import { EntityAccessor } from "@adobe/acc-js-sdk/src/entityAccessor.js";
import { codes, wrapSdkError } from "../../helpers/AccErrors.js";
const {
  INSTANCE_PULL_SDK_CREATEQUERY_FAILED,
  INSTANCE_PULL_SDK_SELECTALL_FAILED,
  INSTANCE_PULL_SDK_EXECUTEQUERY_FAILED,
} = codes;
// acc
import DomUtilAcc from "../../helpers/DomUtilAcc.js";
import AccInstancePullLog from "../../helpers/AccInstancePullLog.js";
import {
  computeFilename,
  getTemplateAttributes,
} from "../../helpers/filenameTemplate.js";

/**
 * Pulls the records of the schemas listed in acc.config.json (`acc instance
 * pull`, and `acc instance check` with isPreview). Each schema is read in
 * batches through xtk:queryDef (create, selectAll, executeQuery), and every
 * record goes through parse().
 *
 * @class AccInstancePull
 */
class AccInstancePull {
  /**
   * Records per batch (queryDef lineCount) when the config sets none
   * @type {number}
   */
  CONFIG_DEFAULT_LINECOUNT = 20;

  /**
   * One log per downloaded batch
   * @type {Array<AccInstancePullLog>}
   */
  pullLogs = [];

  /**
   * @param {AioLogger} logger - Diagnostics logger
   * @param {Client} client - Authenticated ACC client
   * @param {AccConfig} accConfig - Schemas and download options (acc.config.json)
   * @param {object} cliOptions - Command-line options: `path` (download folder) and `metadata` (comma-separated schema ids)
   * @param {Function} createSpinner - Spinner factory
   */
  constructor(logger, client, accConfig, cliOptions, createSpinner) {
    this.logger = logger;
    this.client = client;
    this.accConfig = accConfig;
    this.downloadPath = cliOptions.path;
    this.metadata = cliOptions.metadata;
    this.createSpinner = createSpinner;
  }

  /**
   * Merges the queryDef of the schema config over the base queryDef.
   *
   * @param {object} schemaConfig - Schema entry of acc.config.json
   * @param {object} baseQueryDef - Defaults (schema, operation, paging) that the config overrides
   * @returns {object} The merged queryDef
   */
  _getQueryDefForSchema(schemaConfig, baseQueryDef) {
    return { ...baseQueryDef, ...schemaConfig.queryDef };
  }

  /**
   * Pulls every schema of the config, or only those listed in --metadata.
   *
   * @param {boolean} isPreview - When true, parse the records without writing files
   */
  async pull(isPreview) {
    this.logger.info(
      `✨ ${isPreview ? "Previewing" : "Pulling"} data to ${this.downloadPath}`,
    );
    this.pullLogs = [];
    const metadata = this.metadata?.split(",").map((id) => id.trim());

    for (const [index, schemaConfig] of this.accConfig.schemas.entries()) {
      const { schemaId } = schemaConfig;
      if (this.metadata && !metadata.includes(schemaId)) {
        this.logger.verbose(`Skipping ${schemaId}`);
        continue;
      }
      // queryDef warnings (ajv validation), shown above the schema
      for (const warning of this.accConfig.queryDefWarnings?.[index] ?? []) {
        this.logger.warn(warning);
      }
      await this._pullSchema(schemaConfig, isPreview);
    }
  }

  /**
   * Pulls one schema in batches of lineCount records, then reports the errors
   * and the overwritten files.
   *
   * @param {object} schemaConfig - Schema entry of acc.config.json
   * @param {boolean} isPreview - When true, parse the records without writing files
   */
  async _pullSchema(schemaConfig, isPreview) {
    const { schemaId, filename, queryDef } = schemaConfig;
    const label = `${filename}: ${chalk.bgCyan(schemaId)}`;
    const lineCount = queryDef?.lineCount || this.CONFIG_DEFAULT_LINECOUNT;
    const errors = [];
    // to report duplicates
    const writtenPaths = new Set();
    const overwrittenPaths = [];
    let recordCount = 0;
    let batchLength;

    const spinner = this.createSpinner(label).start();
    // startLine is 0-based, like the Adobe Campaign console
    let startLine = 0;
    do {
      spinner.text = `${label} parsed ${recordCount}. Downloading next ${lineCount}`;
      this.logger.verbose(
        `  Querying instance for records from ${startLine} to ${startLine + lineCount - 1}...`,
      );
      const pullLog = new AccInstancePullLog(schemaConfig);
      const elements = await this.downloadAndParse(
        schemaConfig,
        startLine,
        lineCount,
        isPreview,
        pullLog,
      );
      pullLog.endTime = new Date();
      batchLength = elements.length;
      // When the total is a multiple of lineCount, the last batch is empty, as
      // in the console. Keep it out of the logs and stop.
      if (batchLength === 0 && pullLog.errors.length === 0) {
        break;
      }
      this.pullLogs.push(pullLog);
      errors.push(...pullLog.errors);
      startLine += lineCount;
      recordCount += batchLength;
      for (const parsedPath of pullLog.parsedPaths) {
        if (writtenPaths.has(parsedPath)) {
          overwrittenPaths.push(parsedPath);
        }
        writtenPaths.add(parsedPath);
      }
      this.logger.debug(
        `AccInstancePullLog for ${schemaId} batch starting at line ${pullLog.queryDef.startLine}:`,
      );
      this.logger.debug(pullLog.toLog());
    } while (batchLength >= lineCount);

    const errorMsg = errors.length > 0 ? `(⚠️ ${errors.length} errors)` : "";
    if (overwrittenPaths.length > 0) {
      spinner.warn(
        `${label} ${recordCount} parsed, ${writtenPaths.size} files (⚠️ ${overwrittenPaths.length} overwritten) ${errorMsg}`,
      );
      this.logger.warn(
        `⚠️ ${schemaId}: ${overwrittenPaths.length} records were saved to a file already existing in this pull. The pagination order is not stable or the filename template is not unique. Add a unique queryDef.orderBy.node[].expr next to where. Open the logs for details. Run "acc instance template" for examples.`,
      );
      this.logger.verbose(`⚠️ Listing overwritten files for ${schemaId}:`);
      this.logger.verbose(overwrittenPaths.join("\n"));
    } else {
      spinner.succeed(`${label} ${recordCount} parsed ${errorMsg}`);
    }
    if (errors.length > 0) {
      this.logger.verbose(`⚠️ Listing errors for ${schemaId}:`);
      this.logger.verbose(errors.join("\n"));
    }
  }

  /**
   * Downloads one batch of a schema and writes its records as XML files.
   *
   * @param {object} schemaConfig - Schema entry of acc.config.json
   * @param {number} startLine - First line of the batch (0-based)
   * @param {number} lineCount - Batch size
   * @param {boolean} isPreview - When true, parse the records without writing files
   * @param {object} pullLog - Log of the batch, filled in here
   * @returns {Promise<Array<Element>>} The records of the batch
   */
  async downloadAndParse(
    schemaConfig,
    startLine,
    lineCount,
    isPreview,
    pullLog,
  ) {
    let elements;
    try {
      pullLog.queryDef = this._getQueryDefForSchema(schemaConfig, {
        schema: schemaConfig.schemaId,
        operation: "select",
        select: { node: [] },
        startLine,
        lineCount,
      });
      pullLog.queryDefXml = DomUtil.fromJSON(
        "queryDef",
        pullLog.queryDef,
        "SimpleJson",
      );
      const collection = await this.adapterCreateAndExecuteQuery(
        pullLog.queryDefXml,
      ); // Element, <srcSchema-collection>
      elements = EntityAccessor.getChildElements(collection); // an Array, to use for...of rather than getNextSiblingElement
    } catch (err) {
      pullLog.errors.push(err);
      return [];
    }
    this.logger.verbose(
      `Downloaded XML Response with ${elements.length} children`,
    );
    for (const element of elements) {
      pullLog.elements.push(element);
      try {
        const parsedPath = this.parse(element, schemaConfig, isPreview);
        pullLog.parsedPaths.push(parsedPath);
        pullLog.parsedFilenames.push(path.basename(parsedPath));
      } catch (err) {
        pullLog.errors.push(err);
      }
    }
    if (pullLog.parsedFilenames.length > 0) {
      this.logger.verbose(
        pullLog.parsedFilenames.map((name) => chalk.underline(name)).join(", "),
      );
    }

    return elements;
  }

  /**
   * Wraps the SDK queryDef calls (create, selectAll, executeQuery), to mock them
   * in tests, keep the XML format in one place and wrap SDK errors.
   *
   * @param {Document} queryDefXml - Built with DomUtil.fromJSON
   * @returns {Promise<Element>} The result collection
   * @throws {CampaignException}
   */
  async adapterCreateAndExecuteQuery(queryDefXml) {
    let query;
    try {
      query = this.client.NLWS.xml.xtkQueryDef.create(queryDefXml);
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_PULL_SDK_CREATEQUERY_FAILED);
    }
    try {
      await query.selectAll(false); // @see https://opensource.adobe.com/acc-js-sdk/xtkQueryDef.html
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_PULL_SDK_SELECTALL_FAILED);
    }
    try {
      return await query.executeQuery(); // Element <srcSchema></srcSchema><srcSchema></srcSchema>...
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_PULL_SDK_EXECUTEQUERY_FAILED);
    }
  }

  /**
   * Writes one record to disk, as raw XML or decomposed per `decompose`, after
   * blanking the `excludeXPaths`.
   *
   * @param {Element} childElement - The record
   * @param {object} schemaConfig - Schema entry (filename, decompose, excludeXPaths)
   * @param {boolean} isPreview - When true, compute the filename but write nothing
   * @returns {string} The path of the record, relative to the download path
   */
  parse(childElement, schemaConfig, isPreview) {
    const { filename, decompose, excludeXPaths } = schemaConfig;
    const attributes = getTemplateAttributes(filename); // [ '@name', '@namespace' ]
    const computedFilename = computeFilename(
      filename,
      attributes,
      childElement,
    );
    const write = (relativePath, content) => {
      if (!isPreview) {
        fs.outputFileSync(path.join(this.downloadPath, relativePath), content);
      }
    };

    for (const xpath of excludeXPaths ?? []) {
      const { node, attributeName } = DomUtilAcc.resolveXPathTarget(
        childElement,
        xpath,
      );
      if (node && attributeName === null) {
        node.textContent = "";
      } else if (node?.hasAttribute(attributeName)) {
        node.setAttribute(attributeName, "");
      }
    }

    // each decompose xpath goes to its own file, the record file keeps the rest
    for (const [xpath, template] of Object.entries(decompose ?? {})) {
      try {
        const decomposedFilename = computeFilename(
          template,
          attributes,
          childElement,
        );
        const lastNode = DomUtilAcc.findLastElement(childElement, xpath);
        if (!lastNode) {
          continue; // optional xpath: skip when absent
        }
        write(decomposedFilename, DomUtilAcc.getDecomposedContent(lastNode));
        // the record file keeps an empty placeholder
        lastNode.textContent = "";
      } catch (err) {
        this.logger.verbose(`(⚠️ warning:parse ${err.message})`);
      }
    }
    write(computedFilename, DomUtil.toXMLString(childElement));

    return computedFilename;
  }
}

export default AccInstancePull;
