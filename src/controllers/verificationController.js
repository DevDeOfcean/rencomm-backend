import { prisma } from "../config/database.js";
import { getPresignedFileUrls } from "../config/s3.js";

export const createQatarIdVerificationRequest = async ({
  subjectType,
  userId = null,
  tenantId = null,
  requestedQatarId = null,
  requestedQatarIdDoc = [],
  subjectName = "User",
}) => {
  const now = new Date().toISOString();
  const request = await prisma.qatarIdVerificationRequest.create({
    data: {
      subjectType,
      userId,
      tenantId,
      requestedQatarId,
      requestedQatarIdDoc,
      status: "Pending",
      createdAt: now,
      updatedAt: now,
    },
  });

  const label = subjectType === "tenant" ? "Tenant" : "Customer";
  const parts = [];
  if (requestedQatarId) parts.push(`Qatar ID (${requestedQatarId})`);
  if (requestedQatarIdDoc.length > 0) parts.push(`${requestedQatarIdDoc.length} Qatar ID document(s)`);

  await prisma.notification.create({
    data: {
      title: "Qatar ID Verification Required",
      message: `${label} ${subjectName} requested to update ${parts.join(" and ")}. Review and approve in Verifications.`,
      type: "verification_request",
      isRead: false,
      userId: null,
      tenantId: null,
      createdAt: now,
      updatedAt: now,
    },
  });

  return request;
};

export const notifyProfileChange = async ({
  subjectType,
  subjectName,
  ownerId = null,
  createdById = null,
  changedFields = [],
}) => {
  if (!changedFields.length) return;
  const now = new Date().toISOString();
  const label = subjectType === "tenant" ? "Tenant" : "Customer";
  const fieldsText = changedFields.join(", ");

  // Notify Super Admin (system notification)
  await prisma.notification.create({
    data: {
      title: `${label} Profile Updated`,
      message: `${label} ${subjectName} updated their ${fieldsText}.`,
      type: "profile_update",
      isRead: false,
      userId: null,
      tenantId: null,
      createdAt: now,
      updatedAt: now,
    },
  });

  // For tenants, also notify their respective Property Admin
  if (subjectType === "tenant") {
    const propertyAdminId = ownerId || createdById;
    if (propertyAdminId) {
      await prisma.notification.create({
        data: {
          title: "Tenant Profile Updated",
          message: `Tenant ${subjectName} updated their ${fieldsText}.`,
          type: "profile_update",
          isRead: false,
          userId: propertyAdminId,
          tenantId: null,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
  }
};

// Superadmin: GET /api/superadmin/verifications
export const getQatarIdVerifications = async (req, res) => {
  try {
    const { status = "all" } = req.query;
    const where = {};
    if (status && status !== "all") {
      where.status = String(status);
    }

    const requests = await prisma.qatarIdVerificationRequest.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
    });

    const userIds = [...new Set(requests.map((r) => r.userId).filter(Boolean))];
    const tenantIds = [...new Set(requests.map((r) => r.tenantId).filter(Boolean))];

    const [users, tenants] = await Promise.all([
      userIds.length
        ? prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, email: true, phone: true, qatarId: true, qatarIdDoc: true },
          })
        : [],
      tenantIds.length
        ? prisma.tenant.findMany({
            where: { id: { in: tenantIds } },
            select: { id: true, name: true, email: true, phone: true, qatarId: true, qatarIdDoc: true },
          })
        : [],
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));

    const enriched = await Promise.all(
      requests.map(async (r) => {
        const subject = r.userId
          ? userMap.get(r.userId)
          : r.tenantId
          ? tenantMap.get(r.tenantId)
          : null;
        return {
          ...r,
          requestedQatarIdDoc: r.requestedQatarIdDoc?.length
            ? await getPresignedFileUrls(r.requestedQatarIdDoc)
            : [],
          subject: subject
            ? {
                ...subject,
                qatarIdDoc: subject.qatarIdDoc?.length
                  ? await getPresignedFileUrls(subject.qatarIdDoc)
                  : [],
              }
            : null,
        };
      })
    );

    return res.status(200).json({ success: true, verifications: enriched });
  } catch (error) {
    console.error("Get Qatar ID verifications error:", error);
    return res.status(500).json({ success: false, message: "Unable to load verification requests." });
  }
};

// Superadmin: POST /api/superadmin/verifications/:id/approve
export const approveQatarIdVerification = async (req, res) => {
  try {
    const { id } = req.params;
    const request = await prisma.qatarIdVerificationRequest.findUnique({ where: { id } });
    if (!request) {
      return res.status(404).json({ success: false, message: "Verification request not found." });
    }
    if (request.status !== "Pending") {
      return res.status(409).json({ success: false, message: `Request is already ${request.status}.` });
    }

    const now = new Date().toISOString();

    await prisma.$transaction(async (tx) => {
      if (request.subjectType === "customer" && request.userId) {
        const user = await tx.user.findUnique({ where: { id: request.userId } });
        if (user) {
          const nextDocs = request.requestedQatarIdDoc?.length
            ? [...(user.qatarIdDoc || []), ...request.requestedQatarIdDoc]
            : user.qatarIdDoc;
          await tx.user.update({
            where: { id: user.id },
            data: {
              ...(request.requestedQatarId ? { qatarId: request.requestedQatarId } : {}),
              qatarIdDoc: nextDocs,
              updatedAt: now,
            },
          });
          await tx.notification.create({
            data: {
              title: "Qatar ID Verification Approved",
              message: "Your Qatar ID update has been verified and approved by Super Admin.",
              type: "verification_approved",
              isRead: false,
              userId: user.id,
              tenantId: null,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      } else if (request.subjectType === "tenant" && request.tenantId) {
        const tenant = await tx.tenant.findUnique({ where: { id: request.tenantId } });
        if (tenant) {
          const nextDocs = request.requestedQatarIdDoc?.length
            ? [...(tenant.qatarIdDoc || []), ...request.requestedQatarIdDoc]
            : tenant.qatarIdDoc;
          await tx.tenant.update({
            where: { id: tenant.id },
            data: {
              ...(request.requestedQatarId ? { qatarId: request.requestedQatarId } : {}),
              qatarIdDoc: nextDocs,
              updatedAt: now,
            },
          });
          await tx.notification.create({
            data: {
              title: "Qatar ID Verification Approved",
              message: "Your Qatar ID update has been verified and approved by Super Admin.",
              type: "verification_approved",
              isRead: false,
              userId: null,
              tenantId: tenant.id,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      }

      await tx.qatarIdVerificationRequest.update({
        where: { id },
        data: {
          status: "Approved",
          reviewedById: req.user?.id || null,
          reviewedAt: now,
          updatedAt: now,
        },
      });
    });

    return res.status(200).json({ success: true, message: "Qatar ID verification approved." });
  } catch (error) {
    console.error("Approve Qatar ID verification error:", error);
    return res.status(500).json({ success: false, message: "Unable to approve verification request." });
  }
};

// Superadmin: POST /api/superadmin/verifications/:id/reject
export const rejectQatarIdVerification = async (req, res) => {
  try {
    const { id } = req.params;
    const reason = req.body.reason ? String(req.body.reason).trim() : null;
    const request = await prisma.qatarIdVerificationRequest.findUnique({ where: { id } });
    if (!request) {
      return res.status(404).json({ success: false, message: "Verification request not found." });
    }
    if (request.status !== "Pending") {
      return res.status(409).json({ success: false, message: `Request is already ${request.status}.` });
    }

    const now = new Date().toISOString();

    await prisma.$transaction(async (tx) => {
      await tx.qatarIdVerificationRequest.update({
        where: { id },
        data: {
          status: "Rejected",
          rejectionReason: reason,
          reviewedById: req.user?.id || null,
          reviewedAt: now,
          updatedAt: now,
        },
      });

      const msg = reason
        ? `Your Qatar ID verification request was rejected: ${reason}`
        : "Your Qatar ID verification request was rejected by Super Admin.";

      await tx.notification.create({
        data: {
          title: "Qatar ID Verification Rejected",
          message: msg,
          type: "verification_rejected",
          isRead: false,
          userId: request.subjectType === "customer" ? request.userId : null,
          tenantId: request.subjectType === "tenant" ? request.tenantId : null,
          createdAt: now,
          updatedAt: now,
        },
      });
    });

    return res.status(200).json({ success: true, message: "Qatar ID verification rejected." });
  } catch (error) {
    console.error("Reject Qatar ID verification error:", error);
    return res.status(500).json({ success: false, message: "Unable to reject verification request." });
  }
};
