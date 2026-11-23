import { prisma } from "../config/database.js";
import { getPresignedFileUrl } from "../config/s3.js";

// @desc    Get all family members for a tenant
// @route   GET /api/tenants/:id/family-members
// @access  Private
export const getFamilyMembers = async (req, res) => {
  try {
    const tenantId = req.params.id;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, deletedAt: true },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    const members = await prisma.familyMember.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });

    const membersWithSignedUrls = await Promise.all(
      members.map(async (m) => {
        const signedDoc = m.documentUrl
          ? await getPresignedFileUrl(m.documentUrl)
          : null;
        return {
          ...m,
          documentUrl: signedDoc,
        };
      })
    );

    res.status(200).json({
      success: true,
      count: membersWithSignedUrls.length,
      data: membersWithSignedUrls,
    });
  } catch (error) {
    console.error("Error fetching family members:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching family members",
      error: error.message,
    });
  }
};

// @desc    Add a family member for a tenant
// @route   POST /api/tenants/:id/family-members
// @access  Private
export const addFamilyMember = async (req, res) => {
  try {
    const tenantId = req.params.id;
    const { name, relation, phone } = req.body;

    if (!name || !relation) {
      return res.status(400).json({
        success: false,
        message: "Name and relation are required",
      });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, deletedAt: true },
    });

    if (!tenant || tenant.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    let documentUrl = null;
    if (req.file) {
      documentUrl = req.file.location || `/uploads/tenants/${req.file.filename}`;
    } else if (req.body.documentUrl) {
      documentUrl = req.body.documentUrl;
    }

    const now = new Date().toISOString();
    const newMember = await prisma.familyMember.create({
      data: {
        tenantId,
        name: name.trim(),
        relation: relation.trim(),
        phone: phone ? phone.trim() : null,
        documentUrl,
        createdAt: now,
        updatedAt: now,
      },
    });

    const signedDoc = newMember.documentUrl
      ? await getPresignedFileUrl(newMember.documentUrl)
      : null;

    res.status(201).json({
      success: true,
      message: "Family member added successfully",
      data: {
        ...newMember,
        documentUrl: signedDoc,
      },
    });
  } catch (error) {
    console.error("Error adding family member:", error);
    res.status(500).json({
      success: false,
      message: "Error adding family member",
      error: error.message,
    });
  }
};

// @desc    Update a family member
// @route   PUT /api/tenants/:id/family-members/:memberId
// @access  Private
export const updateFamilyMember = async (req, res) => {
  try {
    const { id: tenantId, memberId } = req.params;
    const { name, relation, phone } = req.body;

    const existingMember = await prisma.familyMember.findFirst({
      where: {
        id: memberId,
        tenantId,
      },
    });

    if (!existingMember) {
      return res.status(404).json({
        success: false,
        message: "Family member not found",
      });
    }

    let documentUrl = existingMember.documentUrl;
    if (req.file) {
      documentUrl = req.file.location || `/uploads/tenants/${req.file.filename}`;
    } else if (req.body.documentUrl !== undefined) {
      documentUrl = req.body.documentUrl;
    }

    const updated = await prisma.familyMember.update({
      where: { id: memberId },
      data: {
        name: name !== undefined ? name.trim() : existingMember.name,
        relation: relation !== undefined ? relation.trim() : existingMember.relation,
        phone: phone !== undefined ? (phone ? phone.trim() : null) : existingMember.phone,
        documentUrl,
        updatedAt: new Date().toISOString(),
      },
    });

    const signedDoc = updated.documentUrl
      ? await getPresignedFileUrl(updated.documentUrl)
      : null;

    res.status(200).json({
      success: true,
      message: "Family member updated successfully",
      data: {
        ...updated,
        documentUrl: signedDoc,
      },
    });
  } catch (error) {
    console.error("Error updating family member:", error);
    res.status(500).json({
      success: false,
      message: "Error updating family member",
      error: error.message,
    });
  }
};

// @desc    Delete a family member
// @route   DELETE /api/tenants/:id/family-members/:memberId
// @access  Private
export const deleteFamilyMember = async (req, res) => {
  try {
    const { id: tenantId, memberId } = req.params;

    const existingMember = await prisma.familyMember.findFirst({
      where: {
        id: memberId,
        tenantId,
      },
    });

    if (!existingMember) {
      return res.status(404).json({
        success: false,
        message: "Family member not found",
      });
    }

    await prisma.familyMember.delete({
      where: { id: memberId },
    });

    res.status(200).json({
      success: true,
      message: "Family member deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting family member:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting family member",
      error: error.message,
    });
  }
};
