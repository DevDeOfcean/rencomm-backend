import { prisma } from "../config/database.js";
import bcrypt from "bcryptjs";
import {
  formatStaffUser,
  serializeStaffDepartments,
  staffDepartmentsFromPayload,
} from "../utils/staffDepartments.js";

const getOrganizationIds = (user) =>
  [...new Set([user?.id, user?.ownerId, user?.createdById].filter(Boolean))];

const isSuperAdmin = (user) =>
  user?.role === "superadmin" || user?.role === "super_admin";

const canManageStaffMember = (actor, staff) =>
  isSuperAdmin(actor) ||
  getOrganizationIds(actor).some(
    (id) => id === staff.createdById || id === staff.ownerId,
  );

const canViewStaffMember = (actor, staff) =>
  staff.id === actor?.id || canManageStaffMember(actor, staff);

const canUseRole = (actor, role) =>
  (role.createdById == null && role.ownerId == null) ||
  getOrganizationIds(actor).some(
    (id) => id === role.createdById || id === role.ownerId,
  );

const getOrganizationOwnerId = (user) =>
  user?.role === "admin"
    ? user.id
    : user?.ownerId || user?.createdById || user?.id;

const canAssignRole = (actor, role) =>
  actor?.role !== "staff" ||
  (Array.isArray(role?.permissions) &&
    role.permissions.every((permission) =>
      actor.permissions?.includes(permission),
    ));

// @desc    Get all staff
// @route   GET /api/staff
// @access  Private (Admin only)
export const getStaff = async (req, res) => {
  try {
    const { page = 1, limit = 10, isActive, search } = req.query;

    const where = {
      role: "staff",
      deletedAt: null,
    };

    const andConditions = [];
    if (req.user && !isSuperAdmin(req.user)) {
      const organizationIds = getOrganizationIds(req.user);
      andConditions.push({
        OR: [
          { createdById: { in: organizationIds } },
          { ownerId: { in: organizationIds } },
          { id: req.user.id },
        ],
      });
    }

    if (isActive !== undefined) {
      where.isActive = isActive === "true";
    }

    if (search) {
      andConditions.push({
        OR: [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
        ],
      });
    }
    if (andConditions.length > 0) where.AND = andConditions;

    const staff = await prisma.user.findMany({
      where,
      include: { appRole: { select: { id: true, name: true, permissions: true } } },
      take: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit),
      orderBy: { createdAt: "desc" },
    });

    // Remove password from response
    const staffWithoutPassword = staff.map(formatStaffUser);

    const count = await prisma.user.count({ where });

    res.status(200).json({
      success: true,
      count: staffWithoutPassword.length,
      total: count,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      staff: staffWithoutPassword,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching staff",
      error: error.message,
    });
  }
};

// @desc    Get single staff member
// @route   GET /api/staff/:id
// @access  Private (Admin only)
export const getStaffById = async (req, res) => {
  try {
    const staff = await prisma.user.findFirst({
      where: {
        id: req.params.id,
        role: "staff",
        deletedAt: null,
      },
      include: { appRole: { select: { id: true, name: true, permissions: true } } },
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff member not found",
      });
    }

    if (!canViewStaffMember(req.user, staff)) {
      return res.status(403).json({
        success: false,
        message: "You cannot access staff from another organization.",
      });
    }

    res.status(200).json({
      success: true,
      staff: formatStaffUser(staff),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching staff member",
      error: error.message,
    });
  }
};

// @desc    Create new staff
// @route   POST /api/staff
// @access  Private (Admin only)
export const createStaff = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      password,
      employeeId,
      department,
      roleId,
    } = req.body;

    if (!password || password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "A password of at least 6 characters is required.",
      });
    }

    const assignedDepartments = staffDepartmentsFromPayload(req.body, department);
    if (assignedDepartments.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one department is required for every staff account.",
      });
    }

    if (!roleId) {
      return res.status(400).json({
        success: false,
        message: "A role is required for every staff account.",
      });
    }

    const assignedRole = await prisma.appRole.findFirst({
      where: { id: roleId, deletedAt: null },
    });
    if (!assignedRole || !canUseRole(req.user, assignedRole)) {
      return res.status(400).json({
        success: false,
        message: "Select a valid role from your organization.",
      });
    }
    if (!canAssignRole(req.user, assignedRole)) {
      return res.status(403).json({
        success: false,
        message: "You cannot assign permissions you do not have.",
      });
    }

    // Sanitize employeeId: convert empty/whitespace string to null to allow multiple "empty" values despite uniqueness constraint
    const sanitizedEmployeeId =
      employeeId && employeeId.trim() !== "" ? employeeId.trim() : null;

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "User with this email already exists",
      });
    }

    // Check if employee ID already exists
    if (sanitizedEmployeeId) {
      const existingEmployee = await prisma.user.findUnique({
        where: { employeeId: sanitizedEmployeeId },
      });
      if (existingEmployee) {
        return res.status(400).json({
          success: false,
          message: "Employee ID already exists",
        });
      }
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const staff = await prisma.user.create({
      data: {
        name,
        email,
        phone,
        password: hashedPassword,
        role: "staff",
        employeeId: sanitizedEmployeeId,
        department: serializeStaffDepartments(assignedDepartments),
        permissions: assignedRole.permissions,
        appRoleId: assignedRole.id,
        createdById: req.user.id,
        updatedById: req.user.id,
        ownerId: getOrganizationOwnerId(req.user),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        joinDate: new Date().toISOString(), // Default joinDate if not provided
      },
    });

    res.status(201).json({
      success: true,
      message: "Staff member created successfully",
      staff: formatStaffUser({ ...staff, appRole: assignedRole }),
    });
  } catch (error) {
    console.error(error);
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return res.status(400).json({
        success: false,
        message: field === "email" ? "Email already exists" : "Employee ID already exists",
      });
    }
    res.status(500).json({
      success: false,
      message: "Error creating staff member",
      error: error.message,
    });
  }
};

// @desc    Update staff
// @route   PUT /api/staff/:id
// @access  Private (Admin only)
export const updateStaff = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      employeeId,
      department,
      isActive,
      roleId,
      password, // Add password to destructuring
    } = req.body;

    // Sanitize employeeId: convert empty/whitespace string to null to allow multiple "empty" values despite uniqueness constraint
    const sanitizedEmployeeId =
      employeeId && employeeId.trim() !== "" ? employeeId.trim() : null;

    const staff = await prisma.user.findFirst({
      where: {
        id: req.params.id,
        role: "staff",
        deletedAt: null,
      },
      include: { appRole: { select: { id: true, name: true, permissions: true } } },
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff member not found",
      });
    }

    if (!canManageStaffMember(req.user, staff)) {
      return res.status(403).json({
        success: false,
        message: "You cannot update staff from another organization.",
      });
    }

    const hasDepartmentPayload =
      Object.prototype.hasOwnProperty.call(req.body, "department") ||
      Object.prototype.hasOwnProperty.call(req.body, "departments");
    const updatedDepartments = staffDepartmentsFromPayload(req.body, staff.department);
    if (hasDepartmentPayload && updatedDepartments.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one department is required for every staff account.",
      });
    }

    // Check if email is being changed and if it already exists
    if (email && email !== staff.email) {
      const existingUser = await prisma.user.findUnique({
        where: { email },
      });
      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: "Email already in use",
        });
      }
    }

    // Check if employee ID is being changed and if it already exists
    if (sanitizedEmployeeId && sanitizedEmployeeId !== staff.employeeId) {
      const existingEmployee = await prisma.user.findUnique({
        where: { employeeId: sanitizedEmployeeId },
      });
      if (existingEmployee) {
        return res.status(400).json({
          success: false,
          message: "Employee ID already exists",
        });
      }
    }

    let assignedRole = staff.appRole;
    if (Object.prototype.hasOwnProperty.call(req.body, "roleId")) {
      if (!roleId) {
        return res.status(400).json({
          success: false,
          message: "A role is required for every staff account.",
        });
      }
      assignedRole = await prisma.appRole.findFirst({
        where: { id: roleId, deletedAt: null },
      });
      if (!assignedRole || !canUseRole(req.user, assignedRole)) {
        return res.status(400).json({
          success: false,
          message: "Select a valid role from your organization.",
        });
      }
      if (!canAssignRole(req.user, assignedRole)) {
        return res.status(403).json({
          success: false,
          message: "You cannot assign permissions you do not have.",
        });
      }
    }

    // If password provided, hash it
    let hashedPassword;
    if (password) {
      const salt = await bcrypt.genSalt(10);
      hashedPassword = await bcrypt.hash(password, salt);
    }

    const updatedStaff = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(hashedPassword ? { password: hashedPassword } : {}),
        ...(employeeId !== undefined ? { employeeId: sanitizedEmployeeId } : {}),
        ...(hasDepartmentPayload
          ? {
              department: serializeStaffDepartments(updatedDepartments),
            }
          : {}),
        ...(isActive !== undefined ? { isActive } : {}),
        ...(assignedRole
          ? {
              appRoleId: assignedRole.id,
              permissions: assignedRole.permissions,
            }
          : {}),
        updatedById: req.user.id,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Staff member updated successfully",
      staff: formatStaffUser({ ...updatedStaff, appRole: assignedRole }),
    });
  } catch (error) {
    console.error(error);
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return res.status(400).json({
        success: false,
        message: field === "email" ? "Email already in use" : "Employee ID already exists",
      });
    }
    res.status(500).json({
      success: false,
      message: "Error updating staff member",
      error: error.message,
    });
  }
};

// @desc    Delete staff (deactivate)
// @route   DELETE /api/staff/:id
// @access  Private (Admin only)
export const deleteStaff = async (req, res) => {
  try {
    const staff = await prisma.user.findFirst({
      where: {
        id: req.params.id,
        role: "staff",
      },
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff member not found",
      });
    }

    if (!canManageStaffMember(req.user, staff)) {
      return res.status(403).json({
        success: false,
        message: "You cannot delete staff from another organization.",
      });
    }

    await prisma.user.update({
      where: { id: req.params.id },
      data: {
        isActive: false,
        deletedAt: new Date().toISOString(),
        updatedById: req.user.id,
      },
    });

    res.status(200).json({
      success: true,
      message: "Staff member deactivated successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting staff member",
      error: error.message,
    });
  }
};
