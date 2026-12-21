import { expect } from "chai";
import sinon from "sinon";
import fs from "node:fs";
import path from "node:path";
import tmp from "tmp";
import BrowserAdapter, {
  signInUrl,
} from "../../../src/adapters/BrowserAdapter.js";

const HOST = "https://instance1.campaign.adobe.com";
const CALLBACK_URL = `${HOST}/nms/imslogin.jssp?type=console&code=abc`;
const LAUNCH_OPTIONS = {
  headless: false,
  ignoreDefaultArgs: ["--use-mock-keychain", "--password-store=basic"],
};

/**
 * Fake playwright Response of the sign-in callback.
 * @param {object} [overrides] - url, ok, status, body
 * @returns {object} a playwright-like Response
 */
const makeResponse = ({
  url = CALLBACK_URL,
  ok = true,
  status = 200,
  body = '<script>window.location = "xtk:IMSLogon:eyJh.eyJp.sig_-1";</script>',
} = {}) => ({
  url: () => url,
  ok: () => ok,
  status: () => status,
  text: sinon.stub().resolves(body),
});

/**
 * Fake playwright-core module whose persistent context answers with the given response.
 * @param {object} [options] - response, waitForResponse to override it, and
 *   openPages: the tabs open when the context starts
 * @returns {{ load: Function, chromium: object, context: object, page: object }} the fakes
 */
const makePlaywright = ({
  response = makeResponse(),
  waitForResponse,
  openPages,
} = {}) => {
  const page = {
    waitForResponse: waitForResponse || sinon.stub().resolves(response),
    goto: sinon.stub().resolves(),
  };
  const context = {
    pages: sinon.stub().returns(openPages ?? [page]),
    newPage: sinon.stub().resolves(page),
    close: sinon.stub().resolves(),
  };
  const chromium = { launchPersistentContext: sinon.stub().resolves(context) };
  return { load: sinon.stub().resolves({ chromium }), chromium, context, page };
};

describe("BrowserAdapter", () => {
  describe("signInUrl", () => {
    it("should point at the console sign-in page of the instance", () => {
      expect(signInUrl(HOST)).to.equal(
        `${HOST}/nms/imslogin.jssp?type=console`,
      );
    });

    it("should ignore a path or trailing slash in the host", () => {
      expect(signInUrl(`${HOST}/view/home/`)).to.equal(
        `${HOST}/nms/imslogin.jssp?type=console`,
      );
    });
  });

  describe("constructor", () => {
    it("should load playwright-core by default", async () => {
      const adapter = new BrowserAdapter();

      const playwright = await adapter.loadPlaywright();

      expect(playwright.chromium.launchPersistentContext).to.be.a("function");
    });

    it("should use a temporary profile by default", () => {
      expect(new BrowserAdapter().profilesDir).to.equal("");
    });
  });

  describe("profileDir", () => {
    it("should give each instance host its own directory", () => {
      const adapter = new BrowserAdapter(undefined, "/cache");

      expect(adapter.profileDir(`${HOST}/view/home/`)).to.equal(
        path.join("/cache", "instance1.campaign.adobe.com"),
      );
      expect(
        adapter.profileDir("https://instance2.campaign.adobe.com"),
      ).to.equal(path.join("/cache", "instance2.campaign.adobe.com"));
    });

    it("should encode the port, not allowed in a Windows directory name", () => {
      const adapter = new BrowserAdapter(undefined, "/cache");

      expect(adapter.profileDir("http://localhost:8081")).to.equal(
        path.join("/cache", "localhost%3A8081"),
      );
    });

    it("should be empty for a temporary profile", () => {
      expect(new BrowserAdapter().profileDir(HOST)).to.equal("");
    });
  });

  describe("signIn", () => {
    it("should open the console sign-in page and return the IMS access token", async () => {
      const { load, chromium, context, page } = makePlaywright();
      const adapter = new BrowserAdapter(load);

      const token = await adapter.signIn(HOST);

      expect(token).to.equal("eyJh.eyJp.sig_-1");
      // An empty directory makes Playwright create a temporary profile
      expect(chromium.launchPersistentContext).to.have.been.calledOnceWith("", {
        channel: "msedge",
        ...LAUNCH_OPTIONS,
      });
      expect(context.newPage).not.to.have.been.called;
      expect(page.goto).to.have.been.calledOnceWith(
        `${HOST}/nms/imslogin.jssp?type=console`,
      );
      expect(page.waitForResponse.firstCall.args[1]).to.deep.equal({
        timeout: 5 * 60 * 1000,
      });
      expect(context.close).to.have.been.calledOnce;
    });

    it("should keep a profile per instance and browser, owner only", async () => {
      const cacheDir = tmp.dirSync({ unsafeCleanup: true });
      const profilesDir = path.join(cacheDir.name, "browser-profile");
      const instanceDir = path.join(
        profilesDir,
        "instance1.campaign.adobe.com",
      );
      const { load, chromium, context } = makePlaywright();
      chromium.launchPersistentContext
        .onFirstCall()
        .rejects(new Error("Chromium distribution 'msedge' is not found"))
        .onSecondCall()
        .resolves(context);
      const adapter = new BrowserAdapter(load, profilesDir);

      await adapter.signIn(HOST);

      expect(chromium.launchPersistentContext.firstCall.args[0]).to.equal(
        path.join(instanceDir, "msedge"),
      );
      expect(chromium.launchPersistentContext.secondCall.args[0]).to.equal(
        path.join(instanceDir, "chrome"),
      );
      // Windows has no POSIX permissions
      if (process.platform !== "win32") {
        expect(fs.statSync(profilesDir).mode & 0o777).to.equal(0o700);
        expect(fs.statSync(instanceDir).mode & 0o777).to.equal(0o700);
      }
      cacheDir.removeCallback();
    });

    it("should open a tab when the context starts without one", async () => {
      const { load, context, page } = makePlaywright({ openPages: [] });
      const adapter = new BrowserAdapter(load);

      await adapter.signIn(HOST);

      expect(context.newPage).to.have.been.calledOnce;
      expect(page.goto).to.have.been.calledOnce;
    });

    it("should pass a custom timeout", async () => {
      const { load, page } = makePlaywright();
      const adapter = new BrowserAdapter(load);

      await adapter.signIn(HOST, 1000);

      expect(page.waitForResponse.firstCall.args[1]).to.deep.equal({
        timeout: 1000,
      });
    });

    it("should only wait for the instance callback carrying a code", async () => {
      const { load, page } = makePlaywright();
      const adapter = new BrowserAdapter(load);
      await adapter.signIn(HOST);
      const isSignInCallback = page.waitForResponse.firstCall.args[0];
      const responseAt = (url) => ({ url: () => url });

      expect(isSignInCallback(responseAt(CALLBACK_URL))).to.be.true;
      expect(
        isSignInCallback(responseAt(`${HOST}/nms/imslogin.jssp?type=console`)),
      ).to.be.false;
      expect(
        isSignInCallback(
          responseAt(
            `https://ims-na1.adobelogin.com/ims/authorize/v1?code=x&redirect_uri=${encodeURIComponent(CALLBACK_URL)}`,
          ),
        ),
      ).to.be.false;
    });

    it("should fall back to Chrome, then to the Playwright Chromium", async () => {
      const { load, chromium, context } = makePlaywright();
      chromium.launchPersistentContext
        .onFirstCall()
        .rejects(new Error("Chromium distribution 'msedge' is not found\nmore"))
        .onSecondCall()
        .rejects(new Error("Chromium distribution 'chrome' is not found"))
        .onThirdCall()
        .resolves(context);
      const adapter = new BrowserAdapter(load);

      await adapter.signIn(HOST);

      expect(
        chromium.launchPersistentContext.secondCall.args[1].channel,
      ).to.equal("chrome");
      expect(chromium.launchPersistentContext.thirdCall.args).to.deep.equal([
        "",
        { channel: undefined, ...LAUNCH_OPTIONS },
      ]);
    });

    it("should list why each browser failed to launch", async () => {
      const { load, chromium } = makePlaywright();
      chromium.launchPersistentContext.rejects(
        new Error("not found\nstack details"),
      );
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith(
        "no browser could be launched (msedge: not found; chrome: not found; chromium: not found)",
      );
    });

    it("should reject and close the browser when the instance redirects without a token", async () => {
      const response = makeResponse({ ok: false, status: 302 });
      const { load, context } = makePlaywright({ response });
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith(/HTTP 302/);
      expect(response.text).not.to.have.been.called;
      expect(context.close).to.have.been.calledOnce;
    });

    it("should reject when the page holds no token", async () => {
      const response = makeResponse({ body: "<html></html>" });
      const { load } = makePlaywright({ response });
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith(
        /HTTP 200 without an IMS access token/,
      );
    });

    it("should reject and close the browser when the sign-in times out", async () => {
      const { load, context } = makePlaywright({
        waitForResponse: sinon.stub().rejects(new Error("Timeout exceeded")),
      });
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith("Timeout exceeded");
      expect(context.close).to.have.been.calledOnce;
    });
  });
});
