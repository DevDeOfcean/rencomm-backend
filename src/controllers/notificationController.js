import { prisma } from "../config/database.js";

// Helper to build where clause for current user or tenant
const getNotificationWhere = (req) => {
  if (req.user?.role === "admin" && (req.query?.all === "true" || req.query?.all === true)) {
    return {};
  }
  return {
    OR: [
      { userId: req.user.id },
      { tenantId: req.user.id },
    ],
  };
};

// @desc    Get user or tenant notifications
// @route   GET /api/notifications
// @access  Private
export const getNotifications = async (req, res) => {
  try {
    const { unreadOnly, limit = 50, page = 1 } = req.query;

    const baseWhere = getNotificationWhere(req);
    const where = { ...baseWhere };

    if (unreadOnly === "true" || unreadOnly === true) {
      where.isRead = false;
    }

    const take = parseInt(limit);
    const skip = (parseInt(page) - 1) * take;

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: {
          createdAt: "desc",
        },
        take,
        skip,
      }),
      prisma.notification.count({ where: baseWhere }),
      prisma.notification.count({
        where: {
          ...baseWhere,
          isRead: false,
        },
      }),
    ]);

    res.status(200).json({
      success: true,
      count: notifications.length,
      total,
      unreadCount,
      notifications,
    });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching notifications",
      error: error.message,
    });
  }
};

// @desc    Get unread notifications count
// @route   GET /api/notifications/unread-count
// @access  Private
export const getUnreadCount = async (req, res) => {
  try {
    const count = await prisma.notification.count({
      where: {
        ...getNotificationWhere(req),
        isRead: false,
      },
    });

    res.status(200).json({
      success: true,
      unreadCount: count,
    });
  } catch (error) {
    console.error("Error getting unread count:", error);
    res.status(500).json({
      success: false,
      message: "Error getting unread notification count",
      error: error.message,
    });
  }
};

// @desc    Mark a single notification as read
// @route   PUT /api/notifications/:id/read
// @access  Private
export const markAsRead = async (req, res) => {
  try {
    const notification = await prisma.notification.findUnique({
      where: { id: req.params.id },
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    if (notification.userId !== req.user.id && notification.tenantId !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const updatedNotification = await prisma.notification.update({
      where: { id: req.params.id },
      data: {
        isRead: true,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Notification marked as read",
      notification: updatedNotification,
    });
  } catch (error) {
    console.error("Error updating notification:", error);
    res.status(500).json({
      success: false,
      message: "Error updating notification",
      error: error.message,
    });
  }
};

// @desc    Mark all notifications as read
// @route   PUT /api/notifications/read-all
// @access  Private
export const markAllAsRead = async (req, res) => {
  try {
    const result = await prisma.notification.updateMany({
      where: {
        ...getNotificationWhere(req),
        isRead: false,
      },
      data: {
        isRead: true,
        updatedAt: new Date().toISOString(),
      },
    });

    res.status(200).json({
      success: true,
      message: "All notifications marked as read",
      count: result.count,
    });
  } catch (error) {
    console.error("Error marking all notifications as read:", error);
    res.status(500).json({
      success: false,
      message: "Error marking all notifications as read",
      error: error.message,
    });
  }
};

// @desc    Delete a notification
// @route   DELETE /api/notifications/:id
// @access  Private
export const deleteNotification = async (req, res) => {
  try {
    const notification = await prisma.notification.findUnique({
      where: { id: req.params.id },
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    if (notification.userId !== req.user.id && notification.tenantId !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }

    await prisma.notification.delete({
      where: { id: req.params.id },
    });

    res.status(200).json({
      success: true,
      message: "Notification deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting notification:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting notification",
      error: error.message,
    });
  }
};

// @desc    Clear all notifications
// @route   DELETE /api/notifications
// @access  Private
export const clearAllNotifications = async (req, res) => {
  try {
    const result = await prisma.notification.deleteMany({
      where: getNotificationWhere(req),
    });

    res.status(200).json({
      success: true,
      message: "All notifications cleared",
      count: result.count,
    });
  } catch (error) {
    console.error("Error clearing notifications:", error);
    res.status(500).json({
      success: false,
      message: "Error clearing notifications",
      error: error.message,
    });
  }
};
