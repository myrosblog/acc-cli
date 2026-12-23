import fs from "node:fs";
import path from "node:path";
import { expect } from "chai";
import tmp from "tmp";
import { writeFileWithDirs } from "../../../src/helpers/writeFileWithDirs.js";

describe("helpers/writeFileWithDirs", () => {
  let dir;

  beforeEach(() => {
    dir = tmp.dirSync({ unsafeCleanup: true }).name;
  });

  it("should create the missing parent folders", () => {
    const file = path.join(dir, "a", "b", "file.js");

    writeFileWithDirs(file, "content");

    expect(fs.readFileSync(file, "utf8")).to.equal("content");
  });

  it("should overwrite an existing file", () => {
    const file = path.join(dir, "file.js");
    fs.writeFileSync(file, "a longer first content");

    writeFileWithDirs(file, "second");

    expect(fs.readFileSync(file, "utf8")).to.equal("second");
  });
});
