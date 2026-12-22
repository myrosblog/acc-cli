import { generateAccessToken, invalidateCache } from "@adobe/aio-lib-core-auth";

/**
 * Wraps `@adobe/aio-lib-core-auth` to generate OAuth Server-to-Server tokens, and to stub it in tests.
 * The library only caches tokens in memory: AccAuth persists them between CLI calls.
 *
 * @class ImsAuthAdapter
 * @since 1.5.0
 */
class ImsAuthAdapter {
  /**
   * Generates an IMS access token via the OAuth Server-to-Server (client
   * credentials) grant. Returns the full IMS token response.
   *
   * @param {object} params the IMS OAuth2 client credentials
   * @param {string} params.clientId - IMS OAuth2 client id (API Key)
   * @param {string} params.clientSecret - IMS OAuth2 client secret
   * @param {string} params.orgId - IMS org id, e.g. "<id>@AdobeOrg"
   * @param {string[]} [params.scopes] - array of scope strings
   * @param {string} [imsEnv] - "prod" (default) or "stage"
   * @returns {Promise<{access_token: string, token_type: string, expires_in: number}>}
   *   the IMS token response (expires_in is in seconds)
   */
  async generateAccessToken(params, imsEnv) {
    return generateAccessToken(params, imsEnv);
  }

  /**
   * Clears the library's in-process token cache.
   * @returns {void}
   */
  invalidateCache() {
    return invalidateCache();
  }
}

export default ImsAuthAdapter;
