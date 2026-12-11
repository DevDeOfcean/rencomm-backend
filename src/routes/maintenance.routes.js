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
import { allowTenantOrLinkedCustomerOrPermission } from "../middleware/linkedTenantAccess.js";

const router = express.Router();

import { repairMediaUpload } from "../middleware/upload.js";

router
  .route("/")
  .post(protect, allowTenantOrLinkedCustomerOrPermission("create_repairs"), repairMediaUpload("images"), createRepairRequest)
  .get(protect, allowTenantOrLinkedCustomerOrPermission("view_repairs"), getRepairRequests);

router
  .route("/:id/status")
  .put(protect, allowTenantOrLinkedCustomerOrPermission("edit_repairs"), repairMediaUpload("completionImages"), updateRepairStatus);

// STRICT: Only Property Admin / Staff with assign_repairs permission can assign staff
router
  .route("/:id/assign")
  .put(protect, checkPermission("assign_repairs"), assignStaff);

router
  .route("/:id")
  .delete(protect, checkPermission("delete_repairs"), deleteRepairRequest);

export default router;
