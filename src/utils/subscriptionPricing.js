export const calculateDiscountedPrice = (price, discountPercent = 0) => {
  const numericPrice = Number(price);
  const discount = Number(discountPercent);
  if (
    !Number.isFinite(numericPrice) ||
    numericPrice < 0 ||
    !Number.isFinite(discount) ||
    discount < 0 ||
    discount > 100
  ) {
    throw new RangeError("Price must be non-negative and discount must be 0-100%.");
  }

  return Math.round((numericPrice * (1 - discount / 100) + Number.EPSILON) * 100) / 100;
};

export const calculateSubscriptionPrice = (plan, promoCode = null) => {
  const originalAmount = Number(plan.price);
  const planPrice = calculateDiscountedPrice(
    originalAmount,
    plan.discountPercent ?? 0,
  );
  const promoDiscount = promoCode
    ? calculateDiscountedPrice(planPrice, 0) *
      (Number(promoCode.discountPercent) / 100)
    : 0;
  const discountAmount =
    Math.round(((originalAmount - planPrice + promoDiscount) + Number.EPSILON) * 100) / 100;

  return {
    originalAmount,
    discountAmount,
    amount: Math.max(0, Math.round((originalAmount - discountAmount + Number.EPSILON) * 100) / 100),
  };
};

export const isPromoCodeValidForPlan = (promo, planId, now = new Date()) => {
  if (!promo || promo.status !== "Active") return false;
  if (promo.planId && promo.planId !== planId) return false;
  if (promo.startsAt && new Date(promo.startsAt) > now) return false;
  if (promo.endsAt && new Date(promo.endsAt) < now) return false;
  if (
    promo.maxRedemptions !== null &&
    promo.maxRedemptions !== undefined &&
    promo.redemptionCount >= promo.maxRedemptions
  ) {
    return false;
  }
  return true;
};
