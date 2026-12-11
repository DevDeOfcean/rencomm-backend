import express from "express";
import { getActiveAds } from "../controllers/adController.js";

const router = express.Router();

// Public / Mobile App endpoint: GET /api/ads?adType=customer|property_manager
router.get("/", getActiveAds);

export default router;
