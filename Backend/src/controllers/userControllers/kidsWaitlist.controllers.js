import KidsWaitlist from "../../models/kidsWaitlist.model.js";
import User from "../../models/user.model.js";

const VALID_SUB_GENDERS = new Set(["All", "Boys", "Girls"]);

export const subscribeKidsWaitlist = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id || null;
    const rawSubGender = String(req.body?.subGender || "All");
    const subGender = VALID_SUB_GENDERS.has(rawSubGender) ? rawSubGender : "All";
    const tabType = String(req.body?.tabType || "tryAndBuy").slice(0, 40);
    const city = String(req.body?.city || "").trim().slice(0, 80);
    const deviceKey = req.body?.deviceKey ? String(req.body.deviceKey).trim().slice(0, 120) : null;

    if (!userId && !deviceKey) {
      return res.status(400).json({ success: false, message: "userId or deviceKey is required" });
    }

    let userInfo = { name: "", email: "", phoneNumber: "" };
    if (userId) {
      const user = await User.findById(userId).select("name email phoneNumber").lean();
      if (user) {
        userInfo = {
          name: user.name || "",
          email: user.email || "",
          phoneNumber: user.phoneNumber || "",
        };
      }
    }

    const filter = userId ? { userId } : { deviceKey };
    const entry = await KidsWaitlist.findOneAndUpdate(
      filter,
      {
        $set: {
          userId: userId || undefined,
          deviceKey: deviceKey || undefined,
          name: userInfo.name,
          email: userInfo.email,
          phoneNumber: userInfo.phoneNumber,
          subGender,
          tabType,
          city,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();

    return res.status(200).json({
      success: true,
      subscribed: true,
      entry,
    });
  } catch (error) {
    console.error("[KidsWaitlist] Subscribe error:", error);
    return res.status(500).json({ success: false, message: "Failed to join Kids waitlist" });
  }
};

export const getKidsWaitlistStatus = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id || null;
    const deviceKey = req.query?.deviceKey ? String(req.query.deviceKey).trim() : null;
    if (!userId && !deviceKey) {
      return res.status(200).json({ success: true, subscribed: false });
    }

    const filter = userId ? { userId } : { deviceKey };
    const existing = await KidsWaitlist.findOne(filter).select("_id subGender createdAt").lean();
    return res.status(200).json({
      success: true,
      subscribed: Boolean(existing),
      entry: existing || null,
    });
  } catch (error) {
    console.error("[KidsWaitlist] Status error:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

export const getAdminKidsWaitlist = async (req, res) => {
  try {
    const entries = await KidsWaitlist.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    const breakdown = { All: 0, Boys: 0, Girls: 0 };
    for (const e of entries) {
      if (e.subGender === "Boys") breakdown.Boys++;
      else if (e.subGender === "Girls") breakdown.Girls++;
      else breakdown.All++;
    }

    return res.status(200).json({
      success: true,
      total: entries.length,
      breakdown,
      entries,
    });
  } catch (error) {
    console.error("[KidsWaitlist] Admin list error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch Kids waitlist" });
  }
};
