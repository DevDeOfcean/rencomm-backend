import express from "express";
import {
  getAvailablePlans,
  getMySubscription,
  getMyPayments,
  subscribePendingPropertyAdmin,
  manageMySubscription,
} from "../controllers/appSubscriptionController.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();

router.get("/plans", getAvailablePlans);
router.post("/signup/confirm", subscribePendingPropertyAdmin);
router.get("/my", protect, getMySubscription);
router.get("/my/payments", protect, getMyPayments);
router.post("/my/manage", protect, manageMySubscription);

export default router;
