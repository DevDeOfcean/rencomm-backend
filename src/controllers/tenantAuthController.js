import { prisma } from "../config/database.js";
import jwt from "jsonwebtoken";

// Generate JWT Token
const generateToken = (id, role) => {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || "30d", 
  });
};

// Helper to find tenant by any phone format (with or without country code, spaces, plus)
const findTenantByPhone = async (phoneInput) => {
  if (!phoneInput) return null;

  const raw = phoneInput.trim();
  const digitsOnly = raw.replace(/[^0-9]/g, "");

  if (!digitsOnly) return null;

  // Strip GCC & common country code prefixes (974, 971, 966, 968, 973, 965, 91, 1, etc.)
  let localDigits = digitsOnly;
  for (const prefix of ["974", "971", "966", "968", "973", "965", "91", "1"]) {
    if (localDigits.startsWith(prefix) && localDigits.length > prefix.length + 5) {
      localDigits = localDigits.slice(prefix.length);
      break;
    }
  }

  // Last 7 to 8 digits
  const lastDigits = localDigits.length >= 7 ? localDigits.slice(-8) : localDigits;

  // 1. Direct search in DB
  const tenant = await prisma.tenant.findFirst({
    where: {
      deletedAt: null,
      OR: [
        { phone: { equals: raw } },
        { phone: { contains: raw } },
        { phone: { contains: digitsOnly } },
        { phone: { contains: localDigits } },
        { phone: { contains: lastDigits } },
      ],
    },
    include: {
      assignedRoom: { include: { property: true } },
    },
  });

  if (tenant) return tenant;

  // 2. Fallback: Compare normalized digits of all active tenants
  const allTenants = await prisma.tenant.findMany({
    where: { deletedAt: null },
    include: {
      assignedRoom: { include: { property: true } },
    },
  });

  return (
    allTenants.find((t) => {
      if (!t.phone) return false;
      const tDigits = t.phone.replace(/[^0-9]/g, "");
      return (
        tDigits === digitsOnly ||
        tDigits === localDigits ||
        tDigits.endsWith(localDigits) ||
        localDigits.endsWith(tDigits) ||
        tDigits.endsWith(lastDigits) ||
        tDigits.includes(localDigits) ||
        localDigits.includes(tDigits)
      );
    }) || null
  );
};

// @desc    Request OTP for tenant login
// @route   POST /api/tenant-auth/login
// @access  Public
export const requestOtp = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({ success: false, message: "Please provide a phone number" });
    }

    const tenant = await findTenantByPhone(phone);

    if (!tenant) {
      return res.status(404).json({
        success: false,
        message: "No active tenant found with this phone number",
      });
    }

    // For development, we'll return a static OTP. 
    // In production, integrate Twilio/SNS here.
    const devOtp = "123456";
    
    res.status(200).json({
      success: true,
      message: "OTP sent successfully to your phone number",
      dev_otp: devOtp 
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

    if (!phone || !otp) {
      return res.status(400).json({ success: false, message: "Please provide phone number and OTP" });
    }

    // For development, only accept 123456
    if (otp !== "123456") {
      return res.status(401).json({ success: false, message: "Invalid OTP" });
    }

    const tenant = await findTenantByPhone(phone);

    if (!tenant) {
      return res.status(404).json({ success: false, message: "Tenant not found" });
    }

    // Create token with role 'tenant'
    const accessToken = generateToken(tenant.id, "tenant");

    res.status(200).json({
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
      }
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
