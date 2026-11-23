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

    // Tenant / customer read permissions
    if (req.user.role === 'tenant' || req.user.role === 'customer') {
      const allowedTenantPermissions = ['view_properties', 'view_departments', 'view_enquiries'];
      if (permissions.some(p => allowedTenantPermissions.includes(p))) {
        return next();
      }
    }

    // Staff role repair management & property access
    if (req.user.role === 'staff') {
      const allowedStaffPermissions = ['view_repairs', 'edit_repairs', 'view_properties', 'view_departments'];
      if (permissions.some(p => allowedStaffPermissions.includes(p))) {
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
    const hasPermission = permissions.some(permission => 
      req.user.permissions.includes(permission)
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
    const hasAllPermissions = permissions.every(permission => 
      req.user.permissions.includes(permission)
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
