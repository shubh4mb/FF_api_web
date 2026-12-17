import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Merchant from "../../models/merchant.model.js";
import Brand from "../../models/brand.model.js";
import { sendMail, sendOtpEmail } from '../../services/mail.service.js';
import Zone from "../../models/zone.model.js";
import Hub from "../../models/hub.model.js";
import dotenv from 'dotenv';
dotenv.config();
import { storageService } from '../../services/storage.service.js';
import { isBackendInTestMode, isTestMerchant } from '../../helperFns/testModeHelper.js';
const jwt_secret = "hehe"
const generateOtp = () => Math.floor(100000 + Math.random() * 900000).toString();

export const sendEmailOtp = async (req, res) => {
  console.log(req.body);
  try {
    const { email, password, phoneNumber } = req.body;

    if (!email) return res.status(400).json({ message: "Email is required" });

    const otp = generateOtp();
    const expiry = Date.now() + 5 * 60 * 1000;

    let merchant = await Merchant.findOne({ email });
    if (!merchant) {
      merchant = new Merchant({ email, isActive: false });
    }

    // Store hashed password if provided during initial signup
    if (password) {
      merchant.password = await bcrypt.hash(password, 10);
    }

    // Store phone number if provided during initial signup  
    if (phoneNumber) {
      merchant.phoneNumber = phoneNumber;
    }

    merchant.emailOtp = otp;
    merchant.emailOtpExpiry = expiry;
    await merchant.save();

    await sendMail(
      email,
      "Your OTP Code",
      `Your FlashFits OTP is ${otp}. It expires in 5 minutes.`
    );

    res.status(200).json({ otp, message: "OTP sent successfully" });
  } catch (err) {
    console.error("Error sending OTP:", err);
    res.status(500).json({ message: "Failed to send OTP", error: err.message });
  }
};


export const verifyEmailOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ message: 'Email and OTP required' });
    }

    const merchant = await Merchant.findOne({ email });
    if (!merchant) {
      return res.status(404).json({ message: 'Merchant not found..........' });
    }

    if (merchant.emailOtp !== otp || Date.now() > merchant.emailOtpExpiry) {
      return res.status(400).json({ message: 'Invalid or expired OTP' });
    }

    // OTP valid → clear OTP, create/activate merchant record
    merchant.emailOtp = undefined;
    merchant.emailOtpExpiry = undefined;
    await merchant.save();

    const token = jwt.sign(
      { id: merchant._id, email: merchant.email },
      process.env.JWT_SECRET,
      { expiresIn: "15m" } 
    );

    const refreshToken = jwt.sign(
      { id: merchant._id },
      process.env.JWT_SECRET,
      { expiresIn: "30d" }
    );

    res.cookie('merchantRefreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });

    res.status(200).json({
      message: "Email verified successfully",
      refreshToken,
      merchant: {
        _id: merchant._id,
        email: merchant.email,
        zoneId: merchant.zoneId,
        accountType: merchant.accountType || 'merchant',
        warehouseId: merchant.warehouseId || null,
      },
      token, // ✅ send token to frontend
    });
  } catch (error) {
    console.error('OTP verification failed:', error);
    res.status(500).json({ message: 'OTP verification failed' });
  }
};


export const registerPhone = async (req, res) => {
  try {
    const { phoneNumber } = req.body;
    if (!phoneNumber) return res.status(400).json({ message: "Phone number is required" });

    const existingMerchant = await Merchant.findOne({ phoneNumber });
    if (existingMerchant) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    const merchant = new Merchant({
      phoneNumber,
      email: false // 👈 force undefined 
    });

    await merchant.save();

    res.status(201).json({
      message: "Phone number registered successfully",
      merchant,
    });
  } catch (error) {
    console.error("Error saving phone:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

export const toggleMerchantOnlineStatus = async (req, res) => {
  try {
    const { merchantId } = req.params;
    const { isOnline } = req.body;

    const merchant = await Merchant.findById(merchantId);

    if (!merchant) {
      return res.status(404).json({ success: false, message: "Merchant not found" });
    }

    const inTestMode = await isBackendInTestMode();
    const isWarehouseOperator = merchant.accountType === 'warehouse' && Boolean(merchant.warehouseId);
    // Safety check: Only merchants in a Try & Buy zone (or warehouse operators) can toggle online status
    if (!merchant.zoneId && !isWarehouseOperator && !inTestMode) {
      return res.status(403).json({
        success: false,
        message: "Online toggle is only available for merchants in Try & Buy zones."
      });
    }

    const nextOnline = !!isOnline;

    if (isWarehouseOperator) {
      const Warehouse = (await import("../../models/warehouse.model.js")).default;
      const wh = await Warehouse.findById(merchant.warehouseId).select("isActive name").lean();
      if (!wh || wh.isActive === false) {
        return res.status(403).json({
          success: false,
          message: "This warehouse is deactivated by admin and cannot go online."
        });
      }

      await Warehouse.findByIdAndUpdate(merchant.warehouseId, {
        $set: { isOnline: nextOnline },
      });

      const { syncWarehouseOnlineState } = await import("../../helperFns/merchantFns.js");
      await syncWarehouseOnlineState({
        warehouseId: merchant.warehouseId,
        isOnline: nextOnline,
        warehouseName: wh.name || merchant.shopName,
      });

      return res.status(200).json({
        success: true,
        message: `Warehouse is now ${nextOnline ? 'online' : 'offline'}`,
        isOnline: nextOnline,
        warehouseId: merchant.warehouseId,
      });
    }

    merchant.isOnline = nextOnline;
    await merchant.save();

    // Sync to Redis
    try {
      const { setMerchantMeta } = await import("../../helperFns/merchantFns.js");
      await setMerchantMeta(merchantId, { isOnline: String(nextOnline) });
    } catch (redisErr) {
      console.error("Failed to sync toggle to Redis:", redisErr);
    }

    // Real-time socket broadcast to merchant clients (website & mobile app) and admin
    try {
      const { getIO } = await import("../../config/socket.js");
      const io = getIO();
      if (io) {
        io.to(`merchant:${merchantId}`).emit("onlineStatusUpdated", {
          merchantId,
          isOnline: merchant.isOnline,
        });

        const statusPayload = {
          merchantId,
          shopName: merchant.shopName,
          isOnline: merchant.isOnline,
          updatedAt: new Date().toISOString(),
        };
        io.to("admin").emit("admin:merchantStatusChanged", statusPayload);
        io.to("admin:orders").emit("admin:merchantStatusChanged", statusPayload);
        console.log(`📡 Broadcasted onlineStatusUpdated for merchant ${merchantId}: isOnline = ${merchant.isOnline}`);
      }
    } catch (socketErr) {
      console.warn("Socket notification skipped in toggleMerchantOnlineStatus:", socketErr?.message);
    }

    res.status(200).json({
      success: true,
      message: `Merchant is now ${merchant.isOnline ? 'online' : 'offline'}`,
      isOnline: merchant.isOnline
    });
  } catch (error) {
    console.error("Toggle online status error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getMerchantByEmail = async (req, res) => {
  try {
    const { email } = req.params;
    console.log(email, 'email');

    const merchant = await Merchant.findOne({ email });
    if (!merchant) return res.status(404).json({ success: false, message: 'Merchant not found11------' });

    res.json({ success: true, merchant });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateMerchantShopDetails = async (req, res) => {
  try {
    const { merchantId } = req.params;
    let { shopName, shopDescription, category, genderCategory, ownerName, managerName, managerPhoneNumber, managerEmail, latitude, longitude, pickupContactNumber, storeMobileNumber } = req.body;

    // Sanitize genderCategory: handle array or comma-separated string
    if (genderCategory) {
      if (typeof genderCategory === 'string') {
        genderCategory = genderCategory.split(',').map(item => item.trim());
      } else if (!Array.isArray(genderCategory)) {
        genderCategory = [genderCategory];
      }
    }

    // Sanitize category: handle array or comma-separated string
    if (category) {
      if (typeof category === 'string') {
        category = category.split(',').map(item => item.trim());
      } else if (!Array.isArray(category)) {
        category = [category];
      }
    }

    // Parse address (string or form-data or object)
    let addressObj = {};
    if (req.body.address) {
      if (typeof req.body.address === 'string') {
        try {
          addressObj = JSON.parse(req.body.address);
        } catch {
          addressObj = {
            street: req.body["address[street]"] || "",
            city: req.body["address[city]"] || "",
            state: req.body["address[state]"] || "",
            postalCode: req.body["address[postalCode]"] || "",
            landmark: req.body["address[landmark]"] || "",
            note: req.body["address[note]"] || "",
          };
        }
      } else if (typeof req.body.address === 'object' && req.body.address !== null) {
        addressObj = req.body.address;
      }
    } else {
      addressObj = {
        street: req.body["address[street]"] || "",
        city: req.body["address[city]"] || "",
        state: req.body["address[state]"] || "",
        postalCode: req.body["address[postalCode]"] || "",
        landmark: req.body["address[landmark]"] || "",
        note: req.body["address[note]"] || "",
      };
    }

    // Extract coordinates
    const lat = latitude || addressObj.latitude || addressObj.location?.coordinates?.[1] || req.body["address[latitude]"];
    const lng = longitude || addressObj.longitude || addressObj.location?.coordinates?.[0] || req.body["address[longitude]"];

    if (!lat || !lng) {
      return res.status(400).json({
        success: false,
        message: "Location (latitude & longitude) is required to update shop details.",
      });
    }

    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);

    if (isNaN(latNum) || isNaN(lngNum)) {
      return res.status(400).json({
        success: false,
        message: "Invalid latitude or longitude values.",
      });
    }

    // Build final address with GeoJSON Point
    const finalAddress = {
      ...addressObj,
      latitude: latNum,
      longitude: lngNum,
      location: {
        type: "Point",
        coordinates: [lngNum, latNum], // [longitude, latitude] — MongoDB standard
      },
    };

    let enableCourierDelivery = req.body.enableCourierDelivery === 'true' || req.body.enableCourierDelivery === true;
    let shipsWithinHours = req.body.shipsWithinHours ? Number(req.body.shipsWithinHours) : undefined;
    let acceptsReturns = req.body.acceptsReturns === 'true' || req.body.acceptsReturns === true;


    let zone = await Zone.findOne({
      boundary: {
        $geoIntersects: {
          $geometry: {
            type: "Point",
            coordinates: [lngNum, latNum],
          },
        },
      },
    });

    // Fallback: If not exactly inside, check if they are within 200 meters of the boundary
    if (!zone) {
      zone = await Zone.findOne({
        boundary: {
          $near: {
            $geometry: {
              type: "Point",
              coordinates: [lngNum, latNum],
            },
            $maxDistance: 200 // 200 meters buffer
          }
        }
      });
    }

    let zoneName = null;
    let zoneId = null;
    let isZoneLive = false;

    if (zone) {
      // Inside Try & Buy Zone
      zoneName = zone.zoneName;
      zoneId = zone._id;
      isZoneLive = zone.status === "Active";

      // If they optionally chose courier delivery, ensure they provided the required conditions
      if (enableCourierDelivery && !shipsWithinHours) {
        return res.status(400).json({
          success: false,
          message: "To enable Courier Delivery, you must specify shipping hours."
        });
      }
    } else {
      // Outside Try & Buy Zone: Try to find a hub, but allow even if not found
      const postalCode = addressObj.postalCode || req.body["address[postalCode]"];
      const hub = await Hub.findOne({ "serviceablePincodes.code": postalCode });

      if (hub) {
        zoneName = "Courier Only - " + hub.name;
      } else {
        zoneName = "Courier Only (Pan India)";
      }

      enableCourierDelivery = true; // Force ON for merchants outside Try & Buy zones

      // Enforce mandatory requirements for out-of-zone
      if (!shipsWithinHours) {
        return res.status(400).json({
          success: false,
          requiresOutOfZoneDetails: true,
          message: "Merchants outside Try & Buy zones must support courier shipping and specify max shipping hours."
        });
      }
    }

    let logo;
    if (req.files && req.files['logo']) {
      logo = await storageService.uploadSingle(req.files['logo'], "merchant_logos");
    }

    let backgroundImage;
    if (req.files && req.files['backgroundImage']) {
      backgroundImage = await storageService.uploadSingle(req.files['backgroundImage'], "merchant_backgrounds");
    }

    // Now safe to update
    const merchant = await Merchant.findByIdAndUpdate(
      merchantId,
      {
        $set: {
          shopName,
          shopDescription,
          category,
          genderCategory,
          ownerName,
          managerName,
          managerPhoneNumber,
          managerEmail,
          pickupContactNumber,
          storeMobileNumber,
          address: finalAddress,
          zoneName,
          zoneId,
          isZoneLive,
          enableCourierDelivery,
          shipsWithinHours,
          acceptsReturns,
          ...(logo && { logo }),
          ...(backgroundImage && { backgroundImage }),
        },
      },
      { new: true, runValidators: true }
    );

    if (!merchant) {
      return res.status(404).json({
        success: false,
        message: "Merchant not found",
      });
    }

    return res.json({
      success: true,
      message: "Shop details updated successfully",
      merchant,
      zone: zoneName
    });
  } catch (error) {
    console.error("Error updating merchant shop details:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const updateMerchantBankDetails = async (req, res) => {
  try {
    const { merchantId } = req.params;
    const merchant = await Merchant.findById(merchantId);
    if (!merchant) {
      return res.status(404).json({ message: "Merchant not found" });
    }

    // Security: Once bank details are verified, merchants cannot change them.
    // They must contact support to update verified bank details.
    if (merchant.bankDetails?.isBankVerified === true) {
      return res.status(403).json({
        success: false,
        message: "Your bank details are verified and locked. Please contact FlashFits support to request a change.",
        code: "BANK_VERIFIED_LOCKED",
      });
    }

    merchant.bankDetails = {
      ...merchant.bankDetails,
      ...req.body,
      isBankVerified: false,
    };

    if (merchant.status === 'rejected') {
      merchant.status = 'pending_verification';
      merchant.rejectionReason = "";
    }

    await merchant.save();
    res.json({ success: true, merchant });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateMerchantOperatingHours = async (req, res) => {
  try {
    const { merchantId } = req.params;
    let hours = req.body;
    if (typeof hours === 'string') {
      try {
        hours = JSON.parse(hours);
      } catch (e) {
        console.error("Failed to parse operatingHours in updateMerchantOperatingHours:", e);
      }
    }
    const { isStoreScheduledOpen, sanitizeOperatingHoursInput } = await import("../../helperFns/storeScheduleHelper.js");
    const sanitizedHours = sanitizeOperatingHoursInput(hours, 'merchant');
    const updatePayload = { operatingHours: sanitizedHours };
    if (sanitizedHours.autoStatusMode === 'schedule') {
      updatePayload.isOnline = isStoreScheduledOpen({ operatingHours: sanitizedHours });
    }
    const merchant = await Merchant.findByIdAndUpdate(
      merchantId,
      { $set: updatePayload },
      { new: true }
    );
    res.json({ success: true, merchant });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const updateMerchantLocationStatus = async (req, res) => {
  try {
    const merchantId = req.merchantId;
    const lat = Number(req.body?.latitude);
    const lng = Number(req.body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ message: 'Valid latitude and longitude are required' });
    }

    const merchant = await Merchant.findById(merchantId).select('isOnline operatingHours address.location storeType');
    if (!merchant) {
      return res.status(404).json({ message: 'Merchant not found' });
    }
    if (merchant.operatingHours?.autoStatusMode !== 'location') {
      return res.status(200).json({
        updated: false,
        isOnline: merchant.isOnline,
        autoStatusMode: merchant.operatingHours?.autoStatusMode || 'manual',
      });
    }

    const coords = merchant.address?.location?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      return res.status(400).json({ message: 'Shop location coordinates not configured' });
    }

    const [shopLng, shopLat] = coords;
    const distanceMeters = Math.round(haversineMeters(lat, lng, Number(shopLat), Number(shopLng)));
    const radiusMeters = Number(merchant.operatingHours?.locationGeofenceRadiusMeters || 250);
    const shouldBeOnline = distanceMeters <= radiusMeters;

    if (Boolean(merchant.isOnline) !== shouldBeOnline) {
      merchant.isOnline = shouldBeOnline;
      await merchant.save();
    }

    return res.status(200).json({
      updated: true,
      isOnline: shouldBeOnline,
      distanceMeters,
      radiusMeters,
      autoStatusMode: 'location',
    });
  } catch (error) {
    console.error('updateMerchantLocationStatus error:', error);
    return res.status(500).json({ message: 'Failed to sync location status' });
  }
};

export const activateMerchant = async (req, res) => {
  try {
    const { merchantId } = req.params;
    const merchant = await Merchant.findByIdAndUpdate(
      merchantId,
      { $set: { status: 'pending_verification', rejectionReason: "" } },
      { new: true }
    );
    res.json({ success: true, merchant });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const loginMerchant = async (req, res) => {
  try {
    const { identifier, password } = req.body;

    if (!identifier || !password) {
      return res.status(400).json({ message: "Email/Phone and password are required" });
    }

    // Identify dynamically if the identifier is an email or phone number
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
    const query = isEmail ? { email: identifier } : { phoneNumber: identifier };

    const merchant = await Merchant.findOne(query);

    if (!merchant) {
      return res.status(400).json({ message: "Merchant not found" });
    }

    if (!merchant.password) {
      return res.status(400).json({ message: "Invalid credentials or account not fully registered" });
    }

    const isMatch = await bcrypt.compare(password, merchant.password);

    if (!isMatch) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const token = jwt.sign(
      { id: merchant._id },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );

    const refreshToken = jwt.sign(
      { id: merchant._id },
      process.env.JWT_SECRET,
      { expiresIn: "30d" }
    );

    res.cookie('merchantRefreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });

    const inTestMode = await isBackendInTestMode();
    const isTest = inTestMode && isTestMerchant(merchant);

    // ==== Response ====
    return res.json({
      token,
      refreshToken,
      merchant: {
        id: merchant._id,
        shopName: merchant.shopName,
        email: merchant.email,
        phoneNumber: merchant.phoneNumber,
        isActive: isTest ? true : merchant.isActive,
        status: isTest ? 'active' : merchant.status,
        zoneId: merchant.zoneId,
        accountType: merchant.accountType || 'merchant',
        warehouseId: merchant.warehouseId || null,
      },
    });

  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

export const registerMerchant = async (req, res) => {
  try {
    const { identifier, password, shopName, email, phoneNumber } = req.body;

    const emailVal = email || (identifier && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) ? identifier : undefined);
    const phoneVal = phoneNumber || (identifier && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) ? identifier : undefined);

    if (!emailVal && !phoneVal) {
      return res.status(400).json({ message: "Email or Phone number is required" });
    }
    if (!password) {
      return res.status(400).json({ message: "Password is required" });
    }

    const query = emailVal ? { email: emailVal } : { phoneNumber: phoneVal };
    let merchant = await Merchant.findOne(query);

    const hashedPassword = await bcrypt.hash(password, 10);

    if (merchant) {
      if (merchant.isActive) {
        return res.status(400).json({ message: "Merchant already active and registered with this identifier" });
      }
      merchant.password = hashedPassword;
      merchant.shopName = shopName || merchant.shopName || "New Shop";
      if (phoneVal) merchant.phoneNumber = phoneVal;
      if (emailVal) merchant.email = emailVal;
    } else {
      const newMerchantData = {
        password: hashedPassword,
        shopName: shopName || "New Shop",
        isActive: false,
      };

      if (emailVal) newMerchantData.email = emailVal;
      if (phoneVal) newMerchantData.phoneNumber = phoneVal;

      merchant = new Merchant(newMerchantData);
    }

    await merchant.save();

    const token = jwt.sign(
      { id: merchant._id, email: merchant.email },
      process.env.JWT_SECRET || "super_secret_random_string",
      { expiresIn: "15m" }
    );

    const refreshToken = jwt.sign(
      { id: merchant._id },
      process.env.JWT_SECRET || "super_secret_random_string",
      { expiresIn: "30d" }
    );

    res.cookie('merchantRefreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });

    res.status(201).json({
      message: "Merchant registered successfully",
      token,
      refreshToken,
      merchant: {
        id: merchant._id,
        shopName: merchant.shopName,
        email: merchant.email,
        phoneNumber: merchant.phoneNumber,
        isActive: merchant.isActive,
        status: merchant.status,
        zoneId: merchant.zoneId,
        accountType: merchant.accountType || 'merchant',
        warehouseId: merchant.warehouseId || null,
      }
    });
  } catch (error) {
    console.error("Registration error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

export const updateMerchantKYC = async (req, res) => {
  try {
    const { merchantId } = req.params;
    const { panNumber, gstNumber, businessProofType } = req.body;
    const merchant = await Merchant.findById(merchantId);

    if (!merchant) {
      return res.status(404).json({ message: "Merchant not found" });
    }

    // Initialize nested structures if they don't exist
    if (!merchant.kyc) merchant.kyc = {};
    if (!merchant.kyc.pan) merchant.kyc.pan = { verified: false };
    if (!merchant.kyc.gst) merchant.kyc.gst = { verified: false };
    if (!merchant.kyc.businessProof) merchant.kyc.businessProof = { verified: false };
    if (!merchant.kyc.bankProof) merchant.kyc.bankProof = { verified: false };

    // RULE 1: Block modification of already verified documents
    if (merchant.kyc.pan.verified && (panNumber || req.files?.panImage)) {
      return res.status(403).json({
        success: false,
        message: "Your PAN Card details are verified and locked. Please contact support to request a change.",
        code: "PAN_VERIFIED_LOCKED",
      });
    }

    if (merchant.kyc.gst.verified && (gstNumber || req.files?.gstImage)) {
      return res.status(403).json({
        success: false,
        message: "Your GST Certificate details are verified and locked. Please contact support to request a change.",
        code: "GST_VERIFIED_LOCKED",
      });
    }

    if (merchant.kyc.businessProof.verified && (businessProofType || req.files?.businessProofImage)) {
      return res.status(403).json({
        success: false,
        message: "Your Business Proof is verified and locked. Please contact support to request a change.",
        code: "BUSINESS_PROOF_VERIFIED_LOCKED",
      });
    }

    if (merchant.kyc.bankProof.verified && req.files?.bankProofImage) {
      return res.status(403).json({
        success: false,
        message: "Your Bank Proof is verified and locked. Please contact support to request a change.",
        code: "BANK_PROOF_VERIFIED_LOCKED",
      });
    }

    // RULE 2: Under-Review Lock
    // If the merchant is NOT in 'rejected' status, already-submitted documents cannot be altered.
    // Only unsubmitted documents (first-time fill) or flagged/rejected documents can be updated.
    const isRejected = merchant.status === 'rejected';

    if (!isRejected) {
      const hasPanSubmitted = !!(merchant.kyc.pan.number || merchant.kyc.pan.image?.url);
      if (hasPanSubmitted && (panNumber || req.files?.panImage)) {
        return res.status(403).json({
          success: false,
          message: "PAN Card is currently under review by admin and cannot be edited.",
          code: "PAN_UNDER_REVIEW_LOCKED",
        });
      }

      const hasGstSubmitted = !!(merchant.kyc.gst.number || merchant.kyc.gst.image?.url);
      if (hasGstSubmitted && (gstNumber || req.files?.gstImage)) {
        return res.status(403).json({
          success: false,
          message: "GST Certificate is currently under review by admin and cannot be edited.",
          code: "GST_UNDER_REVIEW_LOCKED",
        });
      }

      const hasBusinessProofSubmitted = !!(merchant.kyc.businessProof.proofType || merchant.kyc.businessProof.image?.url);
      if (hasBusinessProofSubmitted && (businessProofType || req.files?.businessProofImage)) {
        return res.status(403).json({
          success: false,
          message: "Business Proof is currently under review by admin and cannot be edited.",
          code: "BUSINESS_PROOF_UNDER_REVIEW_LOCKED",
        });
      }

      const hasBankProofSubmitted = !!merchant.kyc.bankProof.image?.url;
      if (hasBankProofSubmitted && req.files?.bankProofImage) {
        return res.status(403).json({
          success: false,
          message: "Bank Proof is currently under review by admin and cannot be edited.",
          code: "BANK_PROOF_UNDER_REVIEW_LOCKED",
        });
      }
    }

    if (panNumber) merchant.kyc.pan.number = panNumber;
    if (gstNumber) merchant.kyc.gst.number = gstNumber;
    if (businessProofType) merchant.kyc.businessProof.proofType = businessProofType;

    if (req.files) {
      if (req.files.panImage) {
        merchant.kyc.pan.image = await storageService.uploadSingle(req.files.panImage[0], `merchant/${merchantId}/kyc/pan`);
        merchant.kyc.pan.verified = false;
      }
      if (req.files.gstImage) {
        merchant.kyc.gst.image = await storageService.uploadSingle(req.files.gstImage[0], `merchant/${merchantId}/kyc/gst`);
        merchant.kyc.gst.verified = false;
      }
      if (req.files.businessProofImage) {
        merchant.kyc.businessProof.image = await storageService.uploadSingle(req.files.businessProofImage[0], `merchant/${merchantId}/kyc/business`);
        merchant.kyc.businessProof.verified = false;
      }
      if (req.files.bankProofImage) {
        merchant.kyc.bankProof.image = await storageService.uploadSingle(req.files.bankProofImage[0], `merchant/${merchantId}/kyc/bank`);
        merchant.kyc.bankProof.verified = false;
      }
    }

    // Reset status to pending_verification if merchant was previously rejected
    if (merchant.status === 'rejected') {
      merchant.status = 'pending_verification';
      merchant.rejectionReason = "";
    }

    await merchant.save();
    res.status(200).json({ success: true, message: "KYC documents updated successfully", merchant });
  } catch (error) {
    console.error("KYC update error:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

export const refreshMerchantToken = async (req, res) => {
  const refreshToken = req.cookies?.merchantRefreshToken || req.body?.merchantRefreshToken || req.cookies?.refreshToken || req.body?.refreshToken;
  if (!refreshToken) {
    return res.status(401).json({ message: "Refresh token is required" });
  }

  try {
    const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET);
    const merchant = await Merchant.findById(decoded.id);

    if (!merchant) {
      return res.status(401).json({ message: "Merchant not found" });
    }

    const token = jwt.sign(
      { id: merchant._id, email: merchant.email },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );
    const newRefreshToken = jwt.sign(
      { id: merchant._id },
      process.env.JWT_SECRET,
      { expiresIn: "30d" }
    );

    res.cookie('merchantRefreshToken', newRefreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });

    return res.status(200).json({ 
      token, 
      refreshToken: newRefreshToken,
      merchant: {
        id: merchant._id,
        shopName: merchant.shopName,
        email: merchant.email,
        phoneNumber: merchant.phoneNumber,
        isActive: merchant.isActive,
        status: merchant.status,
        zoneId: merchant.zoneId,
        accountType: merchant.accountType || 'merchant',
        warehouseId: merchant.warehouseId || null,
      },
      message: "Merchant token refreshed successfully" 
    });
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired merchant refresh token" });
  }
};

export const logoutMerchant = async (req, res) => {
  try {
    res.clearCookie('merchantRefreshToken', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
    });
    return res.status(200).json({ success: true, message: "Logged out successfully" });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

export const addPushToken = async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ message: "Push token is required" });

    const tokenStr = typeof token === 'string' ? token : token.data;

    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant) return res.status(404).json({ message: "Merchant not found" });

    if (!merchant.expoPushTokens) {
      merchant.expoPushTokens = [];
    }

    if (!merchant.expoPushTokens.includes(tokenStr)) {
      merchant.expoPushTokens.push(tokenStr);
      await merchant.save();
    }

    return res.status(200).json({ message: "Push token saved successfully" });
  } catch (error) {
    console.error("Error saving merchant push token:", error);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

export const forgotPasswordMerchant = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required" });
    }

    const cleanEmail = email.trim().toLowerCase();
    const merchant = await Merchant.findOne({ email: cleanEmail });
    if (!merchant) {
      return res.status(404).json({ success: false, message: "No merchant account found with this email" });
    }

    const otp = generateOtp();
    merchant.emailOtp = otp;
    merchant.emailOtpExpiry = Date.now() + 10 * 60 * 1000; // 10 minutes
    await merchant.save();

    await sendOtpEmail(cleanEmail, otp, 'password_reset');

    return res.status(200).json({
      success: true,
      message: "Password reset OTP sent to your email"
    });
  } catch (err) {
    console.error("Merchant forgot password error:", err);
    return res.status(500).json({ success: false, message: "Failed to send reset OTP", error: err.message });
  }
};

export const resetPasswordMerchant = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ success: false, message: "Email, OTP, and new password are required" });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters long" });
    }

    const cleanEmail = email.trim().toLowerCase();
    const merchant = await Merchant.findOne({ email: cleanEmail });
    if (!merchant) {
      return res.status(404).json({ success: false, message: "Merchant not found" });
    }

    if (!merchant.emailOtp || merchant.emailOtp !== String(otp).trim() || Date.now() > merchant.emailOtpExpiry) {
      return res.status(400).json({ success: false, message: "Invalid or expired OTP" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    merchant.password = hashedPassword;
    merchant.emailOtp = undefined;
    merchant.emailOtpExpiry = undefined;
    await merchant.save();

    return res.status(200).json({
      success: true,
      message: "Password reset successfully. You can now login with your new password."
    });
  } catch (err) {
    console.error("Merchant reset password error:", err);
    return res.status(500).json({ success: false, message: "Failed to reset password", error: err.message });
  }
};

export const updateMerchantBranding = async (req, res) => {
  try {
    const { merchantId } = req.params;

    if (req.merchantId && req.merchantId.toString() !== merchantId.toString()) {
      return res.status(403).json({ success: false, message: "Unauthorized to update this merchant's branding" });
    }

    const merchant = await Merchant.findById(merchantId);
    if (!merchant) {
      return res.status(404).json({ success: false, message: "Merchant not found" });
    }

    let updated = false;

    if (req.files && req.files['logo'] && req.files['logo'].length > 0) {
      if (merchant.logo?.public_id) {
        try {
          await storageService.deleteFile(merchant.logo.public_id);
        } catch (e) {
          console.warn("Could not delete old logo:", e.message);
        }
      }
      const logo = await storageService.uploadSingle(req.files['logo'], "merchant_logos");
      if (logo) {
        merchant.logo = logo;
        updated = true;
      }
    }

    if (req.files && req.files['backgroundImage'] && req.files['backgroundImage'].length > 0) {
      if (merchant.backgroundImage?.public_id) {
        try {
          await storageService.deleteFile(merchant.backgroundImage.public_id);
        } catch (e) {
          console.warn("Could not delete old background:", e.message);
        }
      }
      const backgroundImage = await storageService.uploadSingle(req.files['backgroundImage'], "merchant_backgrounds");
      if (backgroundImage) {
        merchant.backgroundImage = backgroundImage;
        updated = true;
      }
    }

    if (!updated) {
      return res.status(400).json({ success: false, message: "No logo or background image provided" });
    }

    await merchant.save();

    return res.status(200).json({
      success: true,
      message: "Branding images updated successfully",
      merchant,
      logo: merchant.logo,
      backgroundImage: merchant.backgroundImage
    });
  } catch (error) {
    console.error("Error updating merchant branding:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update branding images",
      error: error.message
    });
  }
};

