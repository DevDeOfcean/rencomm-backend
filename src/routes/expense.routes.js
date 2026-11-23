import express from "express";
import {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
} from "../controllers/expenseController.js";
import { protect } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import upload from "../middleware/upload.js";

const router = express.Router();

router
  .route("/")
  .get(protect, checkPermission("manage_expenses"), getExpenses)
  .post(
    protect,
    checkPermission("manage_expenses"),
    upload.fields([{ name: "receipt", maxCount: 1 }]),
    createExpense
  );

router
  .route("/:id")
  .get(protect, checkPermission("manage_expenses"), getExpense)
  .put(
    protect,
    checkPermission("manage_expenses"),
    upload.fields([{ name: "receipt", maxCount: 1 }]),
    updateExpense
  )
  .delete(protect, checkPermission("manage_expenses"), deleteExpense);

export default router;
