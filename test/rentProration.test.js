import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateLeaseRentDue,
  calculateRecurringRentDue,
  calculateTenantRentDue,
} from "../src/utils/rentProration.js";

test("prorates the first month by its actual calendar days, including move-in", () => {
  assert.equal(
    calculateRecurringRentDue(310, "2026-01-21", null, "2026-01-31"),
    110,
  );
});

test("prorates the final month by actual days, including move-out", () => {
  assert.equal(
    calculateRecurringRentDue(300, "2026-02-01", "2026-02-14", "2026-02-28"),
    150,
  );
});

test("uses each month's day count over a multi-month lease", () => {
  assert.equal(
    calculateRecurringRentDue(868, "2026-01-31", "2026-02-01", "2026-02-28"),
    59,
  );
});

test("does not accrue rent before a future lease starts", () => {
  assert.equal(
    calculateRecurringRentDue(300, "2026-02-01", null, "2026-01-31"),
    0,
  );
});

test("preserves fixed rent for non-recurring leases and supports legacy tenants", () => {
  assert.equal(
    calculateLeaseRentDue(
      { isRecurring: false, rentAmount: 600, startDate: "2026-01-20" },
      "2026-01-21",
    ),
    600,
  );
  assert.equal(
    calculateTenantRentDue(
      { rentAmount: 310, contractStartDate: "2026-01-21" },
      "2026-01-31",
    ),
    110,
  );
});
