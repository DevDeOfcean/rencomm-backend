/*
  Warnings:

  - You are about to drop the `payments` table. If the table is not empty, all the data it contains will be lost.
  - A unique constraint covering the columns `[receiptNumber]` on the table `tenant_payments` will be added. If there are existing duplicate values, this will fail.

*/
-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_leaseId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_receivedById_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_roomId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_tenantId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_updatedById_fkey";

-- AlterTable
ALTER TABLE "tenant_payments" ADD COLUMN     "paymentMethod" TEXT NOT NULL DEFAULT 'cash',
ADD COLUMN     "propertyId" TEXT,
ADD COLUMN     "receiptNumber" TEXT,
ADD COLUMN     "receivedById" TEXT,
ADD COLUMN     "roomId" TEXT,
ADD COLUMN     "transactionId" TEXT,
ADD COLUMN     "updatedById" TEXT;

-- AlterTable
ALTER TABLE "tenants" ALTER COLUMN "rentAmount" DROP NOT NULL,
ALTER COLUMN "securityDeposit" DROP NOT NULL,
ALTER COLUMN "contractStartDate" DROP NOT NULL;

-- DropTable
DROP TABLE "payments";

-- CreateIndex
CREATE UNIQUE INDEX "tenant_payments_receiptNumber_key" ON "tenant_payments"("receiptNumber");

-- CreateIndex
CREATE INDEX "tenant_payments_tenantId_paymentDate_idx" ON "tenant_payments"("tenantId", "paymentDate");

-- AddForeignKey
ALTER TABLE "tenant_payments" ADD CONSTRAINT "tenant_payments_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_payments" ADD CONSTRAINT "tenant_payments_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_payments" ADD CONSTRAINT "tenant_payments_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
