import { prisma } from "../config/database.js";

// @desc    Get all departments
// @route   GET /api/departments
// @access  Private
export const getDepartments = async (req, res) => {
  try {
    const where = {};

    // Tenant isolation: Property Admins only see departments they created or default/shared departments
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      where.OR = [
        { createdById: req.user.id },
        { ownerId: req.user.id },
        { createdById: null },
      ];
    }

    const departments = await prisma.department.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    // Staff count scoped to the organization
    const departmentsWithStaffCount = await Promise.all(
      departments.map(async (dept) => {
        const staffWhere = {
          department: dept.name,
          role: "staff",
          deletedAt: null,
        };
        if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
          staffWhere.OR = [
            { createdById: req.user.id },
            { ownerId: req.user.id },
          ];
        }
        const staffCount = await prisma.user.count({
          where: staffWhere,
        });
        return { ...dept, staffCount };
      })
    );

    res.status(200).json({
      success: true,
      count: departmentsWithStaffCount.length,
      departments: departmentsWithStaffCount,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching departments",
      error: error.message,
    });
  }
};

// @desc    Create new department
// @route   POST /api/departments
// @access  Private
export const createDepartment = async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name || name.trim() === "") {
      return res.status(400).json({
        success: false,
        message: "Department name is required",
      });
    }

    // Check if department with this name already exists in this admin's organization
    const existingWhere = {
      name: { equals: name.trim(), mode: "insensitive" },
    };
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      existingWhere.OR = [
        { createdById: req.user.id },
        { ownerId: req.user.id },
      ];
    }

    const existingDept = await prisma.department.findFirst({
      where: existingWhere,
    });

    if (existingDept) {
      return res.status(400).json({
        success: false,
        message: "A department with this name already exists in your organization",
      });
    }

    const department = await prisma.department.create({
      data: {
        name: name.trim(),
        description: description ? description.trim() : null,
        createdById: req.user?.id || null,
        ownerId: req.user?.ownerId || req.user?.id || null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(201).json({
      success: true,
      message: "Department created successfully",
      department: { ...department, staffCount: 0 },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error creating department",
      error: error.message,
    });
  }
};

// @desc    Update department
// @route   PUT /api/departments/:id
// @access  Private
export const updateDepartment = async (req, res) => {
  try {
    const { name, description } = req.body;
    const { id } = req.params;

    const existingDept = await prisma.department.findUnique({
      where: { id },
    });

    if (!existingDept) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    // Verify ownership
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      if (existingDept.createdById && existingDept.createdById !== req.user.id && existingDept.ownerId !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: "You cannot modify departments created by another property admin",
        });
      }
    }

    const oldName = existingDept.name;

    const department = await prisma.department.update({
      where: { id },
      data: {
        name: name ? name.trim() : existingDept.name,
        description: description !== undefined ? (description ? description.trim() : null) : existingDept.description,
        updatedAt: new Date().toISOString(),
      },
    });

    if (name && name.trim() !== oldName) {
      await prisma.user.updateMany({
        where: { department: oldName },
        data: { department: name.trim() },
      });

      await prisma.repairRequest.updateMany({
        where: { department: oldName },
        data: { department: name.trim() },
      });
    }

    const staffWhere = {
      department: department.name,
      role: "staff",
      deletedAt: null,
    };
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      staffWhere.OR = [
        { createdById: req.user.id },
        { ownerId: req.user.id },
      ];
    }
    const staffCount = await prisma.user.count({
      where: staffWhere,
    });

    res.status(200).json({
      success: true,
      message: "Department updated successfully",
      department: { ...department, staffCount },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating department",
      error: error.message,
    });
  }
};

// @desc    Delete department
// @route   DELETE /api/departments/:id
// @access  Private
export const deleteDepartment = async (req, res) => {
  try {
    const { id } = req.params;

    const existingDept = await prisma.department.findUnique({
      where: { id },
    });

    if (!existingDept) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    // Verify ownership
    if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      if (existingDept.createdById && existingDept.createdById !== req.user.id && existingDept.ownerId !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: "You cannot delete departments created by another property admin",
        });
      }
    }

    await prisma.department.delete({
      where: { id },
    });

    res.status(200).json({
      success: true,
      message: "Department deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting department",
      error: error.message,
    });
  }
};
