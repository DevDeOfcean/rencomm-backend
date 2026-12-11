import { prisma } from "../config/database.js";
import { calculateLeaseRentDue, calculateTenantRentDue } from "./rentProration.js";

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

  if (leases.length > 0) {
    totalAmount = leases.reduce(
      (total, lease) => total + calculateLeaseRentDue(lease),
      0,
    );
  } else if (!leaseId) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        contractStartDate: true,
        contractEndDate: true,
        rentAmount: true,
      },
    });

    if (tenant) {
      totalAmount = calculateTenantRentDue(tenant);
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
