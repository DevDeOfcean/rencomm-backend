CREATE INDEX IF NOT EXISTS "repair_requests_status_deletedAt_createdAt_idx"
ON "repair_requests" ("status", "deletedAt", "createdAt");
