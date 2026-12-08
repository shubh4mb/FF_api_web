// src/helperFns/merchantFns.js
import { redis, inMemoryIndex } from "../config/redisConfig.js";

// Set Merchant Meta
export async function setMerchantMeta(merchantId, obj) {
    const flat = { ...obj };
    for (const k in flat) {
        flat[k] = String(flat[k]);
    }
    if (Object.keys(flat).length) {
        await redis.hSet(`merchant:${merchantId}:meta`, flat);
        inMemoryIndex.add(`merchant:${merchantId}:meta`);
    }
}

export async function getMerchantMeta(merchantId) {
    try {
        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Redis timeout')), 400)
        );
        const rawMeta = await Promise.race([
            redis.hGetAll(`merchant:${merchantId}:meta`),
            timeoutPromise
        ]);
        const meta = { ...rawMeta };
        if (meta.isOnline !== undefined) meta.isOnline = meta.isOnline === 'true';
        if (meta.lastSeenAt !== undefined) meta.lastSeenAt = parseInt(meta.lastSeenAt, 10) || Date.now();
        return meta;
    } catch (err) {
        return {};
    }
}

/**
 * Invalidates geohash-keyed nearby warehouse and merchant caches so online/offline
 * toggles take effect immediately in customer discovery endpoints.
 */
export async function invalidateNearbyWarehouseCache() {
    try {
        const [whKeys, merchKeys] = await Promise.all([
            redis.keys("tb:warehouses:*"),
            redis.keys("tb:merchants:v3:*"),
        ]);
        const allKeys = [...(whKeys || []), ...(merchKeys || [])];
        if (allKeys.length > 0) {
            await Promise.all(allKeys.map((k) => redis.del(k)));
        }
    } catch (err) {
        console.warn("[Cache] Failed to invalidate nearby warehouse cache:", err?.message);
    }
}

/**
 * Synchronizes a warehouse's effective online state to all of its operator Merchant
 * accounts, Redis metadata, Socket.IO rooms, and invalidates nearby discovery caches.
 *
 * @param {object} params
 * @param {string|import('mongoose').Types.ObjectId} params.warehouseId
 * @param {boolean} params.isOnline
 * @param {string|null} [params.warehouseName]
 */
export async function syncWarehouseOnlineState({ warehouseId, isOnline, warehouseName = null }) {
    if (!warehouseId) return;
    const onlineFlag = Boolean(isOnline);

    try {
        const Merchant = (await import("../models/merchant.model.js")).default;
        const operators = await Merchant.find({
            accountType: "warehouse",
            warehouseId,
        })
            .select("_id shopName")
            .lean();

        if (operators.length > 0) {
            await Merchant.updateMany(
                { accountType: "warehouse", warehouseId },
                { $set: { isOnline: onlineFlag } }
            );

            await Promise.all(
                operators.map((op) =>
                    setMerchantMeta(op._id.toString(), { isOnline: String(onlineFlag) }).catch(() => {})
                )
            );
        }

        try {
            const { getIO } = await import("../config/socket.js");
            const io = getIO();
            if (io) {
                const whRoom = `warehouse:${warehouseId.toString()}`;
                io.to(whRoom).emit("onlineStatusUpdated", {
                    warehouseId: warehouseId.toString(),
                    isOnline: onlineFlag,
                });

                for (const op of operators) {
                    const opId = op._id.toString();
                    io.to(`merchant:${opId}`).emit("onlineStatusUpdated", {
                        merchantId: opId,
                        warehouseId: warehouseId.toString(),
                        isOnline: onlineFlag,
                    });
                    const statusPayload = {
                        merchantId: opId,
                        warehouseId: warehouseId.toString(),
                        shopName: op.shopName || warehouseName,
                        isOnline: onlineFlag,
                        updatedAt: new Date().toISOString(),
                    };
                    io.to("admin").emit("admin:merchantStatusChanged", statusPayload);
                    io.to("admin:orders").emit("admin:merchantStatusChanged", statusPayload);
                }
            }
        } catch (socketErr) {
            console.warn("Socket notification skipped in syncWarehouseOnlineState:", socketErr?.message);
        }
    } catch (err) {
        console.error("Error syncing warehouse operator online state:", err?.message);
    }

    await invalidateNearbyWarehouseCache();
}
