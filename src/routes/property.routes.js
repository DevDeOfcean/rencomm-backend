import express from "express";
import {
  getProperties,
  getPropertyById,
  createProperty,
  addFloor,
  addRoom,
  updateRoom,
  deleteRoom,
  updateFloor,
  deleteFloor,
  deleteProperty,
  updateProperty,
} from "../controllers/propertyController.js";
import { protect, optionalProtect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import { checkSubscriptionLimit } from "../middleware/subscription.js";
import upload from "../middleware/upload.js";

const router = express.Router();

router
  .route("/")
  .get(optionalProtect, getProperties)
  .post(protect, checkPermission("add_properties"), checkSubscriptionLimit("add_property"), upload.array("images", 5), createProperty);

router
  .route("/:id")
  .get(optionalProtect, getPropertyById)
  .put(protect, checkPermission("edit_properties"), updateProperty)
  .delete(protect, checkPermission("delete_properties"), deleteProperty);

router
  .route("/:id/floors")
  .post(protect, checkPermission("edit_properties"), addFloor);

router
  .route("/:id/rooms")
  .post(protect, checkPermission("edit_properties"), addRoom);

router
  .route("/floors/:id")
  .put(protect, checkPermission("edit_properties"), updateFloor)
  .delete(protect, checkPermission("edit_properties"), deleteFloor);

router
  .route("/rooms/:id")
  .put(protect, checkPermission("edit_properties"), updateRoom)
  .delete(protect, checkPermission("edit_properties"), deleteRoom);

export default router;
