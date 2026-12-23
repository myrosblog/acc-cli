import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { expect } from "chai";
import sinon from "sinon";
import AccInstancePush from "../../../src/services/instance/AccInstancePush.js";
import InstancePush from "../../../src/commands/instance/push.js";

describe("InstancePush", () => {
  let projectPath, scriptPath;

  beforeEach(() => {
    projectPath = fs.mkdtempSync(join(os.tmpdir(), "acc-push-cmd-"));
    scriptPath = join(projectPath, "cus", "myScript.js");
    fs.mkdirSync(join(projectPath, "cus"));
    fs.writeFileSync(scriptPath, "// content");
  });

  afterEach(() => {
    fs.rmSync(projectPath, { recursive: true, force: true });
    sinon.restore();
  });

  it("should require the file argument", () => {
    expect(InstancePush.args.file.required).to.be.true;
  });

  it("should insert or update by default", () => {
    expect(InstancePush.flags.operation.default).to.equal("insertOrUpdate");
  });

  it("should check conflicts by default", () => {
    expect(InstancePush.flags.force.default).to.be.false;
  });

  it("should accept any operation", async () => {
    const connect = sinon
      .stub(InstancePush.prototype, "connect")
      .callsFake(async (flags) => ({
        client: {},
        config: { schemas: [] },
        flags,
      }));
    sinon.stub(AccInstancePush.prototype, "push").resolves(true);
    sinon.stub(InstancePush.prototype, "log");

    await InstancePush.run([scriptPath, "--operation", "futureOperation"]);

    expect(connect.firstCall.args[0].operation).to.equal("futureOperation");
  });

  it("should have examples starting with the binary name", () => {
    for (const example of InstancePush.examples) {
      expect(example.command).to.match(/^<%= config.bin %> instance push /);
      expect(example.description).to.match(/^[A-Z].*\.$/);
    }
  });

  it("rejects a missing file without logging in", async () => {
    const connect = sinon.stub(InstancePush.prototype, "connect");

    await expect(
      InstancePush.run([join(projectPath, "missing.js")]),
    ).to.be.rejectedWith(/file not found/);
    expect(connect).to.not.have.been.called;
  });

  it("should push the file relative to the project path and print it", async () => {
    sinon.stub(InstancePush.prototype, "connect").resolves({
      client: {},
      config: { schemas: [] },
      flags: { path: projectPath, alias: "test" },
    });
    const push = sinon.stub(AccInstancePush.prototype, "push").resolves(true);
    const log = sinon.stub(InstancePush.prototype, "log");

    const result = await InstancePush.run([scriptPath, "--path", projectPath]);

    const relativePath = join("cus", "myScript.js");
    expect(push).to.have.been.calledOnceWith(relativePath);
    expect(log).to.have.been.calledOnceWith(relativePath);
    expect(result).to.deep.equal({ file: relativePath });
  });

  it("should exit with 1 when the file is not pushed", async () => {
    sinon.stub(InstancePush.prototype, "connect").resolves({
      client: {},
      config: { schemas: [] },
      flags: { path: projectPath, alias: "test" },
    });
    sinon.stub(AccInstancePush.prototype, "push").resolves(false);
    const log = sinon.stub(InstancePush.prototype, "log");

    await expect(
      InstancePush.run([scriptPath, "--path", projectPath]),
    ).to.be.rejected.and.eventually.have.nested.property("oclif.exit", 1);
    expect(log).to.not.have.been.called;
  });
});
