/**
 * Endpoint to login via Adobe ID through IMS.
 * @type {string}
 */
const SIGN_IN_PATH = "/nms/imslogin.jssp";

/**
 * Same type as a Client Console login, instead of a web session cookie.
 * @type {string}
 */
const SIGN_IN_QUERY = "?type=console";

/**
 * Regex to catch the token received by the browser
 * @type {RegExp}
 */
const TOKEN_PATTERN = /xtk:IMSLogon:([\w.-]+)/;

/**
 * Time left to the user to sign in
 * @type {number}
 */
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Browsers tried by Playwright, in order. Edge first because it is the default on Win.
 * @type {Array<string|undefined>}
 */
const BROWSER_CHANNELS = ["msedge", "chrome", undefined];

/**
 * URL of the instance page where the user signs in with Adobe ID
 * @param {string} host - URL of the Adobe Campaign instance
 * @returns {string} e.g. https://instance1.campaign.adobe.com/nms/imslogin.jssp?type=console
 */
export function signInUrl(host) {
  return new URL(SIGN_IN_PATH + SIGN_IN_QUERY, host).href;
}

/**
 * Adapter for Playwright (playwright-core). Opens a browser window on the instance
 * sign-in page and returns the IMS access token of the Adobe ID the user signs
 * in with. A browser is needed because the IMS client belongs to the instance:
 * IMS only redirects to the instance, not to a local port like aio
 *
 * @class BrowserAdapter
 * @since 1.10.0
 */
class BrowserAdapter {
  /**
   * @param {Function} [loadPlaywright] - () => Promise of the playwright-core
   *   module, loaded on sign-in only so other commands do not pay for it
   */
  constructor(loadPlaywright) {
    this.loadPlaywright = loadPlaywright || (() => import("playwright-core"));
  }

  /**
   * Opens `<host>/nms/imslogin.jssp?type=console` in a new browser window,
   * waits for the user to sign in, and closes the window.
   *
   * @param {string} host - URL of the Adobe Campaign instance
   * @param {number} [timeoutMs] - time left to the user to sign in
   * @returns {Promise<string>} the IMS access token
   * @throws {Error} if no browser starts, the window is closed, the sign-in
   *   times out, or the instance answers without a token
   */
  async signIn(host, timeoutMs = SIGN_IN_TIMEOUT_MS) {
    const { chromium } = await this.loadPlaywright();
    const browser = await launchInstalledBrowser(chromium);
    try {
      const page = await browser.newPage();
      // Listen before navigating, so a fast redirect is not missed
      const [response] = await Promise.all([
        page.waitForResponse(isSignInCallback, { timeout: timeoutMs }),
        page.goto(signInUrl(host)),
      ]);
      return await readToken(response);
    } finally {
      await browser.close();
    }
  }
}

/**
 * Launches the first browser available in {@link BROWSER_CHANNELS}, in a
 * visible window since the user types a password and may answer an MFA.
 * @param {object} chromium - the playwright-core chromium launcher
 * @returns {Promise<object>} the playwright Browser
 * @throws {Error} listing why each browser failed to launch
 */
async function launchInstalledBrowser(chromium) {
  const failures = [];
  for (const channel of BROWSER_CHANNELS) {
    try {
      // eslint-disable-next-line no-await-in-loop -- the first browser that starts is used
      return await chromium.launch({ channel, headless: false });
    } catch (error) {
      failures.push(
        `${channel ?? "chromium"}: ${error.message.split("\n")[0]}`,
      );
    }
  }
  throw new Error(`no browser could be launched (${failures.join("; ")})`);
}

/**
 * True for the response of the instance once IMS sent the user back with an
 * authorization code.
 * @param {object} response - a playwright Response
 * @returns {boolean} true for the sign-in callback
 */
function isSignInCallback(response) {
  const url = new URL(response.url());
  return url.pathname === SIGN_IN_PATH && url.searchParams.has("code");
}

/**
 * Extracts the IMS access token from the sign-in callback. On an IMS error the
 * instance redirects to imslogout.jssp instead, and logs the reason.
 * @param {object} response - the playwright Response of the sign-in callback
 * @returns {Promise<string>} the IMS access token
 * @throws {Error} if the response holds no token
 */
async function readToken(response) {
  const match = response.ok()
    ? (await response.text()).match(TOKEN_PATTERN)
    : null;
  if (!match) {
    throw new Error(
      `${SIGN_IN_PATH} answered HTTP ${response.status()} without an IMS access token, the instance logs hold the IMS error`,
    );
  }
  return match[1];
}

export default BrowserAdapter;
