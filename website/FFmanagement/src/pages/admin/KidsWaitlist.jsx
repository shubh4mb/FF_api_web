import React, { useEffect, useState } from 'react';
import { Bell, RefreshCw, Users } from 'lucide-react';
import api from '../../utils/axios.config';

const KidsWaitlist = () => {
  const [entries, setEntries] = useState([]);
  const [breakdown, setBreakdown] = useState({ All: 0, Boys: 0, Girls: 0 });
  const [loading, setLoading] = useState(true);
  const [filterSub, setFilterSub] = useState('ALL');

  const fetchWaitlist = async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/kids-waitlist');
      setEntries(res.data?.entries || []);
      setBreakdown(res.data?.breakdown || { All: 0, Boys: 0, Girls: 0 });
    } catch (err) {
      console.error('Failed to load Kids waitlist:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWaitlist();
  }, []);

  const visibleEntries = entries.filter((e) =>
    filterSub === 'ALL' ? true : (e.subGender || 'All') === filterSub
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Bell className="w-6 h-6 text-cyan-600" />
            Kids Launch Waitlist
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Shoppers who tapped &ldquo;Notify Me When Drops Go Live&rdquo; in the Kids section.
          </p>
        </div>
        <button
          onClick={fetchWaitlist}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { key: 'ALL', label: 'Total Signups', value: entries.length },
          { key: 'All', label: 'All Kids', value: breakdown.All },
          { key: 'Boys', label: 'Boys Interest', value: breakdown.Boys },
          { key: 'Girls', label: 'Girls Interest', value: breakdown.Girls },
        ].map((card) => (
          <button
            key={card.key}
            onClick={() => setFilterSub(card.key)}
            className={`text-left p-4 rounded-2xl border transition-all ${
              filterSub === card.key
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-900 border-slate-200 hover:border-slate-400'
            }`}
          >
            <div className={`text-xs font-semibold ${filterSub === card.key ? 'text-slate-300' : 'text-slate-500'}`}>
              {card.label}
            </div>
            <div className="text-2xl font-extrabold mt-1">{card.value}</div>
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-2xl">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3">Segment</th>
              <th className="px-4 py-3">City / Tab</th>
              <th className="px-4 py-3">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  Loading Kids waitlist...
                </td>
              </tr>
            ) : visibleEntries.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  <Users className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  No waitlist signups yet.
                </td>
              </tr>
            ) : (
              visibleEntries.map((entry) => (
                <tr key={entry._id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {entry.name || (entry.userId ? 'Registered User' : 'Guest Shopper')}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <div>{entry.email || '—'}</div>
                    {entry.phoneNumber ? <div className="text-xs text-slate-400">{entry.phoneNumber}</div> : null}
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-cyan-50 text-cyan-800 border border-cyan-200">
                      {entry.subGender || 'All'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {entry.city || '—'} <span className="text-xs text-slate-400">({entry.tabType || 'tryAndBuy'})</span>
                  </td>
                  <td className="px-4 py-3 text-slate-500 text-xs">
                    {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default KidsWaitlist;
