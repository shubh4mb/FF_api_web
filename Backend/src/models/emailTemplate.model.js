import mongoose from 'mongoose';

const emailTemplateSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    subject: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    subtitle: {
      type: String,
      default: '',
    },
    bodyHtml: {
      type: String,
      required: true,
    },
    footerNote: {
      type: String,
      default: 'Need help? Reach us anytime inside the FlashFits app.',
    },
    showFestival: {
      type: Boolean,
      default: true,
    },
    themeOverride: {
      type: String,
      enum: ['auto', 'default', 'spruce'],
      default: 'auto',
    },
    availableVariables: {
      type: [String],
      default: [],
    },
    isSystem: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

export default mongoose.models.EmailTemplate ||
  mongoose.model('EmailTemplate', emailTemplateSchema);
