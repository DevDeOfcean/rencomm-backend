import express from "express";
import {
  createRepairRequest,
  getRepairRequests,
  updateRepairStatus,
  assignStaff,
  deleteRepairRequest,
} from "../controllers/maintenanceController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

// Helper: Allow tenant automatically OR enforce staff/admin permission
const allowTenantOrPermission = (permission) => (req, res, next) => {
  if (req.user && req.user.role === "tenant") {
    return next();
  }
  return checkPermission(permission)(req, res, next);
};

import upload from "../middleware/upload.js";

router
  .route("/")
  .post(protect, allowTenantOrPermission("create_repairs"), createRepairRequest)
  .get(protect, allowTenantOrPermission("view_repairs"), getRepairRequests);

router
  .route("/:id/status")
  .put(protect, allowTenantOrPermission("edit_repairs"), upload.array("completionImages", 5), updateRepairStatus);

// STRICT: Only Property Admin / Staff with assign_repairs permission can assign staff
router
  .route("/:id/assign")
  .put(protect, checkPermission("assign_repairs"), assignStaff);

router
  .route("/:id")
  .delete(protect, deleteRepairRequest);

export default router;
