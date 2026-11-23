import express from "express";
import {
  getStaffCollections,
  getTenantSummary,
  getPaymentHistory,
  getPropertyAnalytics,
} from "../controllers/analyticsController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

router.get(
  "/staff-collections",
  protect,
  checkPermission("view_analytics"),
  getStaffCollections,
);
router.get(
  "/tenant-summary",
  protect,
  checkPermission("view_analytics"),
  getTenantSummary,
);
router.get(
  "/payment-history",
  protect,
  checkPermission("view_analytics"),
  getPaymentHistory,
);
router.get(
  "/property-analytics",
  protect,
  checkPermission("view_analytics"),
  getPropertyAnalytics,
);

export default router;
