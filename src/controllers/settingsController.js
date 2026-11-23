import { prisma } from "../config/database.js";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to get or create settings
const getSettingsRecord = async () => {
  let settings = await prisma.settings.findFirst();
  if (!settings) {
    settings = await prisma.settings.create({
      data: {
        currencyCode: "QAR",
        currencySymbol: "QR",
        country: "QA",
        companyName: "Rencomm SRM",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });
  }
  return settings;
};

// @desc    Get system settings
// @route   GET /api/settings
// @access  Private
export const getSettings = async (req, res) => {
  try {
    const settings = await getSettingsRecord();

    res.status(200).json({
      success: true,
      settings: {
        ...settings,
        currency: {
          code: settings.currencyCode,
          symbol: settings.currencySymbol,
        },
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching settings",
      error: error.message,
    });
  }
};

// @desc    Update system settings
// @route   PUT /api/settings
// @access  Private (Admin only)
export const updateSettings = async (req, res) => {
  try {
    const { currency, companyName, address, phone, email, taxId } = req.body;

    const currentSettings = await getSettingsRecord();

    const data = {};
    if (currency) {
      if (currency.code) data.currencyCode = currency.code;
      if (currency.symbol) data.currencySymbol = currency.symbol;
    }
    if (companyName) data.companyName = companyName;
    if (address) data.address = address;
    if (phone) data.phone = phone;
    if (email) data.email = email;
    if (taxId) data.taxId = taxId;
    if (req.body.timezone) data.timezone = req.body.timezone;
    if (req.body.country) data.country = req.body.country;

    const settings = await prisma.settings.update({
      where: { id: currentSettings.id },
      data: {
        ...data,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Settings updated successfully",
      settings: {
        ...settings,
        currency: {
          code: settings.currencyCode,
          symbol: settings.currencySymbol,
        },
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating settings",
      error: error.message,
    });
  }
};

// @desc    Upload company logo
// @route   POST /api/settings/logo
// @access  Private (Admin only)
export const uploadLogo = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please upload a file",
      });
    }

    const settings = await getSettingsRecord();

    // Save new logo path from S3
    const logoPath = req.file.location || `/uploads/general/${req.file.filename}`;

    const updatedSettings = await prisma.settings.update({
      where: { id: settings.id },
      data: {
        companyLogo: logoPath,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Logo uploaded successfully",
      logoPath: updatedSettings.companyLogo,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error uploading logo",
      error: error.message,
    });
  }
};
