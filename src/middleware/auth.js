import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";
import { getEffectivePermissions } from "../utils/userPermissions.js";

// Protect routes - verify JWT token
export const protect = async (req, res, next) => {
  let token;

  // Check for token in Authorization header
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer")
  ) {
    token = req.headers.authorization.split(" ")[1];
    if (token) token = token.trim();
  } else if (req.query.token) {
    // Check for token in query string (useful for PDF downloads via browser)
    token = req.query.token.trim();
  }

  // Make sure token exists
  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Not authorized to access this route. Please login.",
    });
  }

  // Debug: Log the received token to check for malformed issues
  // console.log("Received Token:", token);

  try {
    // Check if JWT_SECRET is defined
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({
        success: false,
        message: "Server configuration error",
      });
    }

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Get user from token and include role permissions
    let user;
    let mergedPermissions = [];

    if (decoded.role === "tenant") {
      const tenant = await prisma.tenant.findUnique({ where: { id: decoded.id } });
      if (tenant) {
        user = {
          ...tenant,
          role: "tenant",
          isActive: true // Tenants are managed via status, assuming true if found
        };
      } else {
        user = await prisma.user.findUnique({
          where: { id: decoded.id },
          include: { appRole: true },
        });
      }
    } else {
      user = await prisma.user.findUnique({
        where: { id: decoded.id },
        include: { appRole: true },
      });
      if (!user && (decoded.role === "customer" || decoded.role === "tenant")) {
        const tenant = await prisma.tenant.findUnique({ where: { id: decoded.id } });
        if (tenant) {
          user = {
            ...tenant,
            role: "tenant",
            isActive: true,
          };
        }
      }
      if (user) {
        mergedPermissions = getEffectivePermissions(user);
        delete user.password;
      }
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found",
      });
    }

    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message: "User account is deactivated",
      });
    }

    if (
      user.role === "tenant" &&
      (user.isDeleted || user.deletedAt || user.status !== "active")
    ) {
      return res.status(401).json({
        success: false,
        message: "Tenant account is inactive or deleted.",
      });
    }

    req.user = {
      ...user,
      permissions: [...new Set(mergedPermissions)], // Unique permissions
    };

    next();
  } catch (error) {
    console.error(error);
    return res.status(401).json({
      success: false,
      message: "Not authorized to access this route. Invalid token.",
    });
  }
};

// Authorize based on roles
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "User not authenticated",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `User role '${req.user.role}' is not authorized to access this route`,
      });
    }
    next();
  };
};

// Optional protect - if token exists, verify and attach user; if not, set guest role
export const optionalProtect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer")
  ) {
    token = req.headers.authorization.split(" ")[1];
    if (token) token = token.trim();
  } else if (req.query.token) {
    token = req.query.token.trim();
  }

  if (!token) {
    req.user = { role: "guest" };
    return next();
  }

  try {
    if (!process.env.JWT_SECRET) {
      req.user = { role: "guest" };
      return next();
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    let user;

    if (decoded.role === "tenant") {
      const tenant = await prisma.tenant.findUnique({ where: { id: decoded.id } });
      if (tenant) {
        user = {
          ...tenant,
          role: "tenant",
          isActive: true,
        };
      }
    } else {
      user = await prisma.user.findUnique({
        where: { id: decoded.id },
        include: { appRole: true },
      });
      if (user) {
        const mergedPermissions = getEffectivePermissions(user);
        delete user.password;
        user.permissions = mergedPermissions;
      }
    }

    req.user = user || { role: "guest" };
    next();
  } catch (error) {
    req.user = { role: "guest" };
    next();
  }
};

