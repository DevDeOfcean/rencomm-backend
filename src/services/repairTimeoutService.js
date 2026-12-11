import { prisma } from "../config/database.js";
import {
  getRepairTimeoutCutoff,
  isRepairTimedOut,
} from "../utils/repairTimeout.js";

const TIMEOUT_CHECK_INTERVAL_MS = 5 * 1000;

let timeoutCheckInterval;
let isTimeoutCheckRunning = false;

const getEscalatedPriority = (priority) => {
  const normalizedPriority = String(priority || "").trim().toLowerCase();
  return normalizedPriority === "low" || normalizedPriority === "medium"
    ? "High"
    : "Critical";
};

export const processRepairTimeouts = async (now = new Date()) => {
  const cutoff = getRepairTimeoutCutoff(now);

  const expiredRequests = await prisma.repairRequest.findMany({
    where: {
      status: "Pending",
      deletedAt: null,
      createdAt: { lte: cutoff },
    },
    select: {
      id: true,
      ticket: true,
      priority: true,
      createdAt: true,
      property: {
        select: { ownerId: true, createdById: true },
      },
    },
  });

  let timedOutCount = 0;
  const updatedAt = now.toISOString();

  for (const request of expiredRequests.filter((item) =>
    isRepairTimedOut(item.createdAt, now),
  )) {
    const priority = getEscalatedPriority(request.priority);
    const adminId = request.property.ownerId || request.property.createdById;

    try {
      const timedOut = await prisma.$transaction(async (transaction) => {
        const result = await transaction.repairRequest.updateMany({
          where: {
            id: request.id,
            status: "Pending",
            deletedAt: null,
            createdAt: { lte: cutoff },
          },
          data: {
            status: "Timed Out",
            priority,
            updatedAt,
          },
        });

        if (result.count !== 1) return false;

        if (adminId) {
          await transaction.notification.create({
            data: {
              userId: adminId,
              title: "Service Request Timed Out",
              message: `Ticket (${request.ticket}) timed out after 30 minutes. Priority increased to ${priority}.`,
              type: "maintenance",
              createdAt: updatedAt,
              updatedAt,
            },
          });
        } else {
          console.warn(
            `Timed out service request ${request.ticket} has no property admin to notify.`,
          );
        }

        return true;
      });

      if (timedOut) timedOutCount += 1;
    } catch (error) {
      console.error(
        `Failed to time out service request ${request.ticket}:`,
        error,
      );
    }
  }

  return timedOutCount;
};

export const startRepairTimeoutJob = () => {
  if (timeoutCheckInterval) return;

  const checkForTimedOutRequests = async () => {
    if (isTimeoutCheckRunning) return;
    isTimeoutCheckRunning = true;

    try {
      const timedOutCount = await processRepairTimeouts();
      if (timedOutCount > 0) {
        console.log(`Automatically timed out ${timedOutCount} service request(s).`);
      }
    } catch (error) {
      console.error("Repair request timeout check failed:", error);
    } finally {
      isTimeoutCheckRunning = false;
    }
  };

  void checkForTimedOutRequests();
  timeoutCheckInterval = setInterval(
    checkForTimedOutRequests,
    TIMEOUT_CHECK_INTERVAL_MS,
  );
};
