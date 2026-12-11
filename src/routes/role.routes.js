import express from "express";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import {
  getRoles,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
} from "../controllers/roleController.js";

const router = express.Router();

router.use(protect);

router
  .route("/")
  .get(checkPermission("view_roles"), getRoles)
  .post(checkPermission("add_roles", "manage_roles"), createRole);

router
  .route("/:id")
  .get(checkPermission("view_roles"), getRoleById)
  .put(checkPermission("edit_roles", "manage_roles"), updateRole)
  .delete(checkPermission("delete_roles", "manage_roles"), deleteRole);

export default router;
