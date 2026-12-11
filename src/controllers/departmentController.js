import { prisma } from "../config/database.js";
import {
  parseStaffDepartments,
  serializeStaffDepartments,
} from "../utils/staffDepartments.js";

const isSuperAdmin = (user) =>
  user?.role === "superadmin" || user?.role === "super_admin";

const getOrganizationIds = (user) =>
  [...new Set([user?.id, user?.ownerId, user?.createdById].filter(Boolean))];

const getOrganizationFilter = (user) => {
  if (!user || isSuperAdmin(user)) return {};
  const organizationIds = getOrganizationIds(user);
  return {
    OR: [
      { createdById: { in: organizationIds } },
      { ownerId: { in: organizationIds } },
    ],
  };
};

const canManageDepartment = (user, department) =>
  !user ||
  isSuperAdmin(user) ||
  department.createdById == null ||
  getOrganizationIds(user).some(
    (id) => id === department.createdById || id === department.ownerId,
  );

const getStaffCount = async (departmentName, user) => {
  const staff = await prisma.user.findMany({
    where: {
      role: "staff",
      deletedAt: null,
      ...getOrganizationFilter(user),
    },
    select: { department: true },
  });
  return staff.filter((member) =>
    parseStaffDepartments(member.department).includes(departmentName),
  ).length;
};

// @desc    Get all departments
// @route   GET /api/departments
// @access  Private
export const getDepartments = async (req, res) => {
  try {
    const where = getOrganizationFilter(req.user);

    if (req.user && !isSuperAdmin(req.user)) {
      where.OR.push({ createdById: null });
    }

    const departments = await prisma.department.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    // Staff count scoped to the organization
    const departmentsWithStaffCount = await Promise.all(
      departments.map(async (dept) => {
        const staffCount = await getStaffCount(dept.name, req.user);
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
    if (req.user && !isSuperAdmin(req.user)) {
      const organizationIds = getOrganizationIds(req.user);
      existingWhere.OR = [
        { createdById: { in: organizationIds } },
        { ownerId: { in: organizationIds } },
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
        ownerId: req.user?.ownerId || req.user?.createdById || req.user?.id || null,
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
    if (!canManageDepartment(req.user, existingDept)) {
      return res.status(403).json({
        success: false,
        message: "You cannot modify departments created by another property admin",
      });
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
      const staff = await prisma.user.findMany({
        where: {
          role: "staff",
          deletedAt: null,
          ...getOrganizationFilter(req.user),
        },
        select: { id: true, department: true },
      });
      for (const member of staff) {
        const departments = parseStaffDepartments(member.department);
        if (departments.includes(oldName)) {
          await prisma.user.update({
            where: { id: member.id },
            data: {
              department: serializeStaffDepartments(
                departments.map((departmentName) =>
                  departmentName === oldName ? name.trim() : departmentName,
                ),
              ),
            },
          });
        }
      }

      const properties = await prisma.property.findMany({
        where: getOrganizationFilter(req.user),
        select: { id: true },
      });
      await prisma.repairRequest.updateMany({
        where: {
          department: oldName,
          propertyId: { in: properties.map((property) => property.id) },
        },
        data: { department: name.trim() },
      });
    }

    const staffCount = await getStaffCount(department.name, req.user);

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
    if (!canManageDepartment(req.user, existingDept)) {
      return res.status(403).json({
        success: false,
        message: "You cannot delete departments created by another property admin",
      });
    }

    const staff = await prisma.user.findMany({
      where: {
        role: "staff",
        deletedAt: null,
        ...getOrganizationFilter(req.user),
      },
      select: { id: true, department: true },
    });
    const staffDepartmentUpdates = staff.map((member) => {
      const currentDepartments = parseStaffDepartments(member.department);
      return {
        id: member.id,
        currentDepartments,
        remainingDepartments: currentDepartments.filter(
          (name) => name !== existingDept.name,
        ),
      };
    });
    if (
      staffDepartmentUpdates.some(
        ({ currentDepartments, remainingDepartments }) =>
          currentDepartments.length > 0 && remainingDepartments.length === 0,
      )
    ) {
      return res.status(400).json({
        success: false,
        message:
          "This department is the only department assigned to a staff member and cannot be deleted.",
      });
    }

    for (const { id: staffId, currentDepartments, remainingDepartments } of staffDepartmentUpdates) {
      if (remainingDepartments.length !== currentDepartments.length) {
        await prisma.user.update({
          where: { id: staffId },
          data: { department: serializeStaffDepartments(remainingDepartments) },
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
