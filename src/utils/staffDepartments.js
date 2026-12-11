export const parseStaffDepartments = (value) => {
  const departmentValues = Array.isArray(value) ? value : [value];
  const departments = [];

  for (const department of departmentValues) {
    if (typeof department !== "string" || department.trim() === "") continue;

    const trimmed = department.trim();
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        departments.push(
          ...parsed.filter(
            (item) => typeof item === "string" && item.trim() !== "",
          ),
        );
        continue;
      }
    } catch {
      // Older records store a single department name as plain text.
    }

    departments.push(trimmed);
  }

  return [...new Set(departments.map((department) => department.trim()))];
};

export const serializeStaffDepartments = (departments) => {
  const normalizedDepartments = parseStaffDepartments(departments);
  return normalizedDepartments.length
    ? JSON.stringify(normalizedDepartments)
    : null;
};

export const staffDepartmentsFromPayload = (body, currentValue) => {
  if (Object.prototype.hasOwnProperty.call(body, "departments")) {
    return parseStaffDepartments(body.departments);
  }
  if (Object.prototype.hasOwnProperty.call(body, "department")) {
    return parseStaffDepartments(body.department);
  }
  return parseStaffDepartments(currentValue);
};

export const formatStaffUser = (user) => {
  const { password, appRole, permissions, ...staff } = user;
  const departments = parseStaffDepartments(user.department);

  return {
    ...staff,
    permissions: Array.isArray(appRole?.permissions)
      ? appRole.permissions
      : permissions,
    department: departments.join(", "),
    departments,
    roleName: appRole?.name ?? null,
  };
};
