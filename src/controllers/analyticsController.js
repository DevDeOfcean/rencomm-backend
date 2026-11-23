import { prisma } from "../config/database.js";

// @desc    Get staff collections
// @route   GET /api/analytics/staff-collections
// @access  Private
export const getStaffCollections = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const where = {
      isSecurityDeposit: false,
    };

    if (startDate || endDate) {
      where.paymentDate = {};
      if (startDate) where.paymentDate.gte = startDate;
      if (endDate) where.paymentDate.lte = endDate;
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
    const staffMembers = await prisma.user.findMany({
      where: {
        id: { in: staffIds },
      },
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
        return {
          staffId: group.receivedById || "unknown",
          staffName: staff ? staff.name : "System/Unknown",
          employeeId: staff ? staff.employeeId : "N/A",
          totalAmount: group._sum.amount || 0,
          paymentCount: group._count._all,
        };
      })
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

    // Get all active tenants
    const tenants = await prisma.tenant.findMany({
      where: {
        isDeleted: false,
        status: "active",
      },
    });

    let totalReceived = 0;
    let totalPending = 0;
    let totalTenants = tenants.length;

    const wherePayments = {
      tenantId: { in: tenants.map((t) => t.id) },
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

      // Calculate expected amount using 30-day period logic
      const startYear = new Date(tenant.contractStartDate).getUTCFullYear();
      const startMonth = new Date(tenant.contractStartDate).getUTCMonth();
      const startDay = new Date(tenant.contractStartDate).getUTCDate();
      const startDateUTC = Date.UTC(startYear, startMonth, startDay);

      const targetDate = endDate ? new Date(endDate) : new Date();
      const todayUTC = Date.UTC(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth(),
        targetDate.getUTCDate(),
      );

      const diffTime = Math.max(0, todayUTC - startDateUTC);
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      const periods = Math.floor(diffDays / 30) + 1;

      const expected = tenant.rentAmount * periods;
      const pending = Math.max(0, expected - paid);

      totalReceived += paid;
      totalPending += pending;
    }

    // Get total rooms
    const totalRooms = await prisma.room.count({
      where: {
        deletedAt: null,
      },
    });

    // Get total vacant rooms
    const totalVacantRooms = await prisma.room.count({
      where: {
        deletedAt: null,
        tenants: {
          none: {
            status: "active",
            isDeleted: false,
          },
        },
      },
    });

    const totalOccupiedRooms = totalRooms - totalVacantRooms;

    // Get total pending repairs
    const totalPendingRepairs = await prisma.repairRequest.count({
      where: {
        status: "Pending",
        deletedAt: null,
      },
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
      name: payment.tenant.name,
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

// @desc    Get outstanding payments breakdown
// @route   GET /api/analytics/outstanding-breakdown

// @desc    Get property analytics (revenue, occupancy)
// @route   GET /api/analytics/property-analytics
// @access  Private
export const getPropertyAnalytics = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    let paymentWhere = undefined;
    if (startDate || endDate) {
      paymentWhere = { paymentDate: {} };
      if (startDate) paymentWhere.paymentDate.gte = startDate;
      if (endDate) paymentWhere.paymentDate.lte = endDate;
    }

    const properties = await prisma.property.findMany({
      include: {
        rooms: {
          include: {
            tenantPayments: paymentWhere ? { where: paymentWhere } : true,
            tenants: { where: { deletedAt: null, status: "active" } },
          },
        },
        floors: {
          include: {
            rooms: {
              include: {
                tenantPayments: paymentWhere ? { where: paymentWhere } : true,
                tenants: { where: { deletedAt: null, status: "active" } },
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

            const roomRevenue = room.tenantPayments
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
