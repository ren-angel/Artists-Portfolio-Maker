import type { FulfillmentState, PaymentState, ShippingChoice } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Order state machines (§3). Payment: awaiting → paid → (partially_)refunded,
   or awaiting → expired | canceled. A late confirmation may take an expired
   order to paid. Fulfillment moves forward only after payment, except a
   cancel, which is allowed until delivery. Together they give the status
   buyer and artist see (orderStatus in @doodallery/shared). */

const paidStates: PaymentState[] = ["paid", "partially_refunded"];
export const isPaid = (p: PaymentState) => paidStates.includes(p);

export function assertCanConfirm(p: PaymentState) {
  assert(p === "awaiting" || p === "expired", 409, "invalid_transition");
}

export function assertCanRefund(p: PaymentState, amount: number, total: number, refunded: number) {
  assert(isPaid(p), 409, "invalid_transition");
  assert(amount > 0 && refunded + amount <= total, 400, "refund_too_large");
}

const forward: Record<Exclude<FulfillmentState, "canceled">, FulfillmentState[]> = {
  unfulfilled: [],
  preparing: ["unfulfilled"],
  shipped: ["unfulfilled", "preparing"],
  delivered: ["unfulfilled", "preparing", "shipped"],
  picked_up: ["unfulfilled", "preparing"],
};

/** Checks a fulfillment change against payment and the shipping method. */
export function assertFulfillment(
  o: { payment: PaymentState; fulfillment: FulfillmentState; method: ShippingChoice["method"] },
  to: FulfillmentState,
) {
  if (to === "canceled") {
    assert(!["delivered", "picked_up", "canceled"].includes(o.fulfillment), 409, "invalid_transition");
    assert(o.payment === "awaiting" || isPaid(o.payment), 409, "invalid_transition");
    return;
  }
  assert(isPaid(o.payment), 409, "payment_first");
  assert(forward[to].includes(o.fulfillment), 409, "invalid_transition");
  if (to === "shipped") assert(o.method === "ship", 409, "invalid_transition");
  if (to === "picked_up") assert(o.method === "pickup", 409, "invalid_transition");
}

/** A paid order with only digital items and nothing to ship is delivered at once. */
export const deliveredOnPayment = (items: { digital: boolean }[], method: ShippingChoice["method"]) =>
  method === "none" && items.every((i) => i.digital);
