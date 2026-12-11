import { prisma } from "../config/database.js";
import { getPresignedFileUrl } from "../config/s3.js";

const signAd = async (ad) => {
  if (!ad) return ad;
  return {
    ...ad,
    imageUrl: ad.imageUrl ? await getPresignedFileUrl(ad.imageUrl) : ad.imageUrl,
  };
};

const VALID_AD_TYPES = ["customer", "property_manager"];

const normalizeAdType = (value) => {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "manager" || raw === "property_admin" || raw === "property-manager") {
    return "property_manager";
  }
  return raw;
};

const isWithinSchedule = (ad, now = new Date()) => {
  if (ad.startsAt) {
    const start = new Date(ad.startsAt);
    if (!Number.isNaN(start.getTime()) && start > now) return false;
  }
  if (ad.endsAt) {
    const end = new Date(ad.endsAt);
    if (!Number.isNaN(end.getTime()) && end < now) return false;
  }
  return true;
};

// Public / App endpoint: GET /api/ads?adType=customer|property_manager
export const getActiveAds = async (req, res) => {
  try {
    const adType = normalizeAdType(req.query.adType);
    if (!VALID_AD_TYPES.includes(adType)) {
      return res.status(400).json({
        success: false,
        message: "Valid adType ('customer' or 'property_manager') is required.",
      });
    }

    const ads = await prisma.advertisement.findMany({
      where: {
        adType,
        status: "Active",
      },
      orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
    });

    const now = new Date();
    const activeAds = await Promise.all(
      ads.filter((ad) => isWithinSchedule(ad, now)).map(signAd)
    );

    return res.status(200).json({
      success: true,
      ads: activeAds,
    });
  } catch (error) {
    console.error("Get active ads error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load advertisements.",
    });
  }
};

// Superadmin: GET /api/superadmin/ads
export const getSuperadminAds = async (req, res) => {
  try {
    const { adType, status } = req.query;
    const where = {};

    if (adType && adType !== "all") {
      const normalized = normalizeAdType(adType);
      if (VALID_AD_TYPES.includes(normalized)) {
        where.adType = normalized;
      }
    }
    if (status && status !== "all") {
      where.status = String(status);
    }

    const ads = await prisma.advertisement.findMany({
      where,
      orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
    });

    const signedAds = await Promise.all(ads.map(signAd));

    return res.status(200).json({
      success: true,
      ads: signedAds,
    });
  } catch (error) {
    console.error("Get superadmin ads error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load advertisements.",
    });
  }
};

// Superadmin: POST /api/superadmin/ads
export const createAd = async (req, res) => {
  try {
    const title = String(req.body.title || "").trim();
    const description = req.body.description ? String(req.body.description).trim() : null;
    const targetUrl = req.body.targetUrl ? String(req.body.targetUrl).trim() : null;
    const adType = normalizeAdType(req.body.adType);
    const status = req.body.status === "Inactive" ? "Inactive" : "Active";
    const displayOrder = Number.parseInt(req.body.displayOrder, 10) || 0;
    const startsAt = req.body.startsAt ? String(req.body.startsAt).trim() : null;
    const endsAt = req.body.endsAt ? String(req.body.endsAt).trim() : null;

    const uploadedImageUrl = req.file?.location || (req.file?.filename ? `/uploads/${req.file.filename}` : null);
    const imageUrl = uploadedImageUrl || String(req.body.imageUrl || "").trim();

    if (!title) {
      return res.status(400).json({ success: false, message: "Ad title is required." });
    }
    if (!VALID_AD_TYPES.includes(adType)) {
      return res.status(400).json({
        success: false,
        message: "adType must be 'customer' or 'property_manager'.",
      });
    }
    if (!imageUrl) {
      return res.status(400).json({ success: false, message: "Ad image or imageUrl is required." });
    }

    const now = new Date().toISOString();
    const ad = await prisma.advertisement.create({
      data: {
        title,
        description,
        imageUrl,
        targetUrl,
        adType,
        status,
        displayOrder,
        startsAt,
        endsAt,
        createdAt: now,
        updatedAt: now,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Advertisement created successfully.",
      ad: await signAd(ad),
    });
  } catch (error) {
    console.error("Create ad error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create advertisement.",
    });
  }
};

// Superadmin: PUT /api/superadmin/ads/:id
export const updateAd = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.advertisement.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Advertisement not found." });
    }

    const title = req.body.title !== undefined ? String(req.body.title).trim() : existing.title;
    const description =
      req.body.description !== undefined
        ? (req.body.description ? String(req.body.description).trim() : null)
        : existing.description;
    const targetUrl =
      req.body.targetUrl !== undefined
        ? (req.body.targetUrl ? String(req.body.targetUrl).trim() : null)
        : existing.targetUrl;
    const adType =
      req.body.adType !== undefined ? normalizeAdType(req.body.adType) : existing.adType;
    const status =
      req.body.status !== undefined
        ? (req.body.status === "Inactive" ? "Inactive" : "Active")
        : existing.status;
    const displayOrder =
      req.body.displayOrder !== undefined
        ? (Number.parseInt(req.body.displayOrder, 10) || 0)
        : existing.displayOrder;
    const startsAt =
      req.body.startsAt !== undefined
        ? (req.body.startsAt ? String(req.body.startsAt).trim() : null)
        : existing.startsAt;
    const endsAt =
      req.body.endsAt !== undefined
        ? (req.body.endsAt ? String(req.body.endsAt).trim() : null)
        : existing.endsAt;

    const uploadedImageUrl = req.file?.location || (req.file?.filename ? `/uploads/${req.file.filename}` : null);
    const imageUrl =
      uploadedImageUrl ||
      (req.body.imageUrl !== undefined ? String(req.body.imageUrl).trim() : existing.imageUrl);

    if (!title) {
      return res.status(400).json({ success: false, message: "Ad title is required." });
    }
    if (!VALID_AD_TYPES.includes(adType)) {
      return res.status(400).json({
        success: false,
        message: "adType must be 'customer' or 'property_manager'.",
      });
    }
    if (!imageUrl) {
      return res.status(400).json({ success: false, message: "Ad image or imageUrl is required." });
    }

    const ad = await prisma.advertisement.update({
      where: { id },
      data: {
        title,
        description,
        imageUrl,
        targetUrl,
        adType,
        status,
        displayOrder,
        startsAt,
        endsAt,
        updatedAt: new Date().toISOString(),
      },
    });

    return res.status(200).json({
      success: true,
      message: "Advertisement updated successfully.",
      ad: await signAd(ad),
    });
  } catch (error) {
    console.error("Update ad error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update advertisement.",
    });
  }
};

// Superadmin: PATCH /api/superadmin/ads/:id/status
export const toggleAdStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.advertisement.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Advertisement not found." });
    }

    const nextStatus = existing.status === "Active" ? "Inactive" : "Active";
    const ad = await prisma.advertisement.update({
      where: { id },
      data: { status: nextStatus, updatedAt: new Date().toISOString() },
    });

    return res.status(200).json({
      success: true,
      message: `Advertisement ${nextStatus === "Active" ? "activated" : "deactivated"}.`,
      ad,
    });
  } catch (error) {
    console.error("Toggle ad status error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update advertisement status.",
    });
  }
};

// Superadmin: DELETE /api/superadmin/ads/:id
export const deleteAd = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.advertisement.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Advertisement not found." });
    }

    await prisma.advertisement.delete({ where: { id } });

    return res.status(200).json({
      success: true,
      message: "Advertisement deleted successfully.",
    });
  } catch (error) {
    console.error("Delete ad error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to delete advertisement.",
    });
  }
};
