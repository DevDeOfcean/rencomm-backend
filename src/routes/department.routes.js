import express from "express";
import {
  getDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
} from "../controllers/departmentController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

router
  .route("/")
  .get(protect, checkPermission("view_departments"), getDepartments)
  .post(protect, checkPermission("manage_departments"), createDepartment);

router
  .route("/:id")
  .put(protect, checkPermission("manage_departments"), updateDepartment)
  .delete(protect, checkPermission("manage_departments"), deleteDepartment);

export default router;
