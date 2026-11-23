import { prisma } from "../config/database.js";
import bcrypt from "bcryptjs";

// @desc    Create a new customer (House Owner)
// @route   POST /api/customers
// @access  Private (Admin only)
export const createCustomer = async (req, res) => {
  try {
    const { name, email, password, phone, address } = req.body;

    // Check if user already exists
    const userExists = await prisma.user.findUnique({
      where: { email },
    });

    if (userExists) {
      return res.status(400).json({
        success: false,
        message: "User already exists",
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create user with role 'customer'
    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: "customer",
        phone,
        isActive: true,
        // ownerId is null for customers as they are their own owners
        createdById: req.user.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });



    res.status(201).json({
      success: true,
      message: "Customer created successfully",
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error creating customer",
      error: error.message,
    });
  }
};

// @desc    Get all customers
// @route   GET /api/customers
// @access  Private (Admin only)
export const getCustomers = async (req, res) => {
  try {
    const customers = await prisma.user.findMany({
      where: {
        role: "customer",
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: {
          select: {
            createdProperties: true,
            createdTenants: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.status(200).json({
      success: true,
      count: customers.length,
      customers,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server error fetching customers",
      error: error.message,
    });
  }
};
