export const isEnquiryOwner = (enquiry, user, linkedTenantId = null) => {
  if (user.role === "customer") {
    return (
      enquiry.customerId === user.id ||
      (Boolean(user.phone) && enquiry.phone === user.phone) ||
      (Boolean(linkedTenantId) && enquiry.tenantId === linkedTenantId)
    );
  }

  if (user.role === "tenant") {
    return (
      enquiry.tenantId === user.id ||
      (Boolean(user.phone) && enquiry.phone === user.phone)
    );
  }

  return false;
};
