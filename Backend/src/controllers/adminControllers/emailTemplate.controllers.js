import EmailTemplate from '../../models/emailTemplate.model.js';
import {
  DEFAULT_EMAIL_TEMPLATES,
  invalidateEmailTemplateCache,
  renderBrandedEmail,
  interpolateTemplate,
} from '../../services/mail.service.js';

async function ensureSystemTemplatesSeeded() {
  const existingKeys = await EmailTemplate.distinct('key');
  const existingSet = new Set(existingKeys);

  const missing = DEFAULT_EMAIL_TEMPLATES.filter((t) => !existingSet.has(t.key));
  if (missing.length > 0) {
    await EmailTemplate.insertMany(missing.map((t) => ({ ...t, isSystem: true })));
  }
}

export const getAllEmailTemplates = async (req, res) => {
  try {
    await ensureSystemTemplatesSeeded();
    const templates = await EmailTemplate.find().sort({ isSystem: -1, name: 1 }).lean();
    return res.status(200).json({ templates });
  } catch (error) {
    console.error('Error in getAllEmailTemplates:', error);
    return res.status(500).json({ message: 'Failed to load email templates' });
  }
};

export const createEmailTemplate = async (req, res) => {
  try {
    const {
      key,
      name,
      description = '',
      subject,
      title,
      subtitle = '',
      bodyHtml,
      footerNote = 'Need help? Reach us anytime inside the FlashFits app.',
      showFestival = true,
      themeOverride = 'auto',
      availableVariables = [],
    } = req.body || {};

    const cleanKey = String(key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    if (!cleanKey || !name || !subject || !title || !bodyHtml) {
      return res.status(400).json({ message: 'key, name, subject, title, and bodyHtml are required' });
    }

    const exists = await EmailTemplate.findOne({ key: cleanKey }).lean();
    if (exists) {
      return res.status(409).json({ message: `Template with key "${cleanKey}" already exists` });
    }

    const created = await EmailTemplate.create({
      key: cleanKey,
      name: String(name).trim(),
      description: String(description || ''),
      subject: String(subject),
      title: String(title),
      subtitle: String(subtitle || ''),
      bodyHtml: String(bodyHtml),
      footerNote: String(footerNote || ''),
      showFestival: Boolean(showFestival),
      themeOverride: ['auto', 'default', 'spruce'].includes(themeOverride) ? themeOverride : 'auto',
      availableVariables: Array.isArray(availableVariables) ? availableVariables : [],
      isSystem: false,
      isActive: true,
    });

    invalidateEmailTemplateCache(cleanKey);
    return res.status(201).json({ template: created });
  } catch (error) {
    console.error('Error in createEmailTemplate:', error);
    return res.status(500).json({ message: 'Failed to create email template' });
  }
};

export const updateEmailTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      description,
      subject,
      title,
      subtitle,
      bodyHtml,
      footerNote,
      showFestival,
      themeOverride,
      isActive,
    } = req.body || {};

    const template = await EmailTemplate.findById(id);
    if (!template) {
      return res.status(404).json({ message: 'Email template not found' });
    }

    if (name !== undefined) template.name = String(name).trim();
    if (description !== undefined) template.description = String(description);
    if (subject !== undefined) template.subject = String(subject);
    if (title !== undefined) template.title = String(title);
    if (subtitle !== undefined) template.subtitle = String(subtitle);
    if (bodyHtml !== undefined) template.bodyHtml = String(bodyHtml);
    if (footerNote !== undefined) template.footerNote = String(footerNote);
    if (typeof showFestival === 'boolean') template.showFestival = showFestival;
    if (['auto', 'default', 'spruce'].includes(themeOverride)) template.themeOverride = themeOverride;
    if (typeof isActive === 'boolean') template.isActive = isActive;

    await template.save();
    invalidateEmailTemplateCache(template.key);

    return res.status(200).json({ message: 'Template saved', template });
  } catch (error) {
    console.error('Error in updateEmailTemplate:', error);
    return res.status(500).json({ message: 'Failed to update email template' });
  }
};

export const resetEmailTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    const template = await EmailTemplate.findById(id);
    if (!template) {
      return res.status(404).json({ message: 'Email template not found' });
    }

    const def = DEFAULT_EMAIL_TEMPLATES.find((d) => d.key === template.key);
    if (!def) {
      return res.status(400).json({ message: 'Only built-in system templates can be reset to default' });
    }

    Object.assign(template, {
      name: def.name,
      description: def.description,
      subject: def.subject,
      title: def.title,
      subtitle: def.subtitle,
      bodyHtml: def.bodyHtml,
      footerNote: def.footerNote,
      showFestival: def.showFestival,
      themeOverride: def.themeOverride,
      availableVariables: def.availableVariables,
      isActive: true,
    });
    await template.save();
    invalidateEmailTemplateCache(template.key);

    return res.status(200).json({ message: 'Template reset to default', template });
  } catch (error) {
    console.error('Error in resetEmailTemplate:', error);
    return res.status(500).json({ message: 'Failed to reset email template' });
  }
};

export const deleteEmailTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    const template = await EmailTemplate.findById(id);
    if (!template) {
      return res.status(404).json({ message: 'Email template not found' });
    }
    if (template.isSystem) {
      return res.status(400).json({ message: 'Built-in system templates cannot be deleted (you can reset or edit them).' });
    }

    await template.deleteOne();
    invalidateEmailTemplateCache(template.key);
    return res.status(200).json({ message: 'Template deleted' });
  } catch (error) {
    console.error('Error in deleteEmailTemplate:', error);
    return res.status(500).json({ message: 'Failed to delete email template' });
  }
};

export const previewEmailTemplate = async (req, res) => {
  try {
    const {
      subject = 'FlashFits Preview',
      title = 'Preview Title',
      subtitle = '',
      bodyHtml = '<p>Preview body</p>',
      footerNote = 'Need help? Reach us anytime inside the FlashFits app.',
      showFestival = true,
      themeOverride = 'auto',
    } = req.body || {};

    const sampleVars = {
      otp: '482910',
      shopName: 'Urban Thread Studio',
      customerName: 'Aarav',
      invoiceNumber: 'INV-2026-0042',
      shortOrderId: '9A3F12',
      orderType: 'Try & Buy',
      invoiceDate: '17 Dec 2026',
      paymentMethod: 'Razorpay UPI',
      totalPayable: '1499',
      totalAmount: '1499',
      refundMessage: 'If any amount was paid online, your refund has been initiated and will reflect in 5-7 business days.',
    };

    const html = renderBrandedEmail({
      subject: interpolateTemplate(subject, sampleVars),
      title: interpolateTemplate(title, sampleVars),
      subtitle: interpolateTemplate(subtitle, sampleVars),
      bodyHtml: interpolateTemplate(bodyHtml, sampleVars),
      footerNote: interpolateTemplate(footerNote, sampleVars),
      showFestival: Boolean(showFestival),
      overrideTheme: themeOverride === 'auto' ? null : themeOverride,
    });

    return res.status(200).json({ html });
  } catch (error) {
    console.error('Error in previewEmailTemplate:', error);
    return res.status(500).json({ message: 'Failed to render preview' });
  }
};
