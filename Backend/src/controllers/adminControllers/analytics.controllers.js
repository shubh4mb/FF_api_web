import User from '../../models/user.model.js';
import Order from '../../models/order.model.js';
import CourierOrder from '../../models/courierOrder.model.js';
import ProductFlat from '../../models/productFlat.model.js';

function resolveSinceDate(daysParam, defaultDays = 30) {
  const days = Math.min(Math.max(parseInt(daysParam, 10) || defaultDays, 1), 365);
  const since = new Date();
  since.setDate(since.getDate() - days);
  return { days, since };
}

/**
 * GET /api/admin/analytics/customers?days=30
 * Customer growth over time + repeat-order rate across Try & Buy and Courier orders.
 */
export const getCustomerAnalytics = async (req, res) => {
  try {
    const { days, since } = resolveSinceDate(req.query.days, 30);

    const [totalCustomers, newCustomersInPeriod, growthByDay, tnbUserCounts, courierUserCounts] =
      await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ createdAt: { $gte: since } }),
        User.aggregate([
          { $match: { createdAt: { $gte: since } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              newUsers: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        Order.aggregate([
          { $match: { orderStatus: { $nin: ['cancelled', 'rejected'] }, userId: { $ne: null } } },
          { $group: { _id: '$userId', count: { $sum: 1 } } },
        ]),
        CourierOrder.aggregate([
          { $match: { orderStatus: { $nin: ['cancelled', 'rejected'] }, userId: { $ne: null } } },
          { $group: { _id: '$userId', count: { $sum: 1 } } },
        ]),
      ]);

    const orderCountByUser = new Map();
    for (const row of [...tnbUserCounts, ...courierUserCounts]) {
      const uid = String(row._id);
      orderCountByUser.set(uid, (orderCountByUser.get(uid) || 0) + row.count);
    }

    const orderingCustomers = orderCountByUser.size;
    let repeatCustomers = 0;
    for (const cnt of orderCountByUser.values()) {
      if (cnt >= 2) repeatCustomers += 1;
    }
    const repeatRatePct =
      orderingCustomers > 0 ? Number(((repeatCustomers / orderingCustomers) * 100).toFixed(1)) : 0;

    return res.status(200).json({
      days,
      summary: {
        totalCustomers,
        newCustomersInPeriod,
        orderingCustomers,
        repeatCustomers,
        repeatRatePct,
      },
      growthByDay: growthByDay.map((d) => ({ date: d._id, newUsers: d.newUsers })),
    });
  } catch (error) {
    console.error('Error in getCustomerAnalytics:', error);
    return res.status(500).json({ message: 'Failed to compute customer analytics' });
  }
};

/**
 * GET /api/admin/analytics/riders?days=30
 * Rider delivery completion rates & SLA duration metrics.
 */
export const getRiderSlaAnalytics = async (req, res) => {
  try {
    const { days, since } = resolveSinceDate(req.query.days, 30);

    const riderStats = await Order.aggregate([
      {
        $match: {
          createdAt: { $gte: since },
          deliveryRiderId: { $ne: null },
        },
      },
      {
        $project: {
          deliveryRiderId: 1,
          orderStatus: 1,
          durationMinutes: {
            $divide: [{ $subtract: ['$updatedAt', '$createdAt'] }, 60000],
          },
        },
      },
      {
        $group: {
          _id: '$deliveryRiderId',
          assigned: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ['$orderStatus', 'completed'] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $in: ['$orderStatus', ['cancelled', 'rejected']] }, 1, 0] },
          },
          avgCompletedMinutes: {
            $avg: {
              $cond: [{ $eq: ['$orderStatus', 'completed'] }, '$durationMinutes', null],
            },
          },
        },
      },
      {
        $lookup: {
          from: 'deliveryriders',
          localField: '_id',
          foreignField: '_id',
          as: 'rider',
        },
      },
      {
        $addFields: {
          riderDoc: { $arrayElemAt: ['$rider', 0] },
        },
      },
      {
        $project: {
          riderId: '$_id',
          name: { $ifNull: ['$riderDoc.fullName', 'Rider'] },
          phone: { $ifNull: ['$riderDoc.phone', ''] },
          assigned: 1,
          completed: 1,
          cancelled: 1,
          avgCompletedMinutes: { $round: [{ $ifNull: ['$avgCompletedMinutes', 0] }, 1] },
        },
      },
      { $sort: { completed: -1, assigned: -1 } },
      { $limit: 50 },
    ]);

    let totalAssigned = 0;
    let totalCompleted = 0;
    let totalCancelled = 0;
    let weightedMinutes = 0;

    const riders = riderStats.map((r) => {
      totalAssigned += r.assigned;
      totalCompleted += r.completed;
      totalCancelled += r.cancelled;
      weightedMinutes += (r.avgCompletedMinutes || 0) * r.completed;

      return {
        ...r,
        completionRatePct:
          r.assigned > 0 ? Number(((r.completed / r.assigned) * 100).toFixed(1)) : 0,
      };
    });

    return res.status(200).json({
      days,
      summary: {
        totalAssigned,
        totalCompleted,
        totalCancelled,
        completionRatePct:
          totalAssigned > 0 ? Number(((totalCompleted / totalAssigned) * 100).toFixed(1)) : 0,
        avgCompletionMinutes:
          totalCompleted > 0 ? Number((weightedMinutes / totalCompleted).toFixed(1)) : 0,
      },
      riders,
    });
  } catch (error) {
    console.error('Error in getRiderSlaAnalytics:', error);
    return res.status(500).json({ message: 'Failed to compute rider SLA analytics' });
  }
};

/**
 * GET /api/admin/analytics/returns?days=30
 * Product & category-level Try & Buy return rates.
 */
export const getProductCategoryReturnAnalytics = async (req, res) => {
  try {
    const { days, since } = resolveSinceDate(req.query.days, 30);

    const itemAgg = await Order.aggregate([
      {
        $match: {
          createdAt: { $gte: since },
          orderStatus: { $in: ['completed', 'returned', 'return_in_progress'] },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          name: { $first: '$items.name' },
          totalOrdered: { $sum: { $ifNull: ['$items.quantity', 1] } },
          returnedCount: {
            $sum: {
              $cond: [
                { $in: ['$items.status', ['returned', 'return_requested']] },
                { $ifNull: ['$items.quantity', 1] },
                0,
              ],
            },
          },
        },
      },
      { $sort: { totalOrdered: -1 } },
      { $limit: 200 },
    ]);

    const productIds = itemAgg.map((i) => String(i._id)).filter(Boolean);
    const flatDocs = productIds.length
      ? await ProductFlat.find({ styleGroupId: { $in: productIds } })
          .select('styleGroupId name categoryId')
          .populate('categoryId', 'name')
          .lean()
      : [];

    const metaByGroup = new Map();
    for (const fp of flatDocs) {
      const key = String(fp.styleGroupId);
      if (!metaByGroup.has(key)) {
        metaByGroup.set(key, {
          name: fp.name,
          categoryId: fp.categoryId?._id ? String(fp.categoryId._id) : 'uncategorized',
          categoryName: fp.categoryId?.name || 'Uncategorized',
        });
      }
    }

    const catMap = new Map();
    let totalOrderedAll = 0;
    let totalReturnedAll = 0;

    const products = itemAgg.map((row) => {
      const meta = metaByGroup.get(String(row._id));
      const catId = meta?.categoryId || 'uncategorized';
      const catName = meta?.categoryName || 'Uncategorized';

      totalOrderedAll += row.totalOrdered;
      totalReturnedAll += row.returnedCount;

      if (!catMap.has(catId)) {
        catMap.set(catId, { categoryId: catId, categoryName: catName, totalOrdered: 0, returnedCount: 0 });
      }
      const cEntry = catMap.get(catId);
      cEntry.totalOrdered += row.totalOrdered;
      cEntry.returnedCount += row.returnedCount;

      return {
        productId: row._id,
        name: meta?.name || row.name || 'Product',
        categoryName: catName,
        totalOrdered: row.totalOrdered,
        returnedCount: row.returnedCount,
        returnRatePct:
          row.totalOrdered > 0 ? Number(((row.returnedCount / row.totalOrdered) * 100).toFixed(1)) : 0,
      };
    });

    const byCategory = Array.from(catMap.values())
      .map((c) => ({
        ...c,
        returnRatePct:
          c.totalOrdered > 0 ? Number(((c.returnedCount / c.totalOrdered) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.returnRatePct - a.returnRatePct || b.totalOrdered - a.totalOrdered);

    const topReturnedProducts = products
      .filter((p) => p.returnedCount > 0)
      .sort((a, b) => b.returnRatePct - a.returnRatePct || b.returnedCount - a.returnedCount)
      .slice(0, 25);

    return res.status(200).json({
      days,
      summary: {
        totalOrderedItems: totalOrderedAll,
        totalReturnedItems: totalReturnedAll,
        overallReturnRatePct:
          totalOrderedAll > 0 ? Number(((totalReturnedAll / totalOrderedAll) * 100).toFixed(1)) : 0,
      },
      byCategory,
      topReturnedProducts,
    });
  } catch (error) {
    console.error('Error in getProductCategoryReturnAnalytics:', error);
    return res.status(500).json({ message: 'Failed to compute product/category return analytics' });
  }
};
