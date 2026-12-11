import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { prisma } from "../config/database.js";
import { getPresignedFileUrls } from "../config/s3.js";
import { parseStaffDepartments } from "../utils/staffDepartments.js";
import { getEffectivePermissions } from "../utils/userPermissions.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const saveBase64Image = (imgStr, idx) => {
  if (typeof imgStr === "string" && imgStr.startsWith("data:image")) {
    try {
      const matches = imgStr.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (matches && matches.length === 3) {
        const mimeType = matches[1];
        const base64Data = matches[2];
        const ext = mimeType.includes("png") ? "png" : "jpg";
        const filename = `resolution-${Date.now()}-${idx}-${Math.round(Math.random() * 1e5)}.${ext}`;
        const uploadDir = path.join(__dirname, "../../uploads/general");
        if (!fs.existsSync(uploadDir)) {
          fs.mkdirSync(uploadDir, { recursive: true });
        }
        const filePath = path.join(uploadDir, filename);
        fs.writeFileSync(filePath, Buffer.from(base64Data, "base64"));
        return `/uploads/general/${filename}`;
      }
    } catch (err) {
      console.error("Failed to save base64 completion image:", err);
    }
  }
  return imgStr;
};

const findLeastLoadedDepartmentStaff = async (property, department) => {
  const organizationIds = [
    ...new Set([property?.ownerId, property?.createdById].filter(Boolean)),
  ];
  if (organizationIds.length === 0) return null;

  const normalizedDepartment = department.trim().toLowerCase();
  const staff = await prisma.user.findMany({
    where: {
      role: "staff",
      isActive: true,
      deletedAt: null,
      OR: [
        { ownerId: { in: organizationIds } },
        { createdById: { in: organizationIds } },
      ],
    },
    select: {
      id: true,
      name: true,
      department: true,
      permissions: true,
      appRole: { select: { permissions: true } },
    },
  });

  const eligibleStaff = staff.filter(
    (member) =>
      parseStaffDepartments(member.department).some(
        (assignedDepartment) =>
          assignedDepartment.toLowerCase() === normalizedDepartment,
      ) &&
      ["view_repairs", "edit_repairs"].every((permission) =>
        getEffectivePermissions(member).includes(permission),
      ),
  );
  if (eligibleStaff.length === 0) return null;

  const staffIds = eligibleStaff.map((member) => member.id);
  const openAssignments = await prisma.repairRequest.groupBy({
    by: ["staffId"],
    where: {
      staffId: { in: staffIds },
      status: { in: ["Pending", "Reopened", "Timed Out", "In Progress"] },
      deletedAt: null,
    },
    _count: { _all: true },
  });
  const workloadByStaffId = new Map(
    openAssignments.map(({ staffId, _count }) => [staffId, _count._all]),
  );

  eligibleStaff.sort(
    (first, second) =>
      (workloadByStaffId.get(first.id) || 0) -
        (workloadByStaffId.get(second.id) || 0) ||
      first.name.localeCompare(second.name) ||
      first.id.localeCompare(second.id),
  );

  return eligibleStaff[0];
};

// @desc    Create a new repair request
// @route   POST /api/maintenance
// @access  Private (Tenant, Customer, Staff, Admin)
export const createRepairRequest = async (req, res) => {
  try {
    let {
      department,
      category,
      priority,
      propertyId,
      roomId,
      description,
      images,
      tenantId: bodyTenantId,
    } = req.body;

    // Validate department & category
    if (
      typeof department !== "string" ||
      !department.trim() ||
      typeof category !== "string" ||
      !category.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Department and category (issue summary) are required",
      });
    }
    department = department.trim();
    category = category.trim();

    const isTenant = req.user && req.user.role === "tenant";
    const linkedTenantId = req.linkedTenantId || null;
    let tenantId = isTenant
      ? req.user.id
      : linkedTenantId || (bodyTenantId || null);
    let customerId = isTenant || linkedTenantId
      ? null
      : (bodyTenantId ? null : req.user.id);

    // Check if roomId is an actual valid Room ID in the database
    let validRoomId = null;
    let areaNote = null;

    if (roomId) {
      const existingRoom = await prisma.room.findFirst({
        where: { id: roomId, deletedAt: null },
      });
      if (existingRoom) {
        validRoomId = existingRoom.id;
      } else {
        // It's an area label like "Living Room", "Kitchen", etc.
        areaNote = roomId;
      }
    }

    // If tenant didn't specify propertyId, automatically look up their active lease or assigned property
    if (isTenant && !propertyId) {
      const activeLease = await prisma.lease.findFirst({
        where: { tenantId: req.user.id, status: "active" },
        select: { propertyId: true, roomId: true },
      });

      if (activeLease) {
        propertyId = activeLease.propertyId;
        if (!validRoomId && activeLease.roomId) {
          validRoomId = activeLease.roomId;
        }
      } else if (req.user.propertyId) {
        propertyId = req.user.propertyId;
        if (!validRoomId && req.user.assignedRoomId) {
          validRoomId = req.user.assignedRoomId;
        }
      } else {
        // Fallback: check any lease for this tenant
        const anyLease = await prisma.lease.findFirst({
          where: { tenantId: req.user.id },
          select: { propertyId: true, roomId: true },
        });
        if (anyLease) {
          propertyId = anyLease.propertyId;
          if (!validRoomId && anyLease.roomId) {
            validRoomId = anyLease.roomId;
          }
        }
      }
    }

    if (!propertyId) {
      return res.status(400).json({
        success: false,
        message: "Property ID is required. Please select the property where repair is needed.",
      });
    }

    // Embed areaNote into description if present
    let finalDescription = description || "";
    if (areaNote && !finalDescription.includes(areaNote)) {
      finalDescription = finalDescription
        ? `[Area: ${areaNote}] ${finalDescription}`
        : `Area: ${areaNote}`;
    }

    // Generate unique Ticket Number (e.g. TKT-00104)
    const count = await prisma.repairRequest.count();
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const ticket = `TKT-${(count + 1).toString().padStart(4, "0")}${randomSuffix}`;

    const now = new Date().toISOString();
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { id: true, name: true, createdById: true, ownerId: true },
    });
    const assignedStaff = await findLeastLoadedDepartmentStaff(
      property,
      department,
    );

    let submittedImages = [];
    if (Array.isArray(images)) {
      submittedImages = images;
    } else if (typeof images === "string") {
      try {
        const parsedImages = JSON.parse(images);
        submittedImages = Array.isArray(parsedImages) ? parsedImages : [images];
      } catch {
        submittedImages = [images];
      }
    }
    const uploadedImages = (req.files || []).map((file) => {
      if (file.location) return file.location;
      return `/uploads/general/${file.filename}`;
    });

    const repairRequest = await prisma.repairRequest.create({
      data: {
        ticket,
        department,
        category,
        priority: priority || "Medium",
        status: "Pending",
        description: finalDescription,
        propertyId,
        roomId: validRoomId,
        staffId: assignedStaff?.id ?? null,
        tenantId,
        customerId,
        images: [...submittedImages, ...uploadedImages],
        createdAt: now,
        updatedAt: now,
      },
      include: {
        property: { select: { id: true, name: true, address: true } },
        room: { select: { id: true, number: true, type: true } },
        staff: { select: { id: true, name: true, phone: true, employeeId: true } },
        tenant: { select: { id: true, name: true, phone: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
    });

    // Send notification to tenant/customer
    try {
      await prisma.notification.create({
        data: {
          tenantId: tenantId || null,
          userId: customerId || null,
          title: "Repair Request Submitted",
          message: `Your request (${ticket}) for "${category}" has been submitted. Status: Pending.`,
          type: "repair",
          createdAt: now,
          updatedAt: now,
        },
      });

      // Also notify the property admin/owner
      const adminUserId = property?.ownerId || property?.createdById;
      if (adminUserId) {
        await prisma.notification.create({
          data: {
            userId: adminUserId,
            title: "New Repair Request",
            message: `Tenant ${repairRequest.tenant?.name || "Customer"} submitted a repair request (${ticket}) for "${category}" at ${property?.name || "your property"}${assignedStaff ? `. Automatically assigned to ${assignedStaff.name}.` : `. No active staff member is available in ${department}; assign this ticket manually.`}`,
            type: "maintenance",
            createdAt: now,
            updatedAt: now,
          },
        });
      }

    } catch (notifErr) {
      console.error("Error creating repair request notification:", notifErr);
    }

    if (assignedStaff) {
      try {
        await prisma.notification.create({
          data: {
            userId: assignedStaff.id,
            title: "Service Ticket Assigned",
            message: `Ticket (${ticket}) for "${category}" at ${property?.name || "your property"} has been assigned to you.`,
            type: "repair",
            createdAt: now,
            updatedAt: now,
          },
        });
      } catch (notifErr) {
        console.error("Error notifying auto-assigned repair staff:", notifErr);
      }
    }

    res.status(201).json({
      success: true,
      message: assignedStaff
        ? `Repair request created and assigned to ${assignedStaff.name}.`
        : "Repair request created; no eligible active staff member is available in this department, so manual assignment is required.",
      repairRequest,
    });
  } catch (error) {
    console.error("Error creating repair request:", error);
    res.status(500).json({
      success: false,
      message: "Server error creating repair request",
      error: error.message,
    });
  }
};

// @desc    Get repair requests
// @route   GET /api/maintenance
// @access  Private
export const getRepairRequests = async (req, res) => {
  try {
    const { status, propertyId, staffId } = req.query;

    let where = { deletedAt: null };

    if (status) where.status = status;
    if (propertyId) where.propertyId = propertyId;
    if (staffId) where.staffId = staffId;

    // 1. Tenants and customers can only see their own repair requests.
    if (req.user && req.user.role === "tenant") {
      const orConditions = [{ tenantId: req.user.id }];
      if (req.user.phone) {
        orConditions.push({ tenant: { phone: req.user.phone } });
      }
      where.OR = orConditions;
    } else if (req.user && req.user.role === "customer") {
      where.OR = [
        { customerId: req.user.id },
        ...(req.linkedTenantId ? [{ tenantId: req.linkedTenantId }] : []),
      ];
    }
    // 2. If caller is STAFF: strictly isolate to tickets assigned to this staff member
    else if (req.user && req.user.role === "staff") {
      where.staffId = req.user.id;
    }
    // 3. If caller is a PROPERTY ADMIN: only show requests from their properties
    else if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      where.property = {
        deletedAt: null,
        OR: [
          { createdById: req.user.id },
          { ownerId: req.user.id },
        ],
      };
    }

    const repairs = await prisma.repairRequest.findMany({
      where,
      include: {
        tenant: {
          select: { id: true, name: true, phone: true },
        },
        customer: {
          select: { id: true, name: true, phone: true },
        },
        property: {
          select: { id: true, name: true, address: true, createdById: true, ownerId: true },
        },
        room: {
          select: { id: true, number: true, type: true },
        },
        staff: {
          select: { id: true, name: true, phone: true, employeeId: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Populate customerName & phone for admin/client apps seamlessly
    const formattedRepairs = await Promise.all(repairs.map(async (r) => {
      let custName = r.tenant?.name || null;
      let custPhone = r.tenant?.phone || null;

      // If no tenant is assigned, check if customer was a tenant user or admin
      if (!custName && r.customer) {
        const isAdmin =
          r.customer.id === r.property?.createdById ||
          r.customer.id === r.property?.ownerId;
        if (!isAdmin) {
          custName = r.customer.name;
          custPhone = r.customer.phone;
        }
      }

      const signedImages = await getPresignedFileUrls(r.images || []);
      const signedCompletionImages = await getPresignedFileUrls(r.completionImages || []);

      return {
        ...r,
        images: signedImages,
        completionImages: signedCompletionImages,
        customerName: custName,
        customerPhone: custPhone,
        propertyName: r.property?.name,
        roomNumber: r.room?.number,
        staffName: r.staff?.name,
      };
    }));

    res.status(200).json({
      success: true,
      count: formattedRepairs.length,
      repairs: formattedRepairs,
    });
  } catch (error) {
    console.error("Error fetching repair requests:", error);
    res.status(500).json({
      success: false,
      message: "Server error fetching repair requests",
      error: error.message,
    });
  }
};

// @desc    Update repair request status & resolution proof
// @route   PUT /api/maintenance/:id/status
// @access  Private (Staff/Admin, or Tenant cancelling their own)
export const updateRepairStatus = async (req, res) => {
  try {
    const { status, completionImages, completionNotes } = req.body;
    const { id } = req.params;

    const validStatuses = [
      "Pending",
      "Reopened",
      "In Progress",
      "Resolved",
      "Rejected",
      "Cancelled",
    ];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status value. Allowed: ${validStatuses.join(", ")}`,
      });
    }

    const existing = await prisma.repairRequest.findUnique({
      where: { id },
      include: {
        property: { select: { createdById: true, ownerId: true } },
      },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Repair request not found",
      });
    }

    // If caller is tenant, they can only cancel their own request
    if (
      req.user &&
      (req.user.role === "tenant" || req.linkedTenantId)
    ) {
      const ownerTenantId = req.user.role === "tenant"
        ? req.user.id
        : req.linkedTenantId;
      if (existing.tenantId !== ownerTenantId) {
        return res.status(403).json({
          success: false,
          message: "You can only manage your own repair requests",
        });
      }
      if (status !== "Cancelled") {
        return res.status(403).json({
          success: false,
          message: "Tenants can only cancel pending requests",
        });
      }
    }

    const existingStatus = existing.status?.toLowerCase();
    const isReopening =
      ["resolved", "rejected"].includes(existingStatus) && status === "Reopened";

    if (
      status === "Reopened" &&
      !["resolved", "rejected"].includes(existingStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: "Only resolved or rejected requests can be reopened.",
      });
    }

    if (existingStatus === "rejected" && status === "Pending") {
      return res.status(400).json({
        success: false,
        message: "Use Reopened to reopen a rejected repair request.",
      });
    }

    if (
      existingStatus === "resolved" &&
      status !== "Resolved" &&
      !isReopening
    ) {
      return res.status(400).json({
        success: false,
        message: "Resolved repair requests can only be reopened to Reopened.",
      });
    }

    const updateData = {
      status,
      updatedAt: new Date().toISOString(),
    };

    if (isReopening) {
      updateData.staffId = null;
      updateData.resolvedAt = null;
      updateData.completionImages = [];
      updateData.completionNotes = null;
    }

    if (status === "Resolved") {
      updateData.resolvedAt = new Date().toISOString();
    }

    let finalCompletionImages = [];
    if (req.files && req.files.length > 0) {
      finalCompletionImages = req.files.map((file) => {
        if (file.location) return file.location;
        return `/uploads/general/${file.filename}`;
      });
    } else if (completionImages) {
      try {
        finalCompletionImages = typeof completionImages === "string" ? JSON.parse(completionImages) : completionImages;
      } catch (_) {
        finalCompletionImages = Array.isArray(completionImages) ? completionImages : [completionImages];
      }
    }

    if (finalCompletionImages.length > 0 && !isReopening) {
      finalCompletionImages = finalCompletionImages.map((img, idx) => saveBase64Image(img, idx));
      updateData.completionImages = finalCompletionImages;
    }

    if (completionNotes !== undefined && !isReopening) {
      updateData.completionNotes = completionNotes;
    }

    const repairRequest = await prisma.repairRequest.update({
      where: { id },
      data: updateData,
      include: {
        tenant: { select: { id: true, name: true, phone: true } },
        customer: { select: { id: true, name: true, phone: true } },
        property: { select: { id: true, name: true, createdById: true, ownerId: true } },
        staff: { select: { id: true, name: true, phone: true } },
      },
    });

    // Notify tenant or customer of status change
    try {
      if (repairRequest.tenantId || repairRequest.customerId) {
        await prisma.notification.create({
          data: {
            tenantId: repairRequest.tenantId || null,
            userId: repairRequest.customerId || null,
            title: status === "Resolved" ? "Repair Completed" : `Repair Request ${status}`,
            message: status === "Resolved"
              ? `Your repair request (${repairRequest.ticket}) for "${repairRequest.category}" has been resolved by technician ${repairRequest.staff?.name || "Staff"}.`
              : `Your repair request (${repairRequest.ticket}) for "${repairRequest.category}" has been updated to "${status}".`,
            type: "repair",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }

      // If resolved by staff, notify the Property Admin
      const adminId = repairRequest.property?.createdById || repairRequest.property?.ownerId;
      if (adminId && req.user?.id !== adminId) {
        await prisma.notification.create({
          data: {
            userId: adminId,
            title: `Repair Request ${status}`,
            message: `Ticket (${repairRequest.ticket}) for property "${repairRequest.property?.name}" was updated to "${status}" by ${req.user?.name || "staff"}.`,
            type: "repair",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    } catch (notifErr) {
      console.error("Error creating repair status notification:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: `Repair request marked as ${status}`,
      repairRequest,
    });
  } catch (error) {
    console.error("Error updating repair status:", error);
    res.status(500).json({
      success: false,
      message: "Server error updating status",
      error: error.message,
    });
  }
};

// @desc    Assign staff to repair request (Admin authority only)
// @route   PUT /api/maintenance/:id/assign
// @access  Private (Admin / Staff authority only)
export const assignStaff = async (req, res) => {
  try {
    const { staffId } = req.body;
    const { id } = req.params;

    // Guard: Only Property Admin/Staff can assign staff
    if (req.user && req.user.role === "tenant") {
      return res.status(403).json({
        success: false,
        message: "Tenants do not have authority to assign staff.",
      });
    }

    if (!staffId) {
      return res.status(400).json({
        success: false,
        message: "Staff ID is required",
      });
    }

    const staff = await prisma.user.findUnique({
      where: { id: staffId },
    });

    if (!staff || (staff.role !== "staff" && staff.role !== "admin")) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff member",
      });
    }

    const existing = await prisma.repairRequest.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Repair request not found",
      });
    }

    if (existing.status?.toLowerCase() === "resolved") {
      return res.status(400).json({
        success: false,
        message: "Reopen the repair request before assigning staff.",
      });
    }

    // Assigning a timed-out request starts work while preserving its escalated priority.
    const nextStatus =
      existing.status === "Pending" ||
      existing.status === "Reopened" ||
      existing.status === "Timed Out"
        ? "In Progress"
        : existing.status;

    const repairRequest = await prisma.repairRequest.update({
      where: { id },
      data: {
        staffId,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      },
      include: {
        staff: { select: { id: true, name: true, phone: true } },
        tenant: { select: { id: true, name: true, phone: true } },
        customer: { select: { id: true, name: true, phone: true } },
        property: { select: { id: true, name: true } },
      },
    });

    // Notify tenant or customer of staff assignment
    try {
      if (repairRequest.tenantId || repairRequest.customerId) {
        await prisma.notification.create({
          data: {
            tenantId: repairRequest.tenantId || null,
            userId: repairRequest.customerId || null,
            title: "Technician Assigned",
            message: `Staff member ${staff.name} has been assigned to your repair request (${repairRequest.ticket}). Status: ${nextStatus}.`,
            type: "repair",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    } catch (notifErr) {
      console.error("Error creating staff assignment notification:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: `Staff ${staff.name} assigned successfully`,
      repairRequest,
    });
  } catch (error) {
    console.error("Error assigning staff:", error);
    res.status(500).json({
      success: false,
      message: "Server error assigning staff",
      error: error.message,
    });
  }
};

// @desc    Delete repair request
// @route   DELETE /api/maintenance/:id
// @access  Private
export const deleteRepairRequest = async (req, res) => {
  try {
    const { id } = req.params;

    const existing = await prisma.repairRequest.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Repair request not found",
      });
    }

    // Tenant check
    if (req.user && req.user.role === "tenant") {
      if (existing.tenantId !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: "Not authorized to delete this repair request",
        });
      }
    }

    await prisma.repairRequest.update({
      where: { id },
      data: {
        deletedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Repair request deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting repair request:", error);
    res.status(500).json({
      success: false,
      message: "Server error deleting repair request",
      error: error.message,
    });
  }
};
