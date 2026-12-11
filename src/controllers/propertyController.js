import { prisma } from "../config/database.js";
import { PropertyTypes } from "../constants/types.js";
import { extractS3Key, getPresignedFileUrls } from "../config/s3.js";
import { getAccessScopeIds } from "../utils/userPermissions.js";
import { parseAmenityIcons } from "../utils/amenityIcons.js";

const formatTenantWithLease = (tenant) => {
  if (!tenant) return tenant;
  const activeLease = tenant.leases && tenant.leases[0];
  const { leases, ...rest } = tenant;
  return {
    ...rest,
    rentAmount: tenant.rentAmount != null ? tenant.rentAmount : (activeLease?.rentAmount ?? null),
    securityDeposit: tenant.securityDeposit != null ? tenant.securityDeposit : (activeLease?.securityDeposit ?? null),
    contractStartDate: tenant.contractStartDate || (activeLease?.startDate ?? null),
    contractEndDate: tenant.contractEndDate || (activeLease?.endDate ?? null),
  };
};

const formatPropertyRoomTenants = (property) => {
  if (!property) return property;
  const formatRoom = (room) => {
    if (!room) return room;
    const formattedTenants = (room.tenants || []).map(formatTenantWithLease);
    return {
      ...room,
      tenants: formattedTenants,
      activeTenantsCount: formattedTenants.length,
    };
  };

  return {
    ...property,
    floors: (property.floors || []).map((floor) => ({
      ...floor,
      rooms: (floor.rooms || []).map(formatRoom),
    })),
    rooms: (property.rooms || []).map(formatRoom),
  };
};

// @desc    Get all properties
// @route   GET /api/properties
// @access  Private
export const getProperties = async (req, res) => {
  try {
    const { type, page = 1, limit = 100, search, createdById, vacant } = req.query;

    const where = {
      deletedAt: null,
    };
    
    // Role-based validation:
    // Guests and tenants can browse all active properties (or filter by specific admin if createdById is passed)
    if (!req.user || req.user.role === "tenant" || req.user.role === "customer" || req.user.role === "guest") {
      if (createdById) {
        where.createdById = createdById;
      }
    } else if (req.user.role !== "superadmin" && req.user.role !== "super_admin") {
      // Admins only see their own properties
      if (req.user.role === "staff") {
        const accessScopeIds = getAccessScopeIds(req.user);
        where.OR = [
          { createdById: { in: accessScopeIds } },
          { ownerId: { in: accessScopeIds } },
        ];
      } else {
        where.createdById = req.user.id;
      }
    } else if (createdById) {
      // Superadmin can filter by createdById
      where.createdById = createdById;
    }

    if (type && type.toLowerCase() !== "all") {
      const upperType = type.toUpperCase();
      if (upperType === "FLAT" || upperType === "APARTMENT") {
        where.type = "FLAT";
      } else if (upperType === "VILLA") {
        where.type = "VILLA";
      } else if (upperType === "STUDIO" || upperType === "OFFICE") {
        where.rooms = {
          some: {
            deletedAt: null,
            type: { contains: type, mode: "insensitive" },
          },
        };
      } else {
        where.type = upperType;
      }
    }

    const andConditions = [];

    if (vacant === "true") {
      andConditions.push({
        OR: [
          {
            rooms: {
              none: {
                deletedAt: null,
              },
            },
          },
          {
            rooms: {
              some: {
                deletedAt: null,
                tenants: {
                  none: {
                    status: "active",
                    isDeleted: false,
                  },
                },
              },
            },
          },
        ],
      });
    }

    // Unified search: match name or address
    if (search && search.trim()) {
      const q = search.trim();
      andConditions.push({
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { address: { contains: q, mode: "insensitive" } },
        ],
      });
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const properties = await prisma.property.findMany({
      where,
      include: {
        createdBy: {
          select: { name: true, employeeId: true },
        },
        floors: {
          where: { deletedAt: null },
          include: {
            rooms: {
              where: { deletedAt: null },
              include: {
                tenants: {
                  where: { deletedAt: null, status: "active", isDeleted: false },
                  select: {
                    id: true,
                    name: true,
                    email: true,
                    phone: true,
                    qatarId: true,
                    rentAmount: true,
                    securityDeposit: true,
                    status: true,
                    contractStartDate: true,
                    contractEndDate: true,
                    leases: {
                      where: { status: "active" },
                      select: {
                        rentAmount: true,
                        securityDeposit: true,
                        startDate: true,
                        endDate: true,
                      },
                      take: 1,
                    },
                  },
                },
              },
            },
          },
          orderBy: { number: "asc" }, // Sort floors
        },
        rooms: {
          where: { deletedAt: null, floorId: null },
          include: {
            tenants: {
              where: { deletedAt: null, status: "active", isDeleted: false },
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
                qatarId: true,
                rentAmount: true,
                securityDeposit: true,
                status: true,
                contractStartDate: true,
                contractEndDate: true,
                leases: {
                  where: { status: "active" },
                  select: {
                    rentAmount: true,
                    securityDeposit: true,
                    startDate: true,
                    endDate: true,
                  },
                  take: 1,
                },
              },
            },
          },
        },
        enquiries: {
          orderBy: { createdAt: "desc" },
        },
      },
      take: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit),
      orderBy: { createdAt: "desc" },
    });


    const count = await prisma.property.count({ where });

    const propertiesWithSignedImages = await Promise.all(
      properties.map(async (property) => {
        const formattedProperty = formatPropertyRoomTenants(property);
        const signedImages = await getPresignedFileUrls(formattedProperty.images || []);
        return {
          ...formattedProperty,
          images: signedImages,
        };
      })
    );

    res.status(200).json({
      success: true,
      count: propertiesWithSignedImages.length,
      total: count,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      properties: propertiesWithSignedImages,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching properties",
      error: error.message,
    });
  }
};

// @desc    Get single property
// @route   GET /api/properties/:id
// @access  Private
export const getPropertyById = async (req, res) => {
  try {
    const property = await prisma.property.findUnique({
      where: { id: req.params.id, deletedAt: null },
      include: {
        createdBy: {
          select: { name: true, employeeId: true },
        },
        floors: {
          where: { deletedAt: null },
          include: {
            rooms: {
              where: { deletedAt: null },
              include: {
                tenants: {
                  where: { deletedAt: null, status: "active", isDeleted: false },
                  include: {
                    leases: {
                      where: { status: "active" },
                      select: {
                        rentAmount: true,
                        securityDeposit: true,
                        startDate: true,
                        endDate: true,
                      },
                      take: 1,
                    },
                  },
                },
              },
            },
          },
          orderBy: { number: "asc" },
        },
        rooms: {
          where: { deletedAt: null, floorId: null },
          include: {
            tenants: {
              where: { deletedAt: null, status: "active", isDeleted: false },
              include: {
                leases: {
                  where: { status: "active" },
                  select: {
                    rentAmount: true,
                    securityDeposit: true,
                    startDate: true,
                    endDate: true,
                  },
                  take: 1,
                },
              },
            },
          },
        },
        enquiries: {
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!property) {
      return res.status(404).json({
        success: false,
        message: "Property not found",
      });
    }

    if (req.user?.role === "staff") {
      const accessScopeIds = getAccessScopeIds(req.user);
      if (
        !accessScopeIds.includes(property.createdById) &&
        !accessScopeIds.includes(property.ownerId)
      ) {
        return res.status(403).json({
          success: false,
          message: "You cannot access properties from another organization.",
        });
      }
    }

    const formattedProperty = formatPropertyRoomTenants(property);
    const signedImages = await getPresignedFileUrls(formattedProperty.images || []);

    res.status(200).json({
      success: true,
      property: {
        ...formattedProperty,
        images: signedImages,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error fetching property",
      error: error.message,
    });
  }
};

// @desc    Create new property with optional floors and rooms
// @route   POST /api/properties
// @access  Private (manage_properties)
export const createProperty = async (req, res) => {
  try {
    let {
      name,
      type,
      address,
      lat,
      long,
      country,
      state,
      city,
      pincode,
      managerName,
      managerPhone,
      managerEmail,
      floors,
      rooms,
      status,
      amenities,
      amenityIcons,
    } = req.body;

    // Parse JSON strings if sent via FormData
    if (typeof floors === "string") {
      try { floors = JSON.parse(floors); } catch (e) { floors = []; }
    }
    if (typeof rooms === "string") {
      try { rooms = JSON.parse(rooms); } catch (e) { rooms = []; }
    }
    if (typeof amenities === "string") {
      try { amenities = JSON.parse(amenities); } catch (e) { amenities = amenities.split(",").map(s => s.trim()).filter(Boolean); }
    }
    try {
      amenityIcons = parseAmenityIcons(amenityIcons);
    } catch {
      amenityIcons = null;
    }
    if (amenityIcons === null) {
      return res.status(400).json({
        success: false,
        message: "Amenity icon selections are invalid",
      });
    }

    let imagePaths = [];
    if (req.files && req.files.length > 0) {
      imagePaths = req.files.map((file) => {
        if (file.location) return file.location;
        // Construct relative URL for local uploads (assuming they go to uploads folder)
        const folder = req.baseUrl.includes("tenants") ? "tenants" : "general";
        return `/uploads/${folder}/${file.filename}`;
      });
    }

    // Validation
    const allRoomNames = new Set();

    if (floors && Array.isArray(floors)) {
      for (const floor of floors) {
        // Empty floor check removed to allow adding properties with empty floors

        for (const room of floor.rooms || []) {
          const normalizedName = room.number?.trim().toLowerCase();
          if (normalizedName) {
            if (allRoomNames.has(normalizedName)) {
              return res.status(400).json({
                success: false,
                message: `Duplicate unit name found: ${room.number}`,
              });
            }
            allRoomNames.add(normalizedName);
          }
        }
      }
    }

    const now = new Date().toISOString();

    const result = await prisma.$transaction(async (tx) => {
      // 1. Create Property
      const property = await tx.property.create({
        data: {
          name,
          type,
          address,
          lat: lat || null,
          long: long || null,
          country: country || null,
          state: state || null,
          city: city || null,
          pincode: pincode || null,
          managerName: managerName || req.user.name,
          managerPhone: managerPhone || req.user.phone,
          managerEmail: managerEmail || req.user.email,
          images: imagePaths,
          amenities: Array.isArray(amenities) ? amenities : [],
          amenityIcons: amenityIcons || {},
          createdById: req.user.id,
          ownerId:
            req.user.role === "staff"
              ? req.user.ownerId || req.user.createdById
              : undefined,
          updatedById: req.user.id,
          createdAt: now,
          updatedAt: now,
        },
      });

      if (status) {
        await tx.$executeRawUnsafe(
          'UPDATE properties SET status = $1 WHERE id = $2',
          status,
          property.id,
        );
      }

      // 2. Create nested structures
      if (floors && Array.isArray(floors)) {
        // Create floors and their rooms
        for (const floorData of floors) {
          // Create Floor
          const floor = await tx.floor.create({
            data: {
              number: floorData.number,
              propertyId: property.id,
              createdAt: now,
              updatedAt: now,
            },
          });

          // Create Rooms for this Floor
          if (floorData.rooms && floorData.rooms.length > 0) {
            await tx.room.createMany({
              data: floorData.rooms.map((room) => ({
                number: room.number,
                type:
                  room.type || (type === PropertyTypes.VILLA ? "Room" : "Flat"),
                floorName: floorData.number,
                floorId: floor.id, // Link to floor
                propertyId: property.id, // Link to property
                defaultRent:
                  room.rent != null
                    ? parseFloat(room.rent)
                    : room.defaultRent != null
                    ? parseFloat(room.defaultRent)
                    : room.rentAmount != null
                    ? parseFloat(room.rentAmount)
                    : null,
                defaultDeposit:
                  room.deposit != null
                    ? parseFloat(room.deposit)
                    : room.defaultDeposit != null
                    ? parseFloat(room.defaultDeposit)
                    : room.depositAmount != null
                    ? parseFloat(room.depositAmount)
                    : null,
                createdById: req.user.id,
                updatedById: req.user.id,
                createdAt: now,
                updatedAt: now,
              })),
            });
          }
        }
      }

      // Return the full property with relations
      return await tx.property.findUnique({
        where: { id: property.id },
        include: {
          floors: {
            where: { deletedAt: null },
            include: {
              rooms: {
                where: { deletedAt: null },
              },
            },
            orderBy: { number: "asc" },
          },
        },
      });
    });

    res.status(201).json({
      success: true,
      message: "Property created successfully",
      property: {
        ...result,
        status: status || result?.status || "Active",
      },
    });
  } catch (error) {
    console.error("Error creating property:", error);
    res.status(500).json({
      success: false,
      message: "Error creating property",
      error: error.message,
      stack: error.stack,
    });
  }
};

// @desc    Add floor to property
// @route   POST /api/properties/:id/floors
// @access  Private
export const addFloor = async (req, res) => {
  try {
    const { number } = req.body; // number is String now
    const propertyId = req.params.id;

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
    });
    if (!property) {
      return res
        .status(404)
        .json({ success: false, message: "Property not found" });
    }

    const floor = await prisma.floor.create({
      data: {
        number,
        propertyId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(201).json({
      success: true,
      message: "Floor added successfully",
      floor,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error adding floor",
      error: error.message,
    });
  }
};

// @desc    Add room to property (or floor)
// @route   POST /api/properties/:id/rooms
// @access  Private
export const addRoom = async (req, res) => {
  try {
    let {
      number,
      floorId,
      floorName,
      type,
      defaultRent,
      defaultDeposit,
      rent,
      deposit,
      amenities,
      amenityIcons,
    } = req.body;
    const propertyId = req.params.id;

    if (typeof amenities === "string") {
      try { amenities = JSON.parse(amenities); } catch (e) { amenities = amenities.split(",").map(s => s.trim()).filter(Boolean); }
    }
    try {
      amenityIcons = parseAmenityIcons(amenityIcons);
    } catch {
      amenityIcons = null;
    }
    if (amenityIcons === null) {
      return res.status(400).json({
        success: false,
        message: "Amenity icon selections are invalid",
      });
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
    });
    if (!property) {
      return res
        .status(404)
        .json({ success: false, message: "Property not found" });
    }

    // Validation
    if (!floorId) {
      return res.status(400).json({
        success: false,
        message: "Floor ID is required for properties structured with floors",
      });
    }

    const room = await prisma.room.create({
      data: {
        number,
        floorId: floorId || null,
        propertyId,
        floorName,
        type,
        amenities: Array.isArray(amenities) ? amenities : [],
        amenityIcons: amenityIcons || {},
        defaultRent:
          defaultRent != null
            ? parseFloat(defaultRent)
            : rent != null
            ? parseFloat(rent)
            : null,
        defaultDeposit:
          defaultDeposit != null
            ? parseFloat(defaultDeposit)
            : deposit != null
            ? parseFloat(deposit)
            : null,
        createdById: req.user.id,
        updatedById: req.user.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(201).json({
      success: true,
      message: "Room added successfully",
      room,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error adding room",
      error: error.message,
    });
  }
};

// @desc    Update room
// @route   PUT /api/rooms/:id
// @access  Private
export const updateRoom = async (req, res) => {
  try {
    let {
      number,
      floorName,
      type,
      status,
      defaultRent,
      defaultDeposit,
      rent,
      deposit,
      amenities,
      amenityIcons,
    } = req.body;

    if (typeof amenities === "string") {
      try { amenities = JSON.parse(amenities); } catch (e) { amenities = amenities.split(",").map(s => s.trim()).filter(Boolean); }
    }
    try {
      amenityIcons = parseAmenityIcons(amenityIcons);
    } catch {
      amenityIcons = null;
    }
    if (amenityIcons === null) {
      return res.status(400).json({
        success: false,
        message: "Amenity icon selections are invalid",
      });
    }

    const rentVal = defaultRent !== undefined ? defaultRent : rent;
    const depositVal = defaultDeposit !== undefined ? defaultDeposit : deposit;

    const room = await prisma.room.update({
      where: { id: req.params.id },
      data: {
        number,
        floorName,
        type,
        status,
        ...(Array.isArray(amenities) && { amenities }),
        ...(amenityIcons !== undefined && { amenityIcons }),
        ...(rentVal !== undefined && {
          defaultRent: rentVal != null ? parseFloat(rentVal) : null,
        }),
        ...(depositVal !== undefined && {
          defaultDeposit: depositVal != null ? parseFloat(depositVal) : null,
        }),
        updatedById: req.user.id,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Room updated successfully",
      room,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating room",
      error: error.message,
    });
  }
};

// @desc    Delete room
// @route   DELETE /api/rooms/:id
// @access  Private
export const deleteRoom = async (req, res) => {
  try {
    const roomId = req.params.id;

    // Check for active tenants
    const activeTenants = await prisma.tenant.count({
      where: {
        assignedRoomId: roomId,
        deletedAt: null,
        status: "active",
      },
    });

    if (activeTenants > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete room with active tenants",
      });
    }

    await prisma.room.update({
      where: { id: roomId },
      data: { deletedAt: new Date().toISOString() },
    });

    res.status(200).json({
      success: true,
      message: "Room deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting room",
      error: error.message,
    });
  }
};

// @desc    Update floor
// @route   PUT /api/floors/:id
// @access  Private
export const updateFloor = async (req, res) => {
  try {
    const { number } = req.body;

    const floor = await prisma.floor.update({
      where: { id: req.params.id },
      data: {
        number,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Floor updated successfully",
      floor,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error updating floor",
      error: error.message,
    });
  }
};

// @desc    Delete floor
// @route   DELETE /api/floors/:id
// @access  Private
export const deleteFloor = async (req, res) => {
  try {
    const floorId = req.params.id;

    // Check for active tenants in all rooms on this floor
    const activeTenants = await prisma.tenant.count({
      where: {
        assignedRoom: {
          floorId: floorId,
        },
        deletedAt: null,
        status: "active",
      },
    });

    if (activeTenants > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete floor with active tenants in its rooms",
      });
    }

    await prisma.floor.update({
      where: { id: floorId },
      data: { deletedAt: new Date().toISOString() },
    });

    res.status(200).json({
      success: true,
      message: "Floor deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting floor",
      error: error.message,
    });
  }
};
// @desc    Delete property
// @route   DELETE /api/properties/:id
// @access  Private
export const deleteProperty = async (req, res) => {
  try {
    const propertyId = req.params.id;

    // Check if property exists
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      include: {
        floors: {
          include: {
            rooms: {
              include: {
                tenants: {
                  where: { deletedAt: null, status: "active" },
                },
              },
            },
          },
        },
        rooms: {
          include: {
            tenants: {
              where: { deletedAt: null, status: "active" },
            },
          },
        },
      },
    });

    if (!property) {
      return res.status(404).json({
        success: false,
        message: "Property not found",
      });
    }

    // Check for active tenants
    let hasActiveTenants = false;

    // Check direct rooms (Villa)
    if (property.rooms) {
      for (const room of property.rooms) {
        if (room.tenants.length > 0) {
          hasActiveTenants = true;
          break;
        }
      }
    }

    // Check floors and their rooms (flat)
    if (!hasActiveTenants && property.floors) {
      for (const floor of property.floors) {
        if (floor.rooms) {
          for (const room of floor.rooms) {
            if (room.tenants.length > 0) {
              hasActiveTenants = true;
              break;
            }
          }
        }
        if (hasActiveTenants) break;
      }
    }

    if (hasActiveTenants) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete property with active tenants",
      });
    }

    // Delete everything in transaction (Soft Delete)
    await prisma.$transaction(async (tx) => {
      const now = new Date().toISOString();

      // Soft delete all rooms linked to this property
      await tx.room.updateMany({
        where: { propertyId },
        data: { deletedAt: now },
      });

      // Soft delete all floors linked to this property
      await tx.floor.updateMany({
        where: { propertyId },
        data: { deletedAt: now },
      });

      // Soft delete the property
      await tx.property.update({
        where: { id: propertyId },
        data: { deletedAt: now },
      });
    });

    res.status(200).json({
      success: true,
      message: "Property deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Error deleting property",
      error: error.message,
    });
  }
};

// @desc    Update property (Name, Address, Structure)
// @route   PUT /api/properties/:id
// @access  Private
export const updateProperty = async (req, res) => {
  try {
    let {
      name,
      address,
      lat,
      long,
      country,
      state,
      city,
      pincode,
      managerName,
      managerPhone,
      managerEmail,
      floors,
      rooms,
      status,
      amenities,
      amenityIcons,
      existingMedia,
    } = req.body;
    const propertyId = req.params.id;

    if (typeof amenities === "string") {
      try { amenities = JSON.parse(amenities); } catch (e) { amenities = amenities.split(",").map(s => s.trim()).filter(Boolean); }
    }
    try {
      amenityIcons = parseAmenityIcons(amenityIcons);
    } catch {
      amenityIcons = null;
    }
    if (amenityIcons === null) {
      return res.status(400).json({
        success: false,
        message: "Amenity icon selections are invalid",
      });
    }
    if (typeof floors === "string") {
      try {
        floors = JSON.parse(floors);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Property floor data is invalid",
        });
      }
    }
    if (typeof rooms === "string") {
      try {
        rooms = JSON.parse(rooms);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Property room data is invalid",
        });
      }
    }

    // Validation (re-validate structure)
    // We only validate the incoming structure. existingProperty checks are done inside to check type.
    const allRoomNames = new Set();

    // Prepare simple validation based on what's received.
    // Note: updateProperty receives the FULL structure from the frontend usually for these editors.
    // However, we need to know the TYPE to know how to validate.

    // Fetch existing property FIRST to check type
    const existingProperty = await prisma.property.findUnique({
      where: { id: propertyId },
      include: {
        rooms: {
          include: {
            tenants: {
              where: { deletedAt: null, status: "active" },
            },
          },
        },
        floors: {
          include: {
            rooms: {
              include: {
                tenants: {
                  where: { deletedAt: null, status: "active" },
                },
              },
            },
          },
        },
      },
    });

    if (!existingProperty) {
      return res.status(404).json({
        success: false,
        message: "Property not found",
      });
    }

    if (typeof existingMedia === "string") {
      try {
        existingMedia = JSON.parse(existingMedia);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Property media list is invalid",
        });
      }
    }

    if (existingMedia !== undefined && !Array.isArray(existingMedia)) {
      return res.status(400).json({
        success: false,
        message: "Property media must be a list",
      });
    }

    let mediaToSave;
    const storedMedia = Array.isArray(existingProperty.images)
      ? existingProperty.images
      : [];
    if (existingMedia !== undefined || req.files?.length) {
      const storedMediaByKey = new Map();
      for (const mediaUrl of storedMedia) {
        const key = extractS3Key(mediaUrl);
        if (key) storedMediaByKey.set(key, mediaUrl);
      }

      const requestedMedia = existingMedia ?? storedMedia;
      const retainedMedia = [];
      const retainedKeys = new Set();
      for (const mediaUrl of requestedMedia) {
        if (typeof mediaUrl !== "string") {
          return res.status(400).json({
            success: false,
            message: "Property media entries must be URLs",
          });
        }
        const key = extractS3Key(mediaUrl);
        const storedUrl = key ? storedMediaByKey.get(key) : null;
        if (!storedUrl) {
          return res.status(400).json({
            success: false,
            message: "One or more selected media files do not belong to this property",
          });
        }
        if (!retainedKeys.has(key)) {
          retainedMedia.push(storedUrl);
          retainedKeys.add(key);
        }
      }

      const uploadedMedia = (req.files || []).map((file) => {
        if (file.location) return file.location;
        const folder = req.baseUrl.includes("tenants") ? "tenants" : "general";
        return `/uploads/${folder}/${file.filename}`;
      });
      mediaToSave = [...retainedMedia, ...uploadedMedia];

      if (mediaToSave.length > 5) {
        return res.status(400).json({
          success: false,
          message: "A property can have up to 5 media files",
        });
      }
    }

    // Check if attempting to inactivate property with active tenants
    if (status && status.toLowerCase() === "inactive") {
      let hasActiveTenants = false;

      // Check direct rooms (Villa)
      if (existingProperty.rooms) {
        for (const room of existingProperty.rooms) {
          if (room.tenants && room.tenants.length > 0) {
            hasActiveTenants = true;
            break;
          }
        }
      }

      // Check floors and rooms (Flat)
      if (!hasActiveTenants && existingProperty.floors) {
        for (const floor of existingProperty.floors) {
          if (floor.rooms) {
            for (const room of floor.rooms) {
              if (room.tenants && room.tenants.length > 0) {
                hasActiveTenants = true;
                break;
              }
            }
          }
          if (hasActiveTenants) break;
        }
      }

      // Check direct tenant relation on property
      if (!hasActiveTenants) {
        const directActiveCount = await prisma.tenant.count({
          where: {
            propertyId: propertyId,
            deletedAt: null,
            status: "active",
          },
        });
        if (directActiveCount > 0) {
          hasActiveTenants = true;
        }
      }

      if (hasActiveTenants) {
        return res.status(400).json({
          success: false,
          message:
            "Cannot inactivate property because it has active tenants. Please vacate all tenants before inactivating.",
        });
      }
    }

    if (floors && Array.isArray(floors)) {
      for (const floor of floors) {
        if (floor.rooms && Array.isArray(floor.rooms)) {
          for (const room of floor.rooms) {
            const normalizedName = room.number?.trim().toLowerCase();
            if (normalizedName) {
              if (allRoomNames.has(normalizedName)) {
                return res.status(400).json({
                  success: false,
                  message: `Duplicate unit name found: ${room.number}`,
                });
              }
              allRoomNames.add(normalizedName);
            }
          }
        }
      }
    } else if (rooms && Array.isArray(rooms)) {
      for (const room of rooms) {
        const normalizedName = room.number?.trim().toLowerCase();
        if (normalizedName) {
          if (allRoomNames.has(normalizedName)) {
            return res.status(400).json({
              success: false,
              message: `Duplicate unit name found: ${room.number}`,
            });
          }
          allRoomNames.add(normalizedName);
        }
      }
    }

    const now = new Date().toISOString();

    await prisma.$transaction(async (tx) => {
      // 1. Update Property Details
      await tx.property.update({
        where: { id: propertyId },
        data: {
          name,
          address,
          ...(lat !== undefined && { lat: lat || null }),
          ...(long !== undefined && { long: long || null }),
          ...(country !== undefined && { country: country || null }),
          ...(state !== undefined && { state: state || null }),
          ...(city !== undefined && { city: city || null }),
          ...(pincode !== undefined && { pincode: pincode || null }),
          managerName,
          managerPhone,
          managerEmail,
          ...(mediaToSave !== undefined && { images: mediaToSave }),
          ...(Array.isArray(amenities) && { amenities }),
          ...(amenityIcons !== undefined && { amenityIcons }),
          updatedById: req.user.id,
          updatedAt: now,
        },
      });

      if (status !== undefined) {
        await tx.$executeRawUnsafe(
          'UPDATE properties SET status = $1 WHERE id = $2',
          status,
          propertyId,
        );
      }

      // 2. Sync Structure
      // Handle legacy direct rooms (for Villas created before structural unification)
      if (existingProperty.rooms && existingProperty.rooms.length > 0) {
        const legacyDirectRooms = existingProperty.rooms.filter(
          (r) => !r.floorId,
        );
        if (legacyDirectRooms.length > 0) {
          for (const room of legacyDirectRooms) {
            if (room.tenants.length > 0) {
              throw new Error(
                `Cannot update property because legacy room ${room.number} has an active tenant. Please remove tenant first.`,
              );
            }
          }
          await tx.room.updateMany({
            where: { id: { in: legacyDirectRooms.map((r) => r.id) } },
            data: { deletedAt: now },
          });
        }
      }

      // Sync Floors (Used by both Flat and Villa)
      if (floors && Array.isArray(floors)) {
        const incomingFloorIds = floors.filter((f) => f.id).map((f) => f.id);

        // Identify deletions
        const floorsToDelete = existingProperty.floors.filter(
          (f) => !incomingFloorIds.includes(f.id),
        );

        // Check for active tenants in deleted floors
        for (const floor of floorsToDelete) {
          for (const room of floor.rooms || []) {
            if (room.tenants.length > 0) {
              throw new Error(
                `Cannot delete floor ${floor.number} because room ${room.number} has an active tenant.`,
              );
            }
          }
        }

        // Delete floors
        if (floorsToDelete.length > 0) {
          const floorIdsToDelete = floorsToDelete.map((f) => f.id);
          await tx.room.updateMany({
            where: { floorId: { in: floorIdsToDelete } },
            data: { deletedAt: now },
          });
          await tx.floor.updateMany({
            where: { id: { in: floorIdsToDelete } },
            data: { deletedAt: now },
          });
        }

        // Upsert Floors
        for (const floorData of floors) {
          let floorId = floorData.id;

          if (floorId) {
            // Update Floor
            await tx.floor.update({
              where: { id: floorId },
              data: {
                number: floorData.number,
                updatedAt: now,
              },
            });
          } else {
            // Create Floor
            const newFloor = await tx.floor.create({
              data: {
                number: floorData.number,
                propertyId: propertyId,
                createdAt: now,
                updatedAt: now,
              },
            });
            floorId = newFloor.id;
          }

          // Sync Rooms for this Floor
          if (floorData.rooms && Array.isArray(floorData.rooms)) {
            const existingFloor = existingProperty.floors.find(
              (f) => f.id === floorId,
            );
            const existingRooms = existingFloor ? existingFloor.rooms : [];

            const incomingRoomIds = floorData.rooms
              .filter((r) => r.id)
              .map((r) => r.id);

            // Identify deletions
            const roomsToDelete = existingRooms.filter(
              (r) => !incomingRoomIds.includes(r.id),
            );

            for (const room of roomsToDelete) {
              if (room.tenants.length > 0) {
                throw new Error(
                  `Cannot delete unit ${room.number} in floor ${floorData.number} because it has an active tenant.`,
                );
              }
            }

            if (roomsToDelete.length > 0) {
              await tx.room.updateMany({
                where: { id: { in: roomsToDelete.map((r) => r.id) } },
                data: { deletedAt: now },
              });
            }

            // Upsert Rooms
            for (const roomData of floorData.rooms) {
              const defaultRentVal =
                roomData.rent != null
                  ? parseFloat(roomData.rent)
                  : roomData.defaultRent != null
                  ? parseFloat(roomData.defaultRent)
                  : roomData.rentAmount != null
                  ? parseFloat(roomData.rentAmount)
                  : null;
              const defaultDepositVal =
                roomData.deposit != null
                  ? parseFloat(roomData.deposit)
                  : roomData.defaultDeposit != null
                  ? parseFloat(roomData.defaultDeposit)
                  : roomData.depositAmount != null
                  ? parseFloat(roomData.depositAmount)
                  : null;

              if (
                roomData.id &&
                existingRooms.some((r) => r.id === roomData.id)
              ) {
                await tx.room.update({
                  where: { id: roomData.id },
                  data: {
                    number: roomData.number,
                    type: roomData.type,
                    defaultRent: defaultRentVal,
                    defaultDeposit: defaultDepositVal,
                    updatedById: req.user.id,
                    updatedAt: now,
                  },
                });
              } else {
                await tx.room.create({
                  data: {
                    number: roomData.number,
                    type:
                      roomData.type ||
                      (existingProperty.type === PropertyTypes.VILLA
                        ? "Room"
                        : "Flat"),
                    floorName: floorData.number,
                    floorId: floorId,
                    propertyId: propertyId,
                    defaultRent: defaultRentVal,
                    defaultDeposit: defaultDepositVal,
                    createdById: req.user.id,
                    updatedById: req.user.id,
                    createdAt: now,
                    updatedAt: now,
                  },
                });
              }
            }
          }
        }
      }
    });

    // Fetch updated property
    const updatedProperty = await prisma.property.findUnique({
      where: { id: propertyId },
      include: {
        floors: {
          where: { deletedAt: null },
          include: {
            rooms: {
              where: { deletedAt: null },
              include: {
                tenants: {
                  where: { deletedAt: null, status: "active" },
                },
              },
            },
          },
          orderBy: { number: "asc" },
        },
      },
    });

    res.status(200).json({
      success: true,
      message: "Property updated successfully",
      property: {
        ...updatedProperty,
        status: status || updatedProperty?.status || "Active",
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: error.message || "Error updating property",
      error: error.message,
    });
  }
};
