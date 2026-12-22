// sdk
import accSdk from "@adobe/acc-js-sdk";
const { ConnectionParameters } = accSdk;
// acc
import { codes, wrapSdkError } from "../../helpers/AccErrors.js";
import { EXAMPLE_INSTANCE } from "../../helpers/helpText.js";
const {
  AUTH_CONSTR_SDK_MISSING,
  AUTH_INIT_EXISTING_ALIAS,
  AUTH_LOGIN_ALIAS_MISSING,
  AUTH_LOGIN_ALIAS_EMPTY,
  AUTH_LOGIN_ALIAS_INVALID,
  AUTH_LOGIN_SDK_CONNECTIONPARAMETERS_FAILED,
  AUTH_LOGIN_SDK_INIT_FAILED,
  AUTH_LOGIN_SDK_LOGON_FAILED,
  AUTH_LOGIN_SDK_SERVERINFO_FAILED,
  AUTH_LOGIN_SDK_SERVERINFO_EMPTY,
  AUTH_LOGIN_TOKEN_MISSING,
  AUTH_LOGIN_IMS_CREDENTIALS_MISSING,
  AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED,
  AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE,
  AUTH_LOGIN_IMS_SIGNIN_FAILED,
  AUTH_LOGIN_INVALID_METHOD,
  AUTH_INIT_INVALID_METHOD,
  AUTH_INIT_JSON_FILE_METHOD_CONFLICT,
} = codes;
import SdkAdapter from "../../adapters/SdkAdapter.js";
import AioConfigAdapter from "../../adapters/AioConfigAdapter.js";
import PromptAdapter from "../../adapters/PromptAdapter.js";
import ImsAuthAdapter from "../../adapters/ImsAuthAdapter.js";
import BrowserAdapter, { signInUrl } from "../../adapters/BrowserAdapter.js";
import soapLogObserver from "../../helpers/soapLogObserver.js";
import { decodeJwt, summarizeExpiry } from "../../helpers/jwt.js";
import { createNoopSpinner, withSpinner } from "../../helpers/withSpinner.js";
import { loadS2SJsonFile } from "../../helpers/s2sCredentials.js";
import {
  AUTH_CURRENT_ALIAS_KEY,
  AUTH_IMS_TOKENS_KEY,
  AUTH_INSTANCES_KEY,
  AUTH_METHODS,
  logCredentialsFile,
} from "../../helpers/authConstants.js";

/**
 * Manages the authentication: stores the instances, logs in and returns the SDK client.
 * Methods: Adobe ID in the browser, IMS OAuth Server-to-Server, IMS access token, operator.
 *
 * @class AccAuth
 * @see Credentials in node_modules/@adobe/acc-js-sdk/src/client.js
 */
class AccAuth {
  /** @type {ConnectionParameters} */
  connectionParameters;

  /**
   * Creates a new AccAuth instance.
   *
   * @param {AioLogger} logger - Logger instance for logging messages
   * @param {object} sdk - Raw ACC JS SDK instance
   * @param {AioConfigAdapter} config - Adobe I/O Core Config API instance
   * @param {PromptAdapter} [prompt] - Interactive prompt adapter (injectable for tests)
   * @param {Function} [makeCache] - AccCache for SDK storage
   * @param {ImsAuthAdapter} [imsAuth] - IMS S2S token generator (injectable for tests)
   * @param {Function} [createSpinner] - factory (text) => ora spinner, marking
   *   each login stage. Defaults to a no-op for callers rendering no progress.
   * @param {BrowserAdapter} [browser] - sign-in with Adobe ID in the browser (injectable for tests)
   * @throws {AUTH_CONSTR_SDK_MISSING} Throws if SDK or auth parameters are missing
   * @example
   * const auth = new AccAuth(sdk, auth);
   */
  constructor(
    logger,
    sdk,
    config,
    prompt,
    makeCache,
    imsAuth,
    createSpinner,
    browser,
  ) {
    if (!sdk) {
      throw new AUTH_CONSTR_SDK_MISSING();
    }
    this.config = new AioConfigAdapter(config);
    this.config.reload();
    this.logger = logger;
    this.sdk = new SdkAdapter(sdk);
    this.prompt = prompt || new PromptAdapter();
    this.makeCache = makeCache;
    this.imsAuth = imsAuth || new ImsAuthAdapter();
    this.createSpinner = createSpinner || createNoopSpinner;
    this.browser = browser || new BrowserAdapter();
    logCredentialsFile(this.logger, this.config.global()?.file);
    this.instances = this.config.get(AUTH_INSTANCES_KEY) || {};
    this.instanceIds = Object.keys(this.instances);
  }

  /**
   * Alias of the last `auth init`, used to seed a new acc.config.json.
   * An alias that no longer exists is ignored: it could not log in.
   *
   * @returns {string | undefined} the alias, or undefined when none is usable
   */
  get currentAlias() {
    const alias = this.config.get(AUTH_CURRENT_ALIAS_KEY);
    // hasOwn: "toString" in {} is true, and must not count as an alias
    return typeof alias === "string" && Object.hasOwn(this.instances, alias)
      ? alias
      : undefined;
  }

  /**
   * Lists the configured instances for `acc auth list`.
   * Secrets are never included: only the host, the operator and the auth method.
   *
   * @returns {Array<{alias: string, host: string, user: string, method: string}>} one entry per instance, sorted by alias
   */
  list() {
    return this.instanceIds.sort().map((alias) => {
      const record = this.instances[alias] || {};
      // null rather than undefined: JSON.stringify would drop the key from the --json output
      return {
        alias,
        host: record.host ?? null,
        user: record.user ?? null,
        method: this._methodOf(record),
      };
    });
  }

  /**
   * Derives the auth method of a stored instance. Instances stored before IMS support
   * have a password but no authMethod: they are UserPassword, as in login().
   * @param {object} record - a stored instance record
   * @returns {string} One of {@link AUTH_METHODS} values, or "Unknown"
   */
  _methodOf(record) {
    if (record.authMethod) {
      return record.authMethod;
    }
    return record.password ? AUTH_METHODS.USER_PASSWORD : "Unknown";
  }

  /**
   * Initializes a new ACC instance with the provided credentials.
   *
   * @param {object} authOptions Initialization options (alias, host, user, pass, method, jsonFile)
   * @param {object} sdkOptions SDK options (representation, noStorage, storage)
   * @param {object} cliOptions CLI options (e.g., --json-file, --method)
   * @returns {Promise<void>} Resolves when instance is initialized and logged in
   * @throws {AUTH_INIT_EXISTING_ALIAS} Throws if instance with alias already exists
   * @example
   * await auth.init({
   *   alias: 'prod',
   *   host: 'http://localhost:8080',
   *   user: 'admin',
   *   pass: 'password'
   * });
   */
  async init(authOptions, sdkOptions, cliOptions) {
    // First, because _collectInitOptions() does nothing on a non-interactive terminal
    authOptions = this._resolveJsonFile(authOptions);
    authOptions = await this._collectInitOptions(authOptions);
    if (this.instanceIds.includes(authOptions.alias)) {
      throw new AUTH_INIT_EXISTING_ALIAS();
    }
    const { alias } = authOptions;
    const storedInstance = this._buildStoredInstance(authOptions);
    this.config.set(`${AUTH_INSTANCES_KEY}.${alias}`, storedInstance);
    this.config.set(AUTH_CURRENT_ALIAS_KEY, alias);
    this.instances[alias] = storedInstance;
    this.instanceIds = Object.keys(this.instances);
    // Name the file: its location depends on the OS and is not obvious to non-developers
    this.logger.info(
      `✅ Instance ${alias} saved in ${this.config.global()?.file}`,
    );
    return this.login(authOptions, sdkOptions, cliOptions);
  }

  /**
   * Logs in to an existing ACC instance.
   *
   * @param {object} cliOptions the CLI flags
   * @param {object} _sdkOptions the acc-js-sdk options (representation, noStorage, storage)
   * @returns {Promise<object>} Resolves with the authenticated client
   * @throws {AUTH_LOGIN_ALIAS_MISSING|AUTH_LOGIN_ALIAS_EMPTY|AUTH_LOGIN_ALIAS_INVALID|AUTH_LOGIN_SDK_INIT_FAILED} Throws if instance doesn't exist or login fails
   * @example
   * const client = await auth.login({ alias: 'prod' });
   * @see https://opensource.adobe.com/acc-js-sdk/connectionParameters
   */
  async login(cliOptions, _sdkOptions) {
    if (!(cliOptions.alias in this.instances)) {
      throw new AUTH_LOGIN_ALIAS_MISSING();
    }
    const auth = this.instances[cliOptions.alias];
    if (!auth) {
      throw new AUTH_LOGIN_ALIAS_EMPTY();
    }
    // Instances stored before IMS support have no authMethod: they are UserPassword
    const authMethod = auth.authMethod || AUTH_METHODS.USER_PASSWORD;
    const { host } = auth;
    const bearerToken = await this._resolveBearerToken(
      cliOptions.alias,
      auth,
      authMethod,
    );
    const sdkOptions = _sdkOptions || {};
    this.logger.verbose(`Using sdkOptions ${JSON.stringify(sdkOptions)}`);
    try {
      // check if cache activated
      if (
        this.makeCache &&
        (sdkOptions.noStorage === undefined || sdkOptions.noStorage === false)
      ) {
        // One cache directory per alias, as in the Client Console
        sdkOptions.storage = this.makeCache(cliOptions.alias);
        this.logger.info(`📁 SDK cache directory: ${sdkOptions.storage.dir}`);
      } else {
        this.logger.verbose(`📁 SDK cache disabled`);
      }
      this.connectionParameters = this._prepareConnectionParameters(
        authMethod,
        auth,
        sdkOptions,
        bearerToken,
      );
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_SDK_CONNECTIONPARAMETERS_FAILED);
    }
    let client;
    try {
      client = await this.sdk.init(this.connectionParameters);
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_SDK_INIT_FAILED);
    }
    // Trace SOAP calls into the logger (secret hidden and length-capped)
    client.registerObserver(soapLogObserver(this.logger));
    try {
      await withSpinner(this.createSpinner, { text: `Logon to ${host}` }, () =>
        client.logon(),
      );
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_SDK_LOGON_FAILED);
    }
    let serverInfo;
    try {
      serverInfo = client.getSessionInfo().serverInfo;
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_SDK_SERVERINFO_FAILED);
    }
    if (!serverInfo) {
      throw new AUTH_LOGIN_SDK_SERVERINFO_EMPTY();
    }
    this.logger.info(
      `✅ Logged in to ${serverInfo.instanceName} (${serverInfo.releaseName} build ${serverInfo.buildNumber}) successfully.`,
    );
    // Read by BaseCommand.finally() to log the cache stats
    this.client = client;
    return client;
  }

  /**
   * Checks the stored credentials and resolves the bearer token handed to the SDK:
   * stored by the user, or generated and cached (ImsServerToServer, ImsBrowser).
   *
   * @param {string} alias - instance alias, used as the token cache key
   * @param {object} auth - stored instance
   * @param {string} authMethod - one of AUTH_METHODS
   * @returns {Promise<string|undefined>} the token, undefined for UserPassword
   * @throws {AUTH_LOGIN_ALIAS_INVALID|AUTH_LOGIN_TOKEN_MISSING|AUTH_LOGIN_IMS_CREDENTIALS_MISSING|AUTH_LOGIN_INVALID_METHOD}
   */
  async _resolveBearerToken(alias, auth, authMethod) {
    const { host, user, password, token, json } = auth;
    switch (authMethod) {
      case AUTH_METHODS.USER_PASSWORD:
        if (!host || !user || !password) {
          throw new AUTH_LOGIN_ALIAS_INVALID();
        }
        this.logger.info(`↔️ Connecting ${user}@${host}...`);
        return undefined;
      case AUTH_METHODS.IMS_BEARER_TOKEN:
        if (!host) {
          throw new AUTH_LOGIN_ALIAS_INVALID();
        }
        if (!token) {
          throw new AUTH_LOGIN_TOKEN_MISSING();
        }
        this.logger.info(`↔️ Connecting to ${host} via IMS bearer token...`);
        return token;
      case AUTH_METHODS.IMS_SERVER_TO_SERVER:
        if (!host || !json) {
          throw new AUTH_LOGIN_IMS_CREDENTIALS_MISSING();
        }
        this.logger.info(
          `↔️ Connecting to ${host} via IMS server-to-server...`,
        );
        return withSpinner(
          this.createSpinner,
          { text: "IMS access token" },
          () => this._resolveImsToken(alias, auth),
        );
      case AUTH_METHODS.IMS_BROWSER:
        if (!host) {
          throw new AUTH_LOGIN_ALIAS_INVALID();
        }
        this.logger.info(
          `↔️ Connecting to ${signInUrl(host)} via Adobe ID in the browser...`,
        );
        return this._resolveImsBrowserToken(alias, host);
      default:
        throw new AUTH_LOGIN_INVALID_METHOD();
    }
  }

  /**
   * Returns the cached IMS token, or generates one when it expires within 10 minutes.
   * The token is persisted because each CLI call is a new process.
   *
   * @param {string} alias - instance alias, used as the token cache key
   * @param {object} auth - stored instance, with the Developer Console credential in `json`
   * @returns {Promise<string>} a valid IMS access token
   * @throws {AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED}
   */
  async _resolveImsToken(alias, auth) {
    const cachedToken = this._readCachedImsToken(alias);
    if (cachedToken) {
      return cachedToken;
    }
    let resp;
    try {
      resp = await this.imsAuth.generateAccessToken(
        {
          clientId: auth.json.CLIENT_ID,
          clientSecret: auth.json.CLIENT_SECRETS[0],
          orgId: auth.json.ORG_ID,
          scopes: auth.json.SCOPES,
        },
        auth.imsEnv,
      );
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED);
    }
    // resp is the IMS response: { access_token, expires_in }
    const accessToken = resp.access_token;
    const expiresInMs = (resp.expires_in ?? 0) * 1000;
    this._cacheImsToken(alias, accessToken, Date.now() + expiresInMs);
    return accessToken;
  }

  /**
   * Returns the cached IMS token, or opens a browser where the user signs in
   * with Adobe ID, as in the Client Console.
   *
   * @param {string} alias - instance alias, used as the token cache key
   * @param {string} host - URL of the instance, which serves the sign-in page
   * @returns {Promise<string>} a valid IMS access token
   * @throws {AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE|AUTH_LOGIN_IMS_SIGNIN_FAILED}
   * @since 1.10.0
   */
  async _resolveImsBrowserToken(alias, host) {
    const cachedToken = this._readCachedImsToken(alias);
    if (cachedToken) {
      return cachedToken;
    }
    // Throw an error if in CI/CD environment
    if (!this.prompt.isInteractive()) {
      throw new AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE();
    }
    this.logger.info(`🌐 Sign in with Adobe ID in the browser`);
    // Named so users know what to delete to sign the Adobe ID out
    const profileDir = this.browser.profileDir(host);
    if (profileDir) {
      this.logger.info(`📁 Browser profile directory: ${profileDir}`);
    }
    let accessToken;
    let expiresAt;
    try {
      accessToken = await withSpinner(
        this.createSpinner,
        { text: "Adobe ID sign-in" },
        () => this.browser.signIn(host),
      );
      // The IMS token response is not exposed by the page: the expiry comes from the token claims
      expiresAt = summarizeExpiry(decodeJwt(accessToken).payload).expiresAt;
    } catch (error) {
      throw wrapSdkError(error, AUTH_LOGIN_IMS_SIGNIN_FAILED);
    }
    // No expiry claim: stored as expired, so the next login signs in again
    this._cacheImsToken(alias, accessToken, expiresAt?.getTime() ?? Date.now());
    return accessToken;
  }

  /**
   * Returns the IMS access token cached under {@link AUTH_IMS_TOKENS_KEY} for
   * the alias, unless it is within a 10-minute safety margin of expiry.
   *
   * @param {string} alias - instance alias, used as the token cache key
   * @returns {string|undefined} the cached token, or undefined when a new one is needed
   */
  _readCachedImsToken(alias) {
    // A generous margin avoids handing out a token that expires mid-session.
    const SAFETY_MARGIN_MS = 10 * 60 * 1000;
    const cached = this.config.get(AUTH_IMS_TOKENS_KEY)?.[alias];
    if (!cached) {
      return undefined;
    }
    const friendlyDate = new Date(cached.expiresAt).toISOString();
    if (
      cached.accessToken &&
      cached.expiresAt > Date.now() + SAFETY_MARGIN_MS
    ) {
      this.logger.info(
        `🔐 Re-using IMS access token (expires on ${friendlyDate})`,
      );
      return cached.accessToken;
    }
    this.logger.info(
      `🔐 IMS access token expired on ${friendlyDate}. Generating a new one.`,
    );
    return undefined;
  }

  /**
   * Persists an IMS access token under {@link AUTH_IMS_TOKENS_KEY}, so the next
   * CLI invocations reuse it until close to expiry.
   *
   * @param {string} alias - instance alias, used as the token cache key
   * @param {string} accessToken - token sent as bearer to the instance
   * @param {number} expiresAt - expiry, in ms since epoch
   * @returns {void}
   */
  _cacheImsToken(alias, accessToken, expiresAt) {
    this.config.set(`${AUTH_IMS_TOKENS_KEY}.${alias}`, {
      accessToken,
      expiresAt,
    });
    const friendlyDate = new Date(expiresAt).toISOString();
    this.logger.info(
      `🔐 Generated a new IMS access token for ${alias} (expires on ${friendlyDate})`,
    );
  }

  /**
   * Loads the `--json-file` credential into `opts.json` and infers the method when omitted.
   * A conflicting `--method` is rejected rather than ignoring the file.
   *
   * @param {object} opts - partial init options, possibly carrying `jsonFile`
   * @returns {object} the same options, with `json` (and maybe `method`) set
   * @throws {AUTH_INIT_JSON_FILE_METHOD_CONFLICT}
   * @since 1.7.0
   */
  _resolveJsonFile(opts) {
    if (!opts.jsonFile) {
      return opts;
    }
    if (opts.method && opts.method !== AUTH_METHODS.IMS_SERVER_TO_SERVER) {
      throw new AUTH_INIT_JSON_FILE_METHOD_CONFLICT({
        messageValues: [opts.method],
      });
    }
    opts.json = loadS2SJsonFile(opts.jsonFile);
    opts.method = AUTH_METHODS.IMS_SERVER_TO_SERVER;
    return opts;
  }

  /**
   * Prompts for the missing init options on an interactive terminal, else returns them as is.
   * The password prompt is masked: no trace in the shell history or process list.
   * @param {object} opts - partial init options ({ alias, host, user, pass })
   * @returns {Promise<object>} The complete init options with any missing values filled in
   */
  async _collectInitOptions(opts) {
    if (!this.prompt.isInteractive()) {
      return opts;
    }
    // Order of the prompts: where (host), how (method), who and secret, then the local alias
    opts.host ||= await this.prompt.input(
      `Adobe Campaign instance (e.g. ${EXAMPLE_INSTANCE})`,
    );
    opts.method ||= await this.prompt.select("Authentication method", [
      {
        name: "Sign in with Adobe ID in the browser (same as the Client Console)",
        value: AUTH_METHODS.IMS_BROWSER,
      },
      {
        name: `IMS OAuth Server-to-Server (Client Id, Secret)`,
        value: AUTH_METHODS.IMS_SERVER_TO_SERVER,
      },
      {
        name: "IMS Access token (eyJhbG...)",
        value: AUTH_METHODS.IMS_BEARER_TOKEN,
      },
      {
        name: "Operator (User, password)",
        value: AUTH_METHODS.USER_PASSWORD,
      },
    ]);
    if (opts.method === AUTH_METHODS.IMS_BEARER_TOKEN) {
      opts.token ||= await this.prompt.password(
        "IMS access token (JWT, starts with 'eyJ…')",
      );
    } else if (opts.method === AUTH_METHODS.IMS_SERVER_TO_SERVER) {
      opts.json ||= await this._promptS2SCredential();
    } else if (opts.method !== AUTH_METHODS.IMS_BROWSER) {
      // ImsBrowser has nothing to ask: the Adobe ID is entered in the browser on login
      opts.user ||= await this.prompt.input("Operator username");
      opts.pass ||= await this.prompt.password("Operator password");
    }
    opts.alias ||= await this.prompt.input(
      "Local alias for this instance (e.g. prod, staging, local)",
    );
    return opts;
  }

  /**
   * Asks for the OAuth Server-to-Server credential, up to 10 times:
   * a file path, or the pasted JSON when the path is empty.
   *
   * @returns {Promise<object|null>} the credential, or null when every attempt failed
   */
  async _promptS2SCredential() {
    let credential = null;
    for (let attempt = 0; credential === null && attempt < 10; attempt++) {
      const filePath = await this.prompt.input(
        "Path to the OAuth Server-to-Server JSON downloaded from the Developer Console (leave empty to paste it instead)",
      );
      if (filePath) {
        try {
          credential = loadS2SJsonFile(filePath.trim());
        } catch (e) {
          this.logger.error(e.message);
        }
        continue;
      }
      const jsonString = await this.prompt.input(
        `IMS OAuth Server-to-Server JSON (starts with {"ORG_ID":...})`,
      );
      try {
        credential = JSON.parse(jsonString);
      } catch (e) {
        this.logger.error("Invalid JSON provided: " + e.message);
      }
    }
    return credential;
  }

  /**
   * Builds the SDK ConnectionParameters of an auth method.
   * The IMS methods share ofImsBearerToken: they all authenticate with a bearer token.
   * @param {string} authMethod - one of AUTH_METHODS
   * @param {object} auth - stored instance ({ host, user, password } | { host, ... })
   * @param {object} sdkOptions - acc-js-sdk connection options
   * @param {string} [bearerToken] - resolved IMS bearer token (IMS methods)
   * @returns {ConnectionParameters} the hydrated SDK connection parameters
   */
  _prepareConnectionParameters(authMethod, auth, sdkOptions, bearerToken) {
    if (authMethod !== AUTH_METHODS.USER_PASSWORD) {
      // Without sessionInfo, the SDK does no SOAP logon and serverInfo stays empty
      return ConnectionParameters.ofImsBearerToken(auth.host, bearerToken, {
        ...sdkOptions,
        sessionInfo: true,
      });
    }
    return ConnectionParameters.ofUserAndPassword(
      auth.host,
      auth.user,
      auth.password,
      sdkOptions,
    );
  }

  /**
   * Builds the per-method object persisted under acc.auth.instances.<alias>.
   * @param {object} opts - collected init options
   * @returns {object} The instance configuration object to persist
   * @throws {AUTH_INIT_INVALID_METHOD}
   */
  _buildStoredInstance(opts) {
    const authMethod = opts.method || AUTH_METHODS.USER_PASSWORD;
    const instance = { host: opts.host, authMethod };
    switch (authMethod) {
      case AUTH_METHODS.IMS_BROWSER:
        return instance;
      case AUTH_METHODS.IMS_BEARER_TOKEN:
        return { ...instance, token: opts.token };
      case AUTH_METHODS.IMS_SERVER_TO_SERVER:
        return {
          ...instance,
          json: opts.json,
          // Optional IMS environment override (prod|stage); default is prod.
          ...(opts.imsEnv && { imsEnv: opts.imsEnv }),
        };
      case AUTH_METHODS.USER_PASSWORD:
        return { ...instance, user: opts.user, password: opts.pass };
      default:
        throw new AUTH_INIT_INVALID_METHOD();
    }
  }
}

export default AccAuth;
