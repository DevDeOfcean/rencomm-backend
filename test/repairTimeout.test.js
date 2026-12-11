import test from "node:test";
import assert from "node:assert/strict";
import {
  REPAIR_TIMEOUT_MS,
  isRepairTimedOut,
} from "../src/utils/repairTimeout.js";

test("repair requests do not time out before 30 minutes", () => {
  const now = new Date("2026-12-07T10:30:00.000Z");
  const createdAt = new Date(now.getTime() - REPAIR_TIMEOUT_MS + 1);

  assert.equal(isRepairTimedOut(createdAt.toISOString(), now), false);
});

test("repair requests time out at exactly 30 minutes", () => {
  const now = new Date("2026-12-07T10:30:00.000Z");
  const createdAt = new Date(now.getTime() - REPAIR_TIMEOUT_MS);

  assert.equal(isRepairTimedOut(createdAt.toISOString(), now), true);
});
