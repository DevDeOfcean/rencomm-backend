import express from "express";
import {
  getMySubscription,
  getMyPayments,
} from "../controllers/appSubscriptionController.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();

router.get("/my", protect, getMySubscription);
router.get("/my/payments", protect, getMyPayments);

export default router;
