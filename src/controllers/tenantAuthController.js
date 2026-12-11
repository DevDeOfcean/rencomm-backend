import { prisma } from "../config/database.js";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  findLinkedTenantByPhone,
  findTenantByPhone,
} from "../utils/tenantLookup.js";

// Generate JWT Token
const generateToken = (id, role) => {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || "30d", 
  });
};

const normalizePhone = (phoneInput) => {
  let digits = String(phoneInput || "").replace(/\D/g, "");
  for (const prefix of ["974", "971", "966", "968", "973", "965", "91", "1"]) {
    if (digits.startsWith(prefix) && digits.length > prefix.length + 5) {
      digits = digits.slice(prefix.length);
      break;
    }
  }
  return digits.length >= 8 ? digits.slice(-8) : digits;
};

const findCustomerByPhone = async (phoneInput) => {
  const phoneKey = normalizePhone(phoneInput);
  if (!phoneKey) return null;

  const customers = await prisma.user.findMany({
    where: {
      role: "customer",
      deletedAt: null,
      phone: { not: null },
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      qatarId: true,
      isActive: true,
      passportFrontDoc: true,
      passportBackDoc: true,
      qatarIdDoc: true,
      otherDocs: true,
    },
  });

  return customers.find((customer) => normalizePhone(customer.phone) === phoneKey) || null;
};

const createCustomerForPhone = async (phone) => {
  const now = new Date().toISOString();
  const password = await bcrypt.hash(randomUUID(), 10);

  return prisma.user.create({
    data: {
      name: "Customer",
      email: `customer-${randomUUID()}@rencomm.invalid`,
      password,
      phone: phone.trim(),
      role: "customer",
      joinDate: now,
      createdAt: now,
      updatedAt: now,
      isActive: true,
      permissions: [],
      passportFrontDoc: [],
      passportBackDoc: [],
      qatarIdDoc: [],
      otherDocs: [],
    },
  });
};

// @desc    Request OTP for tenant or customer login
// @route   POST /api/tenant-auth/login
// @access  Public
export const requestOtp = async (req, res) => {
  try {
    const { phone } = req.body;

    if (typeof phone !== "string" || !phone.trim()) {
      return res.status(400).json({ success: false, message: "Please provide a phone number" });
    }

    // For development, we'll return a static OTP. In production, integrate SMS here.
    const devOtp = "123456";
    
    res.status(200).json({
      success: true,
      message: "OTP sent successfully to your phone number",
      dev_otp: devOtp,
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Verify OTP and login
// @route   POST /api/tenant-auth/verify-otp
// @access  Public
export const verifyOtp = async (req, res) => {
  try {
    const { phone, otp } = req.body;

    if (typeof phone !== "string" || !phone.trim() || !otp) {
      return res.status(400).json({ success: false, message: "Please provide phone number and OTP" });
    }

    // For development, only accept 123456
    if (otp !== "123456") {
      return res.status(401).json({ success: false, message: "Invalid OTP" });
    }

    const tenant = await findTenantByPhone(phone);
    if (tenant) {
      const accessToken = generateToken(tenant.id, "tenant");

      return res.status(200).json({
        success: true,
        message: "Login successful",
        accessToken,
        user: {
          id: tenant.id,
          name: tenant.name,
          email: tenant.email,
          phone: tenant.phone,
          qatarId: tenant.qatarId,
          role: "tenant",
          room: tenant.assignedRoom?.number,
          property: tenant.assignedRoom?.property?.name,
          passportFrontDoc: tenant.passportFrontDoc || [],
          passportBackDoc: tenant.passportBackDoc || [],
          qatarIdDoc: tenant.qatarIdDoc || [],
        },
      });
    }

    let customer = await findCustomerByPhone(phone);
    if (customer && !customer.isActive) {
      return res.status(401).json({
        success: false,
        message: "Your account has been deactivated. Please contact support.",
      });
    }
    if (!customer) {
      customer = await createCustomerForPhone(phone);
    }

    const accessToken = generateToken(customer.id, "customer");
    return res.status(200).json({
      success: true,
      message: "Login successful",
      accessToken,
      user: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        qatarId: customer.qatarId,
        role: "customer",
        passportFrontDoc: customer.passportFrontDoc || [],
        passportBackDoc: customer.passportBackDoc || [],
        qatarIdDoc: customer.qatarIdDoc || [],
        otherDocs: customer.otherDocs || [],
      },
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Get current tenant profile
// @route   GET /api/tenant-auth/me
// @access  Private
export const getMe = async (req, res) => {
  try {
    if (req.user.role === "customer") {
      const customer = await prisma.user.findUnique({
        where: { id: req.user.id },
      });

      if (!customer) {
        return res.status(404).json({ success: false, message: "Customer not found" });
      }

      return res.status(200).json({
        success: true,
        user: {
          id: customer.id,
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          qatarId: customer.qatarId,
          role: "customer",
          passportFrontDoc: customer.passportFrontDoc || [],
          passportBackDoc: customer.passportBackDoc || [],
          qatarIdDoc: customer.qatarIdDoc || [],
          otherDocs: customer.otherDocs || [],
        },
      });
    }

    if (req.user.role !== "tenant") {
      return res.status(403).json({ success: false, message: "Access denied. Tenant or Customer only." });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.user.id },
      include: {
        assignedRoom: { include: { property: true } }
      }
    });

    if (!tenant) {
      return res.status(404).json({ success: false, message: "Tenant not found" });
    }

    res.status(200).json({
      success: true,
      user: {
        id: tenant.id,
        name: tenant.name,
        email: tenant.email,
        phone: tenant.phone,
        qatarId: tenant.qatarId,
        role: "tenant",
        room: tenant.assignedRoom?.number,
        property: tenant.assignedRoom?.property?.name,
        passportFrontDoc: tenant.passportFrontDoc || [],
        passportBackDoc: tenant.passportBackDoc || [],
        qatarIdDoc: tenant.qatarIdDoc || [],
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

export const getLinkedTenant = async (req, res) => {
  try {
    if (req.user.role !== "customer") {
      return res.status(403).json({
        success: false,
        message: "Only customer accounts can use this lookup.",
      });
    }

    const tenant = await findLinkedTenantByPhone(req.user.phone);
    return res.status(200).json({
      success: true,
      tenantId: tenant?.id ?? null,
    });
  } catch (error) {
    console.error("Error checking customer tenant link:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to check tenant status.",
    });
  }
};
