import express from "express";
import fs from "fs";
import {
  getTenants,
  getTenantById,
  createTenant,
  updateTenant,
  deleteTenant,
  assignToRoom,
  unassignFromRoom,
  // assignToProperty,
  getTenantHistory,
  uploadDocuments,
  getLeasesByTenantId,
} from "../controllers/tenantController.js";
import { addAmenity, removeAmenity, updateAmenity } from "../controllers/amenityController.js";
import {
  getFamilyMembers,
  addFamilyMember,
  updateFamilyMember,
  deleteFamilyMember,
} from "../controllers/familyMemberController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import { checkSubscriptionLimit } from "../middleware/subscription.js";

import upload from "../middleware/upload.js";

const router = express.Router();

const uploadFields = upload.fields([
  { name: "passportFrontDoc", maxCount: 5 },
  { name: "passportBackDoc", maxCount: 5 },
  { name: "qatarIdDoc", maxCount: 5 },
]);

router
  .route("/")
  .get(protect, getTenants)
  .post(protect, checkPermission("add_tenants"), checkSubscriptionLimit('add_tenant'), uploadFields, createTenant);

router.get(
  "/:id/history",
  protect,
  checkPermission("view_tenants"),
  getTenantHistory,
);

router.get(
  "/:id/leases",
  protect,
  (req, res, next) => {
    if (req.user.role === 'tenant' && req.user.id === req.params.id) {
      return next();
    }
    return checkPermission("view_tenants")(req, res, next);
  },
  getLeasesByTenantId,
);

router
  .route("/:id")
  .get(
    protect,
    (req, res, next) => {
      if (req.user.role === 'tenant' && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("view_tenants")(req, res, next);
    },
    getTenantById,
  )
  .put(
    protect,
    (req, res, next) => {
      if (req.user.role === 'tenant' && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("edit_tenants")(req, res, next);
    },
    uploadFields,
    updateTenant,
  )
  .delete(protect, checkPermission("delete_tenants"), deleteTenant);

router.post(
  "/:id/documents",
  protect,
  (req, res, next) => {
    if (req.user.role === 'tenant' && req.user.id === req.params.id) {
      return next();
    }
    return checkPermission("edit_tenants")(req, res, next);
  },
  uploadFields,
  uploadDocuments,
);

router.post(
  "/:id/assign-room",
  protect,
  checkPermission("edit_tenants"),
  assignToRoom,
);

router.post(
  "/:id/unassign-room",
  protect,
  checkPermission("edit_tenants"),
  unassignFromRoom,
);

router.post(
  "/:id/amenities",
  protect,
  checkPermission("add_amenities"),
  addAmenity
);

router
  .route("/:id/amenities/:amenityId")
  .put(protect, checkPermission("edit_amenities"), updateAmenity)
  .delete(protect, checkPermission("delete_amenities"), removeAmenity);

// Family members routes (with tenant self-access or admin permissions)
router
  .route("/:id/family-members")
  .get(
    protect,
    (req, res, next) => {
      if (req.user.role === "tenant" && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("view_tenants")(req, res, next);
    },
    getFamilyMembers
  )
  .post(
    protect,
    (req, res, next) => {
      if (req.user.role === "tenant" && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("edit_tenants")(req, res, next);
    },
    upload.single("document"),
    addFamilyMember
  );

router
  .route("/:id/family-members/:memberId")
  .put(
    protect,
    (req, res, next) => {
      if (req.user.role === "tenant" && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("edit_tenants")(req, res, next);
    },
    upload.single("document"),
    updateFamilyMember
  )
  .delete(
    protect,
    (req, res, next) => {
      if (req.user.role === "tenant" && req.user.id === req.params.id) {
        return next();
      }
      return checkPermission("edit_tenants")(req, res, next);
    },
    deleteFamilyMember
  );

// router.post(
//   "/:id/assign-property",
//   protect,
//   checkPermission("edit_tenants"),
//   assignToProperty,
// );

export default router;
