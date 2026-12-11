import { prisma } from "../config/database.js";
import {
  createQatarIdVerificationRequest,
  notifyProfileChange,
} from "./verificationController.js";
import { calculateTenantFinancials } from "../utils/tenantCalculations.js";
import { calculateLeaseRentDue } from "../utils/rentProration.js";
import { getPresignedFileUrls } from "../config/s3.js";
import { getAccessScopeIds } from "../utils/userPermissions.js";

// @desc    Get all tenants
// @route   GET /api/tenants
// @access  Private
export const getTenants = async (req, res) => {
  try {
    const {
      flat,
      status,
      startDate,
      endDate,
      page = 1,
      limit = 100,
      tenantId,
      search,
      createdById,
      propertyId,
    } = req.query;

    // Build query
    const where = { deletedAt: null };
    const andConditions = [];

    if (search) {
      andConditions.push({ OR: [
        { name: { contains: search, mode: "insensitive" } },
        { phone: { contains: search } },
        { email: { contains: search, mode: "insensitive" } },
        { qatarId: { contains: search, mode: "insensitive" } },
      ] });
    }

    if (tenantId) {
      where.id = tenantId;
    }

    if (flat) {
      where.assignedRoomId = flat;
    }

    // Support both legacy ?property= and new ?propertyId=
    const resolvedPropertyId = propertyId || req.query.property;
    if (resolvedPropertyId) {
      where.propertyId = resolvedPropertyId;
    }

    // Include tenants with lease history so ended leases remain visible to their property admin.
    if (req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      const accessScopeIds = getAccessScopeIds(req.user);
      andConditions.push({ OR: [
        { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } },
        { assignedRoom: { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } } },
        {
          AND: [
            { propertyId: null },
            { assignedRoomId: null },
            {
              OR: [
                { leases: { some: { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } } } },
                { createdById: { in: accessScopeIds } },
                { ownerId: { in: accessScopeIds } },
              ],
            },
          ],
        },
      ] });
    } else if (createdById) {
      // Superadmin can filter by createdById
      where.createdById = createdById;
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    if (status) {
      where.status = status;
    }

    if (startDate || endDate) {
      where.contractStartDate = {};
      if (startDate) where.contractStartDate.gte = startDate;
      if (endDate) where.contractStartDate.lte = endDate;
    }

    // Execute query with pagination
    const tenants = await prisma.tenant.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        qatarId: true,
        status: true,
        createdById: true,
        createdBy: {
          select: { name: true },
        },
        assignedRoom: {
          select: {
            id: true,
            number: true,
            floorName: true,
          },
        },
        property: {
          select: {
            id: true,
            name: true,
          },
        },
        passportFrontDoc: true,
        passportBackDoc: true,
        qatarIdDoc: true,
        leases: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            tenantId: true,
            roomId: true,
            propertyId: true,
            rentAmount: true,
            securityDeposit: true,
            startDate: true,
            endDate: true,
            isRecurring: true,
            status: true,
            createdAt: true,
            updatedAt: true,
            property: {
              select: { id: true, name: true },
            },
            room: {
              select: { id: true, number: true, floorName: true },
            },
          },
        },
      },
      take: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit),
      orderBy: { createdAt: "desc" },
    });

    const count = await prisma.tenant.count({ where });

    // Calculate financials for each tenant in the current list
    const tenantsWithFinancials = await Promise.all(
      tenants.map(async (tenant) => {
        const latestLease = tenant.leases?.[0];
        const activeLease =
          latestLease?.status === "active" ? latestLease : null;
        const [signedPassportFront, signedPassportBack, signedQatarId, fin] =
          await Promise.all([
            getPresignedFileUrls(tenant.passportFrontDoc || []),
            getPresignedFileUrls(tenant.passportBackDoc || []),
            getPresignedFileUrls(tenant.qatarIdDoc || []),
            calculateTenantFinancials(tenant.id),
          ]);

        return {
          ...tenant,
          passportFrontDoc: signedPassportFront,
          passportBackDoc: signedPassportBack,
          qatarIdDoc: signedQatarId,
          rentAmount: activeLease?.rentAmount || null,
          contractStartDate: activeLease?.startDate || null,
          contractEndDate: activeLease?.endDate || null,
          renewalLease: latestLease || null,
          financials: {
            totalAmount: fin.totalAmount,
            totalPaid: fin.totalPaid,
            totalPending: fin.totalPending,
          },
          leases: undefined,
        };
      }),
    );

    res.status(200).json({
      success: true,
      count: tenants.length,
      total: count,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      tenants: tenantsWithFinancials,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching tenants",
      error: error.message,
    });
  }
};

// @desc    Get single tenant
// @route   GET /api/tenants/:id
// @access  Private
export const getTenantById = async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
      include: {
        assignedRoom: {
          include: {
            property: true,
          },
        },
        property: true,
        leases: {
          where: { status: "active" },
          include: {
            property: true,
            room: true,
          },
          take: 1,
        },
        amenities: {
          orderBy: { providedAt: "desc" }
        },
      },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    if (req.user.role === "staff") {
      const accessScopeIds = getAccessScopeIds(req.user);
      const managesTenant =
        accessScopeIds.includes(tenant.createdById) ||
        accessScopeIds.includes(tenant.ownerId) ||
        accessScopeIds.includes(tenant.property?.createdById) ||
        accessScopeIds.includes(tenant.property?.ownerId) ||
        accessScopeIds.includes(tenant.assignedRoom?.property?.createdById) ||
        accessScopeIds.includes(tenant.assignedRoom?.property?.ownerId) ||
        tenant.leases.some(
          (lease) =>
            accessScopeIds.includes(lease.property?.createdById) ||
            accessScopeIds.includes(lease.property?.ownerId),
        );
      if (!managesTenant) {
        return res.status(403).json({
          success: false,
          message: "You cannot access tenants from another organization.",
        });
      }
    }

    // Get payment history from unified system
    const unifiedPayments = await prisma.tenantPayment.findMany({
      where: { tenantId: tenant.id },
      include: {
        createdBy: { select: { name: true, employeeId: true } },
        receivedBy: { select: { name: true, employeeId: true } },
        room: {
          select: {
            number: true,
            property: { select: { name: true } },
          },
        },
      },
      orderBy: { paymentDate: "desc" },
    });

    const normalizedPayments = unifiedPayments.map((p) => ({
      ...p,
      createdBy: p.createdBy || p.receivedBy,
      property: p.room?.property || { name: "N/A" },
    }));

    const { totalAmount, totalPaid, totalPending } =
      await calculateTenantFinancials(tenant.id);

    const activeLease = tenant.leases?.[0];

    // Generate pre-signed secure URLs for tenant documents (valid 1 hour)
    const [signedPassportFront, signedPassportBack, signedQatarId] = await Promise.all([
      getPresignedFileUrls(tenant.passportFrontDoc || []),
      getPresignedFileUrls(tenant.passportBackDoc || []),
      getPresignedFileUrls(tenant.qatarIdDoc || []),
    ]);

    res.status(200).json({
      success: true,
      tenant: {
        ...tenant,
        passportFrontDoc: signedPassportFront,
        passportBackDoc: signedPassportBack,
        qatarIdDoc: signedQatarId,
        rentAmount: activeLease ? activeLease.rentAmount : tenant.rentAmount,
        contractStartDate: activeLease
          ? activeLease.startDate
          : tenant.contractStartDate,
        contractEndDate: activeLease
          ? activeLease.endDate
          : tenant.contractEndDate,
        securityDeposit: activeLease
          ? activeLease.securityDeposit
          : tenant.securityDeposit,
        securityDepositPaymentId:
          unifiedPayments.find((p) => p.isSecurityDeposit)?.id || null,
        financials: {
          totalAmount,
          totalPaid,
          totalPending,
        },
        activeLease: activeLease || null,
        assignedProperty: tenant.property,
        totalPayments: normalizedPayments.length,
        payments: normalizedPayments,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching tenant",
      error: error.message,
    });
  }
};

// @desc    Create new tenant
// @route   POST /api/tenants
// @access  Private (manage_tenants permission)
export const createTenant = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      qatarId,
      rentAmount,
      contractStartDate,
      securityDeposit,
      assignedRoomId,
      assignedPropertyId,
      paymentMethod,
      transactionId,
      isRecurring,
      durationDays,
    } = req.body;

    if (!assignedPropertyId || !assignedRoomId) {
      return res.status(400).json({
        success: false,
        message: "Property and Room must be selected",
      });
    }

    const tenant = await prisma.$transaction(async (tx) => {
      // Determine propertyId and Room
      let finalPropertyId = null;
      let finalAssignedRoomId = assignedRoomId;

      if (assignedRoomId) {
        // If room is specifically selected
        const room = await tx.room.findUnique({
          where: { id: assignedRoomId },
          select: { propertyId: true },
        });
        if (room) finalPropertyId = room.propertyId;
      } else if (assignedPropertyId) {
        // If only property is selected, try to find a room
        finalPropertyId = assignedPropertyId;

        // Find first available room and each room can fit many people
        const availableRoom = await tx.room.findFirst({
          where: {
            propertyId: assignedPropertyId,
            // status: "available",
          },
        });

        // If found, assign this room
        if (availableRoom) {
          finalAssignedRoomId = availableRoom.id;
        }
      }

      if (qatarId && qatarId.toString().trim()) {
        const trimmedQid = qatarId.toString().trim();
        const existingTenant = await tx.tenant.findFirst({
          where: {
            qatarId: trimmedQid,
            deletedAt: null,
          },
        });
        if (existingTenant) {
          throw new Error(`A tenant with Qatar ID "${trimmedQid}" already exists (${existingTenant.name}).`);
        }
      }

      // Parse and normalize parameters
      let finalIsRecurring = true;
      if (isRecurring === false || isRecurring === "false") {
        finalIsRecurring = false;
      } else if (isRecurring === true || isRecurring === "true") {
        finalIsRecurring = true;
      }

      const parsedRentAmount = !isNaN(parseFloat(rentAmount))
        ? parseFloat(rentAmount)
        : 0;

      const parsedSecurityDeposit =
        securityDeposit && !isNaN(parseFloat(securityDeposit))
          ? parseFloat(securityDeposit)
          : 0;

      const parsedStartDate =
        contractStartDate && !isNaN(new Date(contractStartDate).getTime())
          ? new Date(contractStartDate).toISOString()
          : new Date().toISOString();

      let finalEndDate = null;
      if (finalIsRecurring === false && durationDays) {
        const start = new Date(parsedStartDate);
        start.setDate(start.getDate() + parseInt(durationDays, 10));
        finalEndDate = start.toISOString();
      }

      const newTenant = await tx.tenant.create({
        data: {
          name,
          email,
          phone,
          qatarId: qatarId ? qatarId.toString().trim() : null,
          rentAmount: parsedRentAmount,
          securityDeposit: parsedSecurityDeposit,
          contractStartDate: parsedStartDate,
          contractEndDate: finalEndDate,
          assignedRoomId: finalAssignedRoomId || null,
          propertyId: finalPropertyId,
          status: "active",
          createdById: req.user.id,
          ownerId:
            req.user.role === "staff"
              ? req.user.ownerId || req.user.createdById
              : undefined,
          updatedById: req.user.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          passportFrontDoc: req.files?.passportFrontDoc
            ? req.files.passportFrontDoc.map((f) => f.location || `/uploads/tenants/${f.filename}`)
            : [],
          passportBackDoc: req.files?.passportBackDoc
            ? req.files.passportBackDoc.map((f) => f.location || `/uploads/tenants/${f.filename}`)
            : [],
          qatarIdDoc: req.files?.qatarIdDoc
            ? req.files.qatarIdDoc.map((f) => f.location || `/uploads/tenants/${f.filename}`)
            : [],
        },
      });

      // Create initial lease
      let lease = null;
      if (finalAssignedRoomId && finalPropertyId) {
        lease = await tx.lease.create({
          data: {
            tenantId: newTenant.id,
            roomId: finalAssignedRoomId,
            propertyId: finalPropertyId,
            rentAmount: parsedRentAmount,
            securityDeposit: parsedSecurityDeposit,
            startDate: parsedStartDate,
            endDate: finalEndDate,
            isRecurring: finalIsRecurring,
            status: "active",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }

      // Record security deposit as payment if amount > 0
      const sdAmount = parsedSecurityDeposit;

      if (sdAmount > 0 && lease) {
        // Generate receipt number
        const date = new Date();
        const monthStr = String(date.getMonth() + 1).padStart(2, "0");
        const startOfMonth = new Date(
          date.getFullYear(),
          date.getMonth(),
          1,
        ).toISOString();
        const endOfMonth = new Date(
          date.getFullYear(),
          date.getMonth() + 1,
          0,
          23,
          59,
          59,
        ).toISOString();

        const lastPayment = await tx.tenantPayment.findFirst({
          where: {
            paymentDate: {
              gte: startOfMonth,
              lte: endOfMonth,
            },
            receiptNumber: {
              startsWith: `RCP-${date.getFullYear()}${monthStr}`,
            },
          },
          orderBy: {
            receiptNumber: "desc",
          },
        });

        let sequence = 1;
        if (lastPayment && lastPayment.receiptNumber) {
          const parts = lastPayment.receiptNumber.split("-");
          if (parts.length === 3) {
            const parsedSeq = parseInt(parts[2], 10);
            if (!isNaN(parsedSeq)) {
              sequence = parsedSeq + 1;
            }
          }
        }

        let receiptNumber = `RCP-${date.getFullYear()}${monthStr}-${String(
          sequence,
        ).padStart(4, "0")}`;

        // Ensure receipt number is unique
        let existingReceipt = await tx.tenantPayment.findUnique({
          where: { receiptNumber },
        });
        while (existingReceipt) {
          sequence++;
          receiptNumber = `RCP-${date.getFullYear()}${monthStr}-${String(
            sequence,
          ).padStart(4, "0")}`;
          existingReceipt = await tx.tenantPayment.findUnique({
            where: { receiptNumber },
          });
        }

        await tx.tenantPayment.create({
          data: {
            tenantId: newTenant.id,
            leaseId: lease.id,
            roomId: finalAssignedRoomId,
            propertyId: finalPropertyId,
            amount: sdAmount,
            paymentMethod: paymentMethod ? paymentMethod.toLowerCase() : "cash",
            isSecurityDeposit: true,
            transactionId: transactionId || null,
            paymentDate: new Date(
              Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
            ).toISOString(),
            receiptNumber,
            notes: "",
            createdById: req.user.id,
            receivedById: req.user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }

      return newTenant;
    });

    const parsedRentAmount = !isNaN(parseFloat(req.body.rentAmount))
      ? parseFloat(req.body.rentAmount)
      : 0;

    const parsedSecurityDeposit =
      req.body.securityDeposit && !isNaN(parseFloat(req.body.securityDeposit))
        ? parseFloat(req.body.securityDeposit)
        : 0;

    const parsedStartDate =
      req.body.contractStartDate &&
      !isNaN(new Date(req.body.contractStartDate).getTime())
        ? new Date(req.body.contractStartDate).toISOString()
        : new Date().toISOString();

    res.status(201).json({
      success: true,
      message: "Tenant created successfully",
      tenant: {
        ...tenant,
        rentAmount: parsedRentAmount,
        contractStartDate: parsedStartDate,
        securityDeposit: parsedSecurityDeposit,
      },
    });
  } catch (error) {
    if (error.code === "P2002") {
      const target = error.meta?.target
        ? `Duplicate value for ${error.meta.target}`
        : "A record with this information already exists";
      return res.status(400).json({
        success: false,
        message: target,
        error: error.message,
      });
    }
    console.error("Error creating tenant:", error);
    res.status(400).json({
      success: false,
      message: error.message || "Error creating tenant",
      error: error.message || "Error creating tenant",
    });
  }
};

// @desc    Upload tenant documents
// @route   POST /api/tenants/:id/documents
// @access  Private (edit_tenants permission)
export const uploadDocuments = async (req, res) => {
  try {
    console.log("🚀 uploadDocuments called");
    console.log(
      "Files received:",
      req.files ? Object.keys(req.files) : "No files",
    );

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    // Helper to get new paths
    const getNewPaths = (fieldName) => {
      if (req.files && req.files[fieldName]) {
        return req.files[fieldName].map((f) => f.location || `/uploads/tenants/${f.filename}`);
      }
      return [];
    };

    const newPassportFront = getNewPaths("passportFrontDoc");
    const newPassportBack = getNewPaths("passportBackDoc");
    const newQatarId = getNewPaths("qatarIdDoc");

    const isTenantSelf = req.user.role === "tenant";
    let qatarIdVerificationPending = false;
    if (isTenantSelf && newQatarId.length > 0) {
      await createQatarIdVerificationRequest({
        subjectType: "tenant",
        tenantId: tenant.id,
        requestedQatarIdDoc: newQatarId,
        subjectName: tenant.name,
      });
      qatarIdVerificationPending = true;
    }

    // Update Tenant with appended lists
    const updatedTenant = await prisma.tenant.update({
      where: { id: req.params.id },
      data: {
        passportFrontDoc: [
          ...(tenant.passportFrontDoc || []),
          ...newPassportFront,
        ],
        passportBackDoc: [
          ...(tenant.passportBackDoc || []),
          ...newPassportBack,
        ],
        ...(isTenantSelf
          ? {}
          : { qatarIdDoc: [...(tenant.qatarIdDoc || []), ...newQatarId] }),
        ...(req.user.role !== 'tenant' && { updatedById: req.user.id }),
      },
      include: {
        assignedRoom: {
          include: {
            property: true,
          },
        },
        property: true,
        leases: {
          where: { status: "active" },
          take: 1,
        },
      },
    });

    const activeLease = updatedTenant.leases && updatedTenant.leases[0];

    res.status(200).json({
      success: true,
      message: "Documents uploaded successfully",
      tenant: {
        ...updatedTenant,
        rentAmount: activeLease
          ? activeLease.rentAmount
          : updatedTenant.rentAmount,
        contractStartDate: activeLease
          ? activeLease.startDate
          : updatedTenant.contractStartDate,
        contractEndDate: activeLease
          ? activeLease.endDate
          : updatedTenant.contractEndDate,
        securityDeposit: activeLease
          ? activeLease.securityDeposit
          : updatedTenant.securityDeposit,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error uploading documents",
      error: error.message,
    });
  }
};

// @desc    Update tenant
// @route   PUT /api/tenants/:id
// @access  Private (manage_tenants permission)
export const updateTenant = async (req, res) => {
  try {
    console.log("🚀 updateTenant called");
    console.log("Headers content-type:", req.headers["content-type"]);
    console.log(
      "Files received:",
      req.files ? Object.keys(req.files) : "No files",
    );
    if (req.files) {
      Object.keys(req.files).forEach((key) => {
        console.log(`  ${key}: ${req.files[key].length} files`);
        req.files[key].forEach((f) =>
          console.log(`    - ${f.originalname} -> ${f.location || f.filename}`),
        );
      });
    }
    console.log("Body received:", req.body);

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
      include: {
        leases: {
          where: { status: "active" },
          take: 1,
        },
      },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    const {
      name,
      email,
      phone,
      qatarId,
      rentAmount,
      securityDeposit,
      contractStartDate,
      contractEndDate,
      status,
      assignedRoomId,
      assignedPropertyId,
      propertyId,
      isRecurring,
      durationDays,
    } = req.body;

    const finalPropertyId =
      assignedPropertyId !== undefined ? assignedPropertyId : propertyId;

    const isTenantSelf = req.user.role === "tenant";
    const nextQatarId =
      qatarId !== undefined ? (qatarId ? qatarId.toString().trim() : null) : undefined;
    const tenantQatarIdChanged =
      isTenantSelf &&
      nextQatarId !== undefined &&
      nextQatarId !== null &&
      nextQatarId !== (tenant.qatarId || null);

    let qatarIdVerificationPending = false;
    if (tenantQatarIdChanged) {
      await createQatarIdVerificationRequest({
        subjectType: "tenant",
        tenantId: tenant.id,
        requestedQatarId: nextQatarId,
        subjectName: name || tenant.name,
      });
      qatarIdVerificationPending = true;
    }

    const changedFields = [];
    if (name && name !== tenant.name) changedFields.push("name");
    if (email !== undefined && email !== tenant.email) changedFields.push("email");
    if (phone && phone !== tenant.phone) changedFields.push("phone");

    const updatedTenant = await prisma.$transaction(async (tx) => {
      // 1. Check if room assignment is changing
      if (assignedRoomId !== undefined) {
        // If assignedRoomId is sent (even if null)

        // If different from current
        if (assignedRoomId !== tenant.assignedRoomId) {
          // A. End current active lease(s)
          await tx.lease.updateMany({
            where: {
              tenantId: tenant.id,
              status: "active",
            },
            data: {
              status: "completed",
              endDate: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          });

          // B. Release old room if exists
          // Since occupancy is calculated by active tenant count, no need to update status string here.

          // C. Occupy new room and create new lease if exists
          if (assignedRoomId) {
            const newRoom = await tx.room.findUnique({
              where: { id: assignedRoomId },
            });

            if (!newRoom) {
              throw new Error("Assigned room not found");
            }

            // Occupancy check removed - multiple tenants allowed AND status determined by array length

            let normalizedIsRecurring = undefined;
            if (isRecurring !== undefined) {
              normalizedIsRecurring = isRecurring === true || isRecurring === "true";
            }

            // Create new lease
            let finalEndDate = contractEndDate ? new Date(contractEndDate).toISOString() : undefined;
            if (normalizedIsRecurring === false && durationDays) {
              const start = contractStartDate ? new Date(contractStartDate) : new Date();
              start.setDate(start.getDate() + parseInt(durationDays, 10));
              finalEndDate = start.toISOString();
            }

            await tx.lease.create({
              data: {
                tenantId: tenant.id,
                roomId: assignedRoomId,
                propertyId: newRoom.propertyId,
                rentAmount: rentAmount
                  ? parseFloat(rentAmount)
                  : (tenant.leases?.[0]?.rentAmount ?? 0),
                securityDeposit:
                  securityDeposit !== undefined
                    ? parseFloat(securityDeposit)
                    : (tenant.leases?.[0]?.securityDeposit ?? 0),
                startDate: contractStartDate
                  ? new Date(contractStartDate).toISOString()
                  : new Date().toISOString(),
                endDate: finalEndDate,
                isRecurring: normalizedIsRecurring !== undefined ? normalizedIsRecurring : true,
                status: "active",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            });
          }
        }
      }

      // 1.5 Update financial fields on active lease if room not changing
      if (
        (rentAmount !== undefined ||
          securityDeposit !== undefined ||
          contractStartDate !== undefined ||
          contractEndDate !== undefined ||
          isRecurring !== undefined) &&
        (assignedRoomId === undefined ||
          assignedRoomId === tenant.assignedRoomId)
      ) {
        let normalizedIsRecurring = undefined;
        if (isRecurring !== undefined) {
          normalizedIsRecurring = isRecurring === true || isRecurring === "true";
        }

        let calculatedEndDate = contractEndDate ? new Date(contractEndDate).toISOString() : undefined;
        if (normalizedIsRecurring === false && durationDays) {
          const leaseStart = contractStartDate ? new Date(contractStartDate) : (tenant.leases?.[0]?.startDate ? new Date(tenant.leases[0].startDate) : new Date());
          leaseStart.setDate(leaseStart.getDate() + parseInt(durationDays, 10));
          calculatedEndDate = leaseStart.toISOString();
        } else if (normalizedIsRecurring === true) {
          calculatedEndDate = null;
        }

        await tx.lease.updateMany({
          where: {
            tenantId: tenant.id,
            status: "active",
          },
          data: {
            rentAmount:
              rentAmount !== undefined ? parseFloat(rentAmount) : undefined,
            securityDeposit:
              securityDeposit !== undefined
                ? parseFloat(securityDeposit)
                : undefined,
            startDate: contractStartDate
              ? new Date(contractStartDate).toISOString()
              : undefined,
            endDate: calculatedEndDate !== undefined ? calculatedEndDate : undefined,
            isRecurring: normalizedIsRecurring !== undefined ? normalizedIsRecurring : undefined,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (qatarId && qatarId.toString().trim()) {
        const trimmedQid = qatarId.toString().trim();
        const existingTenant = await tx.tenant.findFirst({
          where: {
            qatarId: trimmedQid,
            deletedAt: null,
            id: { not: req.params.id },
          },
        });
        if (existingTenant) {
          throw new Error(`A tenant with Qatar ID "${trimmedQid}" already exists (${existingTenant.name}).`);
        }
      }

      // 2. Update Tenant
      return await tx.tenant.update({
        where: { id: req.params.id },
        data: {
          name,
          email,
          phone,
          qatarId: isTenantSelf
            ? undefined
            : (qatarId !== undefined ? (qatarId ? qatarId.toString().trim() : null) : undefined),
          rentAmount: rentAmount !== undefined ? parseFloat(rentAmount) : undefined,
          contractStartDate: contractStartDate !== undefined ? (contractStartDate ? new Date(contractStartDate).toISOString() : null) : undefined,
          contractEndDate: calculatedEndDate !== undefined ? calculatedEndDate : (contractEndDate !== undefined ? (contractEndDate ? new Date(contractEndDate).toISOString() : null) : undefined),
          securityDeposit: securityDeposit !== undefined ? parseFloat(securityDeposit) : undefined,
          passportFrontDoc: [
            ...(req.body.passportFrontImages !== undefined &&
              req.body.passportFrontImages !== null
              ? Array.isArray(req.body.passportFrontImages)
                ? req.body.passportFrontImages
                : [req.body.passportFrontImages]
              : req.body.passportFrontDoc !== undefined &&
                req.body.passportFrontDoc !== null
                ? Array.isArray(req.body.passportFrontDoc)
                  ? req.body.passportFrontDoc
                  : [req.body.passportFrontDoc]
                : tenant.passportFrontDoc || []),
            ...(req.files?.passportFrontDoc?.map((f) => f.location || `/uploads/tenants/${f.filename}`) || []),
          ].filter((v, i, a) => v && a.indexOf(v) === i),
          passportBackDoc: [
            ...(req.body.passportBackImages !== undefined &&
              req.body.passportBackImages !== null
              ? Array.isArray(req.body.passportBackImages)
                ? req.body.passportBackImages
                : [req.body.passportBackImages]
              : req.body.passportBackDoc !== undefined &&
                req.body.passportBackDoc !== null
                ? Array.isArray(req.body.passportBackDoc)
                  ? req.body.passportBackDoc
                  : [req.body.passportBackDoc]
                : tenant.passportBackDoc || []),
            ...(req.files?.passportBackDoc?.map((f) => f.location || `/uploads/tenants/${f.filename}`) || []),
          ].filter((v, i, a) => v && a.indexOf(v) === i),
          qatarIdDoc: [
            ...(req.body.qatarIdImages !== undefined &&
              req.body.qatarIdImages !== null
              ? Array.isArray(req.body.qatarIdImages)
                ? req.body.qatarIdImages
                : [req.body.qatarIdImages]
              : req.body.qatarIdDoc !== undefined &&
                req.body.qatarIdDoc !== null
                ? Array.isArray(req.body.qatarIdDoc)
                  ? req.body.qatarIdDoc
                  : [req.body.qatarIdDoc]
                : tenant.qatarIdDoc || []),
            ...(req.files?.qatarIdDoc?.map((f) => f.location || `/uploads/tenants/${f.filename}`) || []),
          ].filter((v, i, a) => v && a.indexOf(v) === i),
          status,
          assignedRoomId: assignedRoomId, // Can be null
          propertyId:
            finalPropertyId !== undefined ? finalPropertyId : tenant.propertyId, // fallback to current if not sent
          updatedById: req.user.role === "tenant" ? undefined : req.user.id,
          updatedAt: new Date().toISOString(),
        },
        include: {
          assignedRoom: {
            include: {
              property: true,
            },
          },
          property: true,
          leases: {
            where: { status: "active" },
            take: 1,
          },
        },
      });
    });

    const finalActiveLease = updatedTenant.leases && updatedTenant.leases[0];

    res.status(200).json({
      success: true,
      message: "Tenant updated successfully",
      tenant: {
        ...updatedTenant,
        rentAmount: finalActiveLease
          ? finalActiveLease.rentAmount
          : updatedTenant.rentAmount,
        contractStartDate: finalActiveLease
          ? finalActiveLease.startDate
          : updatedTenant.contractStartDate,
        contractEndDate: finalActiveLease
          ? finalActiveLease.endDate
          : updatedTenant.contractEndDate,
        securityDeposit: finalActiveLease
          ? finalActiveLease.securityDeposit
          : updatedTenant.securityDeposit,
      },
    });
  } catch (error) {
    if (error.code === "P2002") {
      const target = error.meta?.target
        ? `Duplicate value for ${error.meta.target}`
        : "A record with this information already exists";
      return res.status(400).json({
        success: false,
        message: target,
        error: error.message,
      });
    }
    console.error("Error updating tenant:", error);
    res.status(400).json({
      success: false,
      message: error.message || "Error updating tenant",
      error: error.message || "Error updating tenant",
    });
  }
};

// @desc    Get tenant history (payments, etc.)
// @route   GET /api/tenants/:id/history
// @access  Private
export const getTenantHistory = async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
      include: {
        tenantPayments: {
          orderBy: {
            paymentDate: "desc",
          },
          include: {
            createdBy: { select: { name: true } },
            receivedBy: { select: { name: true } },
            room: {
              select: { number: true, property: { select: { name: true } } },
            },
          },
        },
      },
    });

    if (!tenant) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    res.status(200).json({
      success: true,
      history: {
        payments: tenant.tenantPayments.map((p) => ({
          ...p,
          property: p.room?.property || { name: "N/A" },
        })),
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching tenant history",
      error: error.message,
    });
  }
};

// @desc    Delete tenant (soft delete)
// @route   DELETE /api/tenants/:id
// @access  Private (manage_tenants permission)
export const deleteTenant = async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    // Use transaction to ensure consistency
    await prisma.$transaction(async (tx) => {
      const tenantAssignedRoomId = tenant.assignedRoomId;

      // 1. Mark tenant as deleted
      await tx.tenant.update({
        where: { id: req.params.id },
        data: {
          isDeleted: true,
          deletedAt: new Date().toISOString(),
          status: "inactive",
          updatedById: req.user.id,
        },
      });

      // 2. Room status dependency removed
    });

    res.status(200).json({
      success: true,
      message: "Tenant deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting tenant",
      error: error.message,
    });
  }
};

// @desc    Assign tenant to room
// @route   POST /api/tenants/:id/assign-room
// @access  Private (manage_tenants permission)
export const assignToRoom = async (req, res) => {
  try {
    const { roomId, rentAmount, securityDeposit, startDate, durationDays } =
      req.body;
    let { isRecurring } = req.body;

    if (isRecurring === "true") isRecurring = true;
    if (isRecurring === "false") isRecurring = false;

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    const room = await prisma.room.findUnique({
      where: { id: roomId },
    });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: "Room not found",
      });
    }

    // Removed occupancy check - multiple tenants allowed

    const updatedTenant = await prisma.$transaction(async (tx) => {
      // 1. End current active lease(s) if any
      await tx.lease.updateMany({
        where: {
          tenantId: tenant.id,
          status: "active",
        },
        data: {
          status: "completed",
          endDate: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });

      // 2. Create new lease
      const newLeaseRent = parseFloat(rentAmount);
      const newLeaseDeposit =
        securityDeposit !== undefined ? parseFloat(securityDeposit) : 0;
      const newStartDate = startDate
        ? new Date(startDate).toISOString()
        : new Date().toISOString();

      let calculatedEndDate = null;
      let isRec = true;
      if (isRecurring === false || isRecurring === "false") {
        isRec = false;
        if (!durationDays) {
          throw new Error("durationDays is required when isRecurring is false");
        }
        const start = new Date(newStartDate);
        calculatedEndDate = new Date(
          start.getTime() + parseInt(durationDays) * 24 * 60 * 60 * 1000,
        ).toISOString();
      }

      await tx.lease.create({
        data: {
          tenantId: tenant.id,
          roomId: roomId,
          propertyId: room.propertyId,
          rentAmount: newLeaseRent,
          securityDeposit: newLeaseDeposit,
          startDate: newStartDate,
          endDate: calculatedEndDate,
          isRecurring: isRec,
          status: "active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });

      // 3. Update tenant with new assigned room and financial info
      await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          assignedRoomId: roomId,
          propertyId: room.propertyId,
          rentAmount: newLeaseRent,
          securityDeposit: newLeaseDeposit,
          contractStartDate: newStartDate,
          status: "active",
          updatedById: req.user.id,
          updatedAt: new Date().toISOString(),
        },
      });

      // 3. If tenant was previously assigned to another room, update that room
      if (tenant.assignedRoomId && tenant.assignedRoomId !== roomId) {
        // Check if other tenants exist in old room
        const otherTenants = await tx.tenant.count({
          where: {
            assignedRoomId: tenant.assignedRoomId,
            id: { not: tenant.id },
            deletedAt: null,
          },
        });

        if (otherTenants === 0) {
          await tx.room.update({
            where: { id: tenant.assignedRoomId },
            data: {
              updatedById: req.user.id,
              updatedAt: new Date().toISOString(),
            },
          });
        }
      }

      // 4. Update tenant
      const updatedT = await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          assignedRoomId: roomId,
          propertyId: room.propertyId,
          rentAmount: newLeaseRent,
          securityDeposit: newLeaseDeposit,
          contractStartDate: newStartDate,
          status: "active",
          updatedById: req.user.id,
          updatedAt: new Date().toISOString(),
        },
        include: {
          assignedRoom: true,
        },
      });

      // 5. Update room timestamp natively
      await tx.room.update({
        where: { id: roomId },
        data: {
          updatedById: req.user.id,
          updatedAt: new Date().toISOString(),
        },
      });

      return updatedT;
    });

    res.status(200).json({
      success: true,
      message: "Tenant assigned to room successfully",
      tenant: updatedTenant,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error assigning tenant to room",
      error: error.message,
    });
  }
};

// @desc    Unassign tenant from room
// @route   POST /api/tenants/:id/unassign-room
// @access  Private (manage_tenants permission)
export const unassignFromRoom = async (req, res) => {
  try {
    const { roomId, propertyId } = req.body;

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    if (tenant.assignedRoomId !== roomId) {
      return res.status(400).json({
        success: false,
        message: "Tenant is not assigned to this room",
      });
    }

    // Use transaction
    const updatedTenant = await prisma.$transaction(async (tx) => {
      // 1. End current active lease
      await tx.lease.updateMany({
        where: {
          tenantId: tenant.id,
          roomId: roomId,
          status: "active",
        },
        data: {
          status: "completed",
          endDate: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });

      // 2. Unassign the tenant
      const updatedT = await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          assignedRoomId: null,
          propertyId: null,
          status: "active",
          contractEndDate: new Date().toISOString(),
          updatedById: req.user.id,
          updatedAt: new Date().toISOString(),
        },
        include: {
          assignedRoom: true,
        },
      });

      // Room status check removed since it's determined by tenant array length

      return updatedT;
    });

    res.status(200).json({
      success: true,
      message: "Tenant unassigned from room successfully",
      tenant: updatedTenant,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: error.message || "Error unassigning tenant from room",
      error: error.message,
    });
  }
};
// @desc    Assign tenant to first available room in property
// @route   POST /api/tenants/:id/assign-property
// @access  Private (manage_tenants permission)
// export const assignToProperty = async (req, res) => {
//   try {
//     const { propertyId } = req.body;

//     const tenant = await prisma.tenant.findUnique({
//       where: { id: req.params.id },
//     });

//     if (!tenant || tenant.deletedAt) {
//       return res.status(404).json({
//         success: false,
//         message: "Tenant not found",
//       });
//     }

//     // Find first available room in property
//     const availableRoom = await prisma.room.findFirst({
//       where: {
//         propertyId: propertyId,
//         // status: "available",
//         // currentTenantId: null,
//       },
//     });

//     if (!availableRoom) {
//       return res.status(404).json({
//         success: false,
//         message: "No available rooms found in this property",
//       });
//     }

//     const roomId = availableRoom.id;

//     // Use transaction
//     const updatedTenant = await prisma.$transaction(async (prisma) => {
//       // If tenant was previously assigned to another room, update that room
//       if (tenant.assignedRoomId && tenant.assignedRoomId !== roomId) {
//         await prisma.room.update({
//           where: { id: tenant.assignedRoomId },
//           data: {
//             currentTenantId: null,
//             updatedById: req.user.id,
//           },
//         });
//       }

//       // Update tenant
//       const updatedT = await prisma.tenant.update({
//         where: { id: tenant.id },
//         data: {
//           assignedRoomId: roomId,
//           propertyId: propertyId,
//           status: "active",
//           updatedById: req.user.id,
//         },
//         include: {
//           assignedRoom: true,
//         },
//       });

//       // Update room
//       await prisma.room.update({
//         where: { id: roomId },
//         data: {
//           status: "occupied",
//           currentTenantId: tenant.id,
//           updatedById: req.user.id,
//         },
//       });

//       return updatedT;
//     });

//     res.status(200).json({
//       success: true,
//       message:
//         "Tenant assigned to property (room " +
//         availableRoom.number +
//         ") successfully",
//       tenant: updatedTenant,
//     });
//   } catch (error) {
//     console.error(error);
//     res.status(500).json({
//       success: false,
//       message: "Error assigning tenant to property",
//       error: error.message,
//     });
//   }
// };
// @desc    Get leases by tenant ID
// @route   GET /api/tenants/:id/leases
// @access  Private
export const getLeasesByTenantId = async (req, res) => {
  try {
    const leases = await prisma.lease.findMany({
      where: {
        tenantId: req.params.id,
      },
      include: {
        property: {
          select: { id: true, name: true, type: true, address: true },
        },
        room: {
          select: { id: true, number: true, type: true, floorName: true },
        },
      },
      orderBy: { startDate: "desc" },
    });

    // 2. Calculate totals for each lease
    const enrichedLeases = await Promise.all(
      leases.map(async (lease) => {
        const rentDue = calculateLeaseRentDue(lease);

        // Calculate Total Paid for this lease
        const tenantPayments = await prisma.tenantPayment.findMany({
          where: { leaseId: lease.id },
        });

        const securityDepositPaid = lease.securityDeposit || 0;

        const totalPaid =
          tenantPayments.reduce((sum, p) => sum + (p.amount || 0), 0) +
          securityDepositPaid;

        const totalDue = rentDue + securityDepositPaid;

        const totalPending = Math.max(0, totalDue - totalPaid);

        return {
          ...lease,
          totalDue,
          totalPaid,
          totalPending,
        };
      }),
    );

    res.status(200).json({
      success: true,
      count: enrichedLeases.length,
      leases: enrichedLeases,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching leases",
      error: error.message,
    });
  }
};
