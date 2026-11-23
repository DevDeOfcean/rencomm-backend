import { prisma } from "../config/database.js";
import bcrypt from "bcryptjs";

// @desc    Get all staff
// @route   GET /api/staff
// @access  Private (Admin only)
export const getStaff = async (req, res) => {
  try {
    const { page = 1, limit = 10, isActive, search } = req.query;

    if (req.user && req.user.role === "staff") {
      return res.status(403).json({
        success: false,
        message: "Access denied. Only property admins can access staff management.",
      });
    }

    const where = {
      role: "staff",
      deletedAt: null,
    };

    // If caller is property admin, only show staff created by them or in their organization
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      where.OR = [
        { createdById: req.user.id },
        { ownerId: req.user.id },
        { id: req.user.id },
      ];
    }

    if (isActive !== undefined) {
      where.isActive = isActive === "true";
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    const staff = await prisma.user.findMany({
      where,
      take: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit),
      orderBy: { createdAt: "desc" },
    });

    // Remove password from response
    const staffWithoutPassword = staff.map((user) => {
      const { password, ...userWithoutPassword } = user;
      return userWithoutPassword;
    });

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
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff member not found",
      });
    }

    // const { password, ...staffWithoutPassword } = staff;

    res.status(200).json({
      success: true,
      staff: staff, // return staff with password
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
    if (req.user && req.user.role === "staff") {
      return res.status(403).json({
        success: false,
        message: "Staff members cannot create staff. Only property admins have this authority.",
      });
    }

    const {
      name,
      email,
      phone,
      password,
      employeeId,
      department,
      permissions,
      roleId,
    } = req.body;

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

    let staffPermissions = permissions || [
      "view_properties",
      "view_tenants",
      "add_payments",
      "view_repairs",
      "edit_repairs",
    ];

    // If roleId is provided, fetch role permissions
    if (roleId) {
      const role = await prisma.appRole.findUnique({
        where: { id: roleId },
      });
      if (role) {
        staffPermissions = role.permissions;
      }
    }

    const staff = await prisma.user.create({
      data: {
        name,
        email,
        phone,
        password: hashedPassword,
        role: "staff",
        employeeId: sanitizedEmployeeId,
        department,
        permissions: staffPermissions,
        appRoleId: roleId || null,
        createdById: req.user.id,
        updatedById: req.user.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        joinDate: new Date().toISOString(), // Default joinDate if not provided
      },
    });

    const { password: _, ...staffWithoutPassword } = staff;

    res.status(201).json({
      success: true,
      message: "Staff member created successfully",
      staff: staffWithoutPassword,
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
    if (req.user && req.user.role === "staff") {
      return res.status(403).json({
        success: false,
        message: "Staff members cannot modify staff. Only property admins have this authority.",
      });
    }

    const {
      name,
      email,
      phone,
      employeeId,
      department,
      permissions,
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
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff member not found",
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

    let staffPermissions = permissions;

    // If roleId is provided and different, update permissions
    if (roleId) {
      // If roleId changed OR if we are just ensuring permissions match role (optional)
      // For now, if roleId is sent, we update permissions.
      const role = await prisma.appRole.findUnique({
        where: { id: roleId },
      });
      if (role) {
        staffPermissions = role.permissions;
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
        name,
        email,
        phone,
        password: hashedPassword, // Update password if provided
        employeeId,
        permissions: staffPermissions,
        department,
        isActive,
        appRoleId: roleId,
        updatedById: req.user.id,
        updatedAt: new Date().toISOString(),
      },
    });

    const { password: _, ...staffWithoutPassword } = updatedStaff;

    res.status(200).json({
      success: true,
      message: "Staff member updated successfully",
      staff: staffWithoutPassword,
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
    if (req.user && req.user.role === "staff") {
      return res.status(403).json({
        success: false,
        message: "Staff members cannot delete staff. Only property admins have this authority.",
      });
    }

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
