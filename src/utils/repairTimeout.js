export const REPAIR_TIMEOUT_MS = 30 * 60 * 1000;

export const isRepairTimedOut = (createdAt, now = new Date()) => {
  const createdAtMs = Date.parse(createdAt);
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);

  return (
    Number.isFinite(createdAtMs) &&
    Number.isFinite(nowMs) &&
    nowMs - createdAtMs >= REPAIR_TIMEOUT_MS
  );
};

export const getRepairTimeoutCutoff = (now = new Date()) =>
  new Date(now.getTime() - REPAIR_TIMEOUT_MS)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
