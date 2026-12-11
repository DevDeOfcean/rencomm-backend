-- CreateTable
CREATE TABLE "advertisements" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT NOT NULL,
    "targetUrl" TEXT,
    "adType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "startsAt" TEXT,
    "endsAt" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL,

    CONSTRAINT "advertisements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "advertisements_adType_status_idx" ON "advertisements"("adType", "status");
