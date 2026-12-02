/* Notifications: the transactional mail outbox shared by commission
   requests, series follows, chapter notices and the Mail Club. */
export { enqueue, enqueueSelect, deliver, pruneOutbox, type Outgoing } from "./application/outbox.ts";
export { nextAttemptDelay, OUTBOX_MAX_ATTEMPTS } from "./domain/retry.ts";
