const DAY_MS = 24 * 60 * 60 * 1000;

const utcDateOnly = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

export const calculateRecurringRentDue = (
  rentAmount,
  startDate,
  endDate = null,
  asOfDate = new Date(),
) => {
  const rent = Number(rentAmount) || 0;
  const start = utcDateOnly(startDate);
  const end = Math.min(
    endDate ? utcDateOnly(endDate) ?? -Infinity : Infinity,
    utcDateOnly(asOfDate) ?? -Infinity,
  );

  if (rent <= 0 || start === null || !Number.isFinite(end) || end < start) {
    return 0;
  }

  let total = 0;
  let cursor = start;

  while (cursor <= end) {
    const date = new Date(cursor);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const monthStart = Date.UTC(year, month, 1);
    const monthEnd = Date.UTC(year, month + 1, 0);
    const periodStart = Math.max(start, monthStart);
    const periodEnd = Math.min(end, monthEnd);
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const occupiedDays = Math.floor((periodEnd - periodStart) / DAY_MS) + 1;

    total += rent * (occupiedDays / daysInMonth);
    cursor = Date.UTC(year, month + 1, 1);
  }

  return Math.round((total + Number.EPSILON) * 100) / 100;
};

export const calculateLeaseRentDue = (lease, asOfDate = new Date()) => {
  if (lease.isRecurring === false) {
    return Number(lease.rentAmount) || 0;
  }

  return calculateRecurringRentDue(
    lease.rentAmount,
    lease.startDate,
    lease.endDate,
    asOfDate,
  );
};

export const calculateTenantRentDue = (tenant, asOfDate = new Date()) => {
  if (tenant.leases?.length) {
    return tenant.leases.reduce(
      (total, lease) => total + calculateLeaseRentDue(lease, asOfDate),
      0,
    );
  }

  return calculateRecurringRentDue(
    tenant.rentAmount,
    tenant.contractStartDate,
    tenant.contractEndDate,
    asOfDate,
  );
};
