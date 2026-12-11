import { prisma } from "../config/database.js";

const isSuperAdmin = (user) =>
  user?.role === "superadmin" || user?.role === "super_admin";

const getOrganizationIds = (user) =>
  [...new Set([user?.id, user?.ownerId, user?.createdById].filter(Boolean))];

const canManageRole = (user, role) =>
  isSuperAdmin(user) ||
  getOrganizationIds(user).some(
    (id) => id === role.createdById || id === role.ownerId,
  );

const permissionsAreWithinActorAccess = (user, permissions) =>
  user?.role !== "staff" ||
  (Array.isArray(permissions) &&
    permissions.every((permission) => user.permissions?.includes(permission)));

// @desc    Get all roles
// @route   GET /api/roles
// @access  Private (Admin only)
export const getRoles = async (req, res) => {
  try {
    const where = { deletedAt: null };

    // Tenant isolation: Property Admins only see roles they created or default/shared roles
    if (req.user && !isSuperAdmin(req.user)) {
      const organizationIds = getOrganizationIds(req.user);
      where.OR = [
        { createdById: { in: organizationIds } },
        { ownerId: { in: organizationIds } },
        { createdById: null }, // System default roles accessible by all
      ];
    }

    const roles = await prisma.appRole.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: { users: true },
        },
      },
    });

    res.status(200).json({
      success: true,
      data: roles,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching roles",
      error: error.message,
    });
  }
};

// @desc    Get single role
// @route   GET /api/roles/:id
// @access  Private (Admin only)
export const getRoleById = async (req, res) => {
  try {
    const role = await prisma.appRole.findFirst({
      where: { id: req.params.id, deletedAt: null },
    });

    if (!role) {
      return res.status(404).json({
        success: false,
        message: "Role not found",
      });
    }

    // Role ownership validation
    if (
      !canManageRole(req.user, role) &&
      (role.createdById !== null || role.ownerId !== null)
    ) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to view this role",
      });
    }

    res.status(200).json({
      success: true,
      data: role,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching role",
      error: error.message,
    });
  }
};

// @desc    Create new role
// @route   POST /api/roles
// @access  Private (Admin only)
export const createRole = async (req, res) => {
  try {
    const { name, description, permissions } = req.body;

    if (!name || name.trim() === "") {
      return res.status(400).json({
        success: false,
        message: "Role name is required",
      });
    }

    if (!Array.isArray(permissions)) {
      return res.status(400).json({
        success: false,
        message: "Role permissions must be a list.",
      });
    }

    if (!permissionsAreWithinActorAccess(req.user, permissions)) {
      return res.status(403).json({
        success: false,
        message: "You cannot assign permissions you do not have.",
      });
    }

    // Check if a role with this name already exists for THIS user / admin
    const existingWhere = {
      name: { equals: name.trim(), mode: "insensitive" },
      deletedAt: null,
    };

    if (req.user && !isSuperAdmin(req.user)) {
      const organizationIds = getOrganizationIds(req.user);
      existingWhere.OR = [
        { createdById: { in: organizationIds } },
        { ownerId: { in: organizationIds } },
      ];
    }

    const existingRole = await prisma.appRole.findFirst({
      where: existingWhere,
    });

    if (existingRole) {
      return res.status(400).json({
        success: false,
        message: "A role with this name already exists in your organization",
      });
    }

    const role = await prisma.appRole.create({
      data: {
        name: name.trim(),
        description: description ? description.trim() : null,
        permissions: permissions || [],
        createdById: req.user?.id || null,
        ownerId: req.user?.ownerId || req.user?.createdById || req.user?.id || null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(201).json({
      success: true,
      message: "Role created successfully",
      data: role,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error creating role",
      error: error.message,
    });
  }
};

// @desc    Update role
// @route   PUT /api/roles/:id
// @access  Private (Admin only)
export const updateRole = async (req, res) => {
  try {
    const { name, description, permissions } = req.body;

    const role = await prisma.appRole.findFirst({
      where: { id: req.params.id, deletedAt: null },
    });

    if (!role) {
      return res.status(404).json({
        success: false,
        message: "Role not found",
      });
    }

    if (
      permissions !== undefined &&
      (!Array.isArray(permissions) ||
        !permissionsAreWithinActorAccess(req.user, permissions))
    ) {
      return res.status(403).json({
        success: false,
        message: "You cannot assign permissions you do not have.",
      });
    }

    // Verify ownership
    if (!canManageRole(req.user, role)) {
      return res.status(403).json({
        success: false,
        message: "You cannot modify roles created by another property admin",
      });
    }

    // Duplicate name check within the user's organization
    if (name && name.trim().toLowerCase() !== role.name.toLowerCase()) {
      const duplicateWhere = {
        name: { equals: name.trim(), mode: "insensitive" },
        deletedAt: null,
        id: { not: req.params.id },
      };
      if (req.user && !isSuperAdmin(req.user)) {
        const organizationIds = getOrganizationIds(req.user);
        duplicateWhere.OR = [
          { createdById: { in: organizationIds } },
          { ownerId: { in: organizationIds } },
        ];
      }
      const existingRole = await prisma.appRole.findFirst({
        where: duplicateWhere,
      });
      if (existingRole) {
        return res.status(400).json({
          success: false,
          message: "Role name already in use in your organization",
        });
      }
    }

    const updatedRole = await prisma.appRole.update({
      where: { id: req.params.id },
      data: {
        name: name ? name.trim() : undefined,
        description: description !== undefined ? (description ? description.trim() : null) : undefined,
        permissions: permissions || undefined,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Role updated successfully",
      data: updatedRole,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating role",
      error: error.message,
    });
  }
};

// @desc    Delete role
// @route   DELETE /api/roles/:id
// @access  Private (Admin only)
export const deleteRole = async (req, res) => {
  try {
    const role = await prisma.appRole.findFirst({
      where: { id: req.params.id, deletedAt: null },
    });

    if (!role) {
      return res.status(404).json({
        success: false,
        message: "Role not found",
      });
    }

    // Verify ownership
    if (!canManageRole(req.user, role)) {
      return res.status(403).json({
        success: false,
        message: "You cannot delete roles created by another property admin",
      });
    }

    // Check if any users are assigned to this role
    const usersWithRole = await prisma.user.count({
      where: {
        appRoleId: req.params.id,
        deletedAt: null, // Only check for active users
      },
    });

    if (usersWithRole > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete role because it is assigned to active staff members",
      });
    }

    await prisma.appRole.update({
      where: { id: req.params.id },
      data: { deletedAt: new Date().toISOString() },
    });

    res.status(200).json({
      success: true,
      message: "Role deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting role",
      error: error.message,
    });
  }
};
