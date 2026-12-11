import { findLinkedTenantByPhone } from "../utils/tenantLookup.js";
import { checkPermission } from "./permissions.js";

export const allowTenantSelfOrLinkedCustomerOrPermission = (permission) =>
  async (req, res, next) => {
    if (req.user?.role === "tenant" && req.user.id === req.params.id) {
      req.linkedTenantId = req.user.id;
      return next();
    }

    if (req.user?.role === "customer") {
      try {
        const tenant = await findLinkedTenantByPhone(req.user.phone);
        if (tenant?.id === req.params.id) {
          req.linkedTenantId = tenant.id;
          return next();
        }
      } catch (error) {
        return next(error);
      }

      return res.status(403).json({
        success: false,
        message: "This tenant account is not linked to your phone number.",
      });
    }

    return checkPermission(permission)(req, res, next);
  };

export const allowTenantOrLinkedCustomerOrPermission = (permission) =>
  async (req, res, next) => {
    if (req.user?.role === "tenant") {
      req.linkedTenantId = req.user.id;
      return next();
    }

    if (req.user?.role === "customer") {
      try {
        const tenant = await findLinkedTenantByPhone(req.user.phone);
        if (tenant) {
          req.linkedTenantId = tenant.id;
          return next();
        }
      } catch (error) {
        return next(error);
      }

      return res.status(403).json({
        success: false,
        message: "Tenant account not found for this phone number.",
      });
    }

    return checkPermission(permission)(req, res, next);
  };
