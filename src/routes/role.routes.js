import express from "express";
import { protect, authorize } from "../middleware/auth.js";
import {
  getRoles,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
} from "../controllers/roleController.js";

const router = express.Router();

router.use(protect);
router.use(authorize("admin"));

router.route("/").get(getRoles).post(createRole);

router.route("/:id").get(getRoleById).put(updateRole).delete(deleteRole);

export default router;
