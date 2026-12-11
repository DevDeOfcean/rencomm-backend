import express from "express";
import {
  requestOtp,
  verifyOtp,
  getMe,
  getLinkedTenant,
} from "../controllers/tenantAuthController.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();

router.post("/login", requestOtp);
router.post("/verify-otp", verifyOtp);
router.get("/me", protect, getMe);
router.get("/linked-tenant", protect, getLinkedTenant);

export default router;
