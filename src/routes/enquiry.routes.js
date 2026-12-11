import express from "express";
import {
  getAllEnquiries,
  createEnquiry,
  updateEnquiryStatus,
  deleteEnquiry,
} from "../controllers/enquiryController.js";
import { protect } from "../middleware/auth.js";
import {
  checkEnquirySubmissionPermission,
  checkEnquiryDeletionPermission,
  checkPermission,
} from "../middleware/permissions.js";

const router = express.Router();

router.get("/", protect, checkPermission("view_enquiries"), getAllEnquiries);
router.post("/", protect, checkEnquirySubmissionPermission, createEnquiry);
router.put("/:id/status", protect, checkPermission("manage_enquiries"), updateEnquiryStatus);
router.delete("/:id", protect, checkEnquiryDeletionPermission, deleteEnquiry);

export default router;
