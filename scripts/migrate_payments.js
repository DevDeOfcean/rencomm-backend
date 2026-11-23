import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function migrate() {
  console.log("Starting migration...");

  // 1. Migrate existing Payment records to TenantPayment
  const payments = await prisma.payment.findMany();
  console.log(`Found ${payments.length} legacy payments.`);

  for (const p of payments) {
    const exists = await prisma.tenantPayment.findFirst({
      where: { receiptNumber: p.receiptNumber },
    });

    if (!exists) {
      await prisma.tenantPayment.create({
        data: {
          id: p.id,
          amount: p.amount,
          paymentMethod: p.paymentMethod,
          paymentDate: p.paymentDate,
          receiptNumber: p.receiptNumber,
          transactionId: p.transactionId,
          notes: p.notes,
          month: p.month,
          year: p.year,
          tenantId: p.tenantId,
          roomId: p.roomId,
          propertyId: p.propertyId,
          createdById: p.receivedById,
          receivedById: p.receivedById,
          updatedById: p.updatedById,
          ownerId: p.ownerId,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        },
      });
      console.log(`Migrated payment ${p.receiptNumber}`);
    }
  }

  // 2. Create TenantPayment records for Security Deposits from Leases
  const leases = await prisma.lease.findMany({
    where: { securityDeposit: { gt: 0 } },
  });
  console.log(`Found ${leases.length} leases with security deposits.`);

  for (const l of leases) {
    const sdReceiptNumber = `SD-${l.id.substring(0, 8)}`;
    const exists = await prisma.tenantPayment.findFirst({
      where: { receiptNumber: sdReceiptNumber },
    });

    if (!exists) {
      await prisma.tenantPayment.create({
        data: {
          amount: l.securityDeposit,
          paymentMethod: "security_deposit",
          paymentDate: l.startDate.includes("T")
            ? l.startDate
            : `${l.startDate}T00:00:00.000Z`,
          receiptNumber: sdReceiptNumber,
          notes: "Security Deposit",
          tenantId: l.tenantId,
          leaseId: l.id,
          roomId: l.roomId,
          propertyId: l.propertyId,
          createdById:
            (await prisma.user.findFirst({ where: { role: "admin" } }))?.id ||
            l.tenantId,
          createdAt: l.createdAt,
          updatedAt: l.createdAt,
        },
      });
      console.log(`Created SD payment for lease ${l.id}`);
    }
  }

  console.log("Migration completed successfully.");
}

migrate()
  .catch((e) => console.error("Migration failed:", e))
  .finally(async () => {
    await prisma.$disconnect();
  });
