import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateDiscountedPrice,
  calculateSubscriptionPrice,
  isPromoCodeValidForPlan,
} from "../src/utils/subscriptionPricing.js";

test("calculates original, discounted, and final plan prices", () => {
  assert.equal(calculateDiscountedPrice(499, 20), 399.2);
  assert.deepEqual(
    calculateSubscriptionPrice(
      { price: 500, discountPercent: 10 },
      { discountPercent: 20 },
    ),
    { originalAmount: 500, discountAmount: 140, amount: 360 },
  );
});

test("validates promo-code schedule, status, plan, and redemption cap", () => {
  const now = new Date("2026-12-07T10:00:00.000Z");
  const promo = {
    status: "Active",
    planId: "plan-a",
    startsAt: "2026-12-01T00:00:00.000Z",
    endsAt: "2026-12-31T23:59:59.000Z",
    maxRedemptions: 5,
    redemptionCount: 4,
  };

  assert.equal(isPromoCodeValidForPlan(promo, "plan-a", now), true);
  assert.equal(isPromoCodeValidForPlan(promo, "plan-b", now), false);
  assert.equal(
    isPromoCodeValidForPlan({ ...promo, redemptionCount: 5 }, "plan-a", now),
    false,
  );
});
