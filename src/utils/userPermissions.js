export const getEffectivePermissions = (user) => {
  const permissions = user?.appRole
    ? user.appRole.permissions
    : user?.permissions;

  return Array.isArray(permissions) ? [...new Set(permissions)] : [];
};

export const getAccessScopeIds = (user) =>
  [
    user?.id,
    ...(user?.role === "staff" ? [user.ownerId, user.createdById] : []),
  ].filter((id, index, ids) => id && ids.indexOf(id) === index);
