import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// @desc    Get subscription for current user
// @route   GET /api/subscriptions/my
// @access  Private
export const getMySubscription = async (req, res) => {
    try {
        const userId = req.user.id;
        let subscription = await prisma.appSubscription.findFirst({
            where: { userId },
            orderBy: { createdAt: 'desc' }
        });

        // If no subscription exists, return a dummy active 'Free' plan
        if (!subscription) {
            subscription = {
                planName: 'Free Plan',
                amount: 0,
                status: 'Active',
                startDate: new Date().toISOString(),
                endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 10)).toISOString(),
            };
        }

        res.status(200).json({ success: true, subscription });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// @desc    Get payment history
// @route   GET /api/subscriptions/my/payments
// @access  Private
export const getMyPayments = async (req, res) => {
    try {
        const userId = req.user.id;
        const subscription = await prisma.appSubscription.findFirst({
            where: { userId },
            orderBy: { createdAt: 'desc' }
        });

        if (!subscription) {
            return res.status(200).json({ success: true, payments: [] });
        }

        const payments = await prisma.subscriptionPayment.findMany({
            where: { subscriptionId: subscription.id },
            orderBy: { paymentDate: 'desc' }
        });

        res.status(200).json({ success: true, payments });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};
