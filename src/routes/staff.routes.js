import express from "express";
import {
  getStaff,
  getStaffById,
  createStaff,
  updateStaff,
  deleteStaff,
} from "../controllers/staffController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

router.use(protect);

router
  .route("/")
  .get(getStaff)
  .post(checkPermission("add_staffs"), createStaff);

router
  .route("/:id")
  .get(checkPermission("view_staffs"), getStaffById)
  .put(checkPermission("edit_staffs"), updateStaff)
  .delete(checkPermission("delete_staffs"), deleteStaff);

export default router;
