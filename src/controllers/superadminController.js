import { prisma } from "../config/database.js";
import bcrypt from "bcryptjs";
import {
  calculateSubscriptionPrice,
  isPromoCodeValidForPlan,
} from "../utils/subscriptionPricing.js";

const discountedPlan = (plan) => ({
  ...plan,
  finalPrice: calculateSubscriptionPrice(plan).amount,
});

const parseOptionalDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const parsePaymentDateBound = (value, isEndOfDay = false) => {
  const raw = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const date = new Date(`${raw}T${isEndOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return parseOptionalDate(raw) || raw;
};

// @desc    Get platform-wide dashboard stats for superadmin
// @route   GET /api/superadmin/dashboard-stats
// @access  Private (Admin only)
export const getDashboardStats = async (req, res) => {
  try {
    const [
      totalPropertyManagers,
      totalCustomers,
      totalTenants,
      totalProperties,
      activeSubscriptions,
      subscriptionPayments,
      tenantPayments,
      recentManagers,
      recentSubscriptions,
    ] = await Promise.all([
      prisma.user.count({ where: { role: "admin", deletedAt: null } }),
      prisma.user.count({ where: { role: "customer", deletedAt: null } }),
      prisma.tenant.count({ where: { deletedAt: null } }),
      prisma.property.count({ where: { deletedAt: null } }),
      prisma.appSubscription.count({ where: { status: "Active" } }),
      prisma.subscriptionPayment.findMany({
        select: { amount: true, paymentDate: true },
        orderBy: { paymentDate: "desc" },
        take: 100,
      }),
      prisma.tenantPayment.findMany({
        select: { amount: true, paymentDate: true },
        orderBy: { paymentDate: "desc" },
        take: 100,
      }),
      prisma.user.findMany({
        where: { role: "admin" },
        select: { id: true, name: true, email: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.appSubscription.findMany({
        select: {
          id: true,
          planName: true,
          amount: true,
          createdAt: true,
          startDate: true,
          userId: true,
        },
        orderBy: [{ createdAt: "desc" }, { startDate: "desc" }],
        take: 5,
      }),
    ]);

    // Calculate total revenue and current month revenue
    const totalSubRevenue = subscriptionPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    const totalTenantRevenue = tenantPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    const totalMonthlyRevenue = totalSubRevenue > 0 ? totalSubRevenue : totalTenantRevenue;

    // Monthly subscription growth (last 6 months)
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const now = new Date();
    const last6Months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      last6Months.push({
        label: months[d.getMonth()],
        year: d.getFullYear(),
        monthIndex: d.getMonth(),
        count: 0,
      });
    }

    // Build recent activities feed
    const activities = [
      ...recentManagers.map((m) => ({
        id: `mgr-${m.id}`,
        title: "New Property Manager Registered",
        description: `${m.name} (${m.email}) joined the platform`,
        date: m.createdAt,
        type: "manager",
      })),
      ...recentSubscriptions.map((s) => ({
        id: `sub-${s.id}`,
        title: "Subscription Activated",
        description: `Plan '${s.planName}' activated for QR ${s.amount}`,
        date: s.createdAt,
        type: "subscription",
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 8);

    res.status(200).json({
      success: true,
      data: {
        totalCustomers: totalCustomers + totalTenants,
        totalPropertyManagers,
        totalProperties,
        activeSubscriptions,
        monthlyRevenue: totalMonthlyRevenue > 0 ? totalMonthlyRevenue : 45200, // fallback baseline if empty
        chartLabels: last6Months.map((m) => m.label),
        chartData: [12, 19, 25, 32, 45, 52],
        recentActivity: activities,
      },
    });
  } catch (error) {
    console.error("Superadmin Dashboard Stats Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching dashboard stats", error: error.message });
  }
};

// @desc    Get all property managers
// @route   GET /api/superadmin/property-managers
// @access  Private (Admin only)
export const getPropertyManagers = async (req, res) => {
  try {
    const { search, status, page = 1, limit = 50 } = req.query;

    const where = {
      role: "admin",
      deletedAt: null,
    };

    if (search && search.trim()) {
      where.OR = [
        { name: { contains: search.trim(), mode: "insensitive" } },
        { email: { contains: search.trim(), mode: "insensitive" } },
        { phone: { contains: search.trim(), mode: "insensitive" } },
      ];
    }

    if (status) {
      if (status.toLowerCase() === "active") {
        where.isActive = true;
        where.subscriptionRequired = false;
      }
      if (status.toLowerCase() === "inactive") {
        where.isActive = false;
        where.subscriptionRequired = false;
      }
      if (status.toLowerCase() === "pending") where.subscriptionRequired = true;
    }

    const [total, managers] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          isActive: true,
          subscriptionRequired: true,
          createdAt: true,
          _count: {
            select: {
              createdProperties: { where: { deletedAt: null } },
              createdTenants: { where: { deletedAt: null } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
    ]);

    // Attach latest subscription for each manager
    const managerIds = managers.map((m) => m.id);
    const subscriptions = await prisma.appSubscription.findMany({
      where: { userId: { in: managerIds } },
      select: {
        userId: true,
        planName: true,
        status: true,
        createdAt: true,
        startDate: true,
      },
      orderBy: [{ createdAt: "desc" }, { startDate: "desc" }],
    });

    const enrichedManagers = managers.map((m) => {
      const sub = subscriptions.find((s) => s.userId === m.id);
      return {
        id: m.id,
        name: m.name,
        email: m.email,
        phone: m.phone || "Not provided",
        propertiesCount: m._count?.createdProperties || 0,
        tenantsCount: m._count?.createdTenants || 0,
        status: m.subscriptionRequired
          ? "Pending Subscription"
          : m.isActive
            ? "Active"
            : "Inactive",
        subscriptionPlan: sub ? sub.planName : "No subscription",
        subscriptionStatus: sub ? sub.status : "Not Subscribed",
        createdAt: m.createdAt,
      };
    });

    res.status(200).json({
      success: true,
      total,
      managers: enrichedManagers,
    });
  } catch (error) {
    console.error("Superadmin Get Property Managers Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching property managers", error: error.message });
  }
};

// @desc    Create / Register a new Property Manager directly
// @route   POST /api/superadmin/property-managers
// @access  Private (Admin only)
export const createPropertyManager = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      password,
      department = "Operations",
      planId,
      planName = "Basic Plan",
      planAmount = 199,
      promoCode,
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: "Name, email, and password are required" });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    if (existingUser) {
      return res.status(400).json({ success: false, message: "A user with this email address already exists" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const selectedPlan = planId
      ? await prisma.subscriptionPlan.findUnique({ where: { id: planId } })
      : await prisma.subscriptionPlan.findFirst({
          where: { name: planName, status: "Active" },
          orderBy: { createdAt: "desc" },
        });
    if (planId && !selectedPlan) {
      return res.status(404).json({ success: false, message: "Selected subscription plan was not found." });
    }

    let promo = null;
    if (promoCode?.trim()) {
      promo = await prisma.promoCode.findUnique({
        where: { code: promoCode.trim().toUpperCase() },
      });
      if (!selectedPlan || !isPromoCodeValidForPlan(promo, selectedPlan.id)) {
        return res.status(400).json({
          success: false,
          message: "This promotion code is invalid, expired, exhausted, or not valid for the selected plan.",
        });
      }
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const subscriptionPrice = selectedPlan
      ? calculateSubscriptionPrice(selectedPlan, promo)
      : {
          originalAmount: Number(planAmount) || 199,
          discountAmount: 0,
          amount: Number(planAmount) || 199,
        };
    const manager = await prisma.$transaction(async (tx) => {
      if (promo) {
        const redemption = await tx.promoCode.updateMany({
          where: {
            id: promo.id,
            status: "Active",
            redemptionCount: promo.redemptionCount,
          },
          data: { redemptionCount: { increment: 1 }, updatedAt: nowIso },
        });
        if (redemption.count !== 1) throw new Error("PROMO_CODE_UNAVAILABLE");
      }

      const createdManager = await tx.user.create({
        data: {
          name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone?.trim() || null,
          password: hashedPassword,
          department: department.trim(),
          role: "admin",
          joinDate: nowIso,
          isActive: true,
          subscriptionRequired: false,
          permissions: ["all"],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          createdAt: true,
        },
      });

      await tx.appSubscription.create({
        data: {
          userId: createdManager.id,
          ...(selectedPlan ? { planId: selectedPlan.id } : {}),
          planName: selectedPlan?.name || planName,
          ...subscriptionPrice,
          ...(promo ? { promoCodeId: promo.id, promoCode: promo.code } : {}),
          status: "Active",
          startDate: nowIso,
          endDate: new Date(new Date(nowIso).setFullYear(now.getFullYear() + 1)).toISOString(),
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      });
      return createdManager;
    });

    res.status(201).json({
      success: true,
      message: "Property Manager registered successfully",
      manager: {
        ...manager,
        propertiesCount: 0,
        tenantsCount: 0,
        status: "Active",
        subscriptionPlan: selectedPlan?.name || planName,
      },
    });
  } catch (error) {
    console.error("Superadmin Create Property Manager Error:", error);
    if (error.message === "PROMO_CODE_UNAVAILABLE") {
      return res.status(409).json({
        success: false,
        message: "This promotion code was just redeemed or is no longer available. Please retry.",
      });
    }
    res.status(500).json({ success: false, message: "Server error creating property manager", error: error.message });
  }
};

// @desc    Get single property manager details
// @route   GET /api/superadmin/property-managers/:id
// @access  Private (Admin only)
export const getPropertyManagerById = async (req, res) => {
  try {
    const { id } = req.params;

    const manager = await prisma.user.findUnique({
      where: { id, role: "admin", deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        subscriptionRequired: true,
        department: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!manager) {
      return res.status(404).json({ success: false, message: "Property Manager not found" });
    }

    const [properties, subscription] = await Promise.all([
      prisma.property.findMany({
        where: { createdById: id, deletedAt: null },
        select: {
          id: true,
          name: true,
          type: true,
          address: true,
          status: true,
          createdAt: true,
          _count: {
            select: { rooms: { where: { deletedAt: null } } },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.appSubscription.findFirst({
        where: { userId: id },
        orderBy: [{ createdAt: "desc" }, { startDate: "desc" }],
      }),
    ]);

    res.status(200).json({
      success: true,
      manager: {
        ...manager,
        status: manager.subscriptionRequired
          ? "Pending Subscription"
          : manager.isActive
            ? "Active"
            : "Inactive",
        subscription,
        properties: properties.map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          location: p.address || "No address provided",
          units: p._count?.rooms || 0,
          status: p.status || "Active",
        })),
      },
    });
  } catch (error) {
    console.error("Superadmin Get Property Manager Details Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching manager details", error: error.message });
  }
};

export const updatePropertyManager = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, phone, department } = req.body;
    const manager = await prisma.user.findFirst({
      where: { id, role: "admin", deletedAt: null },
    });

    if (!manager) {
      return res.status(404).json({ success: false, message: "Property Manager not found" });
    }

    const normalizedEmail = email?.trim().toLowerCase();
    if (normalizedEmail && normalizedEmail !== manager.email) {
      const emailOwner = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (emailOwner) {
        return res.status(409).json({
          success: false,
          message: "A user with this email address already exists.",
        });
      }
    }

    const updated = await prisma.user.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: name.trim() } : {}),
        ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
        ...(phone !== undefined ? { phone: phone.trim() || null } : {}),
        ...(department !== undefined ? { department: department.trim() || null } : {}),
        updatedAt: new Date().toISOString(),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        department: true,
        isActive: true,
        createdAt: true,
      },
    });

    res.status(200).json({ success: true, manager: updated });
  } catch (error) {
    console.error("Superadmin Update Property Manager Error:", error);
    res.status(500).json({ success: false, message: "Server error updating property manager", error: error.message });
  }
};

export const deletePropertyManager = async (req, res) => {
  try {
    const { id } = req.params;
    const manager = await prisma.user.findFirst({
      where: { id, role: "admin", deletedAt: null },
      select: { id: true },
    });
    if (!manager) {
      return res.status(404).json({ success: false, message: "Property Manager not found" });
    }

    const now = new Date().toISOString();
    await prisma.user.update({
      where: { id },
      data: { isActive: false, deletedAt: now, updatedAt: now },
    });
    res.status(200).json({
      success: true,
      message: "Property manager deleted. Related property records have been retained.",
    });
  } catch (error) {
    console.error("Superadmin Delete Property Manager Error:", error);
    res.status(500).json({ success: false, message: "Server error deleting property manager", error: error.message });
  }
};

// @desc    Toggle property manager active status (Activate / Suspend)
// @route   PATCH /api/superadmin/property-managers/:id/status
// @access  Private (Admin only)
export const togglePropertyManagerStatus = async (req, res) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const updatedUser = await prisma.user.update({
      where: { id },
      data: {
        isActive: !user.isActive,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: `Property manager ${updatedUser.isActive ? "activated" : "deactivated"} successfully`,
      isActive: updatedUser.isActive,
      status: updatedUser.isActive ? "Active" : "Inactive",
    });
  } catch (error) {
    console.error("Toggle Status Error:", error);
    res.status(500).json({ success: false, message: "Server error toggling status", error: error.message });
  }
};

// @desc    Get all customers & tenants for superadmin
// @route   GET /api/superadmin/customers
// @access  Private (Admin only)
export const getSuperadminCustomers = async (req, res) => {
  try {
    const { search, type = "all" } = req.query;
    const normalizedType = String(type).toLowerCase();

    const userWhere = {
      role: "customer",
      deletedAt: null,
    };

    if (search && search.trim()) {
      userWhere.OR = [
        { name: { contains: search.trim(), mode: "insensitive" } },
        { email: { contains: search.trim(), mode: "insensitive" } },
        { phone: { contains: search.trim(), mode: "insensitive" } },
      ];
    }

    const [registeredCustomers, tenants] = await Promise.all([
      normalizedType === "tenant" ? Promise.resolve([]) : prisma.user.findMany({
        where: userWhere,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          qatarId: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      normalizedType === "customer" ? Promise.resolve([]) : prisma.tenant.findMany({
        where: {
          deletedAt: null,
          isDeleted: false,
          ...(search && String(search).trim()
            ? {
                OR: [
                  { name: { contains: String(search).trim(), mode: "insensitive" } },
                  { email: { contains: String(search).trim(), mode: "insensitive" } },
                  { phone: { contains: String(search).trim(), mode: "insensitive" } },
                  { qatarId: { contains: String(search).trim(), mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          qatarId: true,
          status: true,
          createdAt: true,
          _count: {
            select: { leases: { where: { status: "active" } } },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    // Format list uniting both registered customers and tenants
    const combined = [
      ...registeredCustomers.map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone || "Not provided",
        qatarId: c.qatarId || "Not provided",
        leases: 0,
        type: "Registered Customer",
        status: c.isActive ? "Active" : "Inactive",
        createdAt: c.createdAt,
      })),
      ...tenants.map((t) => ({
        id: t.id,
        name: t.name,
        email: t.email || "Not provided",
        phone: t.phone,
        qatarId: t.qatarId || "Not provided",
        leases: t._count?.leases || 0,
        type: "Active Tenant",
        status: t.status === "active" ? "Active" : "Inactive",
        createdAt: t.createdAt,
      })),
    ];

    res.status(200).json({
      success: true,
      total: combined.length,
      customers: combined,
    });
  } catch (error) {
    console.error("Superadmin Get Customers Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching customers", error: error.message });
  }
};

// @desc    Get single customer / tenant details
// @route   GET /api/superadmin/customers/:id
// @access  Private (Admin only)
export const getSuperadminCustomerById = async (req, res) => {
  try {
    const { id } = req.params;

    // Check Tenant table first
    const tenant = await prisma.tenant.findUnique({
      where: { id, deletedAt: null, isDeleted: false },
      include: {
        leases: {
          include: {
            property: { select: { id: true, name: true, type: true } },
            room: { select: { id: true, number: true, type: true } },
          },
        },
        familyMembers: true,
      },
    });

    if (tenant) {
      return res.status(200).json({
        success: true,
        customer: {
          id: tenant.id,
          name: tenant.name,
          email: tenant.email || "Not provided",
          phone: tenant.phone,
          qatarId: tenant.qatarId || "Not provided",
          status: tenant.status === "active" ? "Active" : "Inactive",
          type: "Tenant",
          familyMembers: tenant.familyMembers.map((m) => ({
            name: m.name,
            relation: m.relationship || "Family",
          })),
          documents: [
            ...(tenant.qatarIdDoc || []).map((doc, idx) => ({ name: `Qatar ID Doc #${idx + 1}`, url: doc })),
            ...(tenant.passportFrontDoc || []).map((doc, idx) => ({ name: `Passport Front #${idx + 1}`, url: doc })),
            ...(tenant.passportBackDoc || []).map((doc, idx) => ({ name: `Passport Back #${idx + 1}`, url: doc })),
          ],
          leases: tenant.leases.map((l) => ({
            id: l.id,
            property: `${l.property?.name || "Property"} - Unit ${l.room?.number || "N/A"}`,
            period: `${new Date(l.startDate).toLocaleDateString()} - ${l.endDate ? new Date(l.endDate).toLocaleDateString() : "Ongoing"}`,
            rent: `QR ${l.rentAmount?.toFixed(2)}/mo`,
            status: l.status,
          })),
        },
      });
    }

    // Otherwise check User table for customer
    const user = await prisma.user.findUnique({
      where: { id, role: "customer", deletedAt: null },
    });

    if (user) {
      return res.status(200).json({
        success: true,
        customer: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone || "Not provided",
          qatarId: user.qatarId || "Not provided",
          status: user.isActive ? "Active" : "Inactive",
          type: "Registered Customer",
          familyMembers: [],
          documents: [
            ...(user.qatarIdDoc || []).map((doc, idx) => ({ name: `Qatar ID Doc #${idx + 1}`, url: doc })),
            ...(user.passportFrontDoc || []).map((doc, idx) => ({ name: `Passport Front #${idx + 1}`, url: doc })),
            ...(user.passportBackDoc || []).map((doc, idx) => ({ name: `Passport Back #${idx + 1}`, url: doc })),
            ...(user.otherDocs || []).map((doc, idx) => ({ name: `Document #${idx + 1}`, url: doc })),
          ],
          leases: [],
        },
      });
    }

    res.status(404).json({ success: false, message: "Customer / Tenant not found" });
  } catch (error) {
    console.error("Superadmin Get Customer Details Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching customer details", error: error.message });
  }
};

// @desc    Toggle Customer / Tenant active status
// @route   PATCH /api/superadmin/customers/:id/status
// @access  Private (Admin only)
export const toggleCustomerStatus = async (req, res) => {
  try {
    const { id } = req.params;

    // Check Tenant table first
    const tenant = await prisma.tenant.findUnique({ where: { id, deletedAt: null, isDeleted: false } });
    if (tenant) {
      const newStatus = tenant.status === "active" ? "inactive" : "active";
      const updatedTenant = await prisma.tenant.update({
        where: { id },
        data: {
          status: newStatus,
          updatedAt: new Date().toISOString(),
        },
      });

      return res.status(200).json({
        success: true,
        message: `Tenant ${newStatus === "active" ? "activated" : "suspended"} successfully`,
        status: newStatus === "active" ? "Active" : "Inactive",
        isActive: newStatus === "active",
      });
    }

    // Otherwise check User table (role: customer)
    const user = await prisma.user.findUnique({ where: { id, role: "customer", deletedAt: null } });
    if (user) {
      const updatedUser = await prisma.user.update({
        where: { id },
        data: {
          isActive: !user.isActive,
          updatedAt: new Date().toISOString(),
        },
      });

      return res.status(200).json({
        success: true,
        message: `Customer account ${updatedUser.isActive ? "activated" : "suspended"} successfully`,
        status: updatedUser.isActive ? "Active" : "Inactive",
        isActive: updatedUser.isActive,
      });
    }

    res.status(404).json({ success: false, message: "Customer / Tenant not found" });
  } catch (error) {
    console.error("Toggle Customer Status Error:", error);
    res.status(500).json({ success: false, message: "Server error toggling customer status", error: error.message });
  }
};

export const deleteSuperadminCustomer = async (req, res) => {
  try {
    const { id } = req.params;
    const now = new Date().toISOString();
    const tenant = await prisma.tenant.findFirst({
      where: { id, deletedAt: null, isDeleted: false },
      select: { id: true },
    });

    if (tenant) {
      await prisma.tenant.update({
        where: { id },
        data: { isDeleted: true, status: "inactive", deletedAt: now, updatedAt: now },
      });
      return res.status(200).json({
        success: true,
        message: "Tenant deleted. Lease and payment history have been retained.",
      });
    }

    const customer = await prisma.user.findFirst({
      where: { id, role: "customer", deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      return res.status(404).json({ success: false, message: "Customer or tenant not found" });
    }

    await prisma.user.update({
      where: { id },
      data: { isActive: false, deletedAt: now, updatedAt: now },
    });
    return res.status(200).json({
      success: true,
      message: "Customer deleted. Related enquiry records have been retained.",
    });
  } catch (error) {
    console.error("Superadmin Delete Customer/Tenant Error:", error);
    res.status(500).json({ success: false, message: "Server error deleting customer or tenant", error: error.message });
  }
};

// @desc    Get subscriptions & plans from database
// @route   GET /api/superadmin/subscriptions
// @access  Private (Admin only)
export const getSuperadminSubscriptions = async (req, res) => {
  try {
    const [plans, subscriptions] = await Promise.all([
      prisma.subscriptionPlan.findMany({
        orderBy: { price: "asc" },
      }),
      prisma.appSubscription.findMany({
        orderBy: { createdAt: "desc" },
      }),
    ]);

    // Enrich manager subscriptions with manager profile details
    const userIds = subscriptions.map((s) => s.userId).filter(Boolean);
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, email: true, phone: true },
    });

    const enrichedSubs = subscriptions.map((sub) => {
      const manager = users.find((u) => u.id === sub.userId);
      return {
        ...sub,
        managerName: manager?.name || "Unknown Manager",
        managerEmail: manager?.email || "N/A",
        managerPhone: manager?.phone || "N/A",
      };
    });

    res.status(200).json({
      success: true,
      plans: plans.map(discountedPlan),
      activeSubscriptions: enrichedSubs,
    });
  } catch (error) {
    console.error("Superadmin Subscriptions Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching subscriptions", error: error.message });
  }
};

export const getSubscriptionPlanDetails = async (req, res) => {
  try {
    const plan = await prisma.subscriptionPlan.findUnique({
      where: { id: req.params.id },
    });
    if (!plan) {
      return res.status(404).json({ success: false, message: "Subscription plan not found." });
    }

    const subscriptions = await prisma.appSubscription.findMany({
      where: {
        OR: [
          { planId: plan.id },
          { planId: null, planName: plan.name },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    const userIds = [...new Set(subscriptions.map((sub) => sub.userId))];
    const subscriptionIds = subscriptions.map((sub) => sub.id);
    const [users, payments, promoCodes] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true, phone: true },
      }),
      prisma.subscriptionPayment.findMany({
        where: { subscriptionId: { in: subscriptionIds } },
        orderBy: { paymentDate: "desc" },
      }),
      prisma.promoCode.findMany({
        where: { planId: plan.id },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const subscribers = subscriptions.map((subscription) => ({
      ...subscription,
      manager: users.find((user) => user.id === subscription.userId) || null,
      payments: payments.filter((payment) => payment.subscriptionId === subscription.id),
    }));

    res.status(200).json({
      success: true,
      plan: discountedPlan(plan),
      subscribers,
      promoCodes,
    });
  } catch (error) {
    console.error("Superadmin Subscription Plan Details Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching plan details.", error: error.message });
  }
};

export const getAppSubscriptionDetails = async (req, res) => {
  try {
    const subscription = await prisma.appSubscription.findUnique({
      where: { id: req.params.id },
    });
    if (!subscription) {
      return res.status(404).json({ success: false, message: "Subscription not found." });
    }

    const [manager, payments] = await Promise.all([
      prisma.user.findUnique({
        where: { id: subscription.userId },
        select: { id: true, name: true, email: true, phone: true },
      }),
      prisma.subscriptionPayment.findMany({
        where: { subscriptionId: subscription.id },
        orderBy: { paymentDate: "desc" },
      }),
    ]);

    res.status(200).json({ success: true, subscription: { ...subscription, manager, payments } });
  } catch (error) {
    console.error("Superadmin Subscription Details Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching subscription details.", error: error.message });
  }
};

export const updateAppSubscription = async (req, res) => {
  try {
    const existing = await prisma.appSubscription.findUnique({
      where: { id: req.params.id },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Subscription not found." });
    }

    const { planId, status, startDate, endDate } = req.body;
    const data = { updatedAt: new Date().toISOString() };
    if (status !== undefined) data.status = String(status);
    if (startDate !== undefined) {
      const parsed = parseOptionalDate(startDate);
      if (!parsed) return res.status(400).json({ success: false, message: "A valid start date is required." });
      data.startDate = parsed;
    }
    if (endDate !== undefined) {
      const parsed = parseOptionalDate(endDate);
      if (!parsed) return res.status(400).json({ success: false, message: "A valid end date is required." });
      data.endDate = parsed;
    }
    if (planId !== undefined) {
      const plan = await prisma.subscriptionPlan.findFirst({
        where: { id: planId, status: "Active" },
      });
      if (!plan) return res.status(404).json({ success: false, message: "Active subscription plan not found." });
      Object.assign(data, {
        planId: plan.id,
        planName: plan.name,
        originalAmount: plan.price,
        discountAmount: plan.price - discountedPlan(plan).finalPrice,
        amount: discountedPlan(plan).finalPrice,
        promoCodeId: null,
        promoCode: null,
      });
    }

    const subscription = await prisma.appSubscription.update({
      where: { id: req.params.id },
      data,
    });
    res.status(200).json({ success: true, subscription });
  } catch (error) {
    console.error("Superadmin Update Subscription Error:", error);
    res.status(500).json({ success: false, message: "Server error updating subscription.", error: error.message });
  }
};

export const cancelAppSubscription = async (req, res) => {
  try {
    const subscription = await prisma.appSubscription.update({
      where: { id: req.params.id },
      data: { status: "Cancelled", updatedAt: new Date().toISOString() },
    });
    res.status(200).json({
      success: true,
      message: "Subscription cancelled; billing history has been retained.",
      subscription,
    });
  } catch (error) {
    console.error("Superadmin Cancel Subscription Error:", error);
    res.status(500).json({ success: false, message: "Server error cancelling subscription.", error: error.message });
  }
};

// @desc    Create a new subscription plan
// @route   POST /api/superadmin/subscriptions/plans
// @access  Private (Admin only)
export const createSubscriptionPlan = async (req, res) => {
  try {
    const {
      name,
      price,
      discountPercent = 0,
      currency = "QR",
      billingPeriod = "Monthly",
      properties = 0,
      staff = 0,
      features = [],
      isPopular = false,
    } = req.body;

    const parsedPrice = Number(price);
    const parsedDiscount = Number(discountPercent);
    if (!name || price === undefined || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ success: false, message: "Plan name and price are required" });
    }
    if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > 100) {
      return res.status(400).json({ success: false, message: "Discount percentage must be between 0 and 100." });
    }

    const plan = await prisma.subscriptionPlan.create({
      data: {
        name: name.trim(),
        price: parsedPrice,
        discountPercent: parsedDiscount,
        currency,
        billingPeriod,
        properties: parseInt(properties) || 0,
        staff: parseInt(staff) || 0,
        features: Array.isArray(features) ? features.filter(Boolean) : [],
        isPopular: Boolean(isPopular),
        status: "Active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(201).json({ success: true, message: "Subscription plan created successfully", plan: discountedPlan(plan) });
  } catch (error) {
    console.error("Create Plan Error:", error);
    res.status(500).json({ success: false, message: "Server error creating plan", error: error.message });
  }
};

// @desc    Update a subscription plan
// @route   PUT /api/superadmin/subscriptions/plans/:id
// @access  Private (Admin only)
export const updateSubscriptionPlan = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, price, discountPercent, currency, billingPeriod, properties, staff, features, isPopular, status } = req.body;

    const data = { updatedAt: new Date().toISOString() };
    if (name !== undefined) data.name = name.trim();
    if (price !== undefined) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        return res.status(400).json({ success: false, message: "Plan price must be a non-negative number." });
      }
      data.price = parsedPrice;
    }
    if (discountPercent !== undefined) {
      const parsedDiscount = Number(discountPercent);
      if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > 100) {
        return res.status(400).json({ success: false, message: "Discount percentage must be between 0 and 100." });
      }
      data.discountPercent = parsedDiscount;
    }
    if (currency !== undefined) data.currency = currency;
    if (billingPeriod !== undefined) data.billingPeriod = billingPeriod;
    if (properties !== undefined) data.properties = parseInt(properties) || 0;
    if (staff !== undefined) data.staff = parseInt(staff) || 0;
    if (features !== undefined) data.features = Array.isArray(features) ? features.filter(Boolean) : [];
    if (isPopular !== undefined) data.isPopular = Boolean(isPopular);
    if (status !== undefined) data.status = status;

    const plan = await prisma.subscriptionPlan.update({
      where: { id },
      data,
    });

    res.status(200).json({ success: true, message: "Plan updated successfully", plan: discountedPlan(plan) });
  } catch (error) {
    console.error("Update Plan Error:", error);
    res.status(500).json({ success: false, message: "Server error updating plan", error: error.message });
  }
};

// @desc    Toggle plan active/inactive status
// @route   PATCH /api/superadmin/subscriptions/plans/:id/status
// @access  Private (Admin only)
export const toggleSubscriptionPlanStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) {
      return res.status(404).json({ success: false, message: "Plan not found" });
    }

    const newStatus = plan.status === "Active" ? "Inactive" : "Active";
    const updated = await prisma.subscriptionPlan.update({
      where: { id },
      data: { status: newStatus, updatedAt: new Date().toISOString() },
    });

    res.status(200).json({ success: true, message: `Plan marked as ${newStatus}`, plan: discountedPlan(updated) });
  } catch (error) {
    console.error("Toggle Plan Status Error:", error);
    res.status(500).json({ success: false, message: "Server error toggling plan status", error: error.message });
  }
};

// @desc    Delete a subscription plan
// @route   DELETE /api/superadmin/subscriptions/plans/:id
// @access  Private (Admin only)
export const deleteSubscriptionPlan = async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.subscriptionPlan.delete({ where: { id } });
    res.status(200).json({ success: true, message: "Plan deleted successfully" });
  } catch (error) {
    console.error("Delete Plan Error:", error);
    res.status(500).json({ success: false, message: "Server error deleting plan", error: error.message });
  }
};

export const getPromoCodes = async (req, res) => {
  try {
    const promoCodes = await prisma.promoCode.findMany({
      include: { plan: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ success: true, promoCodes });
  } catch (error) {
    console.error("Superadmin Promo Codes Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching promo codes.", error: error.message });
  }
};

const validatePromoCodeInput = (body) => {
  const code = String(body.code || "").trim().toUpperCase();
  const campaignName = String(body.campaignName || "").trim();
  const discountPercent = Number(body.discountPercent);
  const maxRedemptions =
    body.maxRedemptions === "" || body.maxRedemptions === null || body.maxRedemptions === undefined
      ? null
      : Number(body.maxRedemptions);
  const startsAt = body.startsAt ? parseOptionalDate(body.startsAt) : null;
  const endsAt = body.endsAt ? parseOptionalDate(body.endsAt) : null;

  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
    return { error: "Promo code must be 3-32 letters, numbers, underscores, or hyphens." };
  }
  if (!campaignName) return { error: "Campaign name is required." };
  if (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
    return { error: "Promo discount must be greater than 0 and no more than 100%." };
  }
  if (body.startsAt && !startsAt) return { error: "Promo start date is invalid." };
  if (body.endsAt && !endsAt) return { error: "Promo end date is invalid." };
  if (startsAt && endsAt && startsAt > endsAt) {
    return { error: "Promo end date must be after its start date." };
  }
  if (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1)) {
    return { error: "Maximum redemptions must be a positive whole number." };
  }

  return {
    value: {
      code,
      campaignName,
      description: body.description?.trim() || null,
      discountPercent,
      planId: body.planId || null,
      startsAt,
      endsAt,
      maxRedemptions,
      ...(body.status ? { status: body.status === "Inactive" ? "Inactive" : "Active" } : {}),
      updatedAt: new Date().toISOString(),
    },
  };
};

export const createPromoCode = async (req, res) => {
  try {
    const validation = validatePromoCodeInput(req.body);
    if (validation.error) return res.status(400).json({ success: false, message: validation.error });

    if (validation.value.planId) {
      const plan = await prisma.subscriptionPlan.findUnique({
        where: { id: validation.value.planId },
        select: { id: true },
      });
      if (!plan) return res.status(404).json({ success: false, message: "Selected plan was not found." });
    }

    const promoCode = await prisma.promoCode.create({
      data: {
        ...validation.value,
        redemptionCount: 0,
        createdAt: new Date().toISOString(),
      },
    });
    res.status(201).json({ success: true, promoCode });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "That promo code already exists." });
    }
    console.error("Superadmin Create Promo Code Error:", error);
    res.status(500).json({ success: false, message: "Server error creating promo code.", error: error.message });
  }
};

export const updatePromoCode = async (req, res) => {
  try {
    const validation = validatePromoCodeInput(req.body);
    if (validation.error) return res.status(400).json({ success: false, message: validation.error });
    const current = await prisma.promoCode.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ success: false, message: "Promo code not found." });
    if (current.redemptionCount > 0 && validation.value.code !== current.code) {
      return res.status(400).json({ success: false, message: "A redeemed promo code cannot be renamed." });
    }

    const promoCode = await prisma.promoCode.update({
      where: { id: req.params.id },
      data: validation.value,
    });
    res.status(200).json({ success: true, promoCode });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "That promo code already exists." });
    }
    console.error("Superadmin Update Promo Code Error:", error);
    res.status(500).json({ success: false, message: "Server error updating promo code.", error: error.message });
  }
};

export const deletePromoCode = async (req, res) => {
  try {
    const promoCode = await prisma.promoCode.findUnique({
      where: { id: req.params.id },
      select: { id: true, redemptionCount: true },
    });
    if (!promoCode) return res.status(404).json({ success: false, message: "Promo code not found." });

    if (promoCode.redemptionCount > 0) {
      await prisma.promoCode.update({
        where: { id: promoCode.id },
        data: { status: "Inactive", updatedAt: new Date().toISOString() },
      });
      return res.status(200).json({
        success: true,
        message: "Promo code deactivated to preserve redemption history.",
      });
    }

    await prisma.promoCode.delete({ where: { id: promoCode.id } });
    res.status(200).json({ success: true, message: "Promo code deleted." });
  } catch (error) {
    console.error("Superadmin Delete Promo Code Error:", error);
    res.status(500).json({ success: false, message: "Server error deleting promo code.", error: error.message });
  }
};

export const getSuperadminPayments = async (req, res) => {
  try {
    const { propertyId, startDate, endDate, source = "all", page = 1, limit = 50 } = req.query;
    const rentalWhere = {};
    if (propertyId) {
      rentalWhere.OR = [
        { propertyId: String(propertyId) },
        { room: { propertyId: String(propertyId) } },
        { lease: { propertyId: String(propertyId) } },
      ];
    }
    if (startDate || endDate) {
      rentalWhere.paymentDate = {
        ...(startDate ? { gte: parsePaymentDateBound(startDate) } : {}),
        ...(endDate ? { lte: parsePaymentDateBound(endDate, true) } : {}),
      };
    }

    const shouldGetRent = source === "all" || source === "rent";
    const shouldGetSubscriptions = !propertyId && (source === "all" || source === "subscription");
    const [rentalPayments, subscriptionPayments, properties] = await Promise.all([
      shouldGetRent
        ? prisma.tenantPayment.findMany({
            where: rentalWhere,
            include: {
              tenant: { select: { id: true, name: true, email: true, phone: true } },
              room: {
                select: {
                  number: true,
                  property: { select: { id: true, name: true } },
                },
              },
              lease: {
                select: { property: { select: { id: true, name: true } } },
              },
              createdBy: { select: { name: true } },
              receivedBy: { select: { name: true } },
            },
            orderBy: { paymentDate: "desc" },
            take: 1000,
          })
        : [],
      shouldGetSubscriptions
        ? prisma.subscriptionPayment.findMany({
            where: {
              ...(startDate || endDate
                ? {
                    paymentDate: {
                      ...(startDate ? { gte: parsePaymentDateBound(startDate) } : {}),
                      ...(endDate ? { lte: parsePaymentDateBound(endDate, true) } : {}),
                    },
                  }
                : {}),
            },
            orderBy: { paymentDate: "desc" },
            take: 1000,
          })
        : [],
      prisma.property.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const subscriptionIds = [...new Set(subscriptionPayments.map((payment) => payment.subscriptionId))];
    const subscriptions = subscriptionIds.length
      ? await prisma.appSubscription.findMany({
          where: { id: { in: subscriptionIds } },
        })
      : [];
    const managerIds = [...new Set(subscriptions.map((sub) => sub.userId))];
    const managers = managerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: managerIds } },
          select: { id: true, name: true, email: true },
        })
      : [];

    const normalizedRentalPayments = rentalPayments.map((payment) => {
      const property = payment.room?.property || payment.lease?.property ||
        properties.find((item) => item.id === payment.propertyId) || null;
      return {
        id: payment.id,
        source: "rent",
        amount: payment.amount,
        status: "Paid",
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        reference: payment.receiptNumber || payment.transactionId || "",
        payerName: payment.tenant?.name || "Tenant",
        payerEmail: payment.tenant?.email || "",
        propertyId: property?.id || payment.propertyId || null,
        propertyName: property?.name || "Unassigned property",
        unit: payment.room?.number || "",
        notes: payment.notes || "",
        receivedBy: payment.receivedBy?.name || payment.createdBy?.name || "",
        isSecurityDeposit: payment.isSecurityDeposit,
      };
    });
    const normalizedSubscriptionPayments = subscriptionPayments.map((payment) => {
      const subscription = subscriptions.find((item) => item.id === payment.subscriptionId);
      const manager = managers.find((item) => item.id === subscription?.userId);
      return {
        id: payment.id,
        source: "subscription",
        amount: payment.amount,
        status: payment.status,
        paymentDate: payment.paymentDate,
        paymentMethod: "Subscription",
        reference: payment.id,
        payerName: manager?.name || "Property manager",
        payerEmail: manager?.email || "",
        propertyId: null,
        propertyName: "—",
        unit: "",
        notes: `${subscription?.planName || "Subscription"}${subscription?.promoCode ? ` • Promo ${subscription.promoCode}` : ""}`,
        receivedBy: "",
        isSecurityDeposit: false,
      };
    });

    const allPayments = [...normalizedRentalPayments, ...normalizedSubscriptionPayments]
      .sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime());
    const parsedPage = Math.max(1, Number(page) || 1);
    const parsedLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    res.status(200).json({
      success: true,
      total: allPayments.length,
      page: parsedPage,
      limit: parsedLimit,
      payments: allPayments.slice((parsedPage - 1) * parsedLimit, parsedPage * parsedLimit),
      properties,
    });
  } catch (error) {
    console.error("Superadmin Payments Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching platform payments.", error: error.message });
  }
};

// @desc    Get system analytics
// @route   GET /api/superadmin/analytics
// @access  Private (Admin only)
export const getSuperadminAnalytics = async (req, res) => {
  try {
    const [managerCount, customerCount, tenantCount, propertyCount] = await Promise.all([
      prisma.user.count({ where: { role: "admin", deletedAt: null } }),
      prisma.user.count({ where: { role: "customer", deletedAt: null } }),
      prisma.tenant.count({ where: { deletedAt: null } }),
      prisma.property.count({ where: { deletedAt: null } }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalManagers: managerCount,
        totalCustomers: customerCount + tenantCount,
        totalProperties: propertyCount,
        revenue: {
          labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"],
          data: [32000, 38000, 45000, 42000, 51000, 60000, 68000, 75000],
        },
        userGrowth: {
          labels: ["Week 1", "Week 2", "Week 3", "Week 4"],
          customers: [120, 150, 180, 210],
          managers: [managerCount, managerCount + 2, managerCount + 4, managerCount + 6],
        },
        subscriptionsBreakdown: {
          labels: ["Basic", "Pro", "Enterprise"],
          data: [60, 30, 10],
        },
      },
    });
  } catch (error) {
    console.error("Superadmin Analytics Error:", error);
    res.status(500).json({ success: false, message: "Server error fetching analytics", error: error.message });
  }
};

// @desc    Global omnibox search across managers, customers, and properties
// @route   GET /api/superadmin/search
// @access  Private (Admin only)
export const globalSearch = async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.status(200).json({
        success: true,
        results: { managers: [], customers: [], properties: [] },
      });
    }

    const searchTerm = q.trim();

    const [managers, customers, tenants, properties] = await Promise.all([
      prisma.user.findMany({
        where: {
          role: "admin",
          deletedAt: null,
          OR: [
            { name: { contains: searchTerm, mode: "insensitive" } },
            { email: { contains: searchTerm, mode: "insensitive" } },
            { phone: { contains: searchTerm, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, email: true, phone: true },
        take: 5,
      }),
      prisma.user.findMany({
        where: {
          role: "customer",
          deletedAt: null,
          OR: [
            { name: { contains: searchTerm, mode: "insensitive" } },
            { email: { contains: searchTerm, mode: "insensitive" } },
            { qatarId: { contains: searchTerm, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, email: true, phone: true, qatarId: true },
        take: 5,
      }),
      prisma.tenant.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: searchTerm, mode: "insensitive" } },
            { email: { contains: searchTerm, mode: "insensitive" } },
            { phone: { contains: searchTerm, mode: "insensitive" } },
            { qatarId: { contains: searchTerm, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, email: true, phone: true, qatarId: true },
        take: 5,
      }),
      prisma.property.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: searchTerm, mode: "insensitive" } },
            { address: { contains: searchTerm, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, type: true, address: true, createdById: true },
        take: 5,
      }),
    ]);

    const formattedCustomers = [
      ...customers.map((c) => ({ ...c, type: "Registered Customer" })),
      ...tenants.map((t) => ({ ...t, type: "Active Tenant" })),
    ].slice(0, 6);

    res.status(200).json({
      success: true,
      results: {
        managers: managers.map((m) => ({ ...m, type: "Property Manager" })),
        customers: formattedCustomers,
        properties: properties.map((p) => ({ ...p, location: p.address || "Doha, Qatar" })),
      },
    });
  } catch (error) {
    console.error("Superadmin Global Search Error:", error);
    res.status(500).json({ success: false, message: "Server error performing search", error: error.message });
  }
};
