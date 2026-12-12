/** Every number the service worker works to. Times are seconds unless the name says `Ms`. */
export interface Limits {
  generateInFlight: number;
  generateQueue: number;
  lookupInFlight: number;
  lookupQueue: number;
  lookupTimeoutMs: number;
  generateTimeoutMs: number;
  healthTimeoutMs: number;
  /** How long a title is kept. */
  titleTtl: number;
  /** How long one look up answer is reused for other videos with the same prefix. */
  bucketTtl: number;
  maxTitles: number;
  maxNones: number;
  maxBuckets: number;
  maxPending: number;
  /** Entries read from one look up answer; the rest are ignored. */
  maxBucketEntries: number;
  maxBodyChars: number;
  /** Stop time after a failure when the server named none, and the longest stop honoured. */
  defaultBackoff: number;
  maxBackoff: number;
  /** Bounds for a `none` retry time the server named, and the value used when it named none. */
  noneMin: number;
  noneMax: number;
  noneDefault: number;
  needDefault: number;
  pendingMin: number;
  pendingMax: number;
  pendingDefault: number;
  /** Answer for a request that was dropped from a full queue or made stale by a settings change. */
  droppedRetry: number;
  /** `none` time after an answer the extension refused to show, or an error status. */
  refusedRetry: number;
  /** `none` time for a request the server called malformed or refused to serve. */
  badRequestRetry: number;
  /** `none` time for something that can never be titled (a malformed video id). */
  far: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  generateInFlight: 2,
  generateQueue: 30,
  lookupInFlight: 4,
  lookupQueue: 100,
  lookupTimeoutMs: 10_000,
  // Chrome stops a service worker whose fetch() has had no response for 30 seconds.
  generateTimeoutMs: 25_000,
  healthTimeoutMs: 8_000,
  titleTtl: 6 * 3600,
  bucketTtl: 180,
  maxTitles: 1500,
  maxNones: 3000,
  maxBuckets: 2000,
  maxPending: 200,
  maxBucketEntries: 500,
  maxBodyChars: 1_000_000,
  defaultBackoff: 300,
  maxBackoff: 3600,
  noneMin: 60,
  noneMax: 7 * 86400,
  noneDefault: 3600,
  needDefault: 600,
  pendingMin: 5,
  pendingMax: 900,
  pendingDefault: 10,
  droppedRetry: 20,
  refusedRetry: 600,
  badRequestRetry: 3600,
  far: 30 * 86400,
});
