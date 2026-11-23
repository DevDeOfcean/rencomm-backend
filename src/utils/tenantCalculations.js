import { prisma } from "../config/database.js";

/**
 * Calculates a tenant's total paid, total due, and total pending amounts.
 * @param {string} tenantId - The UUID of the tenant.
 * @param {string|null} leaseId - Optional Lease UUID to calculate specific lease financial.
 * @returns {Promise<{totalPaid: number, totalPending: number}>}
 */
export const calculateTenantFinancials = async (tenantId, leaseId = null) => {
  // 1. Get relevant leases
  const leaseWhere = { tenantId };
  if (leaseId) leaseWhere.id = leaseId;

  const leases = await prisma.lease.findMany({
    where: leaseWhere,
    orderBy: { startDate: "asc" },
  });

  let totalAmount = 0;
  const now = new Date();
  const todayUTC = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  if (leases.length > 0) {
    // Calculate due amount across selected leases
    for (const lease of leases) {
      const startYear = new Date(lease.startDate).getUTCFullYear();
      const startMonth = new Date(lease.startDate).getUTCMonth();
      const startDay = new Date(lease.startDate).getUTCDate();
      const startDateUTC = Date.UTC(startYear, startMonth, startDay);

      let endUTC;
      if (lease.endDate) {
        const endYear = new Date(lease.endDate).getUTCFullYear();
        const endMonth = new Date(lease.endDate).getUTCMonth();
        const endDay = new Date(lease.endDate).getUTCDate();
        endUTC = Date.UTC(endYear, endMonth, endDay);
      } else {
        endUTC = todayUTC;
      }

      if (lease.isRecurring === false) {
        // One-time fixed duration lease: the rentAmount is the total amount for the whole duration
        totalAmount += lease.rentAmount;
      } else {
        // Recurring lease: calculate based on 30-day periods
        const diffTime = Math.max(0, endUTC - startDateUTC);
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
        const periods = Math.floor(diffDays / 30) + 1;
        totalAmount += periods * lease.rentAmount;
      }
    }
  } else if (!leaseId) {
    // Fallback: Calculate Total Due using legacy tenant fields (only if not restricted to a lease)
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { contractStartDate: true, rentAmount: true },
    });

    if (tenant) {
      const startYear = new Date(tenant.contractStartDate).getUTCFullYear();
      const startMonth = new Date(tenant.contractStartDate).getUTCMonth();
      const startDay = new Date(tenant.contractStartDate).getUTCDate();
      const startDateUTC = Date.UTC(startYear, startMonth, startDay);

      const diffTime = Math.max(0, todayUTC - startDateUTC);
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      const periods = Math.floor(diffDays / 30) + 1;
      totalAmount = periods * tenant.rentAmount;
    }
  }

  // 2. Calculate Total Paid from unified model
  const paymentWhere = { tenantId };
  if (leaseId) paymentWhere.leaseId = leaseId;

  const tenantPayments = await prisma.tenantPayment.findMany({
    where: paymentWhere,
  });

  // For due side, we still use the lease definition of security deposit to ensure it's "owed"
  // but per request we exclude security deposit from financials
  // const securityDepositOwed = leases.reduce(
  //   (sum, l) => sum + (l.securityDeposit || 0),
  //   0,
  // );

  // Exclude security deposit from total paid
  const totalPaid = tenantPayments
    .filter((p) => p.isSecurityDeposit !== true && String(p.isSecurityDeposit) !== 'true')
    .reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);

  // totalAmount += securityDepositOwed;

  // 3. Calculate Pending
  const totalPending = Math.max(0, totalAmount - totalPaid);

  return {
    totalAmount,
    totalPaid,
    totalPending,
  };
};
