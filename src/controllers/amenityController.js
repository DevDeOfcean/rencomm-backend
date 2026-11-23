import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// @desc    Add a new amenity to a tenant
// @route   POST /api/tenants/:id/amenities
// @access  Private
export const addAmenity = async (req, res) => {
    try {
        const { id: tenantId } = req.params;
        const { description, providedAt } = req.body;

        if (!description || !providedAt) {
            return res.status(400).json({
                success: false,
                message: 'Please provide both description and providedAt date',
            });
        }

        const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });

        if (!tenant) {
            return res.status(404).json({
                success: false,
                message: 'Tenant not found',
            });
        }

        const amenity = await prisma.tenantAmenity.create({
            data: {
                description,
                providedAt, // UTC ISO string expected
                tenantId,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            },
        });

        res.status(201).json({
            success: true,
            amenity,
        });
    } catch (error) {
        console.error('Error adding amenity:', error);
        res.status(500).json({
            success: false,
            message: 'Server error while adding amenity',
            error: error.message,
        });
    }
};

// @desc    Remove an amenity from a tenant
// @route   DELETE /api/tenants/:id/amenities/:amenityId
// @access  Private
export const removeAmenity = async (req, res) => {
    try {
        const { id: tenantId, amenityId } = req.params;

        const amenity = await prisma.tenantAmenity.findUnique({
            where: { id: amenityId },
        });

        if (!amenity) {
            return res.status(404).json({
                success: false,
                message: 'Amenity not found',
            });
        }

        if (amenity.tenantId !== tenantId) {
            return res.status(400).json({
                success: false,
                message: 'Amenity does not belong to this tenant',
            });
        }

        await prisma.tenantAmenity.delete({
            where: { id: amenityId },
        });

        res.status(200).json({
            success: true,
            message: 'Amenity removed successfully',
        });
    } catch (error) {
        console.error('Error removing amenity:', error);
        res.status(500).json({
            success: false,
            message: 'Server error while removing amenity',
            error: error.message,
        });
    }
};

// @desc    Update an amenity
// @route   PUT /api/tenants/:id/amenities/:amenityId
// @access  Private
export const updateAmenity = async (req, res) => {
    try {
        const { id: tenantId, amenityId } = req.params;
        const { description, providedAt } = req.body;

        const amenity = await prisma.tenantAmenity.findUnique({
            where: { id: amenityId },
        });

        if (!amenity) {
            return res.status(404).json({
                success: false,
                message: 'Amenity not found',
            });
        }

        if (amenity.tenantId !== tenantId) {
            return res.status(400).json({
                success: false,
                message: 'Amenity does not belong to this tenant',
            });
        }

        const updatedAmenity = await prisma.tenantAmenity.update({
            where: { id: amenityId },
            data: {
                description: description || amenity.description,
                providedAt: providedAt || amenity.providedAt,
                updatedAt: new Date().toISOString(),
            },
        });

        res.status(200).json({
            success: true,
            amenity: updatedAmenity,
        });
    } catch (error) {
        console.error('Error updating amenity:', error);
        res.status(500).json({
            success: false,
            message: 'Server error while updating amenity',
            error: error.message,
        });
    }
};

// @desc    Get all global amenities
// @route   GET /api/amenities
// @access  Private
export const getAmenities = async (req, res) => {
    try {
        const amenities = await prisma.amenity.findMany({
            orderBy: { createdAt: 'desc' }
        });
        res.status(200).json({ success: true, count: amenities.length, amenities });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// @desc    Create global amenity
// @route   POST /api/amenities
// @access  Private
export const createAmenity = async (req, res) => {
    try {
        const { name, category } = req.body;
        const amenity = await prisma.amenity.create({
            data: {
                name,
                category,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            }
        });
        res.status(201).json({ success: true, amenity });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// @desc    Update global amenity
// @route   PUT /api/amenities/:id
// @access  Private
export const updateGlobalAmenity = async (req, res) => {
    try {
        const { name, category } = req.body;
        const amenity = await prisma.amenity.update({
            where: { id: req.params.id },
            data: {
                name,
                category,
                updatedAt: new Date().toISOString(),
            }
        });
        res.status(200).json({ success: true, amenity });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// @desc    Delete global amenity
// @route   DELETE /api/amenities/:id
// @access  Private
export const deleteGlobalAmenity = async (req, res) => {
    try {
        await prisma.amenity.delete({ where: { id: req.params.id } });
        res.status(200).json({ success: true, message: 'Amenity deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

