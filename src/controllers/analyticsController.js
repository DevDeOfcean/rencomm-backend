import { prisma } from "../config/database.js";
import { getAccessScopeIds } from "../utils/userPermissions.js";
import { calculateTenantRentDue } from "../utils/rentProration.js";

const isSuperAdmin = (user) =>
  user && (user.role === "superadmin" || user.role === "super_admin");

// @desc    Get staff collections
// @route   GET /api/analytics/staff-collections
// @access  Private
export const getStaffCollections = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const accessScopeIds = getAccessScopeIds(req.user);

    const where = {
      isSecurityDeposit: false,
    };

    if (startDate || endDate) {
      where.paymentDate = {};
      if (startDate) where.paymentDate.gte = startDate;
      if (endDate) where.paymentDate.lte = endDate;
    }

    // Role-based validation: Admins only see payments related to their own properties or tenants
    if (!isSuperAdmin(req.user)) {
      const adminProperties = await prisma.property.findMany({
        where: {
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
          ],
        },
        select: { id: true },
      });
      const propertyIds = adminProperties.map((property) => property.id);

      where.OR = [
        { propertyId: { in: propertyIds } },
        { room: { propertyId: { in: propertyIds } } },
        { lease: { propertyId: { in: propertyIds } } },
        {
          tenant: {
            OR: [
              { propertyId: { in: propertyIds } },
              { assignedRoom: { propertyId: { in: propertyIds } } },
              {
                property: {
                  OR: [
                    { createdById: { in: accessScopeIds } },
                    { ownerId: { in: accessScopeIds } },
                  ],
                },
              },
            ],
          },
        },
        { createdById: { in: accessScopeIds } },
      ];
    }

    // Group payments by staff (using receivedById)
    const groupedPayments = await prisma.tenantPayment.groupBy({
      by: ["receivedById"],
      where,
      _sum: {
        amount: true,
      },
      _count: {
        _all: true,
      },
    });

    // Get staff details
    const staffIds = groupedPayments
      .map((p) => p.receivedById)
      .filter((id) => id !== null);

    const staffWhere = {
      id: { in: staffIds },
    };
    if (!isSuperAdmin(req.user)) {
      staffWhere.OR = [
        { createdById: { in: accessScopeIds } },
        { ownerId: { in: accessScopeIds } },
        { id: { in: accessScopeIds } },
      ];
    }

    const staffMembers = await prisma.user.findMany({
      where: staffWhere,
      select: {
        id: true,
        name: true,
        employeeId: true,
      },
    });

    // Map details back to grouped data
    const collections = groupedPayments
      .map((group) => {
        const staff = staffMembers.find((s) => s.id === group.receivedById);
        if (!staff && !isSuperAdmin(req.user)) {
          return null;
        }
        return {
          staffId: group.receivedById || "unknown",
          staffName: staff ? staff.name : "System/Unknown",
          employeeId: staff ? staff.employeeId : "N/A",
          totalAmount: group._sum.amount || 0,
          paymentCount: group._count._all,
        };
      })
      .filter((item) => item !== null && item.totalAmount > 0)
      .sort((a, b) => b.totalAmount - a.totalAmount);

    const totalCollected = collections.reduce(
      (sum, item) => sum + item.totalAmount,
      0,
    );

    res.status(200).json({
      success: true,
      totalCollected,
      collections,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching staff collections",
      error: error.message,
    });
  }
};

// @desc    Get tenant summary (total received, total pending)
// @route   GET /api/analytics/tenant-summary
// @access  Private
export const getTenantSummary = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const accessScopeIds = getAccessScopeIds(req.user);

    const tenantWhere = {
      isDeleted: false,
      status: "active",
    };

    // Role-based validation: Admins only see tenants belonging to their properties
    if (!isSuperAdmin(req.user)) {
      tenantWhere.OR = [
        {
          property: {
            OR: [
              { createdById: { in: accessScopeIds } },
              { ownerId: { in: accessScopeIds } },
            ],
          },
        },
        {
          assignedRoom: {
            property: {
              OR: [
                { createdById: { in: accessScopeIds } },
                { ownerId: { in: accessScopeIds } },
              ],
            },
          },
        },
        {
          AND: [
            { propertyId: null },
            { assignedRoomId: null },
            {
              OR: [
                {
                  leases: {
                    some: {
                      status: "active",
                      property: {
                        OR: [
                          { createdById: { in: accessScopeIds } },
                          { ownerId: { in: accessScopeIds } },
                        ],
                      },
                    },
                  },
                },
                { createdById: { in: accessScopeIds } },
                { ownerId: { in: accessScopeIds } },
              ],
            },
          ],
        },
      ];
    }

    // Get all active tenants for this admin
    const tenants = await prisma.tenant.findMany({
      where: tenantWhere,
      include: {
        leases: {
          select: {
            rentAmount: true,
            startDate: true,
            endDate: true,
            isRecurring: true,
          },
        },
      },
    });

    let totalReceived = 0;
    let totalPending = 0;
    let totalTenants = tenants.length;

    const tenantIds = tenants.map((t) => t.id);

    if (tenantIds.length > 0) {
      const wherePayments = {
        tenantId: { in: tenantIds },
        isSecurityDeposit: false,
      };

      if (startDate || endDate) {
        wherePayments.paymentDate = {};
        if (startDate) wherePayments.paymentDate.gte = startDate;
        if (endDate) wherePayments.paymentDate.lte = endDate;
      }

      // Get all payments for these tenants
      const paymentsByTenant = await prisma.tenantPayment.groupBy({
        by: ["tenantId"],
        where: wherePayments,
        _sum: {
          amount: true,
        },
      });

      const paymentMap = {};
      paymentsByTenant.forEach((p) => {
        paymentMap[p.tenantId] = p._sum.amount || 0;
      });

      for (const tenant of tenants) {
        const paid = paymentMap[tenant.id] || 0;

        const targetDate = endDate ? new Date(endDate) : new Date();
        const expected = calculateTenantRentDue(tenant, targetDate);
        const pending = Math.max(0, expected - paid);

        totalReceived += paid;
        totalPending += pending;
      }
    }

    // Room filters based on property ownership
    const roomWhere = {
      deletedAt: null,
    };
    if (!isSuperAdmin(req.user)) {
      roomWhere.OR = [
        {
          property: {
            OR: [
              { createdById: { in: accessScopeIds } },
              { ownerId: { in: accessScopeIds } },
            ],
          },
        },
        {
          floor: {
            property: {
              OR: [
                { createdById: { in: accessScopeIds } },
                { ownerId: { in: accessScopeIds } },
              ],
            },
          },
        },
      ];
    }

    const totalRooms = await prisma.room.count({
      where: roomWhere,
    });

    const vacantRoomWhere = {
      ...roomWhere,
      tenants: {
        none: {
          status: "active",
          isDeleted: false,
        },
      },
    };

    const totalVacantRooms = await prisma.room.count({
      where: vacantRoomWhere,
    });

    const totalOccupiedRooms = totalRooms > 0 ? Math.max(0, totalRooms - totalVacantRooms) : 0;

    // Count requests that still need follow-up for this admin's properties.
    const repairWhere = {
      status: { notIn: ["Resolved", "Rejected", "Cancelled"] },
      deletedAt: null,
    };
    if (!isSuperAdmin(req.user)) {
      repairWhere.property = {
        OR: [
          { createdById: { in: accessScopeIds } },
          { ownerId: { in: accessScopeIds } },
        ],
      };
    }

    const totalPendingRepairs = await prisma.repairRequest.count({
      where: repairWhere,
    });

    res.status(200).json({
      success: true,
      summary: {
        totalTenants,
        totalReceived,
        totalPending,
        totalExpected: totalReceived + totalPending,
        totalVacantRooms,
        totalRooms,
        totalOccupiedRooms,
        totalPendingRepairs,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching tenant summary",
      error: error.message,
    });
  }
};

// @desc    Get payment history for analytics table
// @route   GET /api/analytics/payment-history
// @access  Private
export const getPaymentHistory = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      staff,
      paymentMethod,
      page = 1,
      limit = 20,
    } = req.query;
    const accessScopeIds = getAccessScopeIds(req.user);

    const where = {};

    if (startDate || endDate) {
      where.paymentDate = {};
      if (startDate) where.paymentDate.gte = startDate;
      if (endDate) where.paymentDate.lte = endDate;
    }

    if (staff) where.receivedById = staff;
    if (paymentMethod) {
      where.paymentMethod = paymentMethod;
    } else {
      where.isSecurityDeposit = false;
    }

    // Role-based validation
    if (!isSuperAdmin(req.user)) {
      const adminProperties = await prisma.property.findMany({
        where: {
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
          ],
        },
        select: { id: true },
      });
      const propertyIds = adminProperties.map((property) => property.id);

      where.OR = [
        { propertyId: { in: propertyIds } },
        { room: { propertyId: { in: propertyIds } } },
        { lease: { propertyId: { in: propertyIds } } },
        {
          tenant: {
            OR: [
              { propertyId: { in: propertyIds } },
              { assignedRoom: { propertyId: { in: propertyIds } } },
              {
                property: {
                  OR: [
                    { createdById: { in: accessScopeIds } },
                    { ownerId: { in: accessScopeIds } },
                  ],
                },
              },
            ],
          },
        },
        { createdById: { in: accessScopeIds } },
      ];
    }

    const payments = await prisma.tenantPayment.findMany({
      where,
      include: {
        tenant: { select: { name: true } },
        room: { select: { number: true } },
        receivedBy: { select: { name: true, employeeId: true } },
      },
      take: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit),
      orderBy: { paymentDate: "desc" },
    });

    const count = await prisma.tenantPayment.count({ where });

    // Format for the table
    const formattedPayments = payments.map((payment) => ({
      id: payment.id,
      name: payment.tenant?.name || "N/A",
      room: payment.room?.number || "N/A",
      date: payment.paymentDate,
      amount: payment.amount,
      method: payment.paymentMethod,
      by: payment.receivedBy
        ? payment.receivedBy.name.charAt(0).toUpperCase()
        : "S",
      byFull: payment.receivedBy ? payment.receivedBy.name : "System",
      transactionId: payment.transactionId || "N/A",
      receiptNumber: payment.receiptNumber || "N/A",
    }));

    res.status(200).json({
      success: true,
      count: formattedPayments.length,
      total: count,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      payments: formattedPayments,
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

// @desc    Get property analytics (revenue, occupancy)
// @route   GET /api/analytics/property-analytics
// @access  Private
export const getPropertyAnalytics = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const accessScopeIds = getAccessScopeIds(req.user);

    let paymentWhere = undefined;
    if (startDate || endDate) {
      paymentWhere = { paymentDate: {} };
      if (startDate) paymentWhere.paymentDate.gte = startDate;
      if (endDate) paymentWhere.paymentDate.lte = endDate;
    }

    const propWhere = {
      deletedAt: null,
    };

    // Role-based validation: Admins only see their own properties
    if (!isSuperAdmin(req.user)) {
      propWhere.OR = [
        { createdById: { in: accessScopeIds } },
        { ownerId: { in: accessScopeIds } },
      ];
    }

    const properties = await prisma.property.findMany({
      where: propWhere,
      select: {
        id: true,
        name: true,
        rooms: {
          select: {
            tenantPayments: {
              ...(paymentWhere ? { where: paymentWhere } : {}),
              select: { amount: true, isSecurityDeposit: true },
            },
            tenants: {
              where: { deletedAt: null, status: "active" },
              select: { id: true },
            },
          },
        },
        floors: {
          select: {
            rooms: {
              select: {
                tenantPayments: {
                  ...(paymentWhere ? { where: paymentWhere } : {}),
                  select: { amount: true, isSecurityDeposit: true },
                },
                tenants: {
                  where: { deletedAt: null, status: "active" },
                  select: { id: true },
                },
              },
            },
          },
        },
      },
    });

    const analytics = await Promise.all(
      properties.map(async (property) => {
        let totalRevenue = 0;
        let totalUnits = 0;
        let occupiedUnits = 0;

        const processRooms = (rooms) => {
          rooms.forEach((room) => {
            totalUnits++;
            if (room.tenants && room.tenants.length > 0) occupiedUnits++;

            const roomRevenue = (room.tenantPayments || [])
              .filter((p) => !p.isSecurityDeposit)
              .reduce((sum, p) => sum + p.amount, 0);
            totalRevenue += roomRevenue;
          });
        };

        if (property.rooms) {
          processRooms(property.rooms);
        }

        if (property.floors) {
          property.floors.forEach((floor) => {
            if (floor.rooms) processRooms(floor.rooms);
          });
        }

        return {
          id: property.id,
          name: property.name,
          revenue: totalRevenue,
          occupancyRate:
            totalUnits > 0 ? (occupiedUnits / totalUnits) * 100 : 0,
          totalUnits,
          occupiedUnits,
        };
      }),
    );

    res.status(200).json({
      success: true,
      analytics,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching property analytics",
      error: error.message,
    });
  }
};
