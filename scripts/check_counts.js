import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const paymentCount = await prisma.payment.count();
  const tenantPaymentCount = await prisma.tenantPayment.count();
  const payments = await prisma.payment.findMany({ take: 5 });
  const tenantPayments = await prisma.tenantPayment.findMany({ take: 5 });

  console.log("Payment table count:", paymentCount);
  console.log("TenantPayment table count:", tenantPaymentCount);
  console.log("--- Payment samples ---");
  console.log(JSON.stringify(payments, null, 2));
  console.log("--- TenantPayment samples ---");
  console.log(JSON.stringify(tenantPayments, null, 2));
}

main()
  .catch((e) => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });
