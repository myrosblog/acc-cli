import { expect } from "chai";
import sinon from "sinon";
import AccAuth from "../../../src/services/auth/AccAuth.js";
import AccConfig from "../../../src/services/config/AccConfig.js";
import AccInstanceWatch from "../../../src/services/instance/AccInstanceWatch.js";
import InstanceWatch from "../../../src/commands/instance/watch.js";
import { makeLogger } from "../../helpers.js";

describe("InstanceWatch", () => {
  afterEach(() => sinon.restore());

  it("should have correct description", () => {
    expect(InstanceWatch.description).to.include("Watch decomposed files");
    expect(InstanceWatch.description).to.include("acc.config.json");
  });

  it("should have correct examples", () => {
    expect(InstanceWatch.examples).to.be.an("array");
    expect(InstanceWatch.examples.length).to.be.at.least(1);
    expect(InstanceWatch.examples[0].command).to.include("instance watch");
    expect(InstanceWatch.examples[0].description).to.include("Watch");
  });

  it("should have inherited baseFlags from InstanceCommand", () => {
    expect(InstanceWatch.baseFlags.alias).to.exist;
    expect(InstanceWatch.baseFlags.path).to.exist;
    expect(InstanceWatch.baseFlags.config).to.exist;
  });

  it("should have debounce flag", () => {
    expect(InstanceWatch.flags.debounce).to.exist;
    expect(InstanceWatch.flags.debounce.description).to.include(
      "Debounce time in milliseconds",
    );
    expect(InstanceWatch.flags.debounce.default).to.equal(300);
  });

  it("should insert or update by default", () => {
    expect(InstanceWatch.flags.operation.default).to.equal("insertOrUpdate");
  });

  it("should check conflicts by default", () => {
    expect(InstanceWatch.flags.force.default).to.be.false;
  });

  it("should run and start watching", async () => {
    const argv = ["--alias", "test"];

    // Mock dependencies
    sinon.stub(AccAuth.prototype, "login").resolves({});

    sinon.stub(AccConfig.prototype, "init").resolves();

    // Mock AccConfig to return a config with schemas
    const configInstance = {
      schemas: [
        {
          schemaId: "xtk:javascript",
          filename:
            "/Admin/Config/JavaScript codes/{@namespace}/{@name}.meta.xml",
          decompose: {
            data: "/Admin/Config/JavaScript codes/{@namespace}/{@name}.js",
          },
        },
      ],
      accJsSdkOptions: {},
      alias: "test",
      configPath: "/fake/path/acc.config.json",
    };

    // Mock the makeConfig method to return our config
    sinon.stub(InstanceWatch.prototype, "makeConfig").returns({
      init: () => Promise.resolve(),
      accJsSdkOptions: {},
      alias: "test",
      schemas: configInstance.schemas,
    });

    // Mock client
    const mockClient = {
      NLWS: {
        xml: {
          xtkSession: {
            write: sinon.stub().resolves({}),
          },
        },
      },
    };

    // Mock AccInstanceWatch
    sinon.stub(AccInstanceWatch.prototype, "startWatching").resolves();

    // Mock connect to return the client and config
    sinon.stub(InstanceWatch.prototype, "connect").resolves({
      client: mockClient,
      config: configInstance,
    });

    // Run the command
    const result = await InstanceWatch.run(argv);

    expect(result).to.be.undefined;
    sinon.assert.calledOnce(AccInstanceWatch.prototype.startWatching);
  });

  it("should run with custom debounce value", async () => {
    const argv = ["--alias", "test", "--debounce", "500"];

    sinon.stub(AccAuth.prototype, "login").resolves({});

    sinon.stub(AccConfig.prototype, "init").resolves();

    const configInstance = {
      schemas: [
        {
          schemaId: "xtk:javascript",
          filename:
            "/Admin/Config/JavaScript codes/{@namespace}/{@name}.meta.xml",
          decompose: {
            data: "/Admin/Config/JavaScript codes/{@namespace}/{@name}.js",
          },
        },
      ],
      accJsSdkOptions: {},
      alias: "test",
      configPath: "/fake/path/acc.config.json",
    };

    const mockClient = {
      NLWS: {
        xml: {
          xtkSession: {
            write: sinon.stub().resolves({}),
          },
        },
      },
    };

    sinon.stub(AccInstanceWatch.prototype, "startWatching").resolves();

    sinon.stub(InstanceWatch.prototype, "connect").resolves({
      client: mockClient,
      config: configInstance,
    });

    const result = await InstanceWatch.run(argv);

    expect(result).to.be.undefined;
    sinon.assert.calledOnce(AccInstanceWatch.prototype.startWatching);

    // Check that custom debounce was passed
    sinon.assert.calledWith(AccInstanceWatch.prototype.startWatching, 500);
  });

  it("should exit with error when startWatching throws", async () => {
    const argv = ["--alias", "test"];

    sinon.stub(AccAuth.prototype, "login").resolves({});

    sinon.stub(AccConfig.prototype, "init").resolves();

    const configInstance = {
      schemas: [], // No schemas with decompose
      accJsSdkOptions: {},
      alias: "test",
      configPath: "/fake/path/acc.config.json",
    };

    const mockClient = {
      NLWS: {
        xml: {
          xtkSession: {
            write: sinon.stub().resolves({}),
          },
        },
      },
    };

    // Mock AccInstanceWatch to throw error
    const error = new Error("No schemas with 'decompose' configuration found");
    sinon.stub(AccInstanceWatch.prototype, "startWatching").rejects(error);

    sinon.stub(InstanceWatch.prototype, "connect").resolves({
      client: mockClient,
      config: configInstance,
    });

    // Mock the logger
    const logger = makeLogger();
    sinon.stub(InstanceWatch.prototype, "logger").get(() => logger);

    // Mock process.exit
    const processExitStub = sinon.stub(process, "exit");

    try {
      await InstanceWatch.run(argv);
      expect.fail("Should have exited with error");
    } catch {
      // May or may not throw
    } finally {
      expect(logger.error).to.have.been.calledOnceWith(error.message);
      expect(processExitStub.calledWith(1)).to.be.true;
    }
  });

  it("should handle SIGINT gracefully", async () => {
    const argv = ["--alias", "test"];

    sinon.stub(AccAuth.prototype, "login").resolves({});

    sinon.stub(AccConfig.prototype, "init").resolves();

    const configInstance = {
      schemas: [
        {
          schemaId: "xtk:javascript",
          filename:
            "/Admin/Config/JavaScript codes/{@namespace}/{@name}.meta.xml",
          decompose: {
            data: "/Admin/Config/JavaScript codes/{@namespace}/{@name}.js",
          },
        },
      ],
      accJsSdkOptions: {},
      alias: "test",
      configPath: "/fake/path/acc.config.json",
    };

    const mockClient = {
      NLWS: {
        xml: {
          xtkSession: {
            write: sinon.stub().resolves({}),
          },
        },
      },
    };

    sinon.stub(AccInstanceWatch.prototype, "startWatching").resolves();

    sinon.stub(InstanceWatch.prototype, "connect").resolves({
      client: mockClient,
      config: configInstance,
    });

    // Mock process.on
    const onStub = sinon.stub(process, "on");

    // Run the command
    await InstanceWatch.run(argv);

    // Check that SIGINT handler was set up
    expect(onStub.calledWith("SIGINT")).to.be.true;
  });

  it("should stop the watcher once and exit 0 on a signal", async () => {
    sinon.stub(InstanceWatch.prototype, "connect").resolves({
      client: {},
      config: {},
    });
    sinon.stub(AccInstanceWatch.prototype, "startWatching").resolves();
    const stopWatching = sinon
      .stub(AccInstanceWatch.prototype, "stopWatching")
      .resolves();
    // Capture the handlers instead of registering them on the test process.
    const onStub = sinon.stub(process, "on");
    const exitStub = sinon.stub(process, "exit");

    await InstanceWatch.run(["--alias", "test"]);
    const shutdown = onStub.withArgs("SIGTERM").firstCall.args[1];
    await shutdown();
    // A second signal arrives after the watcher is already released.
    await shutdown();

    expect(stopWatching).to.have.been.calledOnce;
    expect(exitStub).to.have.been.calledTwice;
    expect(exitStub).to.always.have.been.calledWith(0);
  });
});
