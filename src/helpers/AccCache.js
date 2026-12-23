import fs from "node:fs";
import path from "node:path";
// acc
import { codes } from "./AccErrors.js";
const { CACHE_CONSTR_DIR_MISSING } = codes;

/**
 * File cache given to acc-js-sdk as its `storage`: one JSON file per key.
 *
 * @class AccCache
 */
class AccCache {
  /**
   * @param {string} dir - directory holding the cache files
   * @throws {CACHE_CONSTR_DIR_MISSING} if dir is missing or not a string
   */
  constructor(dir) {
    if (!dir || typeof dir !== "string") {
      throw new CACHE_CONSTR_DIR_MISSING();
    }
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  /**
   * Maps a cache key to a file path. The SDK keys hold ":" and "/" (endpoint, schema id): unescaped,
   * they would fail with ENOENT, an error the SDK swallows.
   * @since 1.1.2
   * @param {string} key - the cache key to map
   * @returns {string} the filesystem path for the cache key
   */
  _path(key) {
    return path.join(this.dir, `${encodeURIComponent(key)}.json`);
  }

  /**
   * Reads a cached value.
   *
   * @param {string} key - Key set by acc-js-sdk
   * @returns {Promise<string | undefined>} The cached text, undefined when missing or unreadable
   */
  async getItem(key) {
    try {
      return await fs.promises.readFile(this._path(key), "utf8");
    } catch {
      return undefined;
    }
  }

  /**
   * Writes a value.
   *
   * @param {string} key - Key set by acc-js-sdk
   * @param {string} value - Text to cache
   */
  async setItem(key, value) {
    await fs.promises.writeFile(this._path(key), value, "utf8");
  }

  /**
   * Deletes a value. A missing value is not an error.
   *
   * @param {string} key - Key set by acc-js-sdk
   */
  async removeItem(key) {
    try {
      await fs.promises.rm(this._path(key), { force: true });
    } catch {}
  }
}

export default AccCache;
