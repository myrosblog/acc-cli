import { expect } from "chai";
import sinon from "sinon";
import BrowserAdapter, {
  signInUrl,
} from "../../../src/adapters/BrowserAdapter.js";

const HOST = "https://instance1.campaign.adobe.com";
const CALLBACK_URL = `${HOST}/nms/imslogin.jssp?type=console&code=abc`;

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
 * Fake playwright-core module whose browser answers with the given response.
 * @param {object} [options] - response, or waitForResponse to override it
 * @returns {{ load: Function, chromium: object, browser: object, page: object }} the fakes
 */
const makePlaywright = ({
  response = makeResponse(),
  waitForResponse,
} = {}) => {
  const page = {
    waitForResponse: waitForResponse || sinon.stub().resolves(response),
    goto: sinon.stub().resolves(),
  };
  const browser = {
    newPage: sinon.stub().resolves(page),
    close: sinon.stub().resolves(),
  };
  const chromium = { launch: sinon.stub().resolves(browser) };
  return { load: sinon.stub().resolves({ chromium }), chromium, browser, page };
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

      expect(playwright.chromium.launch).to.be.a("function");
    });
  });

  describe("signIn", () => {
    it("should open the console sign-in page and return the IMS access token", async () => {
      const { load, chromium, browser, page } = makePlaywright();
      const adapter = new BrowserAdapter(load);

      const token = await adapter.signIn(HOST);

      expect(token).to.equal("eyJh.eyJp.sig_-1");
      expect(chromium.launch).to.have.been.calledOnceWith({
        channel: "msedge",
        headless: false,
      });
      expect(page.goto).to.have.been.calledOnceWith(
        `${HOST}/nms/imslogin.jssp?type=console`,
      );
      expect(page.waitForResponse.firstCall.args[1]).to.deep.equal({
        timeout: 5 * 60 * 1000,
      });
      expect(browser.close).to.have.been.calledOnce;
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
      const { load, chromium, browser } = makePlaywright();
      chromium.launch
        .onFirstCall()
        .rejects(new Error("Chromium distribution 'msedge' is not found\nmore"))
        .onSecondCall()
        .rejects(new Error("Chromium distribution 'chrome' is not found"))
        .onThirdCall()
        .resolves(browser);
      const adapter = new BrowserAdapter(load);

      await adapter.signIn(HOST);

      expect(chromium.launch.secondCall.args[0].channel).to.equal("chrome");
      expect(chromium.launch.thirdCall.args[0]).to.deep.equal({
        channel: undefined,
        headless: false,
      });
    });

    it("should list why each browser failed to launch", async () => {
      const { load, chromium } = makePlaywright();
      chromium.launch.rejects(new Error("not found\nstack details"));
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith(
        "no browser could be launched (msedge: not found; chrome: not found; chromium: not found)",
      );
    });

    it("should reject and close the browser when the instance redirects without a token", async () => {
      const response = makeResponse({ ok: false, status: 302 });
      const { load, browser } = makePlaywright({ response });
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith(/HTTP 302/);
      expect(response.text).not.to.have.been.called;
      expect(browser.close).to.have.been.calledOnce;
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
      const { load, browser } = makePlaywright({
        waitForResponse: sinon.stub().rejects(new Error("Timeout exceeded")),
      });
      const adapter = new BrowserAdapter(load);

      await expect(adapter.signIn(HOST)).to.be.rejectedWith("Timeout exceeded");
      expect(browser.close).to.have.been.calledOnce;
    });
  });
});
