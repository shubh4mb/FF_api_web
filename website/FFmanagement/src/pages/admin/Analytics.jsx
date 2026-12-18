import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Clock,
  Loader2,
  Repeat,
  RotateCcw,
  Truck,
  Users,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import toast from 'react-hot-toast';
import api from '../../utils/axios.config';

const Analytics = () => {
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [customerData, setCustomerData] = useState(null);
  const [riderData, setRiderData] = useState(null);
  const [returnData, setReturnData] = useState(null);

  const loadAnalytics = async (selectedDays) => {
    try {
      setLoading(true);
      const [custRes, riderRes, retRes] = await Promise.all([
        api.get('/admin/analytics/customers', { params: { days: selectedDays } }),
        api.get('/admin/analytics/riders', { params: { days: selectedDays } }),
        api.get('/admin/analytics/returns', { params: { days: selectedDays } }),
      ]);
      setCustomerData(custRes.data);
      setRiderData(riderRes.data);
      setReturnData(retRes.data);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics(days);
  }, [days]);

  const custSummary = customerData?.summary || {};
  const riderSummary = riderData?.summary || {};
  const returnSummary = returnData?.summary || {};

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="text-sky-600 shrink-0" size={24} />
            Growth, Rider SLA & Return Analytics
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Cross-collection insights across customers, delivery partners, and product/category returns.
          </p>
        </div>

        <div className="flex items-center gap-1.5 self-start sm:self-auto bg-slate-100 p-1 rounded-xl">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                days === d
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {d}D
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="animate-spin text-slate-400" size={32} />
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
                <span>Total Customers</span>
                <Users size={16} className="text-sky-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                {custSummary.totalCustomers ?? 0}
              </div>
              <div className="text-[11px] text-emerald-600 font-semibold mt-1">
                +{custSummary.newCustomersInPeriod ?? 0} in last {days}d
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
                <span>Repeat Order Rate</span>
                <Repeat size={16} className="text-indigo-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                {custSummary.repeatRatePct ?? 0}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {custSummary.repeatCustomers ?? 0} / {custSummary.orderingCustomers ?? 0} buyers
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
                <span>Rider Completion</span>
                <Truck size={16} className="text-emerald-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                {riderSummary.completionRatePct ?? 0}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1 inline-flex items-center gap-1">
                <Clock size={11} /> Avg {riderSummary.avgCompletionMinutes ?? 0} min SLA
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
                <span>Item Return Rate</span>
                <RotateCcw size={16} className="text-rose-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                {returnSummary.overallReturnRatePct ?? 0}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {returnSummary.totalReturnedItems ?? 0} / {returnSummary.totalOrderedItems ?? 0} items
              </div>
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Customer Growth Chart */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xs">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">Customer Signups</h3>
              <p className="text-xs text-slate-500 mb-4">Daily new users (last {days} days)</p>
              <div className="h-[260px] w-full">
                {(customerData?.growthByDay || []).length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={customerData.growthByDay}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="newUsers"
                        name="New Users"
                        stroke="#0284c7"
                        fill="#bae6fd"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No customer signups recorded in this period.
                  </div>
                )}
              </div>
            </div>

            {/* Return Rate by Category */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xs">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">Return Rate by Category</h3>
              <p className="text-xs text-slate-500 mb-4">Percentage of ordered items returned</p>
              <div className="h-[260px] w-full">
                {(returnData?.byCategory || []).length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(returnData.byCategory || []).slice(0, 8)}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="categoryName" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis unit="%" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Bar dataKey="returnRatePct" name="Return Rate %" fill="#e11d48" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No category return data in this period.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Rider SLA Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="p-4 sm:p-5 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Rider Completion & SLA</h3>
              <p className="text-xs text-slate-500 mt-0.5">Delivery partner performance over the last {days} days</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-bold">Rider</th>
                    <th className="px-4 py-3 font-bold">Assigned</th>
                    <th className="px-4 py-3 font-bold">Completed</th>
                    <th className="px-4 py-3 font-bold">Cancelled</th>
                    <th className="px-4 py-3 font-bold">Completion %</th>
                    <th className="px-4 py-3 font-bold">Avg SLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(riderData?.riders || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        No rider assignments in this period.
                      </td>
                    </tr>
                  ) : (
                    riderData.riders.map((r) => (
                      <tr key={r.riderId}>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {r.name}
                          {r.phone ? <div className="text-[11px] font-normal text-slate-400">{r.phone}</div> : null}
                        </td>
                        <td className="px-4 py-3">{r.assigned}</td>
                        <td className="px-4 py-3 text-emerald-700 font-semibold">{r.completed}</td>
                        <td className="px-4 py-3 text-rose-600">{r.cancelled}</td>
                        <td className="px-4 py-3 font-bold">{r.completionRatePct}%</td>
                        <td className="px-4 py-3">{r.avgCompletedMinutes} min</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Top Returned Products */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="p-4 sm:p-5 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Most Returned Products</h3>
              <p className="text-xs text-slate-500 mt-0.5">Products with highest Try & Buy return rates</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-bold">Product</th>
                    <th className="px-4 py-3 font-bold">Category</th>
                    <th className="px-4 py-3 font-bold">Ordered</th>
                    <th className="px-4 py-3 font-bold">Returned</th>
                    <th className="px-4 py-3 font-bold">Return Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(returnData?.topReturnedProducts || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        No returned items recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    returnData.topReturnedProducts.map((p) => (
                      <tr key={String(p.productId)}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{p.name}</td>
                        <td className="px-4 py-3 text-slate-600">{p.categoryName}</td>
                        <td className="px-4 py-3">{p.totalOrdered}</td>
                        <td className="px-4 py-3 text-rose-600 font-semibold">{p.returnedCount}</td>
                        <td className="px-4 py-3 font-bold">{p.returnRatePct}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default Analytics;
