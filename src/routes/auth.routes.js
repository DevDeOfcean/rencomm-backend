import express from "express";
import {
  register,
  login,
  logout,
  getMe,
  updateProfile,
  changePassword,
  refreshToken,
  registerCustomer,
  customerLogin,
  uploadCustomerDocuments,
  deleteCustomerDocument,
} from "../controllers/authController.js";
import { protect } from "../middleware/auth.js";
import upload from "../middleware/upload.js";
import {
  registerPropertyAdmin,
  loginPropertyAdmin,
  getPendingPropertyAdmin,
  updatePendingPropertyAdmin,
} from "../controllers/propertyAdminAuthController.js";

const router = express.Router();

const customerUploadFields = upload.fields([
  { name: "passportFrontDoc", maxCount: 5 },
  { name: "passportBackDoc", maxCount: 5 },
  { name: "qatarIdDoc", maxCount: 5 },
  { name: "otherDocs", maxCount: 10 },
  { name: "document", maxCount: 5 },
]);

router.post("/register", register);
router.post("/login", login);
router.post("/property-admin/register", registerPropertyAdmin);
router.post("/property-admin/login", loginPropertyAdmin);
router.get("/property-admin/pending-registration", getPendingPropertyAdmin);
router.put("/property-admin/pending-registration", updatePendingPropertyAdmin);
router.post("/refresh", refreshToken);
router.post("/logout", protect, logout);
router.get("/me", protect, getMe);
router.put("/profile", protect, updateProfile);
router.put("/change-password", protect, changePassword);

// Customer specific routes
router.post("/customer/register", registerCustomer);
router.post("/customer/login", customerLogin);
router.post("/customer/documents", protect, customerUploadFields, uploadCustomerDocuments);
router.delete("/customer/documents", protect, deleteCustomerDocument);

export default router;
