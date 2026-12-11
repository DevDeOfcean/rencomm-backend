import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";
import { getEffectivePermissions } from "../utils/userPermissions.js";
import { parseStaffDepartments } from "../utils/staffDepartments.js";
import { createSubscriptionSetupToken, verifySubscriptionSetupToken } from "../utils/subscriptionSetupToken.js";

const accessToken = (user) =>
  jwt.sign(
    { id: user.id, role: user.role, ownerId: user.ownerId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || "7d" },
  );

const getSetupUser = async (req, res) => {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  if (!token) {
    res.status(401).json({ success: false, message: "Registration session expired. Please sign in again." });
    return null;
  }

  try {
    const userId = verifySubscriptionSetupToken(token);
    const user = await prisma.user.findFirst({
      where: { id: userId, role: "admin", subscriptionRequired: true, deletedAt: null },
    });
    if (!user) {
      res.status(401).json({ success: false, message: "Registration session is no longer valid." });
      return null;
    }
    return user;
  } catch {
    res.status(401).json({ success: false, message: "Registration session expired. Please sign in again." });
    return null;
  }
};

const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  companyName: user.companyName,
  role: user.role,
});

export const registerPropertyAdmin = async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const phone = String(req.body.phone || "").trim();
    const companyName = String(req.body.companyName || "").trim();

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: "Name, email, and password are required." });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters." });
    }
    if (await prisma.user.findUnique({ where: { email } })) {
      return res.status(409).json({ success: false, message: "Email is already registered. Sign in to continue subscription setup." });
    }

    const now = new Date().toISOString();
    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: await bcrypt.hash(password, 10),
        phone: phone || null,
        companyName: companyName || null,
        role: "admin",
        isActive: false,
        subscriptionRequired: true,
        permissions: [],
        joinDate: now,
        createdAt: now,
        updatedAt: now,
      },
    });

    return res.status(201).json({
      success: true,
      code: "SUBSCRIPTION_REQUIRED",
      message: "Registration saved. Choose a subscription plan to activate your account.",
      setupToken: createSubscriptionSetupToken(user.id),
      user: publicUser(user),
    });
  } catch (error) {
    console.error("Property admin registration error:", error);
    return res.status(500).json({ success: false, message: "Unable to save registration." });
  }
};

export const loginPropertyAdmin = async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!email || !password) {
      return res.status(400).json({ success: false, message: "Please provide email and password." });
    }

    const user = await prisma.user.findUnique({ where: { email }, include: { appRole: true } });
    if (!user || user.role !== "admin" || user.deletedAt || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ success: false, message: "Invalid credentials." });
    }

    if (!user.subscriptionRequired) {
      const existingSubscription = await prisma.appSubscription.findFirst({
        where: { userId: user.id },
        select: { id: true },
      });
      if (!existingSubscription && user.isActive) {
        await prisma.user.update({
          where: { id: user.id },
          data: {
            isActive: false,
            subscriptionRequired: true,
            updatedAt: new Date().toISOString(),
          },
        });
        user.isActive = false;
        user.subscriptionRequired = true;
      }
    }

    if (user.subscriptionRequired) {
      return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "Your registration is saved, but you must subscribe before you can log in.",
        setupToken: createSubscriptionSetupToken(user.id),
        user: publicUser(user),
      });
    }
    if (!user.isActive) {
      return res.status(401).json({ success: false, message: "Your account has been deactivated. Please contact an administrator." });
    }

    const refreshToken = jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: "7d" });
    await prisma.user.update({ where: { id: user.id }, data: { refreshToken } });
    return res.status(200).json({
      success: true,
      message: "Login successful",
      accessToken: accessToken(user),
      refreshToken,
      user: {
        ...publicUser(user),
        permissions: getEffectivePermissions(user),
        employeeId: user.employeeId,
        ownerId: user.ownerId,
        appRoleId: user.appRoleId,
        roleName: user.appRole?.name ?? null,
        department: parseStaffDepartments(user.department).join(", "),
        departments: parseStaffDepartments(user.department),
      },
    });
  } catch (error) {
    console.error("Property admin login error:", error);
    return res.status(500).json({ success: false, message: "Unable to log in." });
  }
};

export const getPendingPropertyAdmin = async (req, res) => {
  try {
    const user = await getSetupUser(req, res);
    if (user) res.status(200).json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error("Pending property admin lookup error:", error);
    res.status(500).json({ success: false, message: "Unable to load registration details." });
  }
};

export const updatePendingPropertyAdmin = async (req, res) => {
  try {
    const user = await getSetupUser(req, res);
    if (!user) return;

    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const phone = String(req.body.phone || "").trim();
    const companyName = String(req.body.companyName || "").trim();
    const password = String(req.body.password || "");
    if (!name || !email) {
      return res.status(400).json({ success: false, message: "Name and email are required." });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters." });
    }
    const existing = await prisma.user.findFirst({
      where: { email, id: { not: user.id } },
      select: { id: true },
    });
    if (existing) {
      return res.status(409).json({ success: false, message: "Email is already registered." });
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        name,
        email,
        phone: phone || null,
        companyName: companyName || null,
        ...(password ? { password: await bcrypt.hash(password, 10) } : {}),
        updatedAt: new Date().toISOString(),
      },
    });
    return res.status(200).json({ success: true, user: publicUser(updatedUser) });
  } catch (error) {
    console.error("Pending property admin update error:", error);
    return res.status(500).json({ success: false, message: "Unable to update registration details." });
  }
};
