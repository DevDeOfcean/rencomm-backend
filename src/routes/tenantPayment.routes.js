import express from "express";
import {
  addTenantPayment,
  getTenantPayments,
  getPayments,
  downloadReceipt,
  updatePayment,
  deletePayment,
} from "../controllers/tenantPaymentController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

// Helper: Allow tenant or customer self-access or staff/admin with required permissions
const allowTenantSelfOrPermission = (...permissions) => (req, res, next) => {
  if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
    return next();
  }
  return checkPermission(...permissions)(req, res, next);
};

// Helper: Allow tenant or customer to download their receipt or staff/admin with permission
const allowTenantReceiptOrPermission = (...permissions) => (req, res, next) => {
  if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
    return next();
  }
  return checkPermission(...permissions)(req, res, next);
};

// Helper: Allow tenant or customer to submit payment or staff/admin with add_payments permission
const allowTenantPaymentOrPermission = (...permissions) => (req, res, next) => {
  if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
    return next();
  }
  return checkPermission(...permissions)(req, res, next);
};

// GET all payments, POST new payment
router
  .route("/")
  .get(protect, checkPermission("view_payments", "add_payments"), getPayments)
  .post(protect, allowTenantPaymentOrPermission("add_payments"), addTenantPayment);

// GET receipt (must be before /:tenantId)
router.get(
  "/receipt/:paymentId",
  protect,
  allowTenantReceiptOrPermission("view_payments", "add_payments"),
  downloadReceipt,
);

// GET tenant payments history
router.get(
  "/:tenantId",
  protect,
  allowTenantSelfOrPermission("view_tenants", "view_payments"),
  getTenantPayments,
);

// PUT update payment, DELETE payment
router
  .route("/:id")
  .put(protect, checkPermission("edit_payments"), updatePayment)
  .delete(protect, checkPermission("delete_payments"), deletePayment);

export default router;
