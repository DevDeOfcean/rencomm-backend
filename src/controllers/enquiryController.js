import { prisma } from "../config/database.js";
import { getPresignedFileUrls } from "../config/s3.js";
import { isEnquiryOwner } from "../utils/enquiryAccess.js";

// @desc    Get all enquiries (scoped to tenant if caller is tenant)
// @route   GET /api/enquiries
// @access  Private
export const getAllEnquiries = async (req, res) => {
  try {
    let whereClause = {};

    if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
      const orConditions = [{ tenantId: req.user.id }];
      if (req.user.role === "customer") {
        orConditions.push({ customerId: req.user.id });
      }
      if (req.user.phone) {
        orConditions.push({ phone: req.user.phone });
      }
      if (req.user.email) {
        const matchedTenant = await prisma.tenant.findFirst({
          where: { email: req.user.email },
        });
        if (matchedTenant) {
          orConditions.push({ tenantId: matchedTenant.id });
        }
      }
      whereClause = {
        OR: orConditions,
      };
    } else if (req.user && req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      // Role-based validation: Admins only see enquiries for their properties or from their tenants
      whereClause.OR = [
        { property: { OR: [{ createdById: req.user.id }, { ownerId: req.user.id }] } },
        {
          tenant: {
            OR: [
              { createdById: req.user.id },
              { ownerId: req.user.id },
              { property: { OR: [{ createdById: req.user.id }, { ownerId: req.user.id }] } },
            ],
          },
        },
      ];
    }

    const rawEnquiries = await prisma.enquiry.findMany({
      where: whereClause,
      include: {
        property: {
          select: {
            id: true,
            name: true,
            address: true,
            images: true,
            type: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    // Pre-sign property images if any
    const enquiries = await Promise.all(
      rawEnquiries.map(async (enq) => {
        if (enq.property && enq.property.images?.length > 0) {
          const presignedImages = await getPresignedFileUrls(enq.property.images);
          return {
            ...enq,
            property: {
              ...enq.property,
              images: presignedImages,
            },
          };
        }
        return enq;
      })
    );

    res.status(200).json({
      success: true,
      count: enquiries.length,
      enquiries,
    });
  } catch (error) {
    console.error("Error fetching enquiries:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching enquiries",
      error: error.message,
    });
  }
};

// @desc    Create new enquiry
// @route   POST /api/enquiries
// @access  Private
export const createEnquiry = async (req, res) => {
  try {
    const { name, phone, type, details, propertyId } = req.body;

    const isTenantOrCustomer =
      req.user && (req.user.role === "tenant" || req.user.role === "customer");
    let tenantId = isTenantOrCustomer ? null : (req.body.tenantId || null);

    // If caller is tenant/customer, look up tenant record to resolve true tenantId & propertyId
    let tenant = null;
    if (isTenantOrCustomer) {
      tenant = await prisma.tenant.findFirst({
        where: {
          OR: [
            { id: req.user.id },
            { email: req.user.email },
          ],
          isDeleted: false,
        },
        include: { assignedRoom: true },
      });
      if (tenant) {
        tenantId = tenant.id;
      }
    } else if (tenantId) {
      tenant = await prisma.tenant.findUnique({
        where: { id: tenantId },
        include: { assignedRoom: true },
      });
    }

    // Auto-resolve propertyId if not explicitly provided
    let finalPropertyId = propertyId;
    if (!finalPropertyId && tenant) {
      finalPropertyId = tenant.propertyId || tenant.assignedRoom?.propertyId;
      if (!finalPropertyId) {
        const activeLease = await prisma.lease.findFirst({
          where: { tenantId: tenant.id, status: "active" },
        });
        finalPropertyId = activeLease?.propertyId || null;
      }
    }

    const enquiryName = name || (tenant ? tenant.name : (req.user ? req.user.name : "Customer"));
    const enquiryPhone = phone || (tenant ? tenant.phone : (req.user ? req.user.phone : ""));

    if (!type && !details) {
      return res.status(400).json({
        success: false,
        message: "Please provide enquiry type or details",
      });
    }

    const now = new Date().toISOString();
    const dateStr = now.split("T")[0]; // YYYY-MM-DD

    const enquiry = await prisma.enquiry.create({
      data: {
        name: enquiryName,
        phone: enquiryPhone || "N/A",
        type: type || "General Enquiry",
        details: details || "",
        date: dateStr,
        status: "Pending",
        propertyId: finalPropertyId,
        tenantId: tenantId,
        customerId: req.user?.role === "customer" ? req.user.id : null,
        createdAt: now,
        updatedAt: now,
      },
      include: {
        property: {
          select: {
            id: true,
            name: true,
            address: true,
            images: true,
            type: true,
          },
        },
      },
    });

    if (enquiry.property && enquiry.property.images?.length > 0) {
      enquiry.property.images = await getPresignedFileUrls(enquiry.property.images);
    }

    // Notify property admin/owner
    if (finalPropertyId) {
      try {
        const prop = await prisma.property.findUnique({
          where: { id: finalPropertyId },
          select: { createdById: true, ownerId: true, name: true },
        });
        const adminIds = [prop?.ownerId, prop?.createdById].filter(Boolean);
        const uniqueAdminIds = [...new Set(adminIds)];
        for (const adminId of uniqueAdminIds) {
          await prisma.notification.create({
            data: {
              userId: adminId,
              title: "New Customer Enquiry",
              message: `New enquiry received from ${enquiryName} for "${type || "General Enquiry"}" at ${prop?.name || "your property"}.`,
              type: "enquiry",
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      } catch (notifErr) {
        console.error("Error creating enquiry notification for admin:", notifErr);
      }
    }

    res.status(201).json({
      success: true,
      message: "Enquiry submitted successfully",
      enquiry,
    });
  } catch (error) {
    console.error("Error creating enquiry:", error);
    res.status(500).json({
      success: false,
      message: "Error creating enquiry",
      error: error.message,
    });
  }
};

// @desc    Update enquiry status
// @route   PUT /api/enquiries/:id/status
// @access  Private
export const updateEnquiryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({
        success: false,
        message: "Status is required",
      });
    }

    const updatedEnquiry = await prisma.enquiry.update({
      where: { id },
      data: {
        status,
        updatedAt: new Date().toISOString(),
      },
    });

    if (updatedEnquiry.tenantId) {
      try {
        await prisma.notification.create({
          data: {
            tenantId: updatedEnquiry.tenantId,
            title: `Enquiry ${status}`,
            message: `Your enquiry for "${updatedEnquiry.type}" status has been updated to "${status}".`,
            type: "enquiry",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      } catch (notifErr) {
        console.error("Error creating enquiry notification:", notifErr);
      }
    }

    res.status(200).json({
      success: true,
      message: "Enquiry status updated",
      enquiry: updatedEnquiry,
    });
  } catch (error) {
    console.error("Error updating enquiry status:", error);
    res.status(500).json({
      success: false,
      message: "Error updating enquiry status",
      error: error.message,
    });
  }
};

// @desc    Delete enquiry
// @route   DELETE /api/enquiries/:id
// @access  Private
export const deleteEnquiry = async (req, res) => {
  try {
    const { id } = req.params;

    const enquiry = await prisma.enquiry.findUnique({
      where: { id },
    });

    if (!enquiry) {
      return res.status(404).json({
        success: false,
        message: "Enquiry not found",
      });
    }

    if (req.user?.role === "tenant" || req.user?.role === "customer") {
      let linkedTenantId = null;
      if (req.user.role === "customer" && req.user.email) {
        const linkedTenant = await prisma.tenant.findFirst({
          where: { email: req.user.email, isDeleted: false },
          select: { id: true },
        });
        linkedTenantId = linkedTenant?.id ?? null;
      }

      if (!isEnquiryOwner(enquiry, req.user, linkedTenantId)) {
        return res.status(403).json({
          success: false,
          message: "Not authorized to delete this enquiry",
        });
      }
    }

    await prisma.enquiry.delete({
      where: { id },
    });

    res.status(200).json({
      success: true,
      message: "Enquiry deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting enquiry:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting enquiry",
      error: error.message,
    });
  }
};
