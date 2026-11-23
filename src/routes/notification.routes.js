import express from "express";
import { protect } from "../middleware/auth.js";
import {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  clearAllNotifications,
} from "../controllers/notificationController.js";

const router = express.Router();

// Specific routes first
router.get("/unread-count", protect, getUnreadCount);
router.put("/read-all", protect, markAllAsRead);

// Collection routes
router
  .route("/")
  .get(protect, getNotifications)
  .delete(protect, clearAllNotifications);

// Parameterized item routes
router.put("/:id/read", protect, markAsRead);
router.delete("/:id", protect, deleteNotification);

export default router;
