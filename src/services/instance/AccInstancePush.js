// npm
import fs from "node:fs";
import path from "node:path";
import chalk from "chalk";
// sdk
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
import DomUtilAcc from "../../helpers/DomUtilAcc.js";
import AccInstancePushLog from "../../helpers/AccInstancePushLog.js";
import {
  buildWatchTargets,
  findMatchingTargets,
  getDecomposedSchemas,
  toPosixPath,
} from "../../helpers/watchTargets.js";
import { writeFileWithDirs } from "../../helpers/writeFileWithDirs.js";
import { formatKeyValues, getWriteKey } from "../../helpers/writeKey.js";
import { codes, wrapSdkError } from "../../helpers/AccErrors.js";
const {
  INSTANCE_PUSH_FILE_NOT_IN_SCOPE,
  INSTANCE_PUSH_META_FILE_MISSING,
  INSTANCE_PUSH_SCHEMA_NOT_FOUND,
  INSTANCE_PUSH_CONFLICT,
  INSTANCE_PUSH_FAILED,
} = codes;

/**
 * Pushes a decomposed file to the instance, wrapped in CDATA.
 * The payload is also written to the `dist` folder, so the SOAP call can be audited.
 *
 * @class AccInstancePush
 */
class AccInstancePush {
  /**
   * Folder of the built payloads, relative to the project path
   * @type {string}
   */
  static DIST_DIRNAME = "dist";

  /** @type {string} creates the missing entities, as the client console does on save */
  static DEFAULT_OPERATION = "insertOrUpdate";

  /** @type {object} spinner of the file being pushed */
  spinner;

  /** @type {string} */
  spinnerFilename;

  /** @type {string} */
  spinnerMetadata;

  /** @type {string | undefined} reconciliation keys of the pushed entity, undefined until resolved */
  spinnerKeys;

  /**
   * @param {AioLogger} logger - Diagnostics logger
   * @param {Client} client - Authenticated ACC client
   * @param {AccConfig} accConfig - Schemas and their `decompose` config (acc.config.json)
   * @param {object} cliOptions - Command-line options: `path` (project folder), `operation` (xtk:session#Write operation), `force` (skip the md5 check)
   * @param {Function} createSpinner - Spinner factory
   */
  constructor(logger, client, accConfig, cliOptions, createSpinner) {
    this.logger = logger;
    this.client = client;
    this.accConfig = accConfig;
    this.projectPath = cliOptions.path || process.cwd();
    this.operation = cliOptions.operation || AccInstancePush.DEFAULT_OPERATION;
    this.force = !!cliOptions.force;
    this.createSpinner = createSpinner;
  }

  /**
   * One target per `decompose` entry. Patterns are relative to `projectPath`
   * and use "/" separators.
   * @type {Array<{pattern: string, schemaConfig: object, xpath: string}>}
   */
  get watchTargets() {
    return buildWatchTargets(getDecomposedSchemas(this.accConfig.schemas));
  }

  /**
   * Finds the target (schema config and xpath) of a changed file.
   *
   * @param {string} filePath - Changed file, relative to the watch path
   * @returns {{pattern: string, schemaConfig: object, xpath: string}|null} The matching target, or null
   */
  _findSchemaForFile(filePath) {
    const matches = findMatchingTargets(this.watchTargets, filePath);

    if (matches.length === 0) {
      return null;
    }
    if (matches.length > 1) {
      // Two entries claiming one file is a config problem: report it
      this.logger.warn(
        `${toPosixPath(filePath)} matches ${matches.length} decompose patterns, using ${matches[0].schemaConfig.schemaId}`,
      );
    }
    return matches[0];
  }

  /**
   * Handles an added or changed file: rebuilds the entity and pushes it.
   * Failures are reported, not thrown, so that the watcher keeps running.
   *
   * @param {string} filePath - Changed file, relative to the project path
   * @returns {Promise<boolean>} true when pushed, false when skipped or failed
   */
  async push(filePath) {
    this.spinnerFilename = path.basename(filePath);
    this.spinnerKeys = undefined; // resolved later, from the schema of this file

    this.spinner = this.createSpinner(
      this._getSpinnerPrefix(0) + `content changed`,
    ).start();

    let match, absolutePath;

    try {
      // path.resolve leaves an already absolute path untouched
      absolutePath = path.resolve(this.projectPath, filePath);

      this.logger.verbose(`File changed: ${absolutePath}`);

      match = this._findSchemaForFile(filePath);
      if (!match) {
        throw new INSTANCE_PUSH_FILE_NOT_IN_SCOPE();
      }
    } catch (err) {
      this.logger.error(err);
      this.spinner.fail(
        this._getSpinnerPrefix(0) +
          `not part of any decomposed schema, skipping.`,
      );
      return false;
    }

    const { schemaConfig, xpath } = match;
    let currentContent, metadataDocument;

    try {
      currentContent = fs.readFileSync(absolutePath, "utf8");

      metadataDocument = await this._getMetadataDocument(
        schemaConfig,
        absolutePath,
        xpath,
      );
    } catch (err) {
      this.logger.error(err);
      this.spinner.fail(
        this._getSpinnerPrefix(1) + `Exception: ${err.message}`,
      );
      return false;
    }

    try {
      const pushed = await this._pushEntityToServer(
        xpath,
        currentContent,
        metadataDocument,
        schemaConfig,
        absolutePath,
      );
      if (!pushed) {
        this.spinner.warn(this._getSpinnerPrefix(2) + `not pushed`);
        return false;
      }

      this.spinner.succeed(
        this._getSpinnerPrefix(2) +
          `Write successful to ${chalk.cyan(schemaConfig.schemaId)}`,
      );
      this.logger.verbose(
        `✅ ${chalk.green(path.basename(absolutePath))} pushed to ${chalk.cyan(schemaConfig.schemaId)}`,
      );
      return true;
    } catch (err) {
      this.spinner.fail(
        this._getSpinnerPrefix(2) + `Exception: ${err.message}`,
      );
      this.logger.error(
        `❌ Failed to push ${path.basename(absolutePath)}: ${err.message}`,
      );
      return false;
    }
  }

  /**
   * Builds the spinner prefix: Watch, then Metadata (stage 1), then Push (stage 2).
   *
   * @param {number} stage - 0 (watch), 1 (metadata) or 2 (push)
   * @returns {string} Text placed before the step message
   */
  _getSpinnerPrefix(stage) {
    const keys = this.spinnerKeys ? `(${chalk.blue(this.spinnerKeys)})` : "";
    const stages = [
      `Push(${chalk.green(this.spinnerFilename)})`,
      `Metadata(xpath: ${chalk.yellow(this.spinnerMetadata)})`,
      `Push${keys}`,
    ];
    return `${stages.slice(0, stage + 1).join(">")}: `;
  }

  /**
   * Loads and parses the meta XML file of a decomposed file.
   *
   * @param {object} schemaConfig - Schema entry of acc.config.json
   * @param {string} filePath - Changed decomposed file
   * @param {string} xpath - xpath key of the decompose config
   * @returns {Promise<Document>} The meta document
   * @throws {Error} If the meta file is missing, unreadable or has no root element
   */
  async _getMetadataDocument(schemaConfig, filePath, xpath) {
    this.spinnerMetadata = xpath;

    this.spinner.text =
      this._getSpinnerPrefix(1) +
      `Building ${chalk.cyan(schemaConfig.schemaId)} from ${chalk.cyan(path.basename(filePath))}`;

    const metaFilePath = this._getMetaFilePath(filePath);

    if (!fs.existsSync(metaFilePath)) {
      throw new INSTANCE_PUSH_META_FILE_MISSING({
        messageValues: [metaFilePath],
      });
    }

    const metaXmlContent = fs.readFileSync(metaFilePath, "utf8"); // @throws
    return DomUtil.parse(metaXmlContent); // @throws on a document without root element
  }

  /**
   * Builds the meta file path of a decomposed file: same folder and base name,
   * with the `.meta.xml` extension.
   *
   * @param {string} decomposedFilePath - Decomposed file, e.g. cus/myScript.js
   * @returns {string} Meta file, e.g. cus/myScript.meta.xml
   */
  _getMetaFilePath(decomposedFilePath) {
    // Assumes the meta file has the base name of the decomposed file, whatever the template
    const { dir, name } = path.parse(decomposedFilePath);
    return path.join(dir, `${name}.meta.xml`);
  }

  /**
   * Writes the rebuilt entity to the instance with xtk:session#Write.
   *
   * @param {string} xpath - xpath key of the decompose config
   * @param {string} currentContent - Content of the changed file
   * @param {Document} metadataDocument - Meta document of the entity
   * @param {object} schemaConfig - Schema entry of acc.config.json
   * @param {string} filePath - Absolute path of the changed file, mirrored in dist and logged for auditing
   * @returns {Promise<boolean>} true when pushed, false when skipped (XML element)
   * @throws {INSTANCE_PUSH_CONFLICT} If the entity was changed on the instance since the last pull
   * @throws {INSTANCE_PUSH_FAILED} If the write fails
   */
  async _pushEntityToServer(
    xpath,
    currentContent,
    metadataDocument,
    schemaConfig,
    filePath,
  ) {
    const { schemaId } = schemaConfig;
    const pushLog = new AccInstancePushLog(schemaConfig);
    pushLog.filePath = filePath;
    pushLog.xpath = xpath;

    try {
      const rootElement = metadataDocument.documentElement;

      const schema = await this.client.application.getSchema(schemaId);
      if (!schema) {
        throw new INSTANCE_PUSH_SCHEMA_NOT_FOUND({
          messageValues: [schemaId],
        });
      }

      // The reconciliation key comes from the schema
      const { key, keyValues } = getWriteKey(schema, rootElement);
      pushLog.keyValues = keyValues;
      this.spinnerKeys = formatKeyValues(keyValues);

      this.logger.verbose(
        `AccInstancePushLog for ${schemaId} on ${key.isInternal ? "internal" : "external"} key "${key.name}"`,
      );

      // Only push text values: a CDATA section would overwrite the children of an element
      if (await this._isElementOnly(schema, xpath)) {
        this.logger.warn(
          `${schemaId} "${xpath}" is an XML element: pushing it is not supported yet, the file was not pushed.`,
        );
        return false;
      }

      const metaMd5 = rootElement.getAttribute("md5");
      if (metaMd5) {
        this.spinner.text = this._getSpinnerPrefix(2) + `Reading the instance`;
        const serverEntity = await this._readEntity(
          schemaId,
          keyValues,
          "@md5",
        );
        pushLog.metaMd5 = metaMd5;
        pushLog.serverMd5 = serverEntity?.getAttribute("md5");
        if (serverEntity) {
          this._checkConflict(metaMd5, pushLog.serverMd5);
        }
      }
      const serverLabel = await this._readLabel(schema, keyValues);

      this.spinner.text = this._getSpinnerPrefix(2) + `Writing to the instance`;

      const { payloadDocument, distPath } = this.build(
        filePath,
        xpath,
        currentContent,
        schema,
        keyValues,
        serverLabel,
      );

      pushLog.operation = this.operation;
      pushLog.payloadXml = payloadDocument;
      pushLog.distPath = distPath;

      await this.adapterWrite(payloadDocument);
      if (metaMd5) {
        await this._refreshMetaMd5(
          schemaId,
          keyValues,
          metadataDocument,
          filePath,
        );
      }
      return true;
    } catch (err) {
      this.logger.verbose(`  Push failed: ${err.message || String(err)}`);
      pushLog.error = err;

      // adapterWrite already wraps SDK errors: wrapping again would nest the message
      if (err.sdk === "acc") {
        throw err;
      }
      throw wrapSdkError(err, INSTANCE_PUSH_FAILED, { schemaId });
      /* c8 ignore next -- V8 counts a block after a catch that always throws, no code runs there */
    } finally {
      pushLog.endTime = new Date();
      this.logger.debug(pushLog.toLog());
    }
  }

  /**
   * Stops the push of an entity changed on the instance, unless `--force` is set.
   * The server does not check the md5 itself on write.
   *
   * @param {string} metaMd5 - md5 of the meta file
   * @param {string} serverMd5 - md5 on the instance
   * @throws {INSTANCE_PUSH_CONFLICT} If they differ, without `--force`
   */
  _checkConflict(metaMd5, serverMd5) {
    if (metaMd5 === serverMd5) {
      return;
    }
    const conflict = new INSTANCE_PUSH_CONFLICT({
      messageValues: [this.spinnerKeys, metaMd5, serverMd5 || "none"],
    });
    if (!this.force) {
      throw conflict;
    }
    this.logger.warn(`Overwriting with --force: ${conflict.message}`);
  }

  /**
   * Saves the md5 computed by the server in the meta file, so that the next push is not a conflict.
   * A failure is only a warning: the entity is already written.
   *
   * @param {string} schemaId - Queried schema, e.g. xtk:javascript
   * @param {Array<{xpath: string, attributeName: string, value: string}>} keyValues - Reconciliation key values
   * @param {Document} metadataDocument - Meta document of the entity
   * @param {string} filePath - Absolute path of the pushed file
   */
  async _refreshMetaMd5(schemaId, keyValues, metadataDocument, filePath) {
    try {
      const entity = await this._readEntity(schemaId, keyValues, "@md5");
      const md5 = entity?.getAttribute("md5");
      // Absent after an operation such as "delete"
      if (!md5) {
        return;
      }
      metadataDocument.documentElement.setAttribute("md5", md5);
      fs.writeFileSync(
        this._getMetaFilePath(filePath),
        DomUtil.toXMLString(metadataDocument),
      );
    } catch (err) {
      this.logger.warn(
        `${this.spinnerKeys} was pushed, but the md5 of its meta file was not updated: the next push may report a conflict. ${err.message}`,
      );
    }
  }

  /**
   * Reads the label of an entity on the instance, to send it back with the write:
   * without it, insertOrUpdate resets the label to the name of the entity.
   *
   * @param {XtkSchema} schema - Schema of the entity, from the SDK
   * @param {Array<{xpath: string, attributeName: string, value: string}>} keyValues - Reconciliation key values
   * @returns {Promise<string | null | undefined>} The label, empty when the entity is absent or its schema has no label
   */
  async _readLabel(schema, keyValues) {
    if (!(await schema.root.findNode("@label"))) {
      return null;
    }
    const entity = await this._readEntity(schema.id, keyValues, "@label");
    return entity?.getAttribute("label");
  }

  /**
   * Reads one attribute of an entity on the instance. The query fails if the schema does not have it.
   * One per query: the server leaves @label out when @md5 is selected with it.
   *
   * @param {string} schemaId - Queried schema, e.g. xtk:javascript
   * @param {Array<{xpath: string, attributeName: string, value: string}>} keyValues - Reconciliation key values
   * @param {string} attributeXpath - "@md5" or "@label"
   * @returns {Promise<Element | null>} The entity, or null when it is absent
   */
  async _readEntity(schemaId, keyValues, attributeXpath) {
    const queryDef = {
      schema: schemaId,
      operation: "select",
      select: { node: [{ expr: attributeXpath }] },
      where: {
        condition: keyValues.map(({ xpath, value }) => ({
          expr: `${accSdk.expandXPath(xpath)} = ${accSdk.escapeXtk(value)}`,
        })),
      },
    };
    const collection = await this.adapterQuery(
      DomUtil.fromJSON("queryDef", queryDef, "SimpleJson"),
    );
    return DomUtil.getFirstChildElement(collection);
  }

  /**
   * Builds the xtk:session#Write payload of a decomposed file: the content as
   * CDATA at the xpath, with the reconciliation key, then writes it to `dist`.
   *
   * @param {string} filePath - Absolute path of the decomposed file
   * @param {string} xpath - xpath key of the decompose config
   * @param {string} content - Content of the decomposed file
   * @param {XtkSchema} schema - Schema of the entity, from the SDK
   * @param {Array<{xpath: string, attributeName: string, value: string}>} keyValues - Reconciliation key values
   * @param {string | null} [label] - Label on the instance, left to the server when the entity is created
   * @returns {{payloadDocument: Document, distPath: string}} The payload and the file it was written to, e.g. <project>/dist/cus/myScript.js.xml
   */
  build(filePath, xpath, content, schema, keyValues, label) {
    // Add .xml suffix to log the SOAP payload in XML format
    const distPath = path.join(
      this.projectPath,
      AccInstancePush.DIST_DIRNAME,
      `${path.relative(this.projectPath, filePath)}.xml`,
    );
    // wrap in CDATA and schema root
    const payloadDocument = DomUtilAcc.buildXmlFromPath(
      xpath,
      content,
      schema.name,
    );
    // add write fields
    const payload = payloadDocument.documentElement;
    payload.setAttribute("xtkschema", schema.id);
    payload.setAttribute("_operation", this.operation);
    payload.setAttribute(
      "_key",
      keyValues.map(({ xpath: keyXpath }) => keyXpath).join(","),
    );
    for (const { attributeName, value } of keyValues) {
      payload.setAttribute(attributeName, value);
    }
    if (label) {
      payload.setAttribute("label", label);
    }

    // save the payload before the SOAP call, for troubleshooting
    writeFileWithDirs(distPath, DomUtil.toXMLString(payloadDocument));
    this.logger.verbose(`Payload written to ${distPath}`);

    return { payloadDocument, distPath };
  }

  /**
   * Tells whether the xpath is an element that can hold child elements, rather
   * than a text value (memo, html, CDATA).
   *
   * @param {XtkSchema} schema - Schema of the entity, from the SDK
   * @param {string} xpath - xpath key of the decompose config
   * @returns {Promise<boolean>} true for an element-only node
   * @see https://opensource.adobe.com/acc-js-sdk/application.html
   */
  async _isElementOnly(schema, xpath) {
    const node = await schema.root.findNode(xpath);
    return !!node?.isElementOnly;
  }

  /**
   * Wraps xtk:queryDef#ExecuteQuery, to mock it in tests and wrap SDK errors.
   *
   * @param {Document} queryDefXml - Built with DomUtil.fromJSON
   * @returns {Promise<Element>} The result collection, one child per entity
   * @throws {CampaignException}
   */
  async adapterQuery(queryDefXml) {
    try {
      return await this.client.NLWS.xml.xtkQueryDef
        .create(queryDefXml)
        .executeQuery();
    } catch (err) {
      throw wrapSdkError(err, INSTANCE_PUSH_FAILED);
    }
  }

  /**
   * Wraps xtk:session#Write, to mock it in tests and wrap SDK errors.
   *
   * @param {Element} element - The entity element to write
   * @returns {Promise<Element>} The result of the write
   * @throws {CampaignException}
   */
  async adapterWrite(element) {
    try {
      return await this.client.NLWS.xml.xtkSession.write(element);
    } catch (err) {
      // Reporting is left to the caller, which owns the spinner
      throw wrapSdkError(err, INSTANCE_PUSH_FAILED);
    }
  }
}

export default AccInstancePush;
