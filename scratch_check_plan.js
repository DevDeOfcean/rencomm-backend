import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    where: {
      role: { not: 'admin' }
    }
  });

  if (users.length === 0) {
    console.log('No non-admin users found.');
    return;
  }

  for (const user of users) {
    const subscription = await prisma.appSubscription.findFirst({
      where: { userId: user.id, status: 'Active' },
      orderBy: { createdAt: 'desc' }
    });

    console.log(`User: ${user.email}`);
    console.log(`Role: ${user.role}`);
    if (subscription) {
      console.log(`Active Plan: ${subscription.planName}`);
    } else {
      console.log(`Active Plan: None (No active subscription)`);
    }
    console.log('-----------------------------------');
  }
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
