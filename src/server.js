import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import connectDB, { prisma } from "./config/database.js";
import { startRepairTimeoutJob } from "./services/repairTimeoutService.js";
import { startLeaseExpirationJob } from "./services/leaseExpirationService.js";

// Route imports
import authRoutes from "./routes/auth.routes.js";
import tenantAuthRoutes from "./routes/tenantAuth.routes.js";
import propertyRoutes from "./routes/property.routes.js";
import tenantRoutes from "./routes/tenant.routes.js";
import staffRoutes from "./routes/staff.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import roleRoutes from "./routes/role.routes.js";
import tenantPaymentRoutes from "./routes/tenantPayment.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import maintenanceRoutes from "./routes/maintenance.routes.js";
import expenseRoutes from "./routes/expense.routes.js";
import amenityRoutes from "./routes/amenity.routes.js";
import appSubscriptionRoutes from "./routes/appSubscription.routes.js";
import enquiryRoutes from "./routes/enquiry.routes.js";
import departmentRoutes from "./routes/department.routes.js";
import tenantDashboardRoutes from "./routes/tenantDashboard.routes.js";
import superadminRoutes from "./routes/superadmin.routes.js";
import adRoutes from "./routes/ad.routes.js";

// Config
dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Serve static files (uploads)
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/tenant-auth", tenantAuthRoutes);
app.use("/api/tenant-dashboard", tenantDashboardRoutes);
app.use("/api/properties", propertyRoutes);
app.use("/api/tenants", tenantRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/tenant-payments", tenantPaymentRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/maintenance", maintenanceRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/amenities", amenityRoutes);
app.use("/api/subscriptions", appSubscriptionRoutes);
app.use("/api/enquiries", enquiryRoutes);
app.use("/api/departments", departmentRoutes);
app.use("/api/superadmin", superadminRoutes);
app.use("/api/ads", adRoutes);

// Root route
app.get("/", (req, res) => {
  res.send("Rencomm Smart Rental API is running...");
});

app.get("/health", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ success: true, database: "connected" });
  } catch (error) {
    console.error("Health check failed:", error);
    res.status(503).json({
      success: false,
      database: "unavailable",
    });
  }
});

// Error Handling Middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: err.message || "Server Error",
  });
});

const PORT = process.env.PORT || 5000;
let server;

const startServer = async () => {
  await connectDB();
  startRepairTimeoutJob();
  startLeaseExpirationJob();

  server = app.listen(PORT, () => {
    console.log(
      `✅ Server running in ${process.env.NODE_ENV} mode on port ${PORT}`,
    );
  });
};

void startServer().catch((error) => {
  console.error("❌ Backend startup aborted because PostgreSQL is unavailable.");
  process.exit(1);
});

// Graceful shutdown
process.on("SIGTERM", () => {
  if (server) {
    server.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
});
process.on("SIGINT", () => {
  if (server) {
    server.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
});

