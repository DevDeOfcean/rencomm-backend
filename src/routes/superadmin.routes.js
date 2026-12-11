import express from "express";
import {
  getDashboardStats,
  getPropertyManagers,
  getPropertyManagerById,
  createPropertyManager,
  updatePropertyManager,
  deletePropertyManager,
  togglePropertyManagerStatus,
  getSuperadminCustomers,
  getSuperadminCustomerById,
  deleteSuperadminCustomer,
  toggleCustomerStatus,
  getSuperadminSubscriptions,
  createSubscriptionPlan,
  updateSubscriptionPlan,
  toggleSubscriptionPlanStatus,
  deleteSubscriptionPlan,
  getSuperadminPayments,
  getSubscriptionPlanDetails,
  getAppSubscriptionDetails,
  updateAppSubscription,
  cancelAppSubscription,
  getPromoCodes,
  createPromoCode,
  updatePromoCode,
  deletePromoCode,
  getSuperadminAnalytics,
  globalSearch,
} from "../controllers/superadminController.js";
import {
  getSuperadminAds,
  createAd,
  updateAd,
  toggleAdStatus,
  deleteAd,
} from "../controllers/adController.js";
import {
  getQatarIdVerifications,
  approveQatarIdVerification,
  rejectQatarIdVerification,
} from "../controllers/verificationController.js";
import { protect } from "../middleware/auth.js";
import upload from "../middleware/upload.js";

const router = express.Router();

// Require authenticated user for all superadmin routes
router.use(protect);

// Global Omnibox Search
router.get("/search", globalSearch);

// Dashboard Overview
router.get("/dashboard-stats", getDashboardStats);

// Property Managers
router.get("/property-managers", getPropertyManagers);
router.post("/property-managers", createPropertyManager);
router.get("/property-managers/:id", getPropertyManagerById);
router.put("/property-managers/:id", updatePropertyManager);
router.delete("/property-managers/:id", deletePropertyManager);
router.patch("/property-managers/:id/status", togglePropertyManagerStatus);

// Customers & Tenants
router.get("/customers", getSuperadminCustomers);
router.get("/customers/:id", getSuperadminCustomerById);
router.delete("/customers/:id", deleteSuperadminCustomer);
router.patch("/customers/:id/status", toggleCustomerStatus);

// Subscriptions & Plans
router.get("/subscriptions", getSuperadminSubscriptions);
router.get("/subscriptions/plans/:id", getSubscriptionPlanDetails);
router.get("/subscriptions/records/:id", getAppSubscriptionDetails);
router.put("/subscriptions/records/:id", updateAppSubscription);
router.delete("/subscriptions/records/:id", cancelAppSubscription);
router.post("/subscriptions/plans", createSubscriptionPlan);
router.put("/subscriptions/plans/:id", updateSubscriptionPlan);
router.patch("/subscriptions/plans/:id/status", toggleSubscriptionPlanStatus);
router.delete("/subscriptions/plans/:id", deleteSubscriptionPlan);
router.get("/promo-codes", getPromoCodes);
router.post("/promo-codes", createPromoCode);
router.put("/promo-codes/:id", updatePromoCode);
router.delete("/promo-codes/:id", deletePromoCode);

// Platform-wide payment monitoring
router.get("/payments", getSuperadminPayments);

// Analytics
router.get("/analytics", getSuperadminAnalytics);

// Advertisements
router.get("/ads", getSuperadminAds);
router.post("/ads", upload.single("image"), createAd);
router.put("/ads/:id", upload.single("image"), updateAd);
router.patch("/ads/:id/status", toggleAdStatus);
router.delete("/ads/:id", deleteAd);

// Qatar ID Verification Requests
router.get("/verifications", getQatarIdVerifications);
router.post("/verifications/:id/approve", approveQatarIdVerification);
router.post("/verifications/:id/reject", rejectQatarIdVerification);

export default router;
