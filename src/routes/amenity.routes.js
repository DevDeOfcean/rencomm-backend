import express from "express";
import {
  getAmenities,
  createAmenity,
  updateGlobalAmenity,
  deleteGlobalAmenity,
} from "../controllers/amenityController.js";
import { protect, authorize } from "../middleware/auth.js";
import { checkPermission, checkStaffPermission } from "../middleware/permissions.js";

const router = express.Router();

router
  .route("/")
  .get(protect, checkStaffPermission("view_amenities"), getAmenities)
  .post(protect, checkPermission("add_amenities"), createAmenity);

router
  .route("/:id")
  .put(protect, checkPermission("edit_amenities"), updateGlobalAmenity)
  .delete(protect, checkPermission("delete_amenities"), deleteGlobalAmenity);

export default router;
