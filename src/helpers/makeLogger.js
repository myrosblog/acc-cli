// npm
import fs from "node:fs";
import path from "node:path";
import winston from "winston";
// sdk
import AioLogger from "@adobe/aio-lib-core-logging";

/**
 * Every npm log level, used to route the whole console stream to stderr.
 * @type {string[]}
 */
const ALL_LEVELS = [
  "error",
  "warn",
  "info",
  "http",
  "verbose",
  "debug",
  "silly",
];

/**
 * Builds the "acc" logger: diagnostics on stderr, filtered by AIO_LOG_LEVEL (default "info"),
 * and every level in a rotating `acc.log` for audit. stdout is reserved for command results.
 *
 * @param {string} [cacheDir] oclif cache dir, where acc.log goes. No file without it, or with `ACC_NO_FILE_LOG=1`
 * @returns {AioLogger} a new logger instance
 */
export default function makeLogger(cacheDir) {
  const consoleLevel = process.env.AIO_LOG_LEVEL || "info";
  const transports = [
    // All console output goes to stderr so stdout carries only command results.
    new winston.transports.Console({
      level: consoleLevel,
      stderrLevels: ALL_LEVELS,
    }),
  ];

  if (cacheDir && process.env.ACC_NO_FILE_LOG !== "1") {
    // winston's File transport does not create parent dirs.
    fs.mkdirSync(cacheDir, { recursive: true });
    transports.push(
      new winston.transports.File({
        level: "silly", // always capture the full trace, whatever the console level
        filename: path.join(cacheDir, "acc.log"),
        maxsize: 1024 * 1024, // 1 MB
        maxFiles: 5,
        tailable: true,
      }),
    );
  }

  // "silly" lets every message reach the file: each transport then filters by its own level
  return AioLogger("acc", { level: "silly", transports });
}
