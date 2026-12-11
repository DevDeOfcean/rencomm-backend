import test from "node:test";
import assert from "node:assert/strict";
import { getSubscriptionEndDate } from "../src/utils/subscriptionPeriod.js";

test("subscription end date follows the selected billing period", () => {
  const start = new Date("2026-01-15T10:00:00.000Z");
  assert.equal(
    getSubscriptionEndDate(start, "Monthly").toISOString(),
    "2026-02-15T10:00:00.000Z",
  );
  assert.equal(
    getSubscriptionEndDate(start, "Annual").toISOString(),
    "2027-01-15T10:00:00.000Z",
  );
});

test("monthly billing clamps to the last day of shorter months", () => {
  assert.equal(
    getSubscriptionEndDate(new Date("2026-01-31T10:00:00.000Z"), "Monthly")
      .toISOString(),
    "2026-02-28T10:00:00.000Z",
  );
});
