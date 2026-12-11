import { prisma } from "../config/database.js";
import { getAccessScopeIds } from "../utils/userPermissions.js";

const staffExpenseScope = (user) => {
  if (user?.role !== "staff") return {};
  const accessScopeIds = getAccessScopeIds(user);
  return {
    OR: [
      { createdById: { in: accessScopeIds } },
      {
        property: {
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
          ],
        },
      },
    ],
  };
};

// @desc    Get all expenses
// @route   GET /api/expenses
// @access  Private
export const getExpenses = async (req, res) => {
  try {
    const expenses = await prisma.expense.findMany({
      where: staffExpenseScope(req.user),
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ success: true, count: expenses.length, expenses });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Get single expense
// @route   GET /api/expenses/:id
// @access  Private
export const getExpense = async (req, res) => {
  try {
    const expense = await prisma.expense.findFirst({
      where: { id: req.params.id, ...staffExpenseScope(req.user) },
    });
    if (!expense) {
      return res.status(404).json({ success: false, message: "Expense not found" });
    }
    res.status(200).json({ success: true, expense });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Create new expense
// @route   POST /api/expenses
// @access  Private
export const createExpense = async (req, res) => {
  try {
    const { title, category, amount, date, propertyId } = req.body;

    if (req.user.role === "staff" && propertyId) {
      const accessScopeIds = getAccessScopeIds(req.user);
      const property = await prisma.property.findFirst({
        where: {
          id: propertyId,
          OR: [
            { createdById: { in: accessScopeIds } },
            { ownerId: { in: accessScopeIds } },
          ],
        },
      });
      if (!property) {
        return res.status(403).json({
          success: false,
          message: "You cannot create expenses for another organization.",
        });
      }
    }
    
    const expense = await prisma.expense.create({
      data: {
        title,
        category,
        amount: parseFloat(amount),
        date,
        propertyId: propertyId || null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdById: req.user.id,
        receipt: req.files?.receipt ? (req.files.receipt[0].location || `/uploads/general/${req.files.receipt[0].filename}`) : null,
      },
    });
    res.status(201).json({ success: true, expense });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Error creating expense", error: error.message });
  }
};

// @desc    Update expense
// @route   PUT /api/expenses/:id
// @access  Private
export const updateExpense = async (req, res) => {
  try {
    const { title, category, amount, date, propertyId } = req.body;

    let expense = await prisma.expense.findFirst({
      where: { id: req.params.id, ...staffExpenseScope(req.user) },
    });

    if (!expense) {
      return res.status(404).json({ success: false, message: "Expense not found" });
    }

    const dataToUpdate = {
      title,
      category,
      amount: amount !== undefined ? parseFloat(amount) : undefined,
      date,
      propertyId: propertyId !== undefined ? propertyId : undefined,
      updatedAt: new Date().toISOString(),
    };

    if (req.files?.receipt) {
      dataToUpdate.receipt = req.files.receipt[0].location || `/uploads/general/${req.files.receipt[0].filename}`;
    }

    expense = await prisma.expense.update({
      where: { id: req.params.id },
      data: dataToUpdate,
    });

    res.status(200).json({ success: true, expense });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Error updating expense", error: error.message });
  }
};

// @desc    Delete expense
// @route   DELETE /api/expenses/:id
// @access  Private
export const deleteExpense = async (req, res) => {
  try {
    const expense = await prisma.expense.findFirst({
      where: { id: req.params.id, ...staffExpenseScope(req.user) },
    });

    if (!expense) {
      return res.status(404).json({ success: false, message: "Expense not found" });
    }

    await prisma.expense.delete({
      where: { id: req.params.id },
    });

    res.status(200).json({ success: true, message: "Expense deleted" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Error deleting expense", error: error.message });
  }
};
