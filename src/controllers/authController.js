import { prisma } from "../config/database.js";
import { getEffectivePermissions } from "../utils/userPermissions.js";
import {
  createQatarIdVerificationRequest,
  notifyProfileChange,
} from "./verificationController.js";
import { parseStaffDepartments } from "../utils/staffDepartments.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

// Generate JWT Token
const generateToken = (id, role, ownerId) => {
  return jwt.sign({ id, role, ownerId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || "7d", // Increased expiration to prevent frequent timeouts
  });
};

// Generate Refresh Token
const generateRefreshToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: "7d",
  });
};

// @desc    Register new user
// @route   POST /api/auth/register
// @access  Public
export const register = async (req, res) => {
  try {
    const { name, email, password, phone, role } = req.body;

    // Validate inputs
    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide name, email, and password",
      });
    }

    if (role === "admin") {
      return res.status(403).json({
        success: false,
        message: "Property Admin accounts must use the subscription registration flow.",
      });
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "Email is already registered",
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const now = new Date().toISOString();

    // Create user
    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        phone,
        role: role || "customer",
        joinDate: now,
        createdAt: now,
        updatedAt: now,
      },
    });

    // Create tokens
    const accessToken = generateToken(user.id, user.role, user.ownerId);
    const refreshToken = generateRefreshToken(user.id);

    // Save refresh token
    await prisma.user.update({
      where: { id: user.id },
      data: { refreshToken },
    });

    // Remove password from response
    const userResponse = { ...user };
    delete userResponse.password;
    delete userResponse.refreshToken;

    res.status(201).json({
      success: true,
      message: "Registration successful",
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error during registration",
      error: error.message,
    });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate email & password
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide email and password",
      });
    }

    // Check for user and include role
    const user = await prisma.user.findUnique({
      where: { email },
      include: { appRole: true },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Customer accounts must use the Customer App, not the Property Admin portal/app
    if (user.role === "customer") {
      return res.status(403).json({
        success: false,
        message:
          "Access denied. Customer accounts cannot log in to the Property Admin app. Please use the Customer App.",
      });
    }

    // Check if user is active
    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message:
          "Your account has been deactivated. Please contact administrator.",
      });
    }

    // Check if password matches
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Create tokens
    const accessToken = generateToken(user.id, user.role, user.ownerId);
    const refreshToken = generateRefreshToken(user.id);

    // Save refresh token to database
    await prisma.user.update({
      where: { id: user.id },
      data: { refreshToken },
    });

    // Remove password from output
    const userResponse = { ...user };
    delete userResponse.password;
    delete userResponse.refreshToken;

    res.status(200).json({
      success: true,
      message: "Login successful",
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        permissions: getEffectivePermissions(user),
        employeeId: user.employeeId,
        ownerId: user.ownerId,
        appRoleId: user.appRoleId,
        roleName: user.appRole?.name ?? null,
        department: parseStaffDepartments(user.department).join(", "),
        departments: parseStaffDepartments(user.department),
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error during login",
      error: error.message,
    });
  }
};

// @desc    Refresh Token
// @route   POST /api/auth/refresh
// @access  Public
export const refreshToken = async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(401).json({
      success: false,
      message: "Refresh Token is required",
    });
  }

  try {
    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET);

    // Find user by ID and check if refresh token matches
    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
    });

    if (!user || user.refreshToken !== refreshToken) {
      return res.status(403).json({
        success: false,
        message: "Invalid Refresh Token",
      });
    }

    // Generate new access token
    const newAccessToken = generateToken(user.id, user.role, user.ownerId);

    res.status(200).json({
      success: true,
      accessToken: newAccessToken,
    });
  } catch (error) {
    console.error(error);
    return res.status(403).json({
      success: false,
      message: "Invalid or Expired Refresh Token",
    });
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
export const getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { appRole: true },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.status(200).json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        qatarId: user.qatarId,
        role: user.role,
        permissions: getEffectivePermissions(user),
        employeeId: user.employeeId,
        appRoleId: user.appRoleId,
        roleName: user.appRole?.name ?? null,
        department: parseStaffDepartments(user.department).join(", "),
        departments: parseStaffDepartments(user.department),
        passportFrontDoc: user.passportFrontDoc || [],
        passportBackDoc: user.passportBackDoc || [],
        qatarIdDoc: user.qatarIdDoc || [],
        otherDocs: user.otherDocs || [],
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
// @access  Private
export const logout = async (req, res) => {
  try {
    if (req.user) {
      await prisma.user.update({
        where: { id: req.user.id },
        data: { refreshToken: null },
      });
    }

    res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error during logout",
      error: error.message,
    });
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
export const updateProfile = async (req, res) => {
  try {
    const { name, email, phone, currentPassword, newPassword, qatarId } = req.body;
    
    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id: req.user.id }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    // Check password if trying to update it
    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({
          success: false,
          message: "Please provide current password to update password"
        });
      }
      
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: "Current password is incorrect"
        });
      }
    }

    const nextQatarId = qatarId !== undefined ? (qatarId ? qatarId.toString().trim() : null) : undefined;
    const isCustomer = user.role === "customer";
    const qatarIdChanged =
      isCustomer &&
      nextQatarId !== undefined &&
      nextQatarId !== null &&
      nextQatarId !== (user.qatarId || null);

    let qatarIdVerificationPending = false;
    if (qatarIdChanged) {
      await createQatarIdVerificationRequest({
        subjectType: "customer",
        userId: user.id,
        requestedQatarId: nextQatarId,
        subjectName: name || user.name,
      });
      qatarIdVerificationPending = true;
    }

    const changedFields = [];
    if (name && name !== user.name) changedFields.push("name");
    if (email && email !== user.email) changedFields.push("email");
    if (phone !== undefined && phone !== user.phone) changedFields.push("phone");

    let updatedData = {
      name: name || user.name,
      email: email || user.email,
      phone: phone !== undefined ? phone : user.phone,
      ...(!isCustomer && nextQatarId !== undefined ? { qatarId: nextQatarId } : {}),
      updatedAt: new Date().toISOString()
    };

    if (newPassword) {
      const salt = await bcrypt.genSalt(10);
      updatedData.password = await bcrypt.hash(newPassword, salt);
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: updatedData,
      include: { appRole: true }
    });

    if (isCustomer && changedFields.length > 0) {
      await notifyProfileChange({
        subjectType: "customer",
        subjectName: updatedUser.name,
        changedFields,
      });
    }

    res.status(200).json({
      success: true,
      qatarIdVerificationPending,
      message: qatarIdVerificationPending
        ? "Profile updated. Qatar ID change has been submitted for Super Admin verification."
        : "Profile updated successfully",
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
        permissions: getEffectivePermissions(updatedUser),
        employeeId: updatedUser.employeeId,
        appRoleId: updatedUser.appRoleId,
        roleName: updatedUser.appRole?.name ?? null,
        department: parseStaffDepartments(updatedUser.department).join(", "),
        departments: parseStaffDepartments(updatedUser.department),
        phone: updatedUser.phone
      }
    });

  } catch (error) {
    console.error(error);
    // Check for unique email constraint error
    if (error.code === 'P2002' && error.meta?.target?.includes('email')) {
      return res.status(400).json({
        success: false,
        message: "Email is already in use by another account"
      });
    }
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Change user/customer/tenant password
// @route   PUT /api/auth/change-password
// @access  Private
export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 6 characters long.",
      });
    }

    if (req.user.role === "tenant") {
      const tenant = await prisma.tenant.findUnique({
        where: { id: req.user.id },
      });

      if (!tenant) {
        return res.status(404).json({ success: false, message: "Tenant account not found" });
      }

      if (tenant.password) {
        if (!currentPassword) {
          return res.status(400).json({
            success: false,
            message: "Please enter your current password.",
          });
        }
        const isMatch = await bcrypt.compare(currentPassword, tenant.password);
        if (!isMatch) {
          return res.status(401).json({
            success: false,
            message: "Current password is incorrect.",
          });
        }
      }

      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(newPassword, salt);

      await prisma.tenant.update({
        where: { id: req.user.id },
        data: {
          password: hashedPassword,
          updatedAt: new Date().toISOString(),
        },
      });

      return res.status(200).json({
        success: true,
        message: "Password updated successfully.",
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: "User account not found" });
    }

    if (user.password) {
      if (!currentPassword) {
        return res.status(400).json({
          success: false,
          message: "Please enter your current password.",
        });
      }
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: "Current password is incorrect.",
        });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    await prisma.user.update({
      where: { id: req.user.id },
      data: {
        password: hashedPassword,
        updatedAt: new Date().toISOString(),
      },
    });

    return res.status(200).json({
      success: true,
      message: "Password updated successfully.",
    });
  } catch (error) {
    console.error("Change password error:", error);
    res.status(500).json({
      success: false,
      message: "Server error updating password",
      error: error.message,
    });
  }
};

// @desc    Register a new customer
// @route   POST /api/auth/customer/register
// @access  Public
export const registerCustomer = async (req, res) => {
  try {
    const { name, email, password, phone, qatarId } = req.body;

    // 1. Basic validation
    if (!name || !email || !password || !phone || !qatarId) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required fields: name, email, password, phone number, and Qatar ID.",
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long.",
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanDigits = phone.replace(/[^0-9]/g, '');
    const searchPhone = cleanDigits.length >= 8 ? cleanDigits.slice(-8) : cleanDigits;
    const cleanQid = qatarId.toString().replace(/[^0-9]/g, '').trim();

    if (!cleanQid || cleanQid.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid Qatar ID number (numeric).",
      });
    }

    // 2. Cross-check against Tenant table (Customer MUST NOT be a tenant)
    const existingTenantByPhone = await prisma.tenant.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { phone: { contains: searchPhone } },
          { phone: { contains: cleanDigits } },
        ],
      },
    });

    if (existingTenantByPhone) {
      return res.status(400).json({
        success: false,
        message: "This phone number belongs to an existing tenant. Tenants cannot register as customers. Please use Tenant Login.",
      });
    }

    const existingTenantByQid = await prisma.tenant.findFirst({
      where: {
        deletedAt: null,
        qatarId: { contains: cleanQid, mode: "insensitive" },
      },
    });

    if (existingTenantByQid) {
      return res.status(400).json({
        success: false,
        message: "This Qatar ID belongs to an existing tenant. Tenants cannot register as customers. Please use Tenant Login.",
      });
    }

    // 3. Check against User table
    const existingUserByEmail = await prisma.user.findFirst({
      where: {
        email: { equals: cleanEmail, mode: "insensitive" },
        deletedAt: null,
      },
    });

    if (existingUserByEmail) {
      return res.status(400).json({
        success: false,
        message: "An account with this email address already exists.",
      });
    }

    const existingUserByPhone = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        phone: { contains: searchPhone },
      },
    });

    if (existingUserByPhone) {
      return res.status(400).json({
        success: false,
        message: "An account with this phone number already exists.",
      });
    }

    const existingUserByQid = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        qatarId: cleanQid,
      },
    });

    if (existingUserByQid) {
      return res.status(400).json({
        success: false,
        message: "An account with this Qatar ID already exists.",
      });
    }

    // 4. Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const now = new Date().toISOString();

    // 5. Create customer user
    const customer = await prisma.user.create({
      data: {
        name: name.trim(),
        email: cleanEmail,
        password: hashedPassword,
        phone: phone.trim(),
        qatarId: cleanQid,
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

    // 6. Generate tokens
    const accessToken = generateToken(customer.id, customer.role, null);
    const refreshToken = generateRefreshToken(customer.id);

    await prisma.user.update({
      where: { id: customer.id },
      data: { refreshToken },
    });

    res.status(201).json({
      success: true,
      message: "Customer registration successful",
      accessToken,
      refreshToken,
      user: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        qatarId: customer.qatarId,
        role: customer.role,
        passportFrontDoc: customer.passportFrontDoc || [],
        passportBackDoc: customer.passportBackDoc || [],
        qatarIdDoc: customer.qatarIdDoc || [],
        otherDocs: customer.otherDocs || [],
      },
    });
  } catch (error) {
    console.error("Error registering customer:", error);
    res.status(500).json({
      success: false,
      message: "Server error during customer registration",
      error: error.message,
    });
  }
};

// @desc    Customer login
// @route   POST /api/auth/customer/login
// @access  Public
export const customerLogin = async (req, res) => {
  try {
    const { email, phone, identifier, password } = req.body;
    const loginId = (identifier || email || phone || "").trim();

    if (!loginId || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide email/phone and password",
      });
    }

    const cleanDigits = loginId.replace(/[^0-9]/g, "");
    const searchPhone = cleanDigits.length >= 8 ? cleanDigits.slice(-8) : cleanDigits;

    const customer = await prisma.user.findFirst({
      where: {
        role: "customer",
        deletedAt: null,
        OR: [
          { email: { equals: loginId, mode: "insensitive" } },
          ...(searchPhone.length >= 7 ? [{ phone: { contains: searchPhone } }] : []),
        ],
      },
    });

    if (!customer) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials. Please check your email/phone and password.",
      });
    }

    if (!customer.isActive) {
      return res.status(401).json({
        success: false,
        message: "Your account has been deactivated. Please contact support.",
      });
    }

    const isMatch = await bcrypt.compare(password, customer.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    const accessToken = generateToken(customer.id, customer.role, customer.ownerId);
    const refreshToken = generateRefreshToken(customer.id);

    await prisma.user.update({
      where: { id: customer.id },
      data: { refreshToken },
    });

    res.status(200).json({
      success: true,
      message: "Customer login successful",
      accessToken,
      refreshToken,
      user: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        qatarId: customer.qatarId,
        role: customer.role,
        passportFrontDoc: customer.passportFrontDoc || [],
        passportBackDoc: customer.passportBackDoc || [],
        qatarIdDoc: customer.qatarIdDoc || [],
        otherDocs: customer.otherDocs || [],
      },
    });
  } catch (error) {
    console.error("Customer login error:", error);
    res.status(500).json({
      success: false,
      message: "Server error during customer login",
      error: error.message,
    });
  }
};

// @desc    Upload customer documents
// @route   POST /api/auth/customer/documents
// @access  Private (Customer)
export const uploadCustomerDocuments = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const getUploadedUrls = (fieldName) => {
      if (req.files && req.files[fieldName]) {
        return req.files[fieldName].map(
          (f) => f.location || `/uploads/general/${f.filename}`
        );
      }
      return [];
    };

    const docType = req.body.docType || req.body.type;
    let singleDocUrls = [];
    if (req.file) {
      singleDocUrls = [
        req.file.location || `/uploads/general/${req.file.filename}`,
      ];
    } else if (req.files && req.files["document"]) {
      singleDocUrls = req.files["document"].map(
        (f) => f.location || `/uploads/general/${f.filename}`
      );
    }

    const newPassportFront = [
      ...getUploadedUrls("passportFrontDoc"),
      ...(docType === "passportFrontDoc" ? singleDocUrls : []),
    ];
    const newPassportBack = [
      ...getUploadedUrls("passportBackDoc"),
      ...(docType === "passportBackDoc" ? singleDocUrls : []),
    ];
    const newQatarId = [
      ...getUploadedUrls("qatarIdDoc"),
      ...(docType === "qatarIdDoc" ? singleDocUrls : []),
    ];
    const newOtherDocs = [
      ...getUploadedUrls("otherDocs"),
      ...(docType === "otherDocs" ? singleDocUrls : []),
    ];

    let qatarIdVerificationPending = false;
    if (newQatarId.length > 0) {
      await createQatarIdVerificationRequest({
        subjectType: "customer",
        userId: user.id,
        requestedQatarIdDoc: newQatarId,
        subjectName: user.name,
      });
      qatarIdVerificationPending = true;
    }

    const otherUploadedCount =
      newPassportFront.length + newPassportBack.length + newOtherDocs.length;

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        passportFrontDoc: [
          ...(user.passportFrontDoc || []),
          ...newPassportFront,
        ],
        passportBackDoc: [
          ...(user.passportBackDoc || []),
          ...newPassportBack,
        ],
        otherDocs: [...(user.otherDocs || []), ...newOtherDocs],
        updatedAt: new Date().toISOString(),
      },
    });

    if (otherUploadedCount > 0) {
      await notifyProfileChange({
        subjectType: "customer",
        subjectName: user.name,
        changedFields: ["documents"],
      });
    }

    res.status(200).json({
      success: true,
      qatarIdVerificationPending,
      message: qatarIdVerificationPending
        ? "Qatar ID document submitted for Super Admin verification."
        : "Documents uploaded successfully",
      documents: {
        passportFrontDoc: updatedUser.passportFrontDoc || [],
        passportBackDoc: updatedUser.passportBackDoc || [],
        qatarIdDoc: updatedUser.qatarIdDoc || [],
        otherDocs: updatedUser.otherDocs || [],
      },
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone,
        qatarId: updatedUser.qatarId,
        role: updatedUser.role,
        passportFrontDoc: updatedUser.passportFrontDoc || [],
        passportBackDoc: updatedUser.passportBackDoc || [],
        qatarIdDoc: updatedUser.qatarIdDoc || [],
        otherDocs: updatedUser.otherDocs || [],
      },
    });
  } catch (error) {
    console.error("Error uploading customer documents:", error);
    res.status(500).json({
      success: false,
      message: "Error uploading documents",
      error: error.message,
    });
  }
};

// @desc    Delete a customer document
// @route   DELETE /api/auth/customer/documents
// @access  Private (Customer)
export const deleteCustomerDocument = async (req, res) => {
  try {
    const userId = req.user.id;
    const { docType, url } = req.body;

    if (!docType || !url) {
      return res.status(400).json({
        success: false,
        message: "Please provide docType and url to delete",
      });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const currentList = user[docType] || [];
    const updatedList = currentList.filter((item) => item !== url);

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        [docType]: updatedList,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Document deleted successfully",
      documents: {
        passportFrontDoc: updatedUser.passportFrontDoc || [],
        passportBackDoc: updatedUser.passportBackDoc || [],
        qatarIdDoc: updatedUser.qatarIdDoc || [],
        otherDocs: updatedUser.otherDocs || [],
      },
    });
  } catch (error) {
    console.error("Error deleting customer document:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting document",
      error: error.message,
    });
  }
};

