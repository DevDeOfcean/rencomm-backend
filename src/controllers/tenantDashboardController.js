import { prisma } from "../config/database.js";
import { getPresignedFileUrls } from "../config/s3.js";

export const getDashboardData = async (req, res) => {
  try {
    const tenantId = req.user.id;

    // 1. Get Stats
    // Active Leases
    const activeLeases = await prisma.lease.count({
      where: {
        tenantId: tenantId,
        status: "active",
      },
    });

    // Documents Count
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        passportFrontDoc: true,
        passportBackDoc: true,
        qatarIdDoc: true,
      },
    });

    let documentsCount = 0;
    if (tenant) {
      if (tenant.passportFrontDoc?.length > 0) documentsCount += tenant.passportFrontDoc.length;
      if (tenant.passportBackDoc?.length > 0) documentsCount += tenant.passportBackDoc.length;
      if (tenant.qatarIdDoc?.length > 0) documentsCount += tenant.qatarIdDoc.length;
    }

    // Pending Repairs
    const pendingRepairs = await prisma.repairRequest.count({
      where: {
        tenantId: tenantId,
        status: { in: ["Pending", "In Progress"] },
        deletedAt: null,
      },
    });


    const propertyInclude = {
      floors: {
        where: { deletedAt: null },
        include: {
          rooms: {
            where: { deletedAt: null },
            select: {
              id: true,
              number: true,
              type: true,
              status: true,
              defaultRent: true,
              defaultDeposit: true,
            },
          },
        },
      },
      rooms: {
        where: { deletedAt: null },
        select: {
          id: true,
          number: true,
          type: true,
          status: true,
          defaultRent: true,
          defaultDeposit: true,
        },
      },
    };

    const featuredProperties = await prisma.property.findMany({
      where: { deletedAt: null },
      take: 5,
      orderBy: { createdAt: "desc" },
      include: propertyInclude,
    });

    const nearbyProperties = await prisma.property.findMany({
      where: { deletedAt: null },
      take: 5,
      skip: 5, // skip the featured ones just to show different data
      orderBy: { createdAt: "desc" },
      include: propertyInclude,
    });

    const formatDashboardProperty = async (p) => {
      const allRooms = [...(p.rooms || [])];
      for (const floor of p.floors || []) {
        for (const room of floor.rooms || []) {
          if (!allRooms.some((r) => r.id === room.id)) {
            allRooms.push(room);
          }
        }
      }

      const validRents = allRooms
        .map((r) => r.defaultRent)
        .filter((rent) => typeof rent === "number" && rent > 0);

      let minRent = null;
      let maxRent = null;
      let displayPrice = null;

      if (validRents.length > 0) {
        minRent = Math.min(...validRents);
        maxRent = Math.max(...validRents);
        if (minRent === maxRent) {
          displayPrice = `AED ${minRent.toLocaleString()}`;
        } else {
          displayPrice = `AED ${minRent.toLocaleString()} - ${maxRent.toLocaleString()}`;
        }
      } else {
        const upperType = (p.type || "").toUpperCase();
        if (upperType === "VILLA") displayPrice = "AED 12,000";
        else if (upperType === "STUDIO") displayPrice = "AED 1,800";
        else displayPrice = "AED 2,500";
      }

      const signedImages = await getPresignedFileUrls(p.images || []);

      return {
        ...p,
        rooms: allRooms,
        minRent,
        maxRent,
        displayPrice,
        images: signedImages,
      };
    };

    const [signedFeatured, signedNearby] = await Promise.all([
      Promise.all(featuredProperties.map(formatDashboardProperty)),
      Promise.all(nearbyProperties.map(formatDashboardProperty)),
    ]);

    res.json({
      success: true,
      data: {
        stats: {
          activeLeases,
          pendingRepairs,
          documentsCount,
        },
        featuredProperties: signedFeatured,
        nearbyProperties: signedNearby,
      },
    });
  } catch (error) {
    console.error("Dashboard error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};
