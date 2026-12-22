import { AioCoreSDKErrorWrapper } from "@adobe/aio-lib-core-errors";
const { ErrorWrapper, createUpdater } = AioCoreSDKErrorWrapper;

const codes = {};
const messages = new Map();

/**
 * Create an Updater for the Error wrapper
 */
const Updater = createUpdater(codes, messages);

/**
 * Custom error
 */
const E = ErrorWrapper(
  // The class name for your SDK Error. Your Error objects will be these objects
  "AccError",
  // The name of your SDK. This will be a property in your Error objects
  "acc",
  // the object returned from the CreateUpdater call above
  Updater,
  // the base class that your Error class is extending. AioCoreSDKError is the default
  /* , AioCoreSDKError */
);

/**
 * Reads the CampaignException fields of an SDK error.
 * @param {Error} [error] the original SDK error, any of its fields may be missing
 * @returns {object} the fields found, undefined for the missing ones
 */
function sdkDetailsOf(error) {
  return {
    statusCode: error?.statusCode,
    faultCode: error?.faultCode,
    errorCode: error?.errorCode,
    faultString: error?.faultString,
    // `detail` holds the actionable part (e.g. "WDB-200011 ... record does
    // not exist" + the SQL); faultString is often just a generic wrapper.
    detail: error?.detail,
    method: error?.methodCall?.methodName,
    urn: error?.methodCall?.urn,
  };
}

/**
 * Wraps an SDK error with additional context.
 * @param {Error} error the original SDK error
 * @param {Function} ErrorClass the custom error class to wrap the SDK error with
 * @param {object} context additional info to include in the wrapped error
 * @returns {ErrorClass} the wrapped error
 */
function wrapSdkError(error, ErrorClass, context = {}) {
  // aio's ErrorWrapper drops `cause` and never prints `sdkDetails`:
  // the server fault goes into the message via messageValues.
  const reason = error?.faultString || error?.errorCode || error?.message;
  // faultString is often generic, `detail` names the cause (e.g. a missing schema)
  const detail =
    error?.detail && !reason?.includes(error.detail) ? error.detail : "";
  const messageValue = [reason, detail].filter(Boolean).join(" ");
  return new ErrorClass({
    messageValues: messageValue ? [messageValue] : [],
    sdkDetails: { ...context, ...sdkDetailsOf(error) },
    cause: error,
  });
}

/**
 * Troubleshooting documentation for a SOAP call that already went out.
 * @type {string}
 * @see soapLogObserver
 */
const TRACED = "Review HTTP requests/responses (SOAP) saved in logs. Cause:";

// AUTH
E("AUTH_CONSTR_SDK_MISSING", "SDK required to initialize AccAuth.");
// auth init
E(
  "AUTH_INIT_EXISTING_ALIAS",
  "Init failed: Instance with alias already exists. Troubleshoot with 'acc auth list' to see all configured instances.",
);
E(
  "AUTH_INIT_INVALID_METHOD",
  "Init failed: unsupported auth method. Expected 'ImsBrowser', 'ImsServerToServer', 'ImsBearerToken' or 'UserPassword'.",
);
E(
  "AUTH_INIT_JSON_FILE_NOT_FOUND",
  "Init failed: OAuth Server-to-Server JSON file not found: %s",
);
E(
  "AUTH_INIT_JSON_FILE_INVALID",
  "Init failed: OAuth Server-to-Server JSON file is not valid JSON (%s). Cause: %s",
);
E(
  "AUTH_INIT_JSON_FILE_SHAPE",
  "Init failed: %s is missing the key(s) %s. Download the credential as JSON from the Adobe Developer Console (Credentials > OAuth Server-to-Server > Download JSON).",
);
E(
  "AUTH_INIT_JSON_FILE_METHOD_CONFLICT",
  "Init failed: --json-file holds OAuth Server-to-Server credentials and cannot be combined with --method %s. Drop --method, or use --method ImsServerToServer.",
);
// auth login
E(
  "AUTH_LOGIN_ALIAS_MISSING",
  "Login failed: Instance with alias not found. Troubleshoot with 'acc auth list' to see all configured instances.",
);
E(
  "AUTH_LOGIN_ALIAS_EMPTY",
  "Login failed: Instance with alias found but empty. Troubleshoot with 'acc auth list' to see all configured instances.",
);
E(
  "AUTH_LOGIN_ALIAS_INVALID",
  "Login failed: Instance with alias found invalid. Troubleshoot with 'acc auth list' to see all configured instances.",
);
E(
  "AUTH_LOGIN_SDK_CONNECTIONPARAMETERS_FAILED",
  "Login failed: SDK.ConnectionParameters error. Nothing was sent to the instance yet. Cause:",
);
E(
  "AUTH_LOGIN_SDK_INIT_FAILED",
  "Login failed: SDK.init error. Nothing was sent to the instance yet. Cause:",
);
E(
  "AUTH_LOGIN_SDK_LOGON_FAILED",
  `Login failed: SDK.logon error, the instance refused the connection. ${TRACED}`,
);
E(
  "AUTH_LOGIN_SDK_SERVERINFO_FAILED",
  `Login failed: Getting server info error, after the logon succeeded. ${TRACED}`,
);
E(
  "AUTH_LOGIN_SDK_SERVERINFO_EMPTY",
  `Login failed: Getting empty server info, after the logon succeeded. ${TRACED}`,
);
E(
  "AUTH_LOGIN_TOKEN_MISSING",
  "Login failed: IMS bearer token missing for this instance. Re-run 'acc auth init' or update 'acc.auth.instances' with a valid token.",
);
E(
  "AUTH_LOGIN_IMS_CREDENTIALS_MISSING",
  "Login failed: incomplete IMS Server-to-Server credentials for this instance. Re-run 'acc auth init' with --json-file <path to the Developer Console JSON>.",
);
E(
  "AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED",
  "Login failed: could not generate an IMS access token (OAuth Server-to-Server). Check the CLIENT_ID/CLIENT_SECRETS/ORG_ID/SCOPES stored in 'acc.auth.instances', or re-run 'acc auth init' with a freshly downloaded --json-file. Cause:",
);
E(
  "AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE",
  "Login failed: the Adobe ID sign-in opens the browser and needs an interactive terminal. For CI/CD, use 'acc auth init --method ImsServerToServer'.",
);
E(
  "AUTH_LOGIN_IMS_SIGNIN_FAILED",
  "Login failed: the sign-in with Adobe ID in the browser did not complete. Cause:",
);
E(
  "AUTH_LOGIN_INVALID_METHOD",
  "Login failed: unknown authMethod. Expected 'ImsBrowser', 'ImsServerToServer', 'ImsBearerToken' or 'UserPassword'.",
);
// auth decode
E(
  "AUTH_DECODE_INVALID",
  "Decode failed: not a valid JWT (expected 3 dot-separated base64url segments). Cause: %s",
);

// CACHE
E("CACHE_CONSTR_DIR_MISSING", "dir is required for new AccCache().");

// CONFIG
E(
  "CONFIG_CONSTR_DEFAULT_PATH_MISSING",
  "defaultConfigPath is required for new AccConfig().",
);
E(
  "CONFIG_INIT_CONFIG_PATH_MISSING",
  "configPath is required for AccConfig.init().",
);
E("CONFIG_PARSE_ERROR", "Unable to parse the config file: %s");
E("CONFIG_VALIDATE_ERRORS", "Invalid config: %s");

// INSTANCE
E(
  "INSTANCE_PULL_SDK_XMLFROMJSON_FAILED",
  "Pull failed: unable to convert the JSON queryDef to XML. Review the queryDef in the pull logs with AIO_LOG_LEVEL=debug.",
);
E(
  "INSTANCE_PULL_SDK_CREATEQUERY_FAILED",
  "Pull failed: unable to create SDK query. Review the queryDef in the pull logs with AIO_LOG_LEVEL=debug.",
);
E(
  "INSTANCE_PULL_SDK_SELECTALL_FAILED",
  `Pull failed: unable to select all fields with SDK query. ${TRACED}`,
);
E(
  "INSTANCE_PULL_SDK_EXECUTEQUERY_FAILED",
  `Pull failed: unable to execute SDK query. ${TRACED}`,
);
// INSTANCE watch
E(
  "INSTANCE_WATCH_NO_DECOMPOSED_SCHEMAS",
  "No schemas with 'decompose' configuration found in acc.config.json. Only decomposed files can be watched.",
);
E(
  "INSTANCE_WATCH_ALREADY_RUNNING",
  "Watch is already running. Stop the current watch before starting a new one.",
);
// INSTANCE push
E("INSTANCE_PUSH_FILE_NOT_FOUND", "Push failed: file not found: %s");
E(
  "INSTANCE_PUSH_FILE_NOT_IN_SCOPE",
  "File not part of any decomposed schema. Only files defined in 'decompose' can be pushed.",
);
E(
  "INSTANCE_PUSH_META_FILE_MISSING",
  "Meta XML file not found for entity. Cannot rebuild without the meta file: %s",
);
E(
  "INSTANCE_PUSH_SCHEMA_NOT_FOUND",
  "Schema %s not found on the instance. Check the schemaId in acc.config.json.",
);
E(
  "INSTANCE_PUSH_NO_WRITE_KEY",
  "Cannot update %s: the meta file has no value for the key %s.",
);
E("INSTANCE_PUSH_FAILED", "Failed to push the entity to the server. Cause: %s");
E("INSTANCE_EXEC_FILE_NOT_FOUND", "Exec failed: script file not found: %s");
E(
  "INSTANCE_EXEC_SDK_EVALUATE_FAILED",
  `Exec failed: server-side EvaluateJavaScript error. ${TRACED}`,
);
E(
  "INSTANCE_ALIAS_UNRESOLVED",
  'No instance alias provided. List them with "acc auth list" then pass --alias <name> or set "alias" in acc.config.json.',
);
E(
  "INSTANCE_INFO_SDK_TESTCNX_FAILED",
  `Instance info failed: xtk:session#TestCnx error. ${TRACED}`,
);
E(
  "INSTANCE_INFO_SDK_SERVERTIME_FAILED",
  `Instance info failed: xtk:session#GetServerTime error. ${TRACED}`,
);
E(
  "INSTANCE_INFO_SDK_CNXINFO_FAILED",
  `Instance info failed: xtk:session#GetCnxInfo error. ${TRACED}`,
);
E(
  "INSTANCE_INFO_SDK_DUMPSTATE_FAILED",
  `Instance info failed: nl:monitoring#DumpCurrentInstanceState error. ${TRACED}`,
);
E(
  "INSTANCE_QUERYDEF_FILE_NOT_FOUND",
  "queryDef failed: queryDef file not found: %s",
);
E(
  "INSTANCE_QUERYDEF_SDK_CREATE_FAILED",
  `queryDef failed: unable to create the SDK query (xtk:queryDef#create). ${TRACED}`,
);
E(
  "INSTANCE_QUERYDEF_SDK_EXECUTE_FAILED",
  `queryDef failed: server-side xtk:queryDef#ExecuteQuery error. ${TRACED}`,
);
E("INSTANCE_SOAP_BAD_ARGS", "soap failed: --args is not valid JSON: %s");
E(
  "INSTANCE_SOAP_ARGS_NOT_ARRAY",
  "soap failed: --args must be a JSON array, e.g. '[1234, \"<params/>\"]'.",
);
E(
  "INSTANCE_SOAP_SDK_CALL_FAILED",
  `soap failed: could not complete the SOAP call. Check --args (parameter count and types, pass XML parameters with --json so they serialize correctly); note that non-static methods (operating on a loaded entity) are not supported. ${TRACED}`,
);

// MONITOR
E(
  "MONITOR_HOST_UNRESOLVED",
  "No target instance. Pass --host <url> or --alias <name>.",
);
E(
  "MONITOR_ALIAS_UNKNOWN",
  "Unknown alias. Use 'acc auth list' to see configured instances.",
);
E(
  "MONITOR_TEST_FAILED",
  "Health check failed: could not reach /r/test. Note: this endpoint targets the Apache front server, not Tomcat (:8080).",
);

export { codes, messages, wrapSdkError };
