import { prisma } from "../config/database.js";
import { calculateTenantFinancials } from "../utils/tenantCalculations.js";
import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getAccessScopeIds } from "../utils/userPermissions.js";
import { findLinkedTenantByPhone } from "../utils/tenantLookup.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to get or create settings
const getSettings = async () => {
  let settings = await prisma.settings.findFirst();
  if (!settings) {
    settings = await prisma.settings.create({
      data: {
        currencyCode: "QR",
        currencySymbol: "QR",
        companyName: "Rencomm Smart Rental",
      },
    });
  }
  return settings;
};

// @desc    Add new tenant payment
// @route   POST /api/tenant-payments
// @access  Private (add_payments permission)
export const addTenantPayment = async (req, res) => {
  try {
    const {
      tenantId,
      amount,
      paymentDate,
      notes,
      leaseId,
      paymentMethod,
      isSecurityDeposit,
      transactionId,
    } = req.body;

    const isTenantUser = req.user && (req.user.role === "tenant" || req.user.role === "customer");
    const linkedTenant =
      req.user?.role === "customer"
        ? await findLinkedTenantByPhone(req.user.phone)
        : null;
    const accessScopeIds = getAccessScopeIds(req.user);
    let targetTenantId = tenantId;

    let tenant = null;
    if (targetTenantId) {
      tenant = await prisma.tenant.findUnique({
        where: { id: targetTenantId },
        include: { assignedRoom: { include: { property: true } }, property: true },
      });
    }

    if (!tenant && isTenantUser) {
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
        targetTenantId = tenant.id;
      }
    }

    if (!tenant || tenant.isDeleted) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    // Role-based validation: Tenants can only pay for themselves; Admins only for their tenants
    if (isTenantUser) {
      if (
        tenant.id !== req.user.id &&
        tenant.email !== req.user.email &&
        linkedTenant?.id !== tenant.id
      ) {
        return res.status(403).json({
          success: false,
          message: "You can only make payments for your own account",
        });
      }
    } else if (req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      if (
        !accessScopeIds.includes(tenant.createdById) &&
        !accessScopeIds.includes(tenant.ownerId) &&
        !accessScopeIds.includes(tenant.property?.createdById) &&
        !accessScopeIds.includes(tenant.property?.ownerId) &&
        !accessScopeIds.includes(tenant.assignedRoom?.property?.createdById) &&
        !accessScopeIds.includes(tenant.assignedRoom?.property?.ownerId)
      ) {
        return res.status(403).json({
          success: false,
          message: "Not authorized to collect payments for this tenant",
        });
      }
    }

    // Find active lease to link payment if leaseId not provided
    let finalLeaseId = leaseId;
    let finalRoomId = tenant.assignedRoomId;
    let finalPropertyId = tenant.assignedRoom?.propertyId || tenant.propertyId;

    if (!finalLeaseId) {
      const activeLease = await prisma.lease.findFirst({
        where: {
          tenantId: targetTenantId,
          status: "active",
        },
      });
      if (activeLease) {
        finalLeaseId = activeLease.id;
        finalRoomId = activeLease.roomId;
        finalPropertyId = activeLease.propertyId;
      } else {
        // Fallback to most recent lease if no active one is found
        const latestLease = await prisma.lease.findFirst({
          where: { tenantId: targetTenantId },
          orderBy: { startDate: "desc" },
        });
        if (latestLease) {
          finalLeaseId = latestLease.id;
          finalRoomId = latestLease.roomId;
          finalPropertyId = latestLease.propertyId;
        }
      }
    } else {
      const selectedLease = await prisma.lease.findUnique({
        where: { id: finalLeaseId },
      });
      if (selectedLease) {
        finalRoomId = selectedLease.roomId;
        finalPropertyId = selectedLease.propertyId;
      }
    }

    // Generate receipt number
    const dateStr = paymentDate || new Date().toISOString();
    const date = new Date(dateStr);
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

    const lastPayment = await prisma.tenantPayment.findFirst({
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
    if (lastPayment) {
      const parts = lastPayment.receiptNumber.split("-");
      if (parts.length === 3) {
        sequence = parseInt(parts[2]) + 1;
      }
    }

    const receiptNumber = `RCP-${date.getFullYear()}${monthStr}-${String(
      sequence,
    ).padStart(4, "0")}`;

    // Exclude security deposit from total paid check as per request
    const { totalPending } = await calculateTenantFinancials(targetTenantId, finalLeaseId);
    const isOverpayment = parseFloat(amount) > totalPending && !isSecurityDeposit;

    // Resolve valid staff/admin User id for createdById and receivedById foreign key
    let staffUserId = req.user.id;
    if (isTenantUser) {
      if (finalPropertyId) {
        const prop = await prisma.property.findUnique({
          where: { id: finalPropertyId },
          select: { createdById: true, ownerId: true },
        });
        staffUserId = prop?.createdById || prop?.ownerId;
      }
      if (!staffUserId) {
        staffUserId = tenant.createdById || tenant.ownerId;
      }
      if (!staffUserId) {
        const adminUser = await prisma.user.findFirst({
          where: { role: "admin" },
          select: { id: true },
        });
        staffUserId = adminUser?.id;
      }
    }

    const payment = await prisma.tenantPayment.create({
      data: {
        tenantId: targetTenantId,
        leaseId: finalLeaseId,
        roomId: finalRoomId,
        propertyId: finalPropertyId,
        amount: parseFloat(amount),
        paymentMethod: paymentMethod || "cash",
        isSecurityDeposit: isSecurityDeposit === true || String(isSecurityDeposit) === 'true',
        transactionId,
        paymentDate: (() => {
          const d = new Date(dateStr);
          const y = d.getFullYear();
          const m = d.getMonth();
          const day = d.getDate();
          return new Date(Date.UTC(y, m, day)).toISOString();
        })(),
        receiptNumber,
        notes: isTenantUser && !notes ? "Recorded via Customer Mobile App" : notes,
        createdById: staffUserId,
        receivedById: staffUserId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      include: {
        createdBy: {
          select: { name: true, employeeId: true },
        },
        tenant: {
          select: { name: true }
        }
      },
    });

    // Send confirmation notification to tenant
    try {
      await prisma.notification.create({
        data: {
          tenantId: targetTenantId,
          title: "Payment Received",
          message: `Your payment of QR ${parseFloat(amount).toLocaleString()} (Receipt #${receiptNumber || payment.id.slice(0, 8)}) has been successfully recorded.`,
          type: "payment",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });

      // If payment was made by tenant/customer, notify the property admin
      if (isTenantUser && staffUserId) {
        await prisma.notification.create({
          data: {
            userId: staffUserId,
            title: "Rent Payment Received",
            message: `Tenant ${payment.tenant?.name || "Customer"} submitted a payment of QR ${parseFloat(amount).toLocaleString()} (Receipt #${receiptNumber || payment.id.slice(0, 8)}).`,
            type: "payment",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    } catch (notifErr) {
      console.error("Error creating payment notifications:", notifErr);
    }

    // If overpayment, notify admins
    if (isOverpayment) {
      const admins = await prisma.user.findMany({
        where: { role: "admin" }
      });

      if (admins.length > 0) {
        await prisma.notification.createMany({
          data: admins.map(admin => ({
            userId: admin.id,
            title: "Overpayment Detected",
            message: `Staff ${req.user.name} recorded a payment of QR ${amount} for tenant ${payment.tenant.name}, which exceeds the pending amount of QR ${totalPending.toFixed(2)}.`,
            type: "overpayment",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }))
        });
      }
    }

    res.status(201).json({
      success: true,
      message: "Payment added successfully",
      payment,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error adding payment",
      error: error.message,
    });
  }
};

// @desc    Get tenant payment history
// @route   GET /api/tenant-payments/:tenantId
// @access  Private
export const getTenantPayments = async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { startDate, endDate, leaseId, page = 1, limit = 10 } = req.query;

    const conditions = [{ tenantId }];
    const accessScopeIds = getAccessScopeIds(req.user);

    if (req.query.type === "deposit") {
      conditions.push({ isSecurityDeposit: true });
    } else if (req.query.type === "rent") {
      conditions.push({ isSecurityDeposit: false });
    }
    // If no type specified or type === 'all', return all payments (rent & deposit)

    if (leaseId) {
      conditions.push({ leaseId });
    }

    // Role-based validation: Tenants/customers see all their payments; Admins see payments for tenants they manage or payments they received/created
    if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
      const linkedTenant =
        req.user.role === "customer"
          ? await findLinkedTenantByPhone(req.user.phone)
          : null;
      const isSelf =
        tenantId === req.user.id || linkedTenant?.id === tenantId;
      if (!isSelf) {
        const tenant = await prisma.tenant.findFirst({
          where: {
            id: tenantId,
            OR: [
              { id: req.user.id },
              { email: req.user.email },
            ],
          },
        });
        if (!tenant) {
          return res.status(403).json({
            success: false,
            message: "You can only view your own payments",
          });
        }
      }
    } else if (req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      const managesTenant = await prisma.tenant.findFirst({
        where: {
          id: tenantId,
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
            { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } },
            { assignedRoom: { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } } },
            { leases: { some: { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } } } },
          ],
        },
      });
      if (!managesTenant) {
        conditions.push({
          OR: [
            { receivedById: { in: accessScopeIds } },
            { createdById: { in: accessScopeIds } },
          ],
        });
      }
    }

    if (startDate || endDate) {
      const dateFilter = {};
      try {
        if (startDate) {
          const rawStart = Array.isArray(startDate) ? startDate[0] : startDate;
          const sDate = new Date(rawStart);
          if (!isNaN(sDate.getTime())) {
            dateFilter.gte = sDate.toISOString();
          }
        }
        if (endDate) {
          const rawEnd = Array.isArray(endDate) ? endDate[0] : endDate;
          const eDate = new Date(rawEnd);
          if (!isNaN(eDate.getTime())) {
            dateFilter.lte = eDate.toISOString();
          }
        }
        if (Object.keys(dateFilter).length > 0) {
          conditions.push({ paymentDate: dateFilter });
        }
      } catch (e) {
        console.error("Error parsing dates in getTenantPayments:", e);
      }
    }

    const where = { AND: conditions };

    const [tenantPayments, count] = await Promise.all([
      prisma.tenantPayment.findMany({
        where,
        include: {
          createdBy: { select: { name: true, employeeId: true } },
          receivedBy: { select: { name: true, employeeId: true } },
          room: {
            select: {
              id: true,
              number: true,
              property: { select: { id: true, name: true, address: true } },
            },
          },
          lease: {
            select: {
              property: { select: { id: true, name: true, address: true } },
            },
          },
          tenant: {
            select: {
              id: true,
              name: true,
              property: { select: { id: true, name: true, address: true } },
            },
          },
        },
        orderBy: { paymentDate: "desc" },
        take: parseInt(limit),
        skip: (parseInt(page) - 1) * parseInt(limit),
      }),
      prisma.tenantPayment.count({ where }),
    ]);

    // Calculate totalPaid based on the filtered list (unpaginated total)
    const aggregated = await prisma.tenantPayment.aggregate({
      where,
      _sum: { amount: true }
    });
    const filteredTotalPaid = aggregated._sum.amount || 0;

    const { totalAmount, totalPending } = await calculateTenantFinancials(
      tenantId,
      leaseId,
    );

    res.status(200).json({
      success: true,
      count: tenantPayments.length,
      total: count,
      totalPages: Math.ceil(count / parseInt(limit)),
      currentPage: parseInt(page),
      totalPaid: filteredTotalPaid,
      totalAmount,
      totalPending,
      payments: tenantPayments.map((p) => {
        const prop = p.room?.property || p.lease?.property || p.tenant?.property || { name: "N/A" };
        return {
          ...p,
          createdBy: p.createdBy || p.receivedBy,
          property: prop,
          propertyName: prop.name || "N/A",
          roomNumber: p.room?.number || "N/A",
        };
      }),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching payment history",
      error: error.message,
    });
  }
};

// @desc    Get all payments (Consolidated from paymentController)
// @route   GET /api/payments
// @access  Private
export const getPayments = async (req, res) => {
  try {
    const {
      tenant,
      property,
      lease,
      room,
      startDate,
      endDate,
      paymentMethod,
      receivedBy,
      type,
      page = 1,
      limit = 10,
    } = req.query;

    const conditions = [];
    const accessScopeIds = getAccessScopeIds(req.user);

    if (tenant) conditions.push({ tenantId: tenant });
    if (lease) conditions.push({ leaseId: lease });
    if (paymentMethod) conditions.push({ paymentMethod });

    if (type === "deposit") {
      conditions.push({ isSecurityDeposit: true });
    } else if (type === "rent") {
      conditions.push({ isSecurityDeposit: false });
    }
    // If no type specified or type === 'all', show ALL payments (both rent and security deposit)

    // Role-based validation: Admins only see payments they received/created or for their properties
    if (req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      const adminProperties = await prisma.property.findMany({
        where: {
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
          ],
        },
        select: { id: true },
      });
      const propertyIds = adminProperties.map((p) => p.id);

      conditions.push({
        OR: [
          { receivedById: { in: accessScopeIds } },
          { createdById: { in: accessScopeIds } },
          { propertyId: { in: propertyIds } },
          {
            tenant: {
              OR: [
                { createdById: { in: accessScopeIds } },
                { ownerId: { in: accessScopeIds } },
                { propertyId: { in: propertyIds } },
                { property: { OR: [{ createdById: { in: accessScopeIds } }, { ownerId: { in: accessScopeIds } }] } },
                { assignedRoom: { propertyId: { in: propertyIds } } },
              ],
            },
          },
          { room: { propertyId: { in: propertyIds } } },
          { lease: { propertyId: { in: propertyIds } } },
        ],
      });
    } else if (receivedBy) {
      // Superadmin can filter by receivedBy
      conditions.push({ receivedById: receivedBy });
    }

    if (startDate || endDate) {
      const dateFilter = {};
      try {
        if (startDate) {
          const rawStart = Array.isArray(startDate) ? startDate[0] : startDate;
          const sDate = new Date(rawStart);
          if (!isNaN(sDate.getTime())) {
            dateFilter.gte = sDate.toISOString();
          }
        }
        if (endDate) {
          const rawEnd = Array.isArray(endDate) ? endDate[0] : endDate;
          const eDate = new Date(rawEnd);
          if (!isNaN(eDate.getTime())) {
            dateFilter.lte = eDate.toISOString();
          }
        }
        if (Object.keys(dateFilter).length > 0) {
          conditions.push({ paymentDate: dateFilter });
        }
      } catch (e) {
        console.error("Error parsing dates in getPayments:", e);
      }
    }

    if (property) {
      conditions.push({
        OR: [
          { propertyId: property },
          { room: { propertyId: property } },
          { lease: { propertyId: property } },
        ],
      });
    }

    if (room) {
      conditions.push({
        room: { is: { number: room } },
      });
    }

    const where = conditions.length > 0 ? { AND: conditions } : {};

    const [payments, count] = await Promise.all([
      prisma.tenantPayment.findMany({
        where,
        include: {
          tenant: {
            select: { id: true, name: true, email: true, phone: true },
          },
          room: {
            select: {
              id: true,
              number: true,
              floorName: true,
              property: { select: { id: true, name: true } },
            },
          },
          lease: {
            select: {
              id: true,
              property: { select: { id: true, name: true } },
            },
          },
          createdBy: {
            select: { name: true, employeeId: true },
          },
          receivedBy: {
            select: { name: true, employeeId: true },
          },
        },
        take: parseInt(limit),
        skip: (parseInt(page) - 1) * parseInt(limit),
        orderBy: { paymentDate: "desc" },
      }),
      prisma.tenantPayment.count({ where }),
    ]);

    // Normalize property and tenant objects for the mobile app
    const normalizedPayments = await Promise.all(
      payments.map(async (p) => {
        let prop = p.room?.property || p.lease?.property;
        if (!prop && p.propertyId) {
          prop = await prisma.property.findUnique({
            where: { id: p.propertyId },
            select: { id: true, name: true },
          });
        }
        return {
          ...p,
          property: prop || { name: "N/A" },
          propertyName: prop?.name || "N/A",
        };
      })
    );

    res.status(200).json({
      success: true,
      count: normalizedPayments.length,
      total: count,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      payments: normalizedPayments,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching payments",
      error: error.message,
    });
  }
};

// @desc    Download payment receipt
// @route   GET /api/payments/receipt/:paymentId
// @access  Private
export const downloadReceipt = async (req, res) => {
  try {
    const payment = await prisma.tenantPayment.findUnique({
      where: { id: req.params.paymentId },
      include: {
        tenant: {
          include: { property: true },
        },
        room: {
          include: { property: true },
        },
        lease: {
          include: { property: true },
        },
        receivedBy: {
          select: { name: true, employeeId: true },
        },
      },
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    // Role check: Tenants/customers can only download receipts for their own payments
    if (req.user && (req.user.role === "tenant" || req.user.role === "customer")) {
      const linkedTenant =
        req.user.role === "customer"
          ? await findLinkedTenantByPhone(req.user.phone)
          : null;
      const isOwner =
        payment.tenantId === req.user.id ||
        linkedTenant?.id === payment.tenantId ||
        (payment.tenant &&
          (payment.tenant.id === req.user.id ||
            payment.tenant.email === req.user.email));
      if (!isOwner) {
        return res.status(403).json({
          success: false,
          message: "You can only download receipts for your own payments",
        });
      }
    }

    // Get settings for company info and currency
    const settings = await getSettings();

    // Create PDF
    const doc = new PDFDocument({ margin: 50 });

    // Set response headers
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=receipt-${payment.receiptNumber}.pdf`,
    );

    // Pipe PDF to response
    doc.pipe(res);

    // Add content to PDF
    doc.fontSize(20).text(settings.companyName, { align: "center" });
    doc.fontSize(10).text(settings.address || "", { align: "center" });
    doc.text(
      `Phone: ${settings.phone || "N/A"} | Email: ${settings.email || "N/A"}`,
      { align: "center" },
    );

    doc.moveDown();
    doc
      .fontSize(16)
      .text("PAYMENT RECEIPT", { align: "center", underline: true });
    doc.moveDown();

    // Receipt details
    doc.fontSize(12);
    doc.text(`Receipt Number: ${payment.receiptNumber}`);
    doc.text(`Date: ${new Date(payment.paymentDate).toLocaleDateString()}`);
    doc.moveDown();

    // Tenant details
    doc.fontSize(14).text("Tenant Information:", { underline: true });
    doc.fontSize(12);
    doc.text(`Name: ${payment.tenant.name}`);
    doc.text(`Email: ${payment.tenant.email || "N/A"}`);
    doc.text(`Phone: ${payment.tenant.phone}`);
    doc.moveDown();

    // Property details
    const propName = payment.room?.property?.name || payment.lease?.property?.name || payment.tenant?.property?.name || "N/A";
    const roomNum = payment.room?.number || "N/A";
    const propAddress = payment.room?.property?.address || payment.lease?.property?.address || payment.tenant?.property?.address || "N/A";

    doc.fontSize(14).text("Property Information:", { underline: true });
    doc.fontSize(12);
    doc.text(`Property: ${propName}`);
    doc.text(`Room: ${roomNum}`);
    if (payment.room?.floorName) {
      doc.text(`Floor: ${payment.room.floorName}`);
    }
    doc.text(`Address: ${propAddress}`);
    doc.moveDown();

    // Payment details
    doc.fontSize(14).text("Payment Details:", { underline: true });
    doc.fontSize(12);
    doc.text(
      `Amount: ${settings.currencySymbol} ${payment.amount.toFixed(2)} ${settings.currencyCode
      }`,
    );
    doc.text(`Payment Method: ${payment.paymentMethod.toUpperCase()}`);
    if (payment.transactionId) {
      doc.text(`Transaction ID: ${payment.transactionId}`);
    }
    if (payment.notes) {
      doc.text(`Notes: ${payment.notes}`);
    }
    doc.text(
      `Received By: ${payment.receivedBy?.name || "N/A"} (${payment.receivedBy?.employeeId || "N/A"
      })`,
    );
    doc.moveDown(2);

    // Footer
    doc.fontSize(10).text("Thank you for your payment!", { align: "center" });
    doc.text("This is a computer-generated receipt.", { align: "center" });

    // Finalize PDF
    doc.end();
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error generating receipt",
      error: error.message,
    });
  }
};

// @desc    Update payment
// @route   PUT /api/payments/:id
// @access  Private (edit_payments permission)
export const updatePayment = async (req, res) => {
  try {
    const { amount, paymentMethod, paymentDate, transactionId, notes } =
      req.body;

    const payment = await prisma.tenantPayment.findUnique({
      where: { id: req.params.id },
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    const updatedPayment = await prisma.tenantPayment.update({
      where: { id: req.params.id },
      data: {
        amount: amount ? parseFloat(amount) : undefined,
        paymentMethod,
        paymentDate: paymentDate
          ? (() => {
            const d = new Date(paymentDate);
            const y = d.getFullYear();
            const m = d.getMonth();
            const day = d.getDate();
            return new Date(Date.UTC(y, m, day)).toISOString();
          })()
          : undefined,
        transactionId,
        notes,
        updatedById: req.user.id,
        updatedAt: new Date().toISOString(),
      },
      include: {
        tenant: {
          select: { name: true, email: true, phone: true },
        },
        room: {
          select: {
            number: true,
            floorName: true,
            property: { select: { name: true } },
          },
        },
        receivedBy: {
          select: { name: true, employeeId: true },
        },
      },
    });

    res.status(200).json({
      success: true,
      message: "Payment updated successfully",
      payment: updatedPayment,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating payment",
      error: error.message,
    });
  }
};

// @desc    Delete payment
// @route   DELETE /api/payments/:id
// @access  Private (delete_payments permission)
export const deletePayment = async (req, res) => {
  try {
    const payment = await prisma.tenantPayment.findUnique({
      where: { id: req.params.id },
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    await prisma.tenantPayment.delete({
      where: { id: req.params.id },
    });

    res.status(200).json({
      success: true,
      message: "Payment deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting payment",
      error: error.message,
    });
  }
};
