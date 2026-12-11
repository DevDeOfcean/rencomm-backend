-- CreateTable
CREATE TABLE "qatar_id_verification_requests" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "userId" TEXT,
    "tenantId" TEXT,
    "requestedQatarId" TEXT,
    "requestedQatarIdDoc" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "rejectionReason" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL,

    CONSTRAINT "qatar_id_verification_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "qatar_id_verification_requests_status_subjectType_idx" ON "qatar_id_verification_requests"("status", "subjectType");
