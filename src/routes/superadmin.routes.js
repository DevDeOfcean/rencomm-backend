import express from "express";
import {
  getDashboardStats,
  getPropertyManagers,
  getPropertyManagerById,
  createPropertyManager,
  togglePropertyManagerStatus,
  getSuperadminCustomers,
  getSuperadminCustomerById,
  toggleCustomerStatus,
  getSuperadminSubscriptions,
  createSubscriptionPlan,
  updateSubscriptionPlan,
  toggleSubscriptionPlanStatus,
  deleteSubscriptionPlan,
  getSuperadminAnalytics,
  globalSearch,
} from "../controllers/superadminController.js";
import { protect } from "../middleware/auth.js";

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
router.patch("/property-managers/:id/status", togglePropertyManagerStatus);

// Customers & Tenants
router.get("/customers", getSuperadminCustomers);
router.get("/customers/:id", getSuperadminCustomerById);
router.patch("/customers/:id/status", toggleCustomerStatus);

// Subscriptions & Plans
router.get("/subscriptions", getSuperadminSubscriptions);
router.post("/subscriptions/plans", createSubscriptionPlan);
router.put("/subscriptions/plans/:id", updateSubscriptionPlan);
router.patch("/subscriptions/plans/:id/status", toggleSubscriptionPlanStatus);
router.delete("/subscriptions/plans/:id", deleteSubscriptionPlan);

// Analytics
router.get("/analytics", getSuperadminAnalytics);

export default router;
