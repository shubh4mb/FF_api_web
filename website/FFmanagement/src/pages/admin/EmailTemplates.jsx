import React, { useEffect, useState } from 'react';
import { Eye, Loader2, Mail, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react';
import api from '../../utils/axios.config';
import toast from 'react-hot-toast';

const EMPTY_NEW = {
  key: '',
  name: '',
  description: '',
  subject: '',
  title: '',
  subtitle: '',
  bodyHtml: '<p style="font-size:14px;line-height:22px;color:#334155;margin:0;">Hello {{customerName}},</p>',
  footerNote: 'Need help? Reach us anytime inside the FlashFits app.',
  showFestival: true,
  themeOverride: 'auto',
  availableVariables: ['{{customerName}}'],
};

const EmailTemplates = () => {
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(null);
  const [isCreating, setIsCreating] = useState(false);

  const [saving, setSaving] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const loadTemplates = async (preferId = null) => {
    try {
      setLoading(true);
      const res = await api.get('/admin/email-templates');
      const list = Array.isArray(res.data?.templates) ? res.data.templates : [];
      setTemplates(list);
      const target = list.find((t) => t._id === (preferId || selectedId)) || list[0] || null;
      if (target && !isCreating) {
        setSelectedId(target._id);
        setForm({ ...target });
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load email templates');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates();
  }, []);

  const handleSelect = (tpl) => {
    setIsCreating(false);
    setSelectedId(tpl._id);
    setForm({ ...tpl });
    setShowPreview(false);
    setPreviewHtml('');
  };

  const handleStartCreate = () => {
    setIsCreating(true);
    setSelectedId(null);
    setForm({ ...EMPTY_NEW });
    setShowPreview(false);
    setPreviewHtml('');
  };

  const handlePreview = async () => {
    if (!form) return;
    try {
      setLoadingPreview(true);
      setShowPreview(true);
      const res = await api.post('/admin/email-templates/preview', {
        subject: form.subject,
        title: form.title,
        subtitle: form.subtitle,
        bodyHtml: form.bodyHtml,
        footerNote: form.footerNote,
        showFestival: form.showFestival,
        themeOverride: form.themeOverride,
      });
      setPreviewHtml(res.data?.html || '');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to render preview');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form) return;
    try {
      setSaving(true);
      if (isCreating) {
        const res = await api.post('/admin/email-templates', form);
        toast.success('Email template created');
        setIsCreating(false);
        await loadTemplates(res.data?.template?._id);
      } else {
        const res = await api.put(`/admin/email-templates/${form._id}`, form);
        toast.success('Template saved');
        await loadTemplates(res.data?.template?._id || form._id);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!form?._id || !form?.isSystem) return;
    if (!window.confirm('Reset this system template to its built-in FlashFits default?')) return;
    try {
      setSaving(true);
      const res = await api.post(`/admin/email-templates/${form._id}/reset`);
      toast.success('Template reset to default');
      await loadTemplates(res.data?.template?._id || form._id);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Reset failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!form?._id || form?.isSystem) return;
    if (!window.confirm(`Delete custom template "${form.name}"?`)) return;
    try {
      setSaving(true);
      await api.delete(`/admin/email-templates/${form._id}`);
      toast.success('Template deleted');
      setSelectedId(null);
      await loadTemplates();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Delete failed');
    } finally {
      setSaving(false);
    }
  };

  const insertVariable = (token) => {
    if (!form) return;
    navigator.clipboard?.writeText(token).catch(() => {});
    setForm((prev) => ({
      ...prev,
      bodyHtml: `${prev.bodyHtml || ''}${prev.bodyHtml ? ' ' : ''}${token}`,
    }));
    toast.success(`Inserted & copied ${token}`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Mail className="text-sky-600 shrink-0" size={24} />
            Email Templates
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Customize transactional emails, variables, and festival-synced branding.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartCreate}
          className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus size={16} /> New Template
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="animate-spin text-slate-400" size={32} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Template List */}
          <div className="lg:col-span-4 space-y-2">
            {templates.map((tpl) => {
              const active = !isCreating && selectedId === tpl._id;
              return (
                <button
                  key={tpl._id}
                  type="button"
                  onClick={() => handleSelect(tpl)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold truncate">{tpl.name}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        active
                          ? 'bg-white/15 text-white'
                          : tpl.isSystem
                          ? 'bg-sky-50 text-sky-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {tpl.isSystem ? 'System' : 'Custom'}
                    </span>
                  </div>
                  <div className={`text-[11px] font-mono mt-1 truncate ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                    {tpl.key}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Editor & Live Preview */}
          <div className="lg:col-span-8">
            {form ? (
              <form onSubmit={handleSave} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900">
                      {isCreating ? 'Create Custom Template' : form.name}
                    </h2>
                    {form.description && (
                      <p className="text-xs text-slate-500 mt-0.5">{form.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handlePreview}
                      disabled={loadingPreview}
                      className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye size={14} /> {loadingPreview ? 'Rendering...' : 'Preview'}
                    </button>
                    {!isCreating && form.isSystem && (
                      <button
                        type="button"
                        onClick={handleReset}
                        disabled={saving}
                        className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw size={14} /> Reset Default
                      </button>
                    )}
                    {!isCreating && !form.isSystem && (
                      <button
                        type="button"
                        onClick={handleDelete}
                        disabled={saving}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    )}
                  </div>
                </div>

                {isCreating && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Template Key *</label>
                      <input
                        type="text"
                        required
                        value={form.key}
                        onChange={(e) => setForm({ ...form, key: e.target.value })}
                        placeholder="e.g. festive_promo_alert"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Display Name *</label>
                      <input
                        type="text"
                        required
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="Festive Promo Alert"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Email Subject *</label>
                    <input
                      type="text"
                      required
                      value={form.subject}
                      onChange={(e) => setForm({ ...form, subject: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Header Title *</label>
                    <input
                      type="text"
                      required
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Subtitle</label>
                  <input
                    type="text"
                    value={form.subtitle || ''}
                    onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                  />
                </div>

                {Array.isArray(form.availableVariables) && form.availableVariables.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                      Available Variables (click to insert)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {form.availableVariables.map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => insertVariable(v)}
                          className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-mono font-semibold cursor-pointer"
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Body HTML *</label>
                  <textarea
                    rows={8}
                    required
                    value={form.bodyHtml}
                    onChange={(e) => setForm({ ...form, bodyHtml: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Footer Note</label>
                    <input
                      type="text"
                      value={form.footerNote || ''}
                      onChange={(e) => setForm({ ...form, footerNote: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Theme Sync</label>
                    <select
                      value={form.themeOverride || 'auto'}
                      onChange={(e) => setForm({ ...form, themeOverride: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                    >
                      <option value="auto">Auto (Sync with Festival Window)</option>
                      <option value="default">Default (Cyan / Matte Black)</option>
                      <option value="spruce">Spruce (Christmas Emerald / Gold)</option>
                    </select>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.showFestival)}
                    onChange={(e) => setForm({ ...form, showFestival: e.target.checked })}
                    className="w-4 h-4 rounded"
                  />
                  <Sparkles size={14} className="text-amber-500" />
                  Allow seasonal/festival banner & accent colors
                </label>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Save size={16} /> {saving ? 'Saving...' : isCreating ? 'Create Template' : 'Save Template'}
                  </button>
                </div>

                {showPreview && previewHtml && (
                  <div className="border border-slate-300 rounded-2xl overflow-hidden bg-white">
                    <div className="px-4 py-2 bg-slate-100 border-b border-slate-200 text-xs font-bold text-slate-700">
                      Live Rendered Preview (Sample Data)
                    </div>
                    <iframe
                      title="Email Template Preview"
                      srcDoc={previewHtml}
                      className="w-full h-[460px] border-0"
                    />
                  </div>
                )}
              </form>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};

export default EmailTemplates;
