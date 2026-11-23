import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  console.log('Seeding mock subscriptions...');
  
  const users = await prisma.user.findMany({
    where: { role: { not: 'admin' } }
  });

  console.log(`Found ${users.length} users.`);

  for (const user of users) {
    const existing = await prisma.appSubscription.findFirst({
      where: { userId: user.id }
    });

    if (!existing) {
      // Pick a random plan
      const plans = ['Basic Plan', 'Pro Plan', 'Enterprise Plan'];
      const planName = plans[Math.floor(Math.random() * plans.length)];
      
      let amount = 0;
      if (planName === 'Basic Plan') amount = 100;
      if (planName === 'Pro Plan') amount = 250;
      if (planName === 'Enterprise Plan') amount = 500;

      const startDate = new Date();
      const endDate = new Date();
      endDate.setMonth(endDate.getMonth() + 1); // 1 month validity

      await prisma.appSubscription.create({
        data: {
          userId: user.id,
          planName,
          amount,
          status: 'Active',
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
      });
      console.log(`Created ${planName} for user ${user.email}`);
    } else {
      console.log(`User ${user.email} already has a subscription.`);
    }
  }

  console.log('Finished seeding subscriptions.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
