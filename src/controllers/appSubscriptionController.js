import { prisma } from "../config/database.js";
import { calculateSubscriptionPrice } from "../utils/subscriptionPricing.js";
import { getSubscriptionEndDate } from "../utils/subscriptionPeriod.js";
import { verifySubscriptionSetupToken } from "../utils/subscriptionSetupToken.js";

const planSelect = {
  id: true,
  name: true,
  price: true,
  discountPercent: true,
  currency: true,
  billingPeriod: true,
  properties: true,
  staff: true,
  features: true,
  isPopular: true,
};

const formatPlan = (plan) => ({
  ...plan,
  ...calculateSubscriptionPrice(plan),
  finalPrice: calculateSubscriptionPrice(plan).amount,
});

const hasExpired = (subscription) => {
  const endTime = Date.parse(subscription.endDate);
  return Number.isFinite(endTime) && endTime <= Date.now();
};

const createSubscription = async (tx, userId, plan) => {
  const now = new Date();
  const price = calculateSubscriptionPrice(plan);
  return tx.appSubscription.create({
    data: {
      userId,
      planId: plan.id,
      planName: plan.name,
      originalAmount: price.originalAmount,
      discountAmount: price.discountAmount,
      amount: price.amount,
      promoCodeId: null,
      promoCode: null,
      status: "Active",
      startDate: now.toISOString(),
      endDate: getSubscriptionEndDate(now, plan.billingPeriod).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
  });
};

const readSetupTokenUserId = (req) => {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  if (!token) throw Object.assign(new Error("Registration session is required."), { status: 401 });
  try {
    return verifySubscriptionSetupToken(token);
  } catch {
    throw Object.assign(new Error("Registration session expired. Please sign in again."), { status: 401 });
  }
};

const sendError = (res, error, fallback) => {
  if (error.status) {
    return res.status(error.status).json({ success: false, message: error.message, code: error.code });
  }
  console.error(fallback, error);
  return res.status(500).json({ success: false, message: fallback });
};

export const getAvailablePlans = async (_req, res) => {
  try {
    const plans = await prisma.subscriptionPlan.findMany({
      where: { status: "Active" },
      select: planSelect,
      orderBy: [{ isPopular: "desc" }, { price: "asc" }],
    });
    return res.status(200).json({ success: true, plans: plans.map(formatPlan) });
  } catch (error) {
    return sendError(res, error, "Unable to load subscription plans.");
  }
};

export const subscribePendingPropertyAdmin = async (req, res) => {
  try {
    const userId = readSetupTokenUserId(req);
    const planId = String(req.body.planId || "");
    if (!planId) {
      return res.status(400).json({ success: false, message: "Choose a subscription plan." });
    }

    const subscription = await prisma.$transaction(async (tx) => {
      const plan = await tx.subscriptionPlan.findFirst({
        where: { id: planId, status: "Active" },
        select: planSelect,
      });
      if (!plan) throw Object.assign(new Error("This plan is no longer available."), { status: 404 });

      const activated = await tx.user.updateMany({
        where: { id: userId, role: "admin", subscriptionRequired: true, isActive: false, deletedAt: null },
        data: { subscriptionRequired: false, isActive: true, updatedAt: new Date().toISOString() },
      });
      if (activated.count !== 1) {
        throw Object.assign(new Error("This registration has already been subscribed or is no longer valid."), { status: 409 });
      }

      return createSubscription(tx, userId, plan);
    });

    return res.status(201).json({
      success: true,
      message: "Subscription confirmed. You can now sign in.",
      subscription,
    });
  } catch (error) {
    return sendError(res, error, "Unable to confirm subscription.");
  }
};

export const getMySubscription = async (req, res) => {
  try {
    const subscription = await prisma.appSubscription.findFirst({
      where: { userId: req.user.id },
      include: { plan: { select: planSelect } },
      orderBy: [{ createdAt: "desc" }, { startDate: "desc" }],
    });
    if (!subscription) {
      return res.status(200).json({ success: true, subscription: null });
    }
    return res.status(200).json({
      success: true,
      subscription: {
        ...subscription,
        status:
          subscription.status === "Active" && hasExpired(subscription)
            ? "Expired"
            : subscription.status,
        plan: subscription.plan ? formatPlan(subscription.plan) : null,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to load subscription details.");
  }
};

export const getMyPayments = async (req, res) => {
  try {
    const subscriptions = await prisma.appSubscription.findMany({
      where: { userId: req.user.id },
      select: { id: true },
    });
    const payments = subscriptions.length
      ? await prisma.subscriptionPayment.findMany({
          where: { subscriptionId: { in: subscriptions.map(({ id }) => id) } },
          orderBy: { paymentDate: "desc" },
        })
      : [];
    return res.status(200).json({ success: true, payments });
  } catch (error) {
    return sendError(res, error, "Unable to load payment history.");
  }
};

export const manageMySubscription = async (req, res) => {
  try {
    const action = String(req.body.action || "");
    if (!["change", "stop", "renew"].includes(action)) {
      return res.status(400).json({ success: false, message: "Choose a valid subscription action." });
    }

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.appSubscription.findFirst({
        where: { userId: req.user.id },
        orderBy: [{ createdAt: "desc" }, { startDate: "desc" }],
      });
      if (!current) throw Object.assign(new Error("No subscription is available to manage."), { status: 404 });
      const currentStatus =
        current.status === "Active" && hasExpired(current)
          ? "Expired"
          : current.status;

      if (action === "stop") {
        if (currentStatus !== "Active") {
          throw Object.assign(new Error("Only an active subscription can be stopped."), { status: 409 });
        }
        return tx.appSubscription.update({
          where: { id: current.id },
          data: { status: "Cancelled", updatedAt: new Date().toISOString() },
        });
      }

      if (action === "change" && currentStatus !== "Active") {
        throw Object.assign(new Error("Renew your subscription before changing its plan."), { status: 409 });
      }
      const selectedPlanId = String(req.body.planId || current.planId || "");
      if (!selectedPlanId) {
        throw Object.assign(new Error("Select an active plan to continue."), { status: 400 });
      }
      if (action === "change" && selectedPlanId === current.planId) {
        throw Object.assign(new Error("Choose a different plan to change your subscription."), { status: 400 });
      }

      const plan = await tx.subscriptionPlan.findFirst({
        where: { id: selectedPlanId, status: "Active" },
        select: planSelect,
      });
      if (!plan) throw Object.assign(new Error("This plan is no longer available."), { status: 404 });

      if (action === "renew") {
        const now = new Date();
        const currentEnd = new Date(current.endDate);
        const renewalStart =
          currentStatus === "Active" && Number.isFinite(currentEnd.getTime()) &&
              currentEnd > now
            ? currentEnd
            : now;
        const renewalEnd = getSubscriptionEndDate(
          renewalStart,
          plan.billingPeriod,
        );
        const price = calculateSubscriptionPrice(plan);
        return tx.appSubscription.update({
          where: { id: current.id },
          data: {
            planId: plan.id,
            planName: plan.name,
            originalAmount: price.originalAmount,
            discountAmount: price.discountAmount,
            amount: price.amount,
            promoCodeId: null,
            promoCode: null,
            status: "Active",
            startDate:
              renewalStart === currentEnd
                ? current.startDate
                : renewalStart.toISOString(),
            endDate: renewalEnd.toISOString(),
            updatedAt: now.toISOString(),
          },
        });
      }

      await tx.appSubscription.update({
        where: { id: current.id },
        data: { status: "Replaced", updatedAt: new Date().toISOString() },
      });
      return createSubscription(tx, req.user.id, plan);
    });

    return res.status(200).json({ success: true, message: "Subscription updated.", subscription: result });
  } catch (error) {
    return sendError(res, error, "Unable to update subscription.");
  }
};
