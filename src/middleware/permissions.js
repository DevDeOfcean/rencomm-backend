const permissionAliases = {
  view_roles: ["manage_roles"],
  add_roles: ["manage_roles"],
  edit_roles: ["manage_roles"],
  delete_roles: ["manage_roles"],
  view_departments: ["manage_departments"],
  view_expenses: ["manage_expenses"],
  view_enquiries: ["manage_enquiries"],
};

const userHasPermission = (userPermissions, permission) =>
  userPermissions.includes(permission) ||
  (permissionAliases[permission] || []).some((alias) =>
    userPermissions.includes(alias),
  );

// Check if user has specific permission
export const checkPermission = (...permissions) => {
  return (req, res, next) => {
    // Ensure user is authenticated
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'User not authenticated'
      });
    }

    // Admin and superadmin have all permissions
    if (
      req.user.role === 'admin' ||
      req.user.role === 'superadmin' ||
      req.user.role === 'super_admin'
    ) {
      return next();
    }

    // Tenant and customer permissions for their own enquiries and service requests
    if (req.user.role === 'tenant' || req.user.role === 'customer') {
      const allowedTenantPermissions = [
        'view_properties',
        'view_departments',
        'view_enquiries',
        'view_repairs',
        'create_repairs',
      ];
      if (permissions.some(p => allowedTenantPermissions.includes(p))) {
        return next();
      }
    }

    // Ensure permissions array exists
    if (!req.user.permissions || !Array.isArray(req.user.permissions)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action'
      });
    }

    // Check if user has at least one of the required permissions
    const hasPermission = permissions.some((permission) =>
      userHasPermission(req.user.permissions, permission),
    );

    if (!hasPermission) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action'
      });
    }

    next();
  };
};

export const checkEnquirySubmissionPermission = (req, res, next) => {
  if (req.user?.role === "tenant" || req.user?.role === "customer") {
    return next();
  }

  return checkPermission("manage_enquiries")(req, res, next);
};

export const checkEnquiryDeletionPermission = (req, res, next) => {
  if (req.user?.role === "tenant" || req.user?.role === "customer") {
    return next();
  }

  return checkPermission("manage_enquiries")(req, res, next);
};

// Check if user has all specified permissions
export const checkAllPermissions = (...permissions) => {
  return (req, res, next) => {
    // Ensure user is authenticated
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'User not authenticated'
      });
    }

    // Admin and superadmin have all permissions
    if (
      req.user.role === 'admin' ||
      req.user.role === 'superadmin' ||
      req.user.role === 'super_admin'
    ) {
      return next();
    }

    // Tenant / customer read permissions
    if (req.user.role === 'tenant' || req.user.role === 'customer') {
      const allowedTenantPermissions = ['view_properties', 'view_departments', 'view_enquiries'];
      if (permissions.every(p => allowedTenantPermissions.includes(p))) {
        return next();
      }
    }

    // Ensure permissions array exists
    if (!req.user.permissions || !Array.isArray(req.user.permissions)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have all required permissions to perform this action'
      });
    }

    // Check if user has all required permissions
    const hasAllPermissions = permissions.every((permission) =>
      userHasPermission(req.user.permissions, permission),
    );

    if (!hasAllPermissions) {
      return res.status(403).json({
        success: false,
        message: 'You do not have all required permissions to perform this action'
      });
    }

    next();
  };
};

export const checkStaffPermission = (...permissions) => (req, res, next) => {
  if (req.user?.role !== "staff") return next();
  return checkPermission(...permissions)(req, res, next);
};
