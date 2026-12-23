// npm
import { expect } from "chai";
import sinon from "sinon";
import fs from "node:fs";
import tmp from "tmp";
// sdk
import { ConnectionParameters } from "@adobe/acc-js-sdk/src/client.js";
import { CampaignException } from "@adobe/acc-js-sdk/src/campaign.js";
// acc
import AccAuth from "../../../../src/services/auth/AccAuth.js";
import {
  AUTH_CURRENT_ALIAS_KEY,
  AUTH_INSTANCES_KEY,
} from "../../../../src/helpers/authConstants.js";
import { codes } from "../../../../src/helpers/AccErrors.js";
const {
  AUTH_CONSTR_SDK_MISSING,
  AUTH_INIT_EXISTING_ALIAS,
  AUTH_INIT_INVALID_METHOD,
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
  AUTH_INIT_JSON_FILE_NOT_FOUND,
  AUTH_INIT_JSON_FILE_INVALID,
  AUTH_INIT_JSON_FILE_SHAPE,
  AUTH_INIT_JSON_FILE_METHOD_CONFLICT,
} = codes;
// helpers
import { makeLogger } from "../../../helpers.js";

describe("AccAuth", function () {
  let mockSdk, mockConfig, mockLogger, mockPrompt, mockMakeCache;
  /**
   * @type {AccAuth}
   */
  let auth;

  beforeEach(function () {
    // Mock SDK
    mockSdk = {
      getSDKVersion: sinon.stub().returns({ version: "1.0.0" }),
      ConnectionParameters: {
        ofUserAndPassword: sinon.stub().returns({}),
      },
      init: sinon.stub().resolves({
        registerObserver: sinon.stub(),
        logon: sinon.stub().resolves(),
        getSessionInfo: sinon.stub().returns({
          serverInfo: {
            instanceName: "test-instance",
            releaseName: "v1.0",
            buildNumber: "12345",
          },
        }),
      }),
    };

    // Mock aio config
    mockConfig = {
      global: { file: "test-config-path" },
      get: sinon.stub(),
      set: sinon.stub(),
      reload: sinon.stub(),
    };

    // mock AioLogger
    mockLogger = makeLogger();

    // Non-interactive by default, with or without a TTY. Interactive tests
    // inject their own prompt.
    mockPrompt = {
      isInteractive: sinon.stub().returns(false),
      input: sinon.stub(),
      password: sinon.stub(),
      select: sinon.stub(),
    };

    // Stub cache factory so login() never touches the filesystem in tests.
    mockMakeCache = sinon.stub().returns({});

    auth = new AccAuth(
      mockLogger,
      mockSdk,
      mockConfig,
      mockPrompt,
      mockMakeCache,
    );
  });

  describe("constructor", function () {
    it("should initialize with SDK and config", function () {
      expect(auth.sdk.init).to.exist;
      expect(auth.sdk.ip).to.exist;
      expect(auth.instances).to.be.an("object");
      expect(auth.instanceIds).to.be.an("array");
    });

    it("should log where the credentials file is", function () {
      expect(mockLogger.info).to.have.been.calledWith(
        "🔑 Reading authentication from test-config-path",
      );
    });

    it("should sign in with the BrowserAdapter by default", function () {
      expect(auth.browser.signIn).to.be.a("function");
    });

    it("should throw AUTH_CONSTR_SDK_MISSING when SDK is missing", function () {
      expect(() => new AccAuth(mockLogger, null, mockConfig)).to.throw(
        AUTH_CONSTR_SDK_MISSING,
      );
    });
  });

  describe("init", function () {
    it("should tell in which file the instance is saved", async function () {
      sinon.stub(auth, "login").resolves();

      await auth.init({
        alias: "instance1",
        host: "http://localhost",
        user: "testuser",
        pass: "testpass",
      });

      expect(mockLogger.info).to.have.been.calledWith(
        "✅ Instance instance1 saved in test-config-path",
      );
    });

    it("should add new instance when config.instances is null", async function () {
      const fakeInstances = null;

      mockConfig.get.callsFake(() => fakeInstances);

      mockConfig.set.callsFake(() => {});

      const authOptions = {
        alias: "instance1",
        host: "http://localhost",
        user: "testuser",
        pass: "testpass",
      };
      const sdkOptions = null;
      const cliOptions = null;

      sinon.stub(auth, "login").resolves();

      await auth.init(authOptions, sdkOptions, cliOptions);

      // check config.set(): the instance, then the pointer to its alias
      expect(mockConfig.set.calledTwice).to.be.true;
      expect(mockConfig.set.firstCall.args[0]).to.equal(
        `acc.auth.instances.instance1`,
      );
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "UserPassword",
        user: "testuser",
        password: "testpass",
      });
      expect(mockConfig.set.secondCall.args).to.deep.equal([
        AUTH_CURRENT_ALIAS_KEY,
        "instance1",
      ]);
      // check instances
      expect(auth.instances).to.deep.equal({
        instance1: {
          host: "http://localhost",
          authMethod: "UserPassword",
          user: "testuser",
          password: "testpass",
        },
      });
      expect(auth.instanceIds).to.deep.equal(["instance1"]);
      // check login()
      expect(auth.login.calledOnce).to.be.true;
      expect(auth.login.firstCall.args[0]).to.equal(authOptions);
      expect(auth.login.firstCall.args[1]).to.equal(sdkOptions);
      expect(auth.login.firstCall.args[2]).to.equal(cliOptions);
    });

    it("should throw AUTH_INIT_EXISTING_ALIAS when instance already exists", async function () {
      auth.instances = { test: {} };
      auth.instanceIds = ["test"];

      const options = {
        alias: "test",
        host: "http://localhost",
        user: "testuser",
        password: "testpass",
      };

      await expect(auth.init(options)).to.be.rejectedWith(
        AUTH_INIT_EXISTING_ALIAS,
      );
      // the pointer is left as it was
      expect(mockConfig.set.called).to.be.false;
    });
  });

  describe("currentAlias", function () {
    const makeAuthWith = (pointer, instances) => {
      mockConfig.get.withArgs(AUTH_CURRENT_ALIAS_KEY).returns(pointer);
      mockConfig.get.withArgs(AUTH_INSTANCES_KEY).returns(instances);
      return new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
    };

    it("should return the alias of the last auth init", function () {
      const auth = makeAuthWith("staging", { staging: {}, prod: {} });
      expect(auth.currentAlias).to.equal("staging");
    });

    it("should return undefined when no alias was recorded", function () {
      const auth = makeAuthWith(undefined, { staging: {} });
      expect(auth.currentAlias).to.be.undefined;
    });

    it("should return undefined when the recorded alias no longer exists", function () {
      const auth = makeAuthWith("gone", { staging: {} });
      expect(auth.currentAlias).to.be.undefined;
    });

    it("should not take an inherited property name for an alias", function () {
      const auth = makeAuthWith("toString", { staging: {} });
      expect(auth.currentAlias).to.be.undefined;
    });
  });

  describe("login", function () {
    it("should throw AUTH_LOGIN_ALIAS_MISSING when config cannot be parsed", async function () {
      mockConfig.get.threw(new Error("Generic error at parsing"));
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(
        auth.login({ alias: ["instance-array"] }),
      ).to.be.rejectedWith(AUTH_LOGIN_ALIAS_MISSING);
    });

    it("should throw AUTH_LOGIN_ALIAS_MISSING when instance doesn't exist with empty config", async function () {
      mockConfig.get.returns({});
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "empty-config" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_MISSING,
      );
    });

    it("should throw AUTH_LOGIN_ALIAS_MISSING when instance doesn't exist in config", async function () {
      mockConfig.get.returns({ existingAlias: {} });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "missingAlias" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_MISSING,
      );
    });

    it("should throw AUTH_LOGIN_ALIAS_EMPTY when config has null values", async function () {
      mockConfig.get.returns({ existingAlias: null });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "existingAlias" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_EMPTY,
      );
    });

    it("should throw AUTH_LOGIN_ALIAS_INVALID when instance doesn't exist in config", async function () {
      mockConfig.get.returns({ instance32: {} });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "instance32" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_INVALID,
      );
    });

    it("should throw AUTH_LOGIN_SDK_CONNECTIONPARAMETERS_FAILED when invalid sdkOptions", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      // @see https://github.com/adobe/acc-js-sdk/blob/fc2c447d/test/client.test.js#L49-L54
      const err = AUTH_LOGIN_SDK_CONNECTIONPARAMETERS_FAILED;
      await expect(
        auth.login({ alias: "local" }, "BadgerFish"),
      ).to.be.rejectedWith(err);
      await expect(
        auth.login({ alias: "local" }, { representation: "Hello" }),
      ).to.be.rejectedWith(err);
    });

    it("should throw AUTH_LOGIN_SDK_INIT_FAILED when init fails", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      mockSdk.init.rejects(
        new CampaignException(undefined, 400, 16384, `SDK-999999 sdk.init()`),
      );

      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "local" })).to.be.rejectedWith(
        AUTH_LOGIN_SDK_INIT_FAILED,
      );
    });

    it("should throw AUTH_LOGIN_SDK_LOGON_FAILED when init fails", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      mockSdk.init.resolves({
        registerObserver: sinon.stub(),
        logon: sinon
          .stub()
          .threw(
            new CampaignException(
              undefined,
              400,
              16384,
              `SDK-999999 client.logon()`,
            ),
          ),
      });

      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "local" })).to.be.rejectedWith(
        AUTH_LOGIN_SDK_LOGON_FAILED,
      );
    });

    it("should mark the failing stage on the spinner", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });
      mockSdk.init.resolves({
        registerObserver: sinon.stub(),
        logon: sinon.stub().rejects(new Error("ECONNREFUSED")),
      });
      const spinner = {
        start: sinon.stub().returnsThis(),
        succeed: sinon.stub(),
        fail: sinon.stub(),
      };
      const createSpinner = sinon.stub().returns(spinner);
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
        undefined,
        createSpinner,
      );

      await expect(auth.login({ alias: "local" })).to.be.rejectedWith(
        AUTH_LOGIN_SDK_LOGON_FAILED,
      );

      // The stage names the host, so the user sees which step broke.
      expect(createSpinner.firstCall.args[0]).to.contain("Logon");
      expect(createSpinner.firstCall.args[0]).to.contain("http://localhost");
      expect(spinner.fail.calledOnce).to.be.true;
      expect(spinner.succeed.called).to.be.false;
    });

    it("should mark the stage succeeded when the logon works", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });
      const spinner = {
        start: sinon.stub().returnsThis(),
        succeed: sinon.stub(),
        fail: sinon.stub(),
      };
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
        undefined,
        () => spinner,
      );

      await auth.login({ alias: "local" });

      expect(spinner.succeed.calledOnce).to.be.true;
      expect(spinner.fail.called).to.be.false;
    });

    it("should throw AUTH_LOGIN_SDK_SERVERINFO_FAILED when server info is unavailable", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      mockSdk.init.resolves({
        registerObserver: sinon.stub(),
        logon: sinon.stub().resolves(),
        getSessionInfo: sinon
          .stub()
          .threw(
            new CampaignException(
              undefined,
              400,
              16384,
              `SDK-999999 client.getSessionInfo()`,
            ),
          ),
      });

      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "local" })).to.be.rejectedWith(
        AUTH_LOGIN_SDK_SERVERINFO_FAILED,
      );
    });

    it("should throw AUTH_LOGIN_SDK_SERVERINFO_EMPTY when server info is unavailable", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      mockSdk.init.resolves({
        registerObserver: sinon.stub(),
        logon: sinon.stub().resolves(),
        getSessionInfo: sinon.stub().returns({ serverInfo: null }),
      });

      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      await expect(auth.login({ alias: "local" })).to.be.rejectedWith(
        AUTH_LOGIN_SDK_SERVERINFO_EMPTY,
      );
    });

    it("should login successfully and return client", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      // Inject a stub cache factory so the test never touches the filesystem.
      const makeCache = sinon.stub().returns({});
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        makeCache,
      );
      const client = await auth.login({ alias: "local" });

      expect(client).to.exist;
      expect(mockSdk.init.calledOnce).to.be.true;
      expect(makeCache.calledOnce).to.be.true;
    });

    it("logs the resolved SDK cache directory when caching is enabled", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });

      const makeCache = sinon.stub().returns({ dir: "/cache/sdk-cache/local" });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        makeCache,
      );

      await auth.login({ alias: "local" });

      expect(
        mockLogger.info.calledWith(
          "📁 SDK cache directory: /cache/sdk-cache/local",
        ),
      ).to.be.true;
    });

    it("exposes the logged-in client on auth.client", async function () {
      mockConfig.get.returns({
        local: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );

      const client = await auth.login({ alias: "local" });

      // BaseCommand.finally() reaches the client via auth.client to log a
      // final cache stats snapshot once the command has done its work.
      expect(auth.client).to.equal(client);
    });

    it("wires the injected cache factory as SDK storage", async function () {
      mockConfig.get.returns({
        local: { host: "http://localhost", user: "u", password: "p" },
      });
      const sentinelCache = { getItem() {}, setItem() {}, removeItem() {} };
      const makeCache = sinon.stub().returns(sentinelCache);
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        makeCache,
      );
      const prepStub = sinon
        .stub(auth, "_prepareConnectionParameters")
        .returns({});

      await auth.login({ alias: "local" });

      expect(makeCache.calledOnce).to.be.true;
      // the factory receives the alias so each instance caches separately
      expect(makeCache.firstCall.args[0]).to.equal("local");
      const sdkOptions = prepStub.firstCall.args[2];
      expect(sdkOptions.storage).to.equal(sentinelCache);
    });

    it("does not create a cache when noStorage is set", async function () {
      mockConfig.get.returns({
        local: { host: "http://localhost", user: "u", password: "p" },
      });
      const makeCache = sinon.stub();
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        makeCache,
      );
      const prepStub = sinon
        .stub(auth, "_prepareConnectionParameters")
        .returns({});

      await auth.login({ alias: "local" }, { noStorage: true });

      expect(makeCache.notCalled).to.be.true;
      expect(prepStub.firstCall.args[2].storage).to.be.undefined;
    });

    it("logs when SDK storage cache is disabled", async function () {
      mockConfig.get.returns({
        local: { host: "http://localhost", user: "u", password: "p" },
      });
      const makeCache = sinon.stub();
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        makeCache,
      );

      await auth.login({ alias: "local" }, { noStorage: true });

      expect(mockLogger.verbose.calledWith("📁 SDK cache disabled")).to.be.true;
    });

    it("runs without SDK storage when no cache factory is injected", async function () {
      mockConfig.get.returns({
        local: { host: "http://localhost", user: "u", password: "p" },
      });
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      const prepStub = sinon
        .stub(auth, "_prepareConnectionParameters")
        .returns({});

      await auth.login({ alias: "local" });

      expect(prepStub.firstCall.args[2].storage).to.be.undefined;
    });

    it("should login a legacy instance (no authMethod) as UserPassword", async function () {
      // Back-compat: entries stored before IMS support have no authMethod.
      mockConfig.get.returns({
        legacy: {
          host: "http://localhost",
          user: "testuser",
          password: "testpass",
        },
      });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      const spy = sinon.spy(auth, "_prepareConnectionParameters");

      await auth.login({ alias: "legacy" });

      expect(spy.firstCall.args[0]).to.equal("UserPassword");
    });

    it("should login successfully with an IMS bearer token instance", async function () {
      mockConfig.get.returns({
        ims: {
          host: "http://localhost",
          authMethod: "ImsBearerToken",
          token: "ims-token",
        },
      });
      auth = new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
      );
      const client = await auth.login({ alias: "ims" });

      expect(client).to.exist;
      expect(mockSdk.init.calledOnce).to.be.true;
    });

    it("should throw AUTH_LOGIN_TOKEN_MISSING for an IMS instance without token", async function () {
      mockConfig.get.returns({
        ims: { host: "http://localhost", authMethod: "ImsBearerToken" },
      });
      auth = new AccAuth(mockLogger, mockSdk, mockConfig);
      await expect(auth.login({ alias: "ims" })).to.be.rejectedWith(
        AUTH_LOGIN_TOKEN_MISSING,
      );
    });

    it("should throw AUTH_LOGIN_ALIAS_INVALID for an IMS instance without host", async function () {
      mockConfig.get.returns({
        ims: { authMethod: "ImsBearerToken", token: "ims-token" },
      });
      auth = new AccAuth(mockLogger, mockSdk, mockConfig);
      await expect(auth.login({ alias: "ims" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_INVALID,
      );
    });

    it("should throw AUTH_LOGIN_INVALID_METHOD for an unknown authMethod", async function () {
      mockConfig.get.returns({
        weird: { host: "http://localhost", authMethod: "Telepathy" },
      });
      auth = new AccAuth(mockLogger, mockSdk, mockConfig);
      await expect(auth.login({ alias: "weird" })).to.be.rejectedWith(
        AUTH_LOGIN_INVALID_METHOD,
      );
    });
  });

  describe("login (ImsServerToServer)", function () {
    const s2sCreds = {
      host: "http://localhost",
      authMethod: "ImsServerToServer",
      json: {
        ORG_ID: "org@AdobeOrg",
        CLIENT_SECRETS: ["sec"],
        CLIENT_ID: "cid",
        SCOPES: ["openid", "AdobeID"],
        TECHNICAL_ACCOUNT_ID: "id@techacct.adobe.com",
        TECHNICAL_ACCOUNT_EMAIL: "em@techacct.adobe.com",
      },
    };

    // Build a AccAuth wired with a stubbed IMS token generator, plus the
    // instance record and (optional) persisted token cache it should read.
    const makeAuth = (imsAuth, tokenCache) => {
      mockConfig.get.withArgs("acc.auth.instances").returns({ s2s: s2sCreds });
      mockConfig.get.withArgs("acc.auth.imsTokens").returns(tokenCache);
      return new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
        imsAuth,
      );
    };

    it("generates a token, feeds it to the SDK and caches it", async function () {
      const imsAuth = {
        generateAccessToken: sinon
          .stub()
          .resolves({ access_token: "minted", expires_in: 86400 }),
      };
      auth = makeAuth(imsAuth, undefined);
      const prep = sinon.spy(auth, "_prepareConnectionParameters");

      const client = await auth.login({ alias: "s2s" });

      expect(client).to.exist;
      expect(imsAuth.generateAccessToken.calledOnce).to.be.true;
      expect(imsAuth.generateAccessToken.firstCall.args[0]).to.deep.equal({
        clientId: "cid",
        clientSecret: "sec",
        orgId: "org@AdobeOrg",
        scopes: ["openid", "AdobeID"],
      });
      // The generated token is handed to the connection as the bearer token.
      expect(prep.firstCall.args[3]).to.equal("minted");
      // The token is persisted (with an expiry) under acc.auth.imsTokens.s2s.
      const setCall = mockConfig.set
        .getCalls()
        .find((c) => c.args[0] === "acc.auth.imsTokens.s2s");
      expect(setCall, "token cache write").to.exist;
      expect(setCall.args[1].accessToken).to.equal("minted");
      expect(setCall.args[1].expiresAt).to.be.a("number");
    });

    it("stores a token without expires_in as expired, so the next login generates a new one", async function () {
      const imsAuth = {
        generateAccessToken: sinon.stub().resolves({ access_token: "minted" }),
      };
      auth = makeAuth(imsAuth, undefined);

      await auth.login({ alias: "s2s" });

      const setCall = mockConfig.set
        .getCalls()
        .find((c) => c.args[0] === "acc.auth.imsTokens.s2s");
      expect(setCall.args[1].accessToken).to.equal("minted");
      expect(setCall.args[1].expiresAt).to.be.at.most(Date.now());
    });

    it("re-uses a cached token that is comfortably valid", async function () {
      const imsAuth = { generateAccessToken: sinon.stub().resolves({}) };
      auth = makeAuth(imsAuth, {
        s2s: { accessToken: "cached", expiresAt: Date.now() + 60 * 60 * 1000 },
      });
      const prep = sinon.spy(auth, "_prepareConnectionParameters");

      await auth.login({ alias: "s2s" });

      expect(imsAuth.generateAccessToken.notCalled).to.be.true;
      expect(prep.firstCall.args[3]).to.equal("cached");
    });

    it("generates a new token when the cached one is within the safety margin", async function () {
      const imsAuth = {
        generateAccessToken: sinon
          .stub()
          .resolves({ access_token: "fresh", expires_in: 86400 }),
      };
      // 5 minutes left < 10-minute safety margin => must generate a new one.
      auth = makeAuth(imsAuth, {
        s2s: { accessToken: "stale", expiresAt: Date.now() + 5 * 60 * 1000 },
      });
      const prep = sinon.spy(auth, "_prepareConnectionParameters");

      await auth.login({ alias: "s2s" });

      expect(imsAuth.generateAccessToken.calledOnce).to.be.true;
      expect(prep.firstCall.args[3]).to.equal("fresh");
    });

    it("throws AUTH_LOGIN_IMS_CREDENTIALS_MISSING when credentials are incomplete", async function () {
      mockConfig.get.withArgs("acc.auth.instances").returns({
        s2s: {
          host: "http://localhost",
          authMethod: "ImsServerToServer",
          clientId: "cid",
        },
      });
      auth = new AccAuth(mockLogger, mockSdk, mockConfig);
      await expect(auth.login({ alias: "s2s" })).to.be.rejectedWith(
        AUTH_LOGIN_IMS_CREDENTIALS_MISSING,
      );
    });

    it("wraps a generation failure as AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED", async function () {
      const imsAuth = {
        generateAccessToken: sinon.stub().rejects(new Error("invalid_client")),
      };
      auth = makeAuth(imsAuth, undefined);
      await expect(auth.login({ alias: "s2s" })).to.be.rejectedWith(
        AUTH_LOGIN_IMS_TOKEN_GENERATION_FAILED,
      );
    });
  });

  describe("login (ImsBrowser)", function () {
    const host = "https://instance1.campaign.adobe.com";
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    // IMS access tokens carry created_at + expires_in, both in ms
    const signedInToken = [
      "e30",
      Buffer.from(
        JSON.stringify({
          created_at: String(expiresAt - 86400000),
          expires_in: "86400000",
        }),
      ).toString("base64url"),
      "sig",
    ].join(".");

    // Build a AccAuth wired with a stubbed browser, plus the instance record
    // and (optional) persisted token cache it should read.
    const makeAuth = ({
      browser,
      tokenCache,
      interactive = true,
      record,
      profileDir = "",
    }) => {
      mockConfig.get
        .withArgs("acc.auth.instances")
        .returns({ me: record || { host, authMethod: "ImsBrowser" } });
      mockConfig.get.withArgs("acc.auth.imsTokens").returns(tokenCache);
      mockPrompt.isInteractive.returns(interactive);
      return new AccAuth(
        mockLogger,
        mockSdk,
        mockConfig,
        mockPrompt,
        mockMakeCache,
        undefined,
        undefined,
        { profileDir: sinon.stub().returns(profileDir), ...browser },
      );
    };

    it("signs in, feeds the token to the SDK and caches it with its expiry", async function () {
      const browser = { signIn: sinon.stub().resolves(signedInToken) };
      auth = makeAuth({ browser });
      const prep = sinon.spy(auth, "_prepareConnectionParameters");

      const client = await auth.login({ alias: "me" });

      expect(client).to.exist;
      expect(mockLogger.info).to.have.been.calledWith(
        `↔️ Connecting to ${host}/nms/imslogin.jssp?type=console via Adobe ID in the browser...`,
      );
      expect(browser.signIn).to.have.been.calledOnceWith(host);
      expect(prep.firstCall.args[3]).to.equal(signedInToken);
      expect(mockConfig.set).to.have.been.calledWith("acc.auth.imsTokens.me", {
        accessToken: signedInToken,
        expiresAt,
      });
      // A temporary profile has no directory to name
      expect(mockLogger.info).not.to.have.been.calledWith(
        sinon.match(/Browser profile directory/),
      );
    });

    it("names the kept browser profile directory", async function () {
      const browser = { signIn: sinon.stub().resolves(signedInToken) };
      auth = makeAuth({ browser, profileDir: "/cache/instance1" });

      await auth.login({ alias: "me" });

      expect(auth.browser.profileDir).to.have.been.calledWith(host);
      expect(mockLogger.info).to.have.been.calledWith(
        "📁 Browser profile directory: /cache/instance1",
      );
    });

    it("stores a token without expiry claim as expired, so the next login signs in again", async function () {
      const tokenWithoutExpiry = "e30.e30.sig";
      const browser = { signIn: sinon.stub().resolves(tokenWithoutExpiry) };
      auth = makeAuth({ browser });

      await auth.login({ alias: "me" });

      const setCall = mockConfig.set
        .getCalls()
        .find((c) => c.args[0] === "acc.auth.imsTokens.me");
      expect(setCall.args[1].accessToken).to.equal(tokenWithoutExpiry);
      expect(setCall.args[1].expiresAt).to.be.at.most(Date.now());
    });

    it("re-uses a cached token without opening a browser, even when not interactive", async function () {
      const browser = { signIn: sinon.stub() };
      auth = makeAuth({
        browser,
        interactive: false,
        tokenCache: { me: { accessToken: "cached", expiresAt } },
      });
      const prep = sinon.spy(auth, "_prepareConnectionParameters");

      await auth.login({ alias: "me" });

      expect(browser.signIn).not.to.have.been.called;
      expect(prep.firstCall.args[3]).to.equal("cached");
    });

    it("throws AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE without a terminal", async function () {
      const browser = { signIn: sinon.stub() };
      auth = makeAuth({ browser, interactive: false });

      await expect(auth.login({ alias: "me" })).to.be.rejectedWith(
        AUTH_LOGIN_IMS_SIGNIN_NOT_INTERACTIVE,
      );
      expect(browser.signIn).not.to.have.been.called;
    });

    it("wraps a browser failure as AUTH_LOGIN_IMS_SIGNIN_FAILED", async function () {
      const browser = {
        signIn: sinon.stub().rejects(new Error("Timeout exceeded")),
      };
      auth = makeAuth({ browser });

      await expect(auth.login({ alias: "me" })).to.be.rejectedWith(
        AUTH_LOGIN_IMS_SIGNIN_FAILED,
        /Timeout exceeded/,
      );
      expect(mockConfig.set).not.to.have.been.calledWith(
        "acc.auth.imsTokens.me",
      );
    });

    it("throws AUTH_LOGIN_ALIAS_INVALID without host", async function () {
      auth = makeAuth({
        browser: { signIn: sinon.stub() },
        record: { authMethod: "ImsBrowser" },
      });

      await expect(auth.login({ alias: "me" })).to.be.rejectedWith(
        AUTH_LOGIN_ALIAS_INVALID,
      );
    });
  });

  describe("init with --json-file", function () {
    // Shape of the credential downloaded from the Adobe Developer Console
    // (Credentials > OAuth Server-to-Server > Download JSON).
    const consoleJson = {
      ORG_ID: "org@AdobeOrg",
      CLIENT_SECRETS: ["p8e-sec"],
      CLIENT_ID: "cid",
      SCOPES: [
        "AdobeID",
        "openid",
        "adobeio_api",
        "campaign_sdk",
        "campaign_config_server_general",
      ],
      TECHNICAL_ACCOUNT_ID: "id@techacct.adobe.com",
      TECHNICAL_ACCOUNT_EMAIL: "em@techacct.adobe.com",
    };
    let files;

    /**
     * Writes a throwaway credential file and returns its path. Reading a
     * path is the unit under test here, so the filesystem cannot be stubbed
     * away; `tmp` keeps it out of the repo (same idiom as AccConfig.spec).
     * @param {string|Object} content - JSON value, or raw text to write as-is
     * @returns {string} path to the file
     */
    const writeJsonFile = (content) => {
      const file = tmp.tmpNameSync({ postfix: ".json" });
      fs.writeFileSync(
        file,
        typeof content === "string" ? content : JSON.stringify(content),
      );
      files.push(file);
      return file;
    };

    beforeEach(function () {
      files = [];
      sinon.stub(auth, "login").resolves();
    });

    afterEach(function () {
      files.forEach((file) => fs.rmSync(file, { force: true }));
    });

    it("should load the Developer Console JSON and store it unchanged", async function () {
      const file = writeJsonFile(consoleJson);

      await auth.init({
        alias: "s2s",
        host: "http://localhost",
        method: "ImsServerToServer",
        jsonFile: file,
      });

      expect(mockConfig.set.firstCall.args[0]).to.equal(
        "acc.auth.instances.s2s",
      );
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsServerToServer",
        json: consoleJson,
      });
    });

    it("should infer method ImsServerToServer when --method is omitted", async function () {
      const file = writeJsonFile(consoleJson);

      await auth.init({
        alias: "s2s",
        host: "http://localhost",
        jsonFile: file,
      });

      expect(mockConfig.set.firstCall.args[1]).to.include({
        authMethod: "ImsServerToServer",
      });
    });

    it("should keep the optional imsEnv override alongside the file", async function () {
      const file = writeJsonFile(consoleJson);

      await auth.init({
        alias: "s2s",
        host: "http://localhost",
        jsonFile: file,
        imsEnv: "stage",
      });

      expect(mockConfig.set.firstCall.args[1]).to.include({ imsEnv: "stage" });
    });

    it("should reject a --method that contradicts the file", async function () {
      const file = writeJsonFile(consoleJson);

      await expect(
        auth.init({
          alias: "s2s",
          host: "http://localhost",
          method: "UserPassword",
          jsonFile: file,
        }),
      ).to.be.rejectedWith(AUTH_INIT_JSON_FILE_METHOD_CONFLICT);
      expect(mockConfig.set.called).to.be.false;
    });

    it("should throw AUTH_INIT_JSON_FILE_NOT_FOUND naming the path", async function () {
      const error = await auth
        .init({
          alias: "s2s",
          host: "http://localhost",
          jsonFile: "/nope.json",
        })
        .then(
          () => null,
          (e) => e,
        );

      expect(error).to.be.instanceOf(AUTH_INIT_JSON_FILE_NOT_FOUND);
      expect(error.message).to.contain("/nope.json");
    });

    it("should throw AUTH_INIT_JSON_FILE_INVALID on malformed JSON", async function () {
      const file = writeJsonFile("{ not json");

      await expect(
        auth.init({ alias: "s2s", host: "http://localhost", jsonFile: file }),
      ).to.be.rejectedWith(AUTH_INIT_JSON_FILE_INVALID);
    });

    it("should list every missing key rather than failing later at IMS", async function () {
      // _resolveImsToken needs all three: init names them, instead of an IMS 400
      // on the next login
      const file = writeJsonFile({
        ...consoleJson,
        CLIENT_ID: undefined,
        CLIENT_SECRETS: [],
        SCOPES: [],
      });

      const error = await auth
        .init({ alias: "s2s", host: "http://localhost", jsonFile: file })
        .then(
          () => null,
          (e) => e,
        );

      expect(error).to.be.instanceOf(AUTH_INIT_JSON_FILE_SHAPE);
      expect(error.message).to.contain("CLIENT_ID");
      expect(error.message).to.contain("CLIENT_SECRETS");
      expect(error.message).to.contain("SCOPES");
      expect(error.message).to.not.contain("ORG_ID");
    });

    it("should accept a file path from the interactive prompt", async function () {
      const file = writeJsonFile(consoleJson);
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub().resolves("ImsServerToServer"),
      };
      // Prompt order: host -> method -> file path -> alias (no paste step)
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost")
        .onCall(1)
        .resolves(`  ${file}  `) // surrounding blanks are trimmed
        .onCall(2)
        .resolves("prod");
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockPrompt.input.callCount).to.equal(3);
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsServerToServer",
        json: consoleJson,
      });
    });

    it("should re-prompt when the interactive file path is wrong", async function () {
      const file = writeJsonFile(consoleJson);
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub().resolves("ImsServerToServer"),
      };
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost")
        .onCall(1)
        .resolves("/typo.json") // does not exist -> logged, ask again
        .onCall(2)
        .resolves(file)
        .onCall(3)
        .resolves("prod");
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockLogger.error.called).to.be.true;
      expect(mockConfig.set.firstCall.args[1].json).to.deep.equal(consoleJson);
    });
  });

  describe("init prompting", function () {
    it("should prompt for missing fields (masked password) when interactive", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub().resolves("secret"),
        select: sinon.stub().resolves("UserPassword"),
      };
      // Prompt order: host -> method -> user -> (masked password) -> alias
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost") // host
        .onCall(1)
        .resolves("admin") // user
        .onCall(2)
        .resolves("prod"); // alias
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockPrompt.input.callCount).to.equal(3);
      expect(mockPrompt.select.calledOnce).to.be.true;
      expect(mockPrompt.password.calledOnce).to.be.true;
      expect(mockConfig.set.firstCall.args[0]).to.equal(
        "acc.auth.instances.prod",
      );
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "UserPassword",
        user: "admin",
        password: "secret",
      });
    });

    it("should prompt for IMS bearer token (masked) when method is ImsBearerToken", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub().resolves("ims-token"),
        select: sinon.stub().resolves("ImsBearerToken"),
      };
      // Prompt order: host -> method -> (masked token) -> alias
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost") // host
        .onCall(1)
        .resolves("prod"); // alias
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockPrompt.select.calledOnce).to.be.true;
      expect(mockPrompt.password.calledOnce).to.be.true;
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsBearerToken",
        token: "ims-token",
      });
    });

    it("should only prompt for host and alias when method is ImsBrowser", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub().resolves("ImsBrowser"),
      };
      // Prompt order: host -> method -> alias
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost") // host
        .onCall(1)
        .resolves("prod"); // alias
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockPrompt.input.callCount).to.equal(2);
      expect(mockPrompt.password.called).to.be.false;
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsBrowser",
      });
    });

    it("should prompt for S2S credentials when method is ImsServerToServer", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub().resolves("ImsServerToServer"),
      };
      // Prompt order: host -> method -> file path -> (empty: paste JSON) -> alias
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost") // host
        .onCall(1)
        .resolves("") // no file path: fall back to pasting
        .onCall(2)
        .resolves(
          '{"ORG_ID":"org@AdobeOrg","CLIENT_SECRETS":["sec"],"CLIENT_ID":"cid","SCOPES":["openid","AdobeID"],"TECHNICAL_ACCOUNT_ID":"id@techacct.adobe.com","TECHNICAL_ACCOUNT_EMAIL":"em@techacct.adobe.com"}',
        ) // JSON
        .onCall(3)
        .resolves("prod"); // alias
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsServerToServer",
        json: {
          ORG_ID: "org@AdobeOrg",
          CLIENT_SECRETS: ["sec"],
          CLIENT_ID: "cid",
          SCOPES: ["openid", "AdobeID"],
          TECHNICAL_ACCOUNT_ID: "id@techacct.adobe.com",
          TECHNICAL_ACCOUNT_EMAIL: "em@techacct.adobe.com",
        },
      });
    });

    it("should log a pasted S2S JSON that does not parse, then prompt again", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(true),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub().resolves("ImsServerToServer"),
      };
      // Prompt order: host -> file path -> pasted JSON (invalid) -> file path
      // -> pasted JSON (valid) -> alias
      mockPrompt.input
        .onCall(0)
        .resolves("http://localhost")
        .onCall(1)
        .resolves("")
        .onCall(2)
        .resolves("{not json")
        .onCall(3)
        .resolves("")
        .onCall(4)
        .resolves('{"ORG_ID":"org@AdobeOrg"}')
        .onCall(5)
        .resolves("prod");
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({});

      expect(mockLogger.error).to.have.been.calledOnceWith(
        sinon.match(/^Invalid JSON provided: /),
      );
      expect(mockConfig.set.firstCall.args[1].json).to.deep.equal({
        ORG_ID: "org@AdobeOrg",
      });
    });

    it("should throw AUTH_INIT_INVALID_METHOD for an unknown method", async function () {
      mockConfig.get.returns(null);
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);

      await expect(
        auth.init({
          alias: "prod",
          host: "http://localhost",
          method: "Telepathy",
        }),
      ).to.be.rejectedWith(AUTH_INIT_INVALID_METHOD);
      expect(mockConfig.set.called).to.be.false;
    });

    it("should store S2S JSON (non-interactive)", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(false),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub(),
      };
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({
        alias: "s2s",
        host: "http://localhost",
        method: "ImsServerToServer",
        json: {
          ORG_ID: "org@AdobeOrg",
          CLIENT_SECRETS: ["sec"],
          CLIENT_ID: "cid",
          SCOPES: ["openid", "AdobeID"],
          TECHNICAL_ACCOUNT_ID: "id@techacct.adobe.com",
          TECHNICAL_ACCOUNT_EMAIL: "em@techacct.adobe.com",
        },
      });

      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "ImsServerToServer",
        json: {
          ORG_ID: "org@AdobeOrg",
          CLIENT_SECRETS: ["sec"],
          CLIENT_ID: "cid",
          SCOPES: ["openid", "AdobeID"],
          TECHNICAL_ACCOUNT_ID: "id@techacct.adobe.com",
          TECHNICAL_ACCOUNT_EMAIL: "em@techacct.adobe.com",
        },
      });
    });

    it("should not prompt and keep provided options when non-interactive", async function () {
      mockConfig.get.returns(null);
      const mockPrompt = {
        isInteractive: sinon.stub().returns(false),
        input: sinon.stub(),
        password: sinon.stub(),
        select: sinon.stub(),
      };
      auth = new AccAuth(mockLogger, mockSdk, mockConfig, mockPrompt);
      sinon.stub(auth, "login").resolves();

      await auth.init({
        alias: "prod",
        host: "http://localhost",
        user: "admin",
        pass: "secret",
      });

      expect(mockPrompt.input.called).to.be.false;
      expect(mockPrompt.password.called).to.be.false;
      expect(mockPrompt.select.called).to.be.false;
      expect(mockConfig.set.firstCall.args[1]).to.deep.equal({
        host: "http://localhost",
        authMethod: "UserPassword",
        user: "admin",
        password: "secret",
      });
    });
  });

  describe("private methods", () => {
    const userPass = { host: "host", user: "user", password: "pass" };

    it("should prepare connection with sdkOptions", async () => {
      let actual;
      actual = auth._prepareConnectionParameters(
        "UserPassword",
        userPass,
        null,
      );
      expect(actual).to.be.an.instanceof(ConnectionParameters);
      expect(actual._options.traceAPICalls).to.equal(false);
      actual = auth._prepareConnectionParameters("UserPassword", userPass, {});
      expect(actual).to.be.an.instanceof(ConnectionParameters);
      expect(actual._options.traceAPICalls).to.equal(false);
      actual = auth._prepareConnectionParameters("UserPassword", userPass, {
        traceAPICalls: true,
      });
      expect(actual).to.be.an.instanceof(ConnectionParameters);
      expect(actual._options.traceAPICalls).to.equal(true);
    });

    it("should prepare an IMS bearer token connection with sessionInfo", async () => {
      const actual = auth._prepareConnectionParameters(
        "ImsBearerToken",
        { host: "host" },
        { traceAPICalls: true },
        "ims-token",
      );
      expect(actual).to.be.an.instanceof(ConnectionParameters);
      expect(actual._credentials._type).to.equal("ImsBearerToken");
      expect(actual._options.sessionInfo).to.equal(true);
      expect(actual._options.traceAPICalls).to.equal(true);
    });

    it("should prepare an S2S connection from the generated bearer token", async () => {
      const actual = auth._prepareConnectionParameters(
        "ImsServerToServer",
        { host: "host" },
        { traceAPICalls: true },
        "minted-token",
      );
      expect(actual).to.be.an.instanceof(ConnectionParameters);
      // S2S reuses the IMS bearer path once the token has been generated.
      expect(actual._credentials._type).to.equal("ImsBearerToken");
      expect(actual._options.sessionInfo).to.equal(true);
    });

    it("should prepare an Adobe ID connection from the signed-in bearer token", async () => {
      const actual = auth._prepareConnectionParameters(
        "ImsBrowser",
        { host: "host" },
        {},
        "signed-in-token",
      );
      expect(actual._credentials._type).to.equal("ImsBearerToken");
      expect(actual._options.sessionInfo).to.equal(true);
    });
  });

  describe("list", () => {
    it("should map instances to redacted rows sorted by alias", () => {
      auth.instances = {
        staging: { host: "http://stg", user: "ops", password: "s3cret" },
        prod: { host: "http://prod", user: "admin", password: "p4ss" },
      };
      auth.instanceIds = Object.keys(auth.instances);

      const rows = auth.list();

      expect(rows).to.deep.equal([
        {
          alias: "prod",
          host: "http://prod",
          user: "admin",
          method: "UserPassword",
        },
        {
          alias: "staging",
          host: "http://stg",
          user: "ops",
          method: "UserPassword",
        },
      ]);
    });

    it("should never expose the stored password", () => {
      auth.instances = {
        prod: { host: "http://prod", user: "admin", password: "p4ss" },
      };
      auth.instanceIds = Object.keys(auth.instances);

      const rows = auth.list();

      expect(JSON.stringify(rows)).to.not.include("p4ss");
      expect(rows[0]).to.not.have.property("password");
    });

    it("should keep the four fields of an instance stored as null", () => {
      // An aio config edited by hand can hold null instead of an instance
      auth.instances = { broken: null };
      auth.instanceIds = Object.keys(auth.instances);

      expect(auth.list()).to.deep.equal([
        { alias: "broken", host: null, user: null, method: "Unknown" },
      ]);
    });

    it("should return an empty array when no instances are configured", () => {
      auth.instances = {};
      auth.instanceIds = [];
      expect(auth.list()).to.deep.equal([]);
    });
  });

  describe("_methodOf", () => {
    it("should return the stored authMethod", () => {
      expect(
        auth._methodOf({ authMethod: "ImsBearerToken", password: "x" }),
      ).to.equal("ImsBearerToken");
    });

    it("should return UserPassword when a password is present", () => {
      expect(auth._methodOf({ password: "x" })).to.equal("UserPassword");
    });

    it("should return Unknown when no password is present", () => {
      expect(auth._methodOf({ user: "admin" })).to.equal("Unknown");
      expect(auth._methodOf({})).to.equal("Unknown");
    });
  });
});
