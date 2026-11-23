import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PLAN_LIMITS = {
  'Basic Plan': { properties: 5, tenants: 20, tenantManagement: false },
  'Pro Plan': { properties: 20, tenants: 100, tenantManagement: true },
  'Enterprise Plan': { properties: Infinity, tenants: Infinity, tenantManagement: true },
};

export const checkSubscriptionLimit = (action) => {
  return async (req, res, next) => {
    try {
      const userId = req.user.id;
      
      // Admin users bypass subscription checks
      if (req.user.role === 'admin') {
        return next();
      }
      
      // Get active subscription
      let subscription = await prisma.appSubscription.findFirst({
        where: { 
          userId,
          status: 'Active',
        },
        orderBy: { createdAt: 'desc' }
      });

      if (!subscription) {
        return res.status(403).json({
          success: false,
          message: 'No active subscription found. Please subscribe to a plan to perform this action.'
        });
      }

      // Check if subscription expired
      if (new Date(subscription.endDate) < new Date()) {
         return res.status(403).json({
          success: false,
          message: 'Your subscription has expired. Please renew your plan.'
        });
      }

      const planLimits = PLAN_LIMITS[subscription.planName] || PLAN_LIMITS['Basic Plan'];

      if (action === 'add_property') {
        const propertyCount = await prisma.property.count({
          where: { createdById: userId, deletedAt: null }
        });

        if (propertyCount >= planLimits.properties) {
          return res.status(403).json({
            success: false,
            message: `Subscription limit reached. Your ${subscription.planName} allows up to ${planLimits.properties} properties. Please upgrade your plan.`
          });
        }
      } else if (action === 'add_tenant') {
        const tenantCount = await prisma.tenant.count({
          where: { createdById: userId, deletedAt: null }
        });

        if (tenantCount >= planLimits.tenants) {
          return res.status(403).json({
            success: false,
            message: `Subscription limit reached. Your ${subscription.planName} allows up to ${planLimits.tenants} tenants. Please upgrade your plan.`
          });
        }
      } else if (action === 'manage_tenants') {
         if (!planLimits.tenantManagement) {
            return res.status(403).json({
              success: false,
              message: `Feature not available. Your ${subscription.planName} does not include Tenant Management. Please upgrade to Pro or Enterprise plan.`
            });
         }
      }

      next();
    } catch (error) {
      console.error('Subscription Check Error:', error);
      res.status(500).json({ success: false, message: 'Server error during subscription check' });
    }
  };
};
