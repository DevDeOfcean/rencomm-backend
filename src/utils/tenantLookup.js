import { prisma } from "../config/database.js";
import { phoneNumbersMatch } from "./phoneNumber.js";

export const findTenantByPhone = async (phoneInput) => {
  if (!phoneInput) return null;

  const raw = phoneInput.trim();
  const digitsOnly = raw.replace(/[^0-9]/g, "");

  if (!digitsOnly) return null;

  let localDigits = digitsOnly;
  for (const prefix of ["974", "971", "966", "968", "973", "965", "91", "1"]) {
    if (localDigits.startsWith(prefix) && localDigits.length > prefix.length + 5) {
      localDigits = localDigits.slice(prefix.length);
      break;
    }
  }

  const lastDigits = localDigits.length >= 7 ? localDigits.slice(-8) : localDigits;

  const tenant = await prisma.tenant.findFirst({
    where: {
      deletedAt: null,
      OR: [
        { phone: { equals: raw } },
        { phone: { contains: raw } },
        { phone: { contains: digitsOnly } },
        { phone: { contains: localDigits } },
        { phone: { contains: lastDigits } },
      ],
    },
    include: {
      assignedRoom: { include: { property: true } },
    },
  });

  if (tenant) return tenant;

  const allTenants = await prisma.tenant.findMany({
    where: { deletedAt: null },
    include: {
      assignedRoom: { include: { property: true } },
    },
  });

  return (
    allTenants.find((candidate) => {
      if (!candidate.phone) return false;
      const tenantDigits = candidate.phone.replace(/[^0-9]/g, "");
      return (
        tenantDigits === digitsOnly ||
        tenantDigits === localDigits ||
        tenantDigits.endsWith(localDigits) ||
        localDigits.endsWith(tenantDigits) ||
        tenantDigits.endsWith(lastDigits) ||
        tenantDigits.includes(localDigits) ||
        localDigits.includes(tenantDigits)
      );
    }) || null
  );
};

export const findLinkedTenantByPhone = async (phoneInput) => {
  if (!phoneInput) return null;

  const tenants = await prisma.tenant.findMany({
    where: { deletedAt: null, isDeleted: false },
    select: { id: true, phone: true, status: true, isDeleted: true },
  });

  const matches = tenants.filter((tenant) =>
    phoneNumbersMatch(phoneInput, tenant.phone),
  );
  if (matches.length === 1) return matches[0];

  const activeMatches = matches.filter(
    (tenant) => tenant.status?.toLowerCase() === "active" && !tenant.isDeleted,
  );
  return activeMatches.length === 1 ? activeMatches[0] : null;
};
