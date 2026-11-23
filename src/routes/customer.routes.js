import express from "express";
import {
  createCustomer,
  getCustomers,
} from "../controllers/customerController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";

const router = express.Router();

router.use(protect);

router
  .route("/")
  .post(checkPermission("add_customers"), createCustomer)
  .get(checkPermission("view_customers"), getCustomers);

export default router;
