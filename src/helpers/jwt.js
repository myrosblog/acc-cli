// acc
import { codes } from "./AccErrors.js";
const { AUTH_DECODE_INVALID } = codes;

/**
 * Decodes a JWT into its header and payload WITHOUT verifying the signature.
 * Debugging aid only: never base a security decision on the result.
 *
 * @param {string} token - a JWT, e.g. an Adobe IMS access token ("eyJ…")
 * @returns {{header: object, payload: object}} the decoded JWT header and payload
 * @throws {AUTH_DECODE_INVALID} if the input is not a well-formed JWT
 */
export function decodeJwt(token) {
  if (typeof token !== "string" || token.length === 0) {
    throw new AUTH_DECODE_INVALID({
      messageValues: ["token must be a non-empty string"],
    });
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AUTH_DECODE_INVALID({
      messageValues: [`got ${parts.length} segment(s)`],
    });
  }
  return {
    header: decodeSegment(parts[0], "header"),
    payload: decodeSegment(parts[1], "payload"),
  };
}

/**
 * Decodes one base64url JWT segment as JSON. Buffer.from never throws on invalid bytes,
 * so a malformed segment is caught by JSON.parse.
 * @param {string} segment - a single base64url JWT segment
 * @param {string} label - "header" | "payload", used in the error message
 * @returns {object} the decoded segment
 * @throws {AUTH_DECODE_INVALID}
 */
function decodeSegment(segment, label) {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  try {
    return JSON.parse(json);
  } catch {
    throw new AUTH_DECODE_INVALID({
      messageValues: [`${label} is not base64url-encoded JSON`],
    });
  }
}

/**
 * Derives the expiry of a JWT payload: `iat` and `exp` in seconds (RFC 7519), or `created_at`
 * and `expires_in` in milliseconds (Adobe IMS). Missing claims give null.
 *
 * @param {object} payload - a decoded JWT payload
 * @param {number} [now] - reference time in ms (injectable for tests)
 * @returns {{ issuedAt: Date|null, expiresAt: Date|null, isExpired: boolean|null, expiresInMs: number|null }} serialized info
 */
export function summarizeExpiry(payload, now = Date.now()) {
  const p = payload || {};
  const issuedAtMs = toIssuedAtMs(p);
  const issuedAt = issuedAtMs === null ? null : new Date(issuedAtMs);
  const expiresAtMs = toExpiresAtMs(p);
  if (expiresAtMs === null) {
    return { issuedAt, expiresAt: null, isExpired: null, expiresInMs: null };
  }
  return {
    issuedAt,
    expiresAt: new Date(expiresAtMs),
    isExpired: expiresAtMs <= now,
    expiresInMs: expiresAtMs - now,
  };
}

/**
 * Issued-at time in ms: `iat` (RFC, seconds) then `created_at` (IMS, ms).
 * @param {object} p - decoded payload
 * @returns {number|null} the issued-at time in ms, or null if neither claim is present
 */
function toIssuedAtMs(p) {
  if (isNumeric(p.iat)) {
    return Number(p.iat) * 1000;
  }
  if (isNumeric(p.created_at)) {
    return Number(p.created_at);
  }
  return null;
}

/**
 * Expiry time in ms: `exp` (RFC, seconds), else `created_at + expires_in` (IMS, both in ms,
 * unlike the OAuth token response where `expires_in` is in seconds).
 * @param {object} p - decoded payload
 * @returns {number|null} the expiry time in ms, or null if neither claim is present
 */
function toExpiresAtMs(p) {
  if (isNumeric(p.exp)) {
    return Number(p.exp) * 1000;
  }
  if (isNumeric(p.created_at) && isNumeric(p.expires_in)) {
    return Number(p.created_at) + Number(p.expires_in);
  }
  return null;
}

/**
 * True when the value is a number, or a string that converts to a finite
 * number. Rejects the `Number("")===0` / `Number(null)===0` false positives.
 * @param {*} v - the value to test
 * @returns {boolean} true if the value is numeric, false otherwise
 */
function isNumeric(v) {
  if (v === null || v === undefined || v === "") {
    return false;
  }
  return Number.isFinite(Number(v));
}

/**
 * Renders an expiry summary as 3 lines: Issued at, Expires at, Status.
 * @param {{ issuedAt: Date|null, expiresAt: Date|null, isExpired: boolean|null, expiresInMs: number|null }} summary the serialized expiry info from {@link summarizeExpiry}
 * @returns {string} the humanized expiry summary
 */
export function formatExpiry(summary) {
  const issued = summary.issuedAt?.toISOString() ?? "-";
  const expires = summary.expiresAt?.toISOString() ?? "-";
  let status;
  if (summary.expiresAt === null) {
    status = "- no exp/created_at claim to determine expiry";
  } else if (summary.isExpired) {
    status = `⚠️ EXPIRED ${humanizeDuration(-summary.expiresInMs)} ago`;
  } else {
    status = `✅ valid, expires in ${humanizeDuration(summary.expiresInMs)}`;
  }
  return [
    `Issued at:  ${issued}`,
    `Expires at: ${expires}`,
    `Status:     ${status}`,
  ].join("\n");
}

/**
 * Renders a duration with its two largest non-zero units, e.g. "1d 3h" or "45m 10s".
 * Negative durations count as 0.
 * @param {number} ms the duration in milliseconds
 * @throws {TypeError} if ms is not a number
 * @throws {RangeError} if ms is NaN or infinite
 * @returns {string} the humanized duration
 */
function humanizeDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}
