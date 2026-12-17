import React, { useEffect, useState } from 'react';
import { Flame, Loader2, Plus, Search, ShieldBan, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import api from '../../utils/axios.config';
import toast from 'react-hot-toast';

const TrendingManager = () => {
  const [loading, setLoading] = useState(true);
  const [quotaInput, setQuotaInput] = useState('15');
  const [savingQuota, setSavingQuota] = useState(false);
  const [curatedItems, setCuratedItems] = useState([]);
  const [blockedItems, setBlockedItems] = useState([]);
  const [activeTab, setActiveTab] = useState('curated');

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [busyId, setBusyId] = useState(null);

  const loadOverview = async () => {
    try {
      setLoading(true);
      const res = await api.get('/admin/trending');
      setQuotaInput(String(res.data?.quota ?? 15));
      setCuratedItems(Array.isArray(res.data?.curatedItems) ? res.data.curatedItems : []);
      setBlockedItems(Array.isArray(res.data?.blockedItems) ? res.data.blockedItems : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load Trending Now data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleSaveQuota = async (e) => {
    e.preventDefault();
    const num = Number(quotaInput);
    if (!Number.isFinite(num) || num < 0 || num > 500) {
      toast.error('Enter a valid quota between 0 and 500');
      return;
    }
    try {
      setSavingQuota(true);
      const res = await api.put('/admin/trending/quota', { quota: Math.floor(num) });
      toast.success(res.data?.message || 'Quota updated');
      await loadOverview();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update quota');
    } finally {
      setSavingQuota(false);
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    try {
      setSearching(true);
      const res = await api.get('/admin/trending/search-products', {
        params: { q: searchQuery.trim() },
      });
      setSearchResults(Array.isArray(res.data?.products) ? res.data.products : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const updateProductTrending = async (styleGroupId, payload, successMsg) => {
    try {
      setBusyId(styleGroupId);
      await api.put(`/admin/trending/product/${encodeURIComponent(styleGroupId)}`, payload);
      toast.success(successMsg);
      await loadOverview();
      if (searchResults.length > 0) {
        const res = await api.get('/admin/trending/search-products', {
          params: { q: searchQuery.trim() },
        });
        setSearchResults(Array.isArray(res.data?.products) ? res.data.products : []);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update product');
    } finally {
      setBusyId(null);
    }
  };

  const listToRender = activeTab === 'curated' ? curatedItems : blockedItems;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Flame className="text-amber-500 shrink-0" size={24} />
            Trending Now Manager
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Control featured products, merchant slot quota (with FIFO trimming), and nearby priority.
          </p>
        </div>

        <form onSubmit={handleSaveQuota} className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
          <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
            Merchant Quota:
          </label>
          <input
            type="number"
            min={0}
            max={500}
            value={quotaInput}
            onChange={(e) => setQuotaInput(e.target.value)}
            className="w-20 px-2.5 py-1.5 text-sm font-bold border border-slate-300 rounded-lg bg-white text-slate-900"
          />
          <button
            type="submit"
            disabled={savingQuota}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {savingQuota ? 'Saving...' : 'Apply (FIFO)'}
          </button>
        </form>
      </div>

      {/* Add any merchant's product */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="text-sm font-bold text-slate-800">Add Merchant Product to Trending Now</div>
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
          <div className="flex items-center flex-1 bg-white border border-slate-300 rounded-xl px-3 h-10 gap-2">
            <Search size={16} className="text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search product name, SKU, or styleGroupId..."
              className="w-full min-w-0 bg-transparent outline-none text-sm text-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-4 h-10 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 cursor-pointer shrink-0"
          >
            {searching ? 'Searching...' : 'Search Catalog'}
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 max-h-80 overflow-y-auto">
            {searchResults.map((item) => {
              const isPinned = Boolean(item.isAdminTrending);
              const isBusy = busyId === item.styleGroupId;
              return (
                <div key={item.styleGroupId} className="flex items-center gap-3 p-2.5 bg-white border border-slate-200 rounded-xl">
                  <img
                    src={item.image || '/pwa-192x192.png'}
                    alt={item.name}
                    className="w-12 h-12 rounded-lg object-cover bg-slate-100 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {item.merchantName} · ₹{item.price} · Stock: {item.stock}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      updateProductTrending(
                        item.styleGroupId,
                        { isAdminTrending: !isPinned, isTrendingBlocked: false },
                        isPinned ? 'Unpinned from Trending' : 'Added to Trending Now'
                      )
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer ${
                      isPinned
                        ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {isBusy ? '...' : isPinned ? 'Pinned ✓' : <span className="inline-flex items-center gap-1"><Plus size={12} /> Add</span>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('curated')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
            activeTab === 'curated' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Active Curated ({curatedItems.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('blocked')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
            activeTab === 'blocked' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Blocked by Admin ({blockedItems.length})
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="animate-spin text-slate-400" size={30} />
        </div>
      ) : listToRender.length === 0 ? (
        <div className="text-center py-12 text-sm text-slate-500 border border-dashed border-slate-200 rounded-2xl">
          {activeTab === 'curated' ? 'No curated Trending products yet.' : 'No blocked products.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {listToRender.map((item) => {
            const isBusy = busyId === item.styleGroupId;
            return (
              <div key={item.styleGroupId} className="flex items-center gap-3 p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs">
                <img
                  src={item.image || '/pwa-192x192.png'}
                  alt={item.name}
                  className="w-14 h-14 rounded-xl object-cover bg-slate-100 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 truncate">{item.name}</div>
                  <div className="text-xs text-slate-500 truncate">
                    {item.merchantName}{item.merchantCity ? ` (${item.merchantCity})` : ''} · ₹{item.price}
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {item.isAdminTrending && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700">
                        <Sparkles size={10} /> Admin Pinned
                      </span>
                    )}
                    {item.isMerchantTrending && !item.isTrendingBlocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700">
                        <Flame size={10} /> Merchant Nominated
                      </span>
                    )}
                    {item.isTrendingBlocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700">
                        <ShieldBan size={10} /> Blocked
                      </span>
                    )}
                  </div>
                </div>

                {activeTab === 'curated' ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      updateProductTrending(
                        item.styleGroupId,
                        { isTrendingBlocked: true },
                        'Removed and blocked from Trending Now'
                      )
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold shrink-0 cursor-pointer inline-flex items-center gap-1"
                    title="Remove & Block from Trending Now"
                  >
                    <Trash2 size={13} /> Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      updateProductTrending(
                        item.styleGroupId,
                        { isTrendingBlocked: false },
                        'Product unblocked'
                      )
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-bold shrink-0 cursor-pointer inline-flex items-center gap-1"
                  >
                    <ShieldCheck size={13} /> Unblock
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TrendingManager;
