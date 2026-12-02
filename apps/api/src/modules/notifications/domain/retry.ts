/* Delivery retry policy for queued mail. Pure. */

/** After this many failed attempts a message stops retrying and stays
    visible in the outbox for an operator. */
export const OUTBOX_MAX_ATTEMPTS = 10;

/** Exponential backoff in seconds: 1, 2, 4 … minutes, capped at six hours. */
export const nextAttemptDelay = (attempts: number) => Math.min(60 * 2 ** Math.max(0, attempts - 1), 6 * 3600);
