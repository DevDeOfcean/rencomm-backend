import express from "express";
import {
  getStaff,
  getStaffById,
  createStaff,
  updateStaff,
  deleteStaff,
} from "../controllers/staffController.js";
import { protect } from "../middleware/auth.js";
import {
  checkAllPermissions,
  checkPermission,
} from "../middleware/permissions.js";

const router = express.Router();

router.use(protect);

const requireDepartmentPermissionWhenAssigned = (req, res, next) => {
  const assignsDepartments =
    Object.prototype.hasOwnProperty.call(req.body, "department") ||
    Object.prototype.hasOwnProperty.call(req.body, "departments");
  if (!assignsDepartments) return next();
  return checkPermission("view_departments")(req, res, next);
};

router
  .route("/")
  .get(checkPermission("view_staffs", "assign_repairs"), getStaff)
  .post(
    checkAllPermissions("add_staffs", "view_roles", "view_departments"),
    createStaff,
  );

router
  .route("/:id")
  .get(checkPermission("view_staffs"), getStaffById)
  .put(
    checkAllPermissions("edit_staffs", "view_roles"),
    requireDepartmentPermissionWhenAssigned,
    updateStaff,
  )
  .delete(checkPermission("delete_staffs"), deleteStaff);

export default router;
