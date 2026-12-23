import fs from "node:fs";
import path from "node:path";

/**
 * Writes a file and creates its missing parent folders, which fs.writeFileSync does not do.
 *
 * @param {string} filePath - File to write, overwritten if it exists
 * @param {string} content - Text to write
 */
export function writeFileWithDirs(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}
