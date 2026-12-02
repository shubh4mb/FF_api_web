import { useState, useEffect, useCallback } from "react";
import toast from "react-hot-toast";
import {
  RefreshCw,
  Rocket,
  RotateCcw,
  Trash2,
  CheckCircle2,
  Smartphone,
  Terminal,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  getOtaReleases,
  activateOtaRelease,
  rollbackOtaRelease,
  deleteOtaRelease,
} from "../../api/ota";

const formatIST = (isoDate) => {
  if (!isoDate) return "—";
  try {
    return new Date(isoDate).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(isoDate);
  }
};

const formatSizeMB = (release) => {
  const launchBytes = release?.launchAsset?.sizeBytes || 0;
  const assetBytes = (release?.assets || []).reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  const totalBytes = launchBytes + assetBytes;
  if (!totalBytes) return "—";
  return `${(totalBytes / (1024 * 1024)).toFixed(2)} MB`;
};

const OtaReleases = () => {
  const [releases, setReleases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [appFilter, setAppFilter] = useState("customer");
  const [channelFilter, setChannelFilter] = useState("production");
  const [platformFilter, setPlatformFilter] = useState("");
  const [runtimeFilter, setRuntimeFilter] = useState("");
  const [showCliHelp, setShowCliHelp] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const [rollbackForm, setRollbackForm] = useState({
    runtimeVersion: "1.1.3",
    platform: "android",
    releaseNotes: "Emergency rollback to embedded app binary",
  });
  const [rollingBack, setRollingBack] = useState(false);

  const fetchReleases = useCallback(async () => {
    try {
      setLoading(true);
      const list = await getOtaReleases({
        appSlug: appFilter || undefined,
        channel: channelFilter || undefined,
        platform: platformFilter || undefined,
        runtimeVersion: runtimeFilter.trim() || undefined,
      });
      setReleases(Array.isArray(list) ? list : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to load OTA releases");
    } finally {
      setLoading(false);
    }
  }, [appFilter, channelFilter, platformFilter, runtimeFilter]);

  useEffect(() => {
    fetchReleases();
  }, [fetchReleases]);

  const handleActivate = async (release) => {
    try {
      setActionLoadingId(release._id);
      await activateOtaRelease(release._id);
      toast.success(`Activated ${release.platform.toUpperCase()} update ${release.updateId.slice(0, 8)}`);
      await fetchReleases();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to activate release");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDelete = async (release) => {
    if (!window.confirm(`Delete inactive ${release.platform} OTA release (${release.updateId.slice(0, 8)})?`)) {
      return;
    }
    try {
      setActionLoadingId(release._id);
      await deleteOtaRelease(release._id);
      toast.success("OTA release deleted");
      await fetchReleases();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to delete release");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRollback = async (e) => {
    e.preventDefault();
    if (!rollbackForm.runtimeVersion.trim()) {
      toast.error("Runtime version is required for rollback");
      return;
    }
    try {
      setRollingBack(true);
      await rollbackOtaRelease({
        appSlug: appFilter || "customer",
        channel: channelFilter || "production",
        runtimeVersion: rollbackForm.runtimeVersion.trim(),
        platform: rollbackForm.platform,
        releaseNotes: rollbackForm.releaseNotes.trim(),
      });
      toast.success(`Activated embedded rollback for ${rollbackForm.platform.toUpperCase()} v${rollbackForm.runtimeVersion}`);
      await fetchReleases();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Rollback failed");
    } finally {
      setRollingBack(false);
    }
  };

  const publishCmd = `npm run ota:publish -- --notes "Your update description"`;
  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(publishCmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      toast.error("Clipboard access denied");
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Rocket className="w-6 h-6 text-sky-500 shrink-0" />
            Self-Hosted OTA Releases
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Serve Expo JS bundle updates directly from your VPS without EAS Update limits.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchReleases}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Publish CLI Guide */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCliHelp((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50"
        >
          <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Terminal className="w-4 h-4 text-sky-600" />
            How to push a new OTA update from your app repo
          </span>
          {showCliHelp ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
        </button>

        {showCliHelp && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-sm text-slate-600">
            <p>
              Run this inside <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">flashfits-refactor</code> whenever you want to ship a JS/UI fix without a Play Store / App Store rebuild:
            </p>
            <div className="flex items-center justify-between gap-2 bg-slate-900 text-slate-100 px-3 py-2.5 rounded-lg font-mono text-xs overflow-x-auto">
              <span className="whitespace-nowrap">{publishCmd}</span>
              <button
                type="button"
                onClick={handleCopyCmd}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCmd ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Only changed bundles/assets are uploaded (identical images and fonts are deduplicated on the VPS). Manifest endpoint:{" "}
              <code className="text-slate-700">/api/ota/{appFilter || "customer"}/manifest</code>
            </p>
          </div>
        )}
      </div>

      {/* Filters + Emergency Rollback */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <h2 className="text-sm font-semibold text-slate-800">Filter Releases</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">App</label>
              <select
                value={appFilter}
                onChange={(e) => setAppFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="customer">Customer (FlashFits)</option>
                <option value="delivery">Delivery Partner</option>
                <option value="merchant">Merchant</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Channel</label>
              <select
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="production">production</option>
                <option value="preview">preview</option>
                <option value="development">development</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Platform</label>
              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="">All Platforms</option>
                <option value="android">Android</option>
                <option value="ios">iOS</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Runtime Version</label>
              <input
                type="text"
                value={runtimeFilter}
                onChange={(e) => setRuntimeFilter(e.target.value)}
                placeholder="e.g. 1.1.3"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        <form
          onSubmit={handleRollback}
          className="bg-amber-50 border border-amber-200 rounded-xl p-4 shadow-xs space-y-3"
        >
          <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
            <RotateCcw className="w-4 h-4 shrink-0" />
            Rollback to Embedded Build
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={rollbackForm.runtimeVersion}
              onChange={(e) => setRollbackForm((p) => ({ ...p, runtimeVersion: e.target.value }))}
              placeholder="Runtime (1.1.3)"
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-sm"
            />
            <select
              value={rollbackForm.platform}
              onChange={(e) => setRollbackForm((p) => ({ ...p, platform: e.target.value }))}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="android">Android</option>
              <option value="ios">iOS</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={rollingBack}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {rollingBack ? "Activating Rollback..." : "Force Rollback to Store Binary"}
          </button>
        </form>
      </div>

      {/* Releases List */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading OTA releases...</div>
        ) : releases.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Smartphone className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-700">No OTA releases found for this filter</p>
            <p className="text-xs text-slate-500">
              Publish your first update with <code className="bg-slate-100 px-1.5 py-0.5 rounded">npm run ota:publish</code> inside the app repo.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Platform / Runtime</th>
                  <th className="py-3 px-4">Update ID / Notes</th>
                  <th className="py-3 px-4">Bundle</th>
                  <th className="py-3 px-4">Published (IST)</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {releases.map((rel) => {
                  const isBusy = actionLoadingId === rel._id;
                  const isRollback = rel.directiveType === "rollBackToEmbedded";
                  return (
                    <tr key={rel._id} className={rel.isActive ? "bg-sky-50/40" : "hover:bg-slate-50"}>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {rel.isActive ? (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                              isRollback
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {isRollback ? "ACTIVE ROLLBACK" : "ACTIVE"}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                            {isRollback ? "Rollback (Inactive)" : "Inactive"}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 uppercase text-xs">
                          {rel.platform} • v{rel.runtimeVersion}
                        </div>
                        <div className="text-xs text-slate-500">
                          {rel.appSlug} / {rel.channel}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-mono text-xs text-slate-700 truncate" title={rel.updateId}>
                          {rel.updateId}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                          {rel.releaseNotes || (isRollback ? "Rollback to embedded binary" : "No release notes")}
                        </div>
                        {rel.gitCommit && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-[11px] font-mono text-slate-600">
                            git: {rel.gitCommit}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">
                        {isRollback ? (
                          <span>Embedded</span>
                        ) : (
                          <div>
                            <div>{formatSizeMB(rel)}</div>
                            <div className="text-slate-400">{(rel.assets || []).length + 1} files</div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">
                        <div>{formatIST(rel.publishedAt || rel.createdAt)}</div>
                        {rel.publishedBy?.name && (
                          <div className="text-slate-400">by {rel.publishedBy.name}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right space-x-2">
                        {!rel.isActive && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleActivate(rel)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-50"
                            >
                              Activate
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(rel)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium disabled:opacity-50"
                              title="Delete release"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default OtaReleases;
