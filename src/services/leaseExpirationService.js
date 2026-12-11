import { prisma } from "../config/database.js";

const LEASE_EXPIRATION_CHECK_INTERVAL_MS = 60 * 1000;

let expirationCheckInterval;
let isExpirationCheckRunning = false;

export const processExpiredLeases = async (now = new Date()) => {
  const activeLeases = await prisma.lease.findMany({
    where: {
      status: "active",
      isRecurring: false,
      endDate: { not: null },
    },
    select: { id: true, endDate: true },
  });

  const today = now.toISOString().slice(0, 10);
  const expiredLeaseIds = [];

  for (const lease of activeLeases) {
    const parsedEndDate = new Date(lease.endDate);
    if (Number.isNaN(parsedEndDate.getTime())) {
      console.error(`Lease ${lease.id} has an invalid end date.`);
      continue;
    }

    if (parsedEndDate.toISOString().slice(0, 10) < today) {
      expiredLeaseIds.push(lease.id);
    }
  }

  if (expiredLeaseIds.length === 0) return 0;

  const result = await prisma.lease.updateMany({
    where: {
      id: { in: expiredLeaseIds },
      status: "active",
      isRecurring: false,
    },
    data: {
      status: "completed",
      updatedAt: now.toISOString(),
    },
  });

  return result.count;
};

export const startLeaseExpirationJob = () => {
  if (expirationCheckInterval) return;

  const checkForExpiredLeases = async () => {
    if (isExpirationCheckRunning) return;
    isExpirationCheckRunning = true;

    try {
      const completedCount = await processExpiredLeases();
      if (completedCount > 0) {
        console.log(`Automatically completed ${completedCount} expired lease(s).`);
      }
    } catch (error) {
      console.error("Lease expiration check failed:", error);
    } finally {
      isExpirationCheckRunning = false;
    }
  };

  void checkForExpiredLeases();
  expirationCheckInterval = setInterval(
    checkForExpiredLeases,
    LEASE_EXPIRATION_CHECK_INTERVAL_MS,
  );
};
