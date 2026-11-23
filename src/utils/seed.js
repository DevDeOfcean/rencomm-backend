import { prisma } from "../config/database.js";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

dotenv.config();

const seedData = async () => {
  try {
    // Check if admin exists
    const adminExists = await prisma.user.findUnique({
      where: { email: "admin@rencomm.com" },
    });

    if (!adminExists) {
      console.log("Creating admin user...");
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash("password123", salt); // Change this in production

      await prisma.user.create({
        data: {
          name: "Property Admin",
          email: "admin@rencomm.com",
          password: hashedPassword,
          role: "admin",
          isActive: true,
          permissions: ["all"], // Or whatever default admin permissions are
        },
      });
      console.log("✅ Admin user created: admin@rencomm.com / password123");
    } else {
      console.log("ℹ️  Admin user already exists");
    }

    // Initialize settings
    const settings = await prisma.settings.findFirst();
    if (!settings) {
      console.log("Initializing system settings...");
      await prisma.settings.create({
        data: {
          currencyCode: "QR",
          currencySymbol: "QR",
          companyName: "Rencomm SRM",
        },
      });
      console.log("✅ System settings initialized");
    } else {
      console.log("ℹ️  Settings already initialized");
    }

    console.log("✅ Seeding completed");
    process.exit();
  } catch (error) {
    console.error(`❌ Error seeding data: ${error.message}`);
    process.exit(1);
  }
};

seedData();
