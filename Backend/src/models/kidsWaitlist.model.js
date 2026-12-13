import mongoose from "mongoose";

const kidsWaitlistSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    deviceKey: {
      type: String,
      default: null,
      index: true,
    },
    name: {
      type: String,
      default: "",
      trim: true,
    },
    email: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    phoneNumber: {
      type: String,
      default: "",
      trim: true,
    },
    subGender: {
      type: String,
      enum: ["All", "Boys", "Girls"],
      default: "All",
    },
    tabType: {
      type: String,
      default: "tryAndBuy",
    },
    city: {
      type: String,
      default: "",
      trim: true,
    },
  },
  { timestamps: true }
);

const KidsWaitlist = mongoose.model("KidsWaitlist", kidsWaitlistSchema);
export default KidsWaitlist;
