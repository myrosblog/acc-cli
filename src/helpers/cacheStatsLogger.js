/** Counters logged for each cache, in display order. */
const COUNTERS = [
  "reads",
  "writes",
  "removals",
  "clears",
  "memoryHits",
  "storageHits",
  "loads",
  "saves",
];

/**
 * Logs the SDK counters (reads, writes, hits...) of the entity, option and method caches.
 * `_stats` is private, but the SDK has no public getter for it.
 *
 * @param {AioLogger} logger the logger to write cache stats to
 * @param {Client} client the acc-js-sdk client returned by sdk.init()
 * @returns {void}
 */
export default function logCacheStats(logger, client) {
  const caches = {
    entityCache: client._entityCache,
    methodCache: client._methodCache,
    optionCache: client._optionCache,
  };
  for (const [name, cache] of Object.entries(caches)) {
    const stats = cache?._stats;
    if (!stats) {
      continue;
    }
    const counters = COUNTERS.map((key) => `${key}=${stats[key]}`).join(" ");
    logger.verbose(`CACHE-Stats📊 ${name} ${counters}`);
  }
}
