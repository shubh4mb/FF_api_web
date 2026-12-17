import { Resend } from 'resend';
import nodemailer from 'nodemailer';
import EmailTemplate from '../models/emailTemplate.model.js';
import dotenv from 'dotenv';
dotenv.config();

const resendApiKey = process.env.RESEND_API || process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

// Initialize Nodemailer fallback
let transporter = null;
if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
}

if (!resend && !transporter) {
  console.warn("⚠️ [mail.service] Neither Resend nor Nodemailer (EMAIL_USER/EMAIL_PASS) is configured. Outgoing emails will fail.");
}

const fromEmail = process.env.EMAIL_FROM || 'noreply@mail.theflashfits.com';
const gmailUser = process.env.EMAIL_USER || fromEmail;

export const sendMail = async (to, subject, text, html, attachments = []) => {
  let resendError = null;

  // 1. Try Resend if configured
  if (resend) {
    try {
      const payload = {
        from: `FlashFits <${fromEmail}>`,
        to,
        subject,
      };

      if (text) payload.text = text;
      if (html) payload.html = html;
      if (attachments && attachments.length > 0) payload.attachments = attachments;

      const { data, error } = await resend.emails.send(payload);
      if (error) {
        throw error;
      }

      console.log("[mail.service] Email sent successfully via Resend: %s", data?.id);
      return { service: 'resend', id: data?.id };
    } catch (err) {
      console.warn("[mail.service] Resend failed, attempting fallback to Nodemailer:", err.message || err);
      resendError = err;
    }
  }

  // 2. Fallback to Nodemailer
  if (transporter) {
    try {
      const mailOptions = {
        from: `FlashFits <${gmailUser}>`,
        to,
        subject,
        text,
        html,
        attachments,
      };

      const info = await transporter.sendMail(mailOptions);
      console.log("[mail.service] Email sent successfully via Nodemailer: %s", info.messageId);
      return { service: 'nodemailer', id: info.messageId };
    } catch (nmErr) {
      console.error("[mail.service] Nodemailer also failed:", nmErr.message || nmErr);
      throw nmErr;
    }
  }

  if (resendError) {
    throw resendError;
  }

  throw new Error("No available email transport configured (Resend or Nodemailer).");
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function interpolateTemplate(templateStr, vars = {}, { escape = true } = {}) {
  return String(templateStr ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const raw = vars[key] ?? '';
    return escape ? escapeHtml(raw) : String(raw);
  });
}

export const DEFAULT_EMAIL_TEMPLATES = [
  {
    key: 'email_verification_otp',
    name: 'Email Verification OTP',
    description: 'Sent when a user or merchant verifies their email address.',
    subject: 'FlashFits: {{otp}} is your verification code',
    title: 'Verify Your Email',
    subtitle: 'Welcome to FlashFits! Use the verification code below to verify your email address and complete your registration. This code is valid for 10 minutes.',
    bodyHtml: `<div style="text-align:center;">
  <div style="background-color:#f8fafc;border:2px dashed #cbd5e1;border-radius:14px;padding:18px 24px;display:inline-block;margin-bottom:22px;">
    <span style="font-size:34px;font-weight:900;letter-spacing:10px;color:#0f172a;font-family:'SF Mono',Consolas,Monaco,monospace;display:block;margin-left:10px;">{{otp}}</span>
  </div>
  <p style="font-size:13px;color:#64748b;margin:0 0 6px 0;">This code expires in <strong style="color:#0f172a;">10 minutes</strong>.</p>
  <p style="font-size:12px;color:#94a3b8;margin:0;">If you didn't request this code, you can safely ignore this email.</p>
</div>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: false,
    themeOverride: 'default',
    availableVariables: ['{{otp}}'],
  },
  {
    key: 'password_reset_otp',
    name: 'Password Reset OTP',
    description: 'Sent when a user or merchant requests a password reset code.',
    subject: 'FlashFits: {{otp}} is your password reset code',
    title: 'Reset Your Password',
    subtitle: 'Use the verification code below to reset your FlashFits account password. This code is valid for 10 minutes.',
    bodyHtml: `<div style="text-align:center;">
  <div style="background-color:#f8fafc;border:2px dashed #cbd5e1;border-radius:14px;padding:18px 24px;display:inline-block;margin-bottom:22px;">
    <span style="font-size:34px;font-weight:900;letter-spacing:10px;color:#0f172a;font-family:'SF Mono',Consolas,Monaco,monospace;display:block;margin-left:10px;">{{otp}}</span>
  </div>
  <p style="font-size:13px;color:#64748b;margin:0 0 6px 0;">This code expires in <strong style="color:#0f172a;">10 minutes</strong>.</p>
  <p style="font-size:12px;color:#94a3b8;margin:0;">If you didn't request this code, you can safely ignore this email.</p>
</div>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: false,
    themeOverride: 'default',
    availableVariables: ['{{otp}}'],
  },
  {
    key: 'merchant_verified',
    name: 'Merchant Store Verified',
    description: 'Sent when an admin approves and activates a merchant store.',
    subject: 'Shop Verified - Welcome to FlashFits!',
    title: 'Congratulations, {{shopName}}!',
    subtitle: 'Your store has been verified by the FlashFits team.',
    bodyHtml: `<p style="font-size:14px;line-height:22px;color:#334155;margin:0 0 18px 0;">
  Your store is now live and visible to nearby shoppers on FlashFits.
</p>
<div style="padding:16px;background:{{themeSoftBg}};border:1px solid {{themeSoftBorder}};border-radius:12px;">
  <p style="margin:0 0 8px 0;font-size:13px;font-weight:800;color:#0f172a;">Next steps to start selling</p>
  <ul style="margin:0;padding-left:18px;font-size:13px;line-height:22px;color:#334155;">
    <li>Log in to your Merchant Dashboard</li>
    <li>Keep stock and store timings up to date</li>
    <li>Accept incoming Try &amp; Buy and Courier orders promptly</li>
  </ul>
</div>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: true,
    themeOverride: 'auto',
    availableVariables: ['{{shopName}}'],
  },
  {
    key: 'merchant_payment_receipt',
    name: 'Merchant Payment Receipt',
    description: 'Sent to merchants with their PDF registration/subscription receipt.',
    subject: 'Payment Receipt - FlashFits',
    title: 'Merchant Payment Receipt',
    subtitle: 'Your payment has been recorded.',
    bodyHtml: `<div style="padding:16px;background:{{themeSoftBg}};border:1px solid {{themeSoftBorder}};border-radius:12px;margin-bottom:16px;">
  <p style="margin:0;font-size:14px;line-height:22px;color:#334155;">
    Hi <strong>{{shopName}}</strong>, thank you for your payment. Your official PDF receipt is attached to this email.
  </p>
</div>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: true,
    themeOverride: 'auto',
    availableVariables: ['{{shopName}}'],
  },
  {
    key: 'customer_invoice',
    name: 'Customer Order Invoice',
    description: 'Sent to customers with their tax invoice PDF when payment completes.',
    subject: 'Your FlashFits Invoice #{{invoiceNumber}} (Order #{{shortOrderId}})',
    title: 'Thank you for your order, {{customerName}}!',
    subtitle: 'Payment for order #{{shortOrderId}} is complete.',
    bodyHtml: `<table width="100%" border="0" cellspacing="0" cellpadding="0" style="background:{{themeSoftBg}};border:1px solid {{themeSoftBorder}};border-radius:12px;margin-bottom:18px;">
  <tr>
    <td style="padding:16px 18px;">
      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="font-size:13.5px;line-height:24px;color:#334155;">
        <tr><td><strong>Invoice Number</strong></td><td align="right" style="color:#0f172a;font-weight:700;">#{{invoiceNumber}}</td></tr>
        <tr><td><strong>Order ID</strong></td><td align="right" style="color:#0f172a;font-weight:700;">#{{shortOrderId}} ({{orderType}})</td></tr>
        <tr><td><strong>Date</strong></td><td align="right">{{invoiceDate}}</td></tr>
        <tr><td><strong>Payment Method</strong></td><td align="right">{{paymentMethod}}</td></tr>
        <tr><td style="padding-top:8px;border-top:1px solid {{themeSoftBorder}};font-size:15px;font-weight:800;color:#0f172a;">Total Paid</td><td align="right" style="padding-top:8px;border-top:1px solid {{themeSoftBorder}};font-size:16px;font-weight:900;color:#0f172a;">Rs. {{totalPayable}}</td></tr>
      </table>
    </td>
  </tr>
</table>
<p style="font-size:13px;line-height:20px;color:#475569;margin:0;">
  Your detailed tax invoice PDF is attached to this email, and you can also download it anytime from the FlashFits app.
</p>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: true,
    themeOverride: 'auto',
    availableVariables: ['{{customerName}}', '{{invoiceNumber}}', '{{shortOrderId}}', '{{orderType}}', '{{invoiceDate}}', '{{paymentMethod}}', '{{totalPayable}}'],
  },
  {
    key: 'order_cancelled',
    name: 'Order Cancellation Confirmation',
    description: 'Sent to customers when an order is cancelled with refund details.',
    subject: 'FlashFits Order #{{shortOrderId}} Cancelled',
    title: 'Order #{{shortOrderId}} Cancelled',
    subtitle: 'Hi {{customerName}}, your order cancellation is confirmed.',
    bodyHtml: `<div style="padding:16px;background:{{themeSoftBg}};border:1px solid {{themeSoftBorder}};border-radius:12px;margin-bottom:16px;">
  <p style="margin:0 0 6px 0;font-size:13.5px;color:#0f172a;"><strong>Order ID:</strong> #{{shortOrderId}}</p>
  <p style="margin:0 0 6px 0;font-size:13.5px;color:#0f172a;"><strong>Order Amount:</strong> Rs. {{totalAmount}}</p>
  <p style="margin:0;font-size:13px;line-height:20px;color:#475569;">{{refundMessage}}</p>
</div>`,
    footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
    showFestival: true,
    themeOverride: 'auto',
    availableVariables: ['{{customerName}}', '{{shortOrderId}}', '{{totalAmount}}', '{{refundMessage}}'],
  },
];

const templateCache = new Map();
const TEMPLATE_CACHE_TTL_MS = 60 * 1000;

export function invalidateEmailTemplateCache(key = null) {
  if (key) templateCache.delete(key);
  else templateCache.clear();
}

async function resolveTemplateDoc(key) {
  const cached = templateCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.doc;

  const fallback = DEFAULT_EMAIL_TEMPLATES.find((t) => t.key === key) || null;
  try {
    const dbDoc = await EmailTemplate.findOne({ key, isActive: true }).lean();
    const doc = dbDoc || fallback;
    if (doc) templateCache.set(key, { doc, expiresAt: Date.now() + TEMPLATE_CACHE_TTL_MS });
    return doc;
  } catch {
    return fallback;
  }
}

async function renderManagedEmail(key, vars = {}) {
  const tpl = await resolveTemplateDoc(key);
  if (!tpl) return null;
  const override = tpl.themeOverride === 'auto' ? null : tpl.themeOverride;
  const theme = tpl.showFestival ? resolveEmailTheme(new Date(), override) : resolveEmailTheme(new Date(), 'default');
  const mergedVars = {
    ...vars,
    themeSoftBg: theme.softBg,
    themeSoftBorder: theme.softBorder,
  };
  const subject = interpolateTemplate(tpl.subject, mergedVars, { escape: false });
  const html = renderBrandedEmail({
    subject,
    title: interpolateTemplate(tpl.title, mergedVars, { escape: false }),
    subtitle: interpolateTemplate(tpl.subtitle, mergedVars, { escape: false }),
    bodyHtml: interpolateTemplate(tpl.bodyHtml, mergedVars, { escape: true }),
    footerNote: interpolateTemplate(tpl.footerNote, mergedVars, { escape: false }),
    showFestival: Boolean(tpl.showFestival),
    overrideTheme: override,
  });
  return { subject, html };
}

export function resolveEmailTheme(now = new Date(), overrideTheme = null) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const mmdd = (ist.getUTCMonth() + 1) * 100 + ist.getUTCDate();
  const isSpruceWindow = overrideTheme === 'spruce' || (overrideTheme !== 'default' && (mmdd >= 1211 || mmdd <= 101));

  if (isSpruceWindow) {
    return {
      name: 'spruce',
      headerBg: '#0D3B2E',
      accent: '#D4AF37',
      accentText: '#FEF3C7',
      softBg: '#F2FBF7',
      softBorder: '#CBE7DA',
      festivalBanner: '✨ Season’s Greetings from FlashFits',
    };
  }

  return {
    name: 'default',
    headerBg: '#111418',
    accent: '#00C2E8',
    accentText: '#E0F9FF',
    softBg: '#F8FAFC',
    softBorder: '#E2E8F0',
    festivalBanner: null,
  };
}

export function renderBrandedEmail({
  subject = 'FlashFits',
  title,
  subtitle = '',
  bodyHtml,
  footerNote = 'Need help? Reach us anytime inside the FlashFits app.',
  showFestival = true,
  now = new Date(),
  overrideTheme = null,
}) {
  const theme = showFestival
    ? resolveEmailTheme(now, overrideTheme)
    : resolveEmailTheme(now, 'default');

  const brandLogoUrl = process.env.EMAIL_LOGO_URL || 'https://theflashfits.com/logo.png';

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:32px 16px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f0;">
            <tr>
              <td style="background-color:${theme.headerBg};padding:26px 24px;text-align:center;border-bottom:3px solid ${theme.accent};">
                <table border="0" cellspacing="0" cellpadding="0" align="center">
                  <tr>
                    <td style="vertical-align:middle;padding-right:10px;">
                      <img src="${escapeHtml(brandLogoUrl)}" alt="FlashFits" width="32" height="32" style="display:block;border-radius:8px;border:0;outline:none;" />
                    </td>
                    <td style="vertical-align:middle;text-align:left;">
                      <div style="color:#ffffff;font-size:21px;font-weight:900;letter-spacing:2.5px;line-height:1;">FLASHFITS</div>
                      <div style="color:${theme.accentText};font-size:10px;letter-spacing:1.5px;margin-top:4px;text-transform:uppercase;">30-Min Try &amp; Buy Fashion</div>
                    </td>
                  </tr>
                </table>
                ${showFestival && theme.festivalBanner ? `<div style="margin-top:12px;display:inline-block;padding:4px 12px;border-radius:999px;background-color:rgba(255,255,255,0.12);color:${theme.accentText};font-size:11px;font-weight:700;">${theme.festivalBanner}</div>` : ''}
              </td>
            </tr>
            <tr>
              <td style="padding:30px 26px;">
                <h2 style="font-size:21px;font-weight:800;color:#0f172a;margin:0 0 8px 0;">${escapeHtml(title)}</h2>
                ${subtitle ? `<p style="font-size:14px;line-height:21px;color:#475569;margin:0 0 22px 0;">${escapeHtml(subtitle)}</p>` : ''}
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 24px;text-align:center;">
                <p style="font-size:12px;color:#64748b;margin:0 0 6px 0;">${escapeHtml(footerNote)}</p>
                <p style="font-size:11px;color:#94a3b8;margin:0;">&copy; ${new Date().getFullYear()} FlashFits. All rights reserved.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export const sendOtpEmail = async (email, otp, purpose = 'email_register') => {
  const key = purpose === 'password_reset' ? 'password_reset_otp' : 'email_verification_otp';
  const rendered = await renderManagedEmail(key, { otp });
  const subject = rendered?.subject || `FlashFits: ${otp} is your verification code`;
  const html = rendered?.html || '';

  return sendMail(
    email,
    subject,
    `Your FlashFits verification code is: ${otp}. Valid for 10 minutes. Do not share this code.`,
    html
  );
};

export const sendVerificationEmail = async (merchantEmail, shopName) => {
  const rendered = await renderManagedEmail('merchant_verified', { shopName });
  const subject = rendered?.subject || 'Shop Verified - Welcome to FlashFits!';
  const text = `Congratulations ${shopName}! Your shop has been verified and is now live on the FlashFits app.`;

  return sendMail(merchantEmail, subject, text, rendered?.html || '');
};

export const sendMerchantPaymentReceiptEmail = async (merchantEmail, shopName, pdfBuffer) => {
  const rendered = await renderManagedEmail('merchant_payment_receipt', { shopName });
  const subject = rendered?.subject || 'Payment Receipt - FlashFits';
  const text = `Hi ${shopName},\n\nThank you for your payment. Please find your receipt attached as a PDF.\n\nBest regards,\nThe FlashFits Team`;

  return sendMail(merchantEmail, subject, text, rendered?.html || '', [
    { filename: 'Flashfits_Receipt.pdf', content: pdfBuffer },
  ]);
};

export const sendCustomerInvoiceEmail = async (customerEmail, customerName, invoiceData, pdfBuffer) => {
  const safeName = customerName || 'Customer';
  const shortId = invoiceData.shortOrderId || '';
  const totalPayable = invoiceData.summary?.totalPayable ?? 0;
  const rendered = await renderManagedEmail('customer_invoice', {
    customerName: safeName,
    invoiceNumber: invoiceData.invoiceNumber,
    shortOrderId: shortId,
    orderType: invoiceData.orderType,
    invoiceDate: invoiceData.invoiceDate,
    paymentMethod: invoiceData.paymentMethod,
    totalPayable,
  });
  const subject = rendered?.subject || `Your FlashFits Invoice #${invoiceData.invoiceNumber} (Order #${shortId})`;
  const text = `Hi ${safeName},\n\nThank you for your order with FlashFits! Your payment of Rs. ${totalPayable} has been received.\n\nPlease find your invoice (${invoiceData.invoiceNumber}) attached as a PDF.\n\nBest regards,\nThe FlashFits Team`;

  return sendMail(customerEmail, subject, text, rendered?.html || '', [
    { filename: `FlashFits_Invoice_${invoiceData.invoiceNumber}.pdf`, content: pdfBuffer },
  ]);
};

export const sendOrderCancellationEmail = async (customerEmail, customerName, { orderId, totalAmount, refundMessage } = {}) => {
  const safeName = customerName || 'Customer';
  const shortId = String(orderId || '').slice(-6).toUpperCase();
  const refundText = refundMessage || 'If any amount was paid online, your refund has been initiated and will reflect in 5-7 business days.';
  const rendered = await renderManagedEmail('order_cancelled', {
    customerName: safeName,
    shortOrderId: shortId,
    totalAmount: totalAmount ?? '0',
    refundMessage: refundText,
  });
  const subject = rendered?.subject || `FlashFits Order #${shortId} Cancelled`;
  const text = `Hi ${safeName},\n\nYour FlashFits order #${shortId} has been cancelled.\n${refundText}\n\nBest regards,\nThe FlashFits Team`;

  return sendMail(customerEmail, subject, text, rendered?.html || '');
};
