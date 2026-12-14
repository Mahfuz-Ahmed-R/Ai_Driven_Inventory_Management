import { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import {
  Truck,
  Plus,
  Link2,
  BarChart3,
  History,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  SlidersHorizontal,
} from "lucide-react";
import { apiRequest } from "../utils/apiClient";
import { RECHARTS_TOOLTIP_PROPS } from "../utils/chartTheme";
import { getChartColors, STATUS_BADGE_CLASSES } from "../utils/semanticColors";
import { useToast } from "./ui/ToastProvider";

const CARD = "bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E2E8F0] dark:border-[#262A34]";
const INPUT = "px-3 py-1.5 text-xs rounded-[6px] bg-zinc-50 dark:bg-[#111318] border border-zinc-200 dark:border-slate-700 text-zinc-900 dark:text-white focus:outline-none focus:border-[#0F766E]";

export default function SuppliersView({ searchQuery = "", darkMode = true, initialSubTab = "suppliers" }) {
  const toast = useToast();
  const colors = getChartColors(darkMode);
  const [subTab, setSubTab] = useState(initialSubTab);
  const [suppliers, setSuppliers] = useState([]);
  const [supplierProducts, setSupplierProducts] = useState([]);
  const [perfData, setPerfData] = useState({ kpis: {}, formula: {}, suppliers: [] });
  const [deliveryHistory, setDeliveryHistory] = useState([]);
  const [selectedSupplierDetail, setSelectedSupplierDetail] = useState(null);
  const [loading, setLoading] = useState(true);

  // Configurable reliability threshold & weights (Phase 4)
  const [minSample, setMinSample] = useState(3);
  const [otdWeight, setOtdWeight] = useState(0.5);
  const [fulWeight, setFulWeight] = useState(0.3);
  const [conWeight, setConWeight] = useState(0.2);

  // Forms
  const [newSup, setNewSup] = useState({ name: "", code: "", contact_name: "", email: "", phone: "", address: "", payment_terms: "" });
  const [newLink, setNewLink] = useState({ supplier_id: "", sku: "", unit_cost: "", stated_lead_time: "5", minimum_order_quantity: "1", order_multiple: "1" });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [supRes, spRes, perfRes, histRes] = await Promise.all([
        apiRequest("/api/sc/suppliers/"),
        apiRequest("/api/sc/supplier-products/"),
        apiRequest(`/api/sc/supplier-performance/?min_sample_size=${minSample}&otd_weight=${otdWeight}&fulfilment_weight=${fulWeight}&consistency_weight=${conWeight}`),
        apiRequest("/api/sc/delivery-history/"),
      ]);
      setSuppliers(Array.isArray(supRes) ? supRes : []);
      setSupplierProducts(Array.isArray(spRes) ? spRes : []);
      setPerfData(perfRes || { kpis: {}, formula: {}, suppliers: [] });
      setDeliveryHistory(Array.isArray(histRes) ? histRes : []);
    } catch (err) {
      toast.error(err.message || "Failed to load supplier data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [minSample, otdWeight, fulWeight, conWeight]);

  const openSupplierDetail = async (id) => {
    try {
      const detail = await apiRequest(`/api/sc/suppliers/${id}/`);
      setSelectedSupplierDetail(detail);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateSupplier = async (e) => {
    e.preventDefault();
    if (!newSup.name.trim()) return;
    try {
      await apiRequest("/api/sc/suppliers/", { method: "POST", body: newSup });
      setNewSup({ name: "", code: "", contact_name: "", email: "", phone: "", address: "", payment_terms: "" });
      toast.success("Supplier added.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!newLink.supplier_id || !newLink.sku) return;
    try {
      await apiRequest("/api/sc/supplier-products/", { method: "POST", body: newLink });
      setNewLink({ supplier_id: "", sku: "", unit_cost: "", stated_lead_time: "5", minimum_order_quantity: "1", order_multiple: "1" });
      toast.success("Supplier-product link saved.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleChangePlanningSource = async (spId, source) => {
    try {
      await apiRequest(`/api/sc/supplier-products/${spId}/`, {
        method: "PATCH",
        body: { planning_lead_time_source: source },
      });
      toast.success("Planning lead-time assumption updated.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const q = searchQuery.toLowerCase();
  const filteredSuppliers = useMemo(
    () => suppliers.filter((s) => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)),
    [suppliers, q]
  );

  const chartSuppliers = useMemo(
    () =>
      (perfData.suppliers || [])
        .filter((s) => s.avg_actual_lead_time !== null || s.on_time_delivery_rate !== null)
        .slice(0, 12),
    [perfData]
  );

  if (selectedSupplierDetail) {
    const s = selectedSupplierDetail.supplier;
    const p = selectedSupplierDetail.performance || {};
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelectedSupplierDetail(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] dark:text-[#14B8A6] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Suppliers
        </button>

        <div className={`${CARD} p-5 flex flex-wrap items-center justify-between gap-4`}>
          <div>
            <h1 className="text-lg font-bold text-zinc-950 dark:text-white">{s.name} ({s.code})</h1>
            <p className="text-xs text-zinc-500 dark:text-slate-400">
              {s.contact_name ? `Contact: ${s.contact_name} • ` : ""}{s.email} • {s.phone} {s.payment_terms ? `• Terms: ${s.payment_terms}` : ""}
            </p>
          </div>
          <span className={`px-3 py-1 rounded-full text-xs font-bold ${p.sufficient_data ? (p.reliability_status === "Reliable" ? STATUS_BADGE_CLASSES.healthy : p.reliability_status === "Frequent Delays" ? STATUS_BADGE_CLASSES.critical : STATUS_BADGE_CLASSES.low) : STATUS_BADGE_CLASSES.neutral}`}>
            {p.reliability_status || "Insufficient Data"} {p.reliability_score !== null && p.reliability_score !== undefined ? `(${p.reliability_score}%)` : ""}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          {[
            ["On-Time Rate", p.on_time_delivery_rate !== null && p.on_time_delivery_rate !== undefined ? `${p.on_time_delivery_rate}%` : "Insufficient Data"],
            ["Fulfilment Rate", p.fulfilment_rate !== null && p.fulfilment_rate !== undefined ? `${p.fulfilment_rate}%` : "Insufficient Data"],
            ["Avg / Median LT", p.avg_actual_lead_time !== null && p.avg_actual_lead_time !== undefined ? `${p.avg_actual_lead_time}d / ${p.median_actual_lead_time}d` : "—"],
            ["Empirical P75 LT", p.empirical_lead_time_estimate ? `${p.empirical_lead_time_estimate} days` : "Insufficient Data"],
            ["Delay Std / MAD", p.lead_time_std_dev !== null && p.lead_time_std_dev !== undefined ? `${p.lead_time_std_dev}d / ${p.lead_time_mad}d` : "—"],
          ].map(([lbl, val]) => (
            <div key={lbl} className={`${CARD} p-3.5`}>
              <div className="text-[11px] text-zinc-500">{lbl}</div>
              <div className="text-sm font-bold mt-1 tabular-nums">{val}</div>
            </div>
          ))}
        </div>

        <div className={`${CARD} p-5 space-y-3`}>
          <h2 className="text-sm font-bold text-zinc-950 dark:text-white">Products Supplied</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500">
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3 text-right">Unit Cost</th>
                  <th className="py-2 pr-3 text-right">Stated LT</th>
                  <th className="py-2 pr-3 text-right">MOQ / Multiple</th>
                  <th className="py-2">Planning LT Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {(selectedSupplierDetail.products || []).map((pr) => (
                  <tr key={pr.id}>
                    <td className="py-2 pr-3 font-mono">{pr.sku}</td>
                    <td className="py-2 pr-3 font-semibold">{pr.product_name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pr.unit_cost !== null ? `$${pr.unit_cost}` : "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pr.stated_lead_time ? `${pr.stated_lead_time}d` : "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pr.minimum_order_quantity} / {pr.order_multiple}</td>
                    <td className="py-2">{pr.planning_lead_time_source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  const kpis = perfData.kpis || {};

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-zinc-950 dark:text-white flex items-center gap-2">
            <Truck className="w-5 h-5 text-[#0F766E]" /> Supplier &amp; Procurement Intelligence
          </h1>
          <p className="text-xs text-zinc-500 dark:text-slate-400">
            Manage suppliers, product-supplier constraints (MOQ, multiples, lead times), and empirical delivery performance.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-zinc-100 dark:bg-[#161922] p-1 rounded-[8px] border border-zinc-200 dark:border-slate-700/70">
          {[
            { id: "suppliers", label: "Suppliers", icon: Truck },
            { id: "products", label: "Supplier Products", icon: Link2 },
            { id: "performance", label: "Supplier Performance", icon: BarChart3 },
            { id: "history", label: "Delivery History", icon: History },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-semibold cursor-pointer ${
                subTab === t.id
                  ? "bg-white dark:bg-[#181B22] text-[#0F766E] dark:text-[#14B8A6] shadow-xs"
                  : "text-zinc-600 dark:text-slate-400"
              }`}
            >
              <t.icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === "suppliers" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateSupplier} className={`${CARD} p-4 flex flex-wrap items-end gap-2.5`}>
            <input value={newSup.name} onChange={(e) => setNewSup({ ...newSup, name: e.target.value })} placeholder="Supplier Name *" className={INPUT} required />
            <input value={newSup.code} onChange={(e) => setNewSup({ ...newSup, code: e.target.value })} placeholder="Supplier ID (e.g. SUP-A)" className={INPUT} />
            <input value={newSup.contact_name} onChange={(e) => setNewSup({ ...newSup, contact_name: e.target.value })} placeholder="Contact Person" className={INPUT} />
            <input value={newSup.email} onChange={(e) => setNewSup({ ...newSup, email: e.target.value })} placeholder="Email" className={INPUT} />
            <input value={newSup.phone} onChange={(e) => setNewSup({ ...newSup, phone: e.target.value })} placeholder="Phone" className={INPUT} />
            <input value={newSup.payment_terms} onChange={(e) => setNewSup({ ...newSup, payment_terms: e.target.value })} placeholder="Payment Terms" className={INPUT} />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F766E] text-white text-xs font-bold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add Supplier
            </button>
          </form>

          <div className={`${CARD} overflow-hidden`}>
            {loading ? (
              <div className="p-8 text-center text-xs text-zinc-500">Loading suppliers...</div>
            ) : filteredSuppliers.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">No suppliers yet. Add one above or import a Supplier Information CSV.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                      <th className="py-2.5 px-4">ID</th>
                      <th className="py-2.5 px-4">Supplier</th>
                      <th className="py-2.5 px-4">Contact</th>
                      <th className="py-2.5 px-4">Email / Phone</th>
                      <th className="py-2.5 px-4 text-right">Products Supplied</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Profile</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                    {filteredSuppliers.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-4 font-mono font-bold">{s.code}</td>
                        <td className="py-2.5 px-4 font-semibold">{s.name}</td>
                        <td className="py-2.5 px-4 text-zinc-500">{s.contact_name || "—"}</td>
                        <td className="py-2.5 px-4 text-zinc-500">{s.email} • {s.phone}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{s.products_supplied_count}</td>
                        <td className="py-2.5 px-4"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_BADGE_CLASSES.healthy}`}>{s.status}</span></td>
                        <td className="py-2.5 px-4 text-right">
                          <button type="button" onClick={() => openSupplierDetail(s.id)} className="px-2.5 py-1 rounded bg-[#0F766E]/15 text-[#0F766E] dark:text-[#14B8A6] font-semibold cursor-pointer">
                            View Profile
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === "products" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateLink} className={`${CARD} p-4 flex flex-wrap items-end gap-2.5`}>
            <select value={newLink.supplier_id} onChange={(e) => setNewLink({ ...newLink, supplier_id: e.target.value })} className={INPUT} required>
              <option value="">Select Supplier *</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
              ))}
            </select>
            <input value={newLink.sku} onChange={(e) => setNewLink({ ...newLink, sku: e.target.value })} placeholder="Product SKU *" className={INPUT} required />
            <input type="number" step="0.01" value={newLink.unit_cost} onChange={(e) => setNewLink({ ...newLink, unit_cost: e.target.value })} placeholder="Unit Cost" className={INPUT} />
            <input type="number" value={newLink.stated_lead_time} onChange={(e) => setNewLink({ ...newLink, stated_lead_time: e.target.value })} placeholder="Stated LT (days)" className={INPUT} />
            <input type="number" min={1} value={newLink.minimum_order_quantity} onChange={(e) => setNewLink({ ...newLink, minimum_order_quantity: e.target.value })} placeholder="MOQ" className={INPUT} />
            <input type="number" min={1} value={newLink.order_multiple} onChange={(e) => setNewLink({ ...newLink, order_multiple: e.target.value })} placeholder="Order Multiple" className={INPUT} />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F766E] text-white text-xs font-bold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Link Product
            </button>
          </form>

          <div className={`${CARD} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                    <th className="py-2.5 px-4">Supplier</th>
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4 text-right">Unit Cost</th>
                    <th className="py-2.5 px-4 text-right">Stated LT</th>
                    <th className="py-2.5 px-4 text-right">MOQ / Mult</th>
                    <th className="py-2.5 px-4">Planning Lead-Time Assumption</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                  {supplierProducts.map((sp) => (
                    <tr key={sp.id}>
                      <td className="py-2.5 px-4 font-semibold">{sp.supplier_name} <span className="text-[11px] font-mono text-zinc-500">({sp.supplier_code})</span></td>
                      <td className="py-2.5 px-4 font-mono">{sp.sku}</td>
                      <td className="py-2.5 px-4">{sp.product_name}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{sp.unit_cost !== null ? `$${sp.unit_cost}` : "—"}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{sp.stated_lead_time ? `${sp.stated_lead_time}d` : "—"}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{sp.minimum_order_quantity} / {sp.order_multiple}</td>
                      <td className="py-2.5 px-4">
                        <select
                          value={sp.planning_lead_time_source || "stated"}
                          onChange={(e) => handleChangePlanningSource(sp.id, e.target.value)}
                          className={INPUT}
                        >
                          <option value="stated">Supplier Stated</option>
                          <option value="empirical_p75">Empirical P75 (Conservative)</option>
                          <option value="empirical_median">Empirical Median</option>
                          <option value="empirical_mean">Empirical Mean</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === "performance" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
            {[
              ["Active Suppliers", kpis.total_active_suppliers ?? 0],
              ["Avg On-Time Rate", kpis.avg_on_time_rate !== null && kpis.avg_on_time_rate !== undefined ? `${kpis.avg_on_time_rate}%` : "Insufficient Data"],
              ["Avg Actual Lead Time", kpis.avg_actual_lead_time !== null && kpis.avg_actual_lead_time !== undefined ? `${kpis.avg_actual_lead_time}d` : "—"],
              ["Avg Fulfilment", kpis.avg_fulfilment_rate !== null && kpis.avg_fulfilment_rate !== undefined ? `${kpis.avg_fulfilment_rate}%` : "—"],
              ["Frequent Delays", kpis.suppliers_with_frequent_delays ?? 0],
              ["Insufficient Data", kpis.suppliers_insufficient_data ?? 0],
            ].map(([lbl, val]) => (
              <div key={lbl} className={`${CARD} p-3.5`}>
                <div className="text-[11px] text-zinc-500">{lbl}</div>
                <div className="text-base font-bold mt-1 tabular-nums">{val}</div>
              </div>
            ))}
          </div>

          <div className={`${CARD} p-4 flex flex-wrap items-center gap-4 text-xs`}>
            <div className="flex items-center gap-1.5 font-semibold text-zinc-700 dark:text-slate-300">
              <SlidersHorizontal className="w-3.5 h-3.5" /> Scoring &amp; Thresholds:
            </div>
            <label className="flex items-center gap-1.5">
              Min Sample:
              <input type="number" min={1} max={30} value={minSample} onChange={(e) => setMinSample(Math.max(1, Number(e.target.value) || 3))} className={`${INPUT} w-16`} />
            </label>
            <label className="flex items-center gap-1.5">
              OTD Weight:
              <input type="number" step="0.1" min={0} max={1} value={otdWeight} onChange={(e) => setOtdWeight(Number(e.target.value) || 0)} className={`${INPUT} w-16`} />
            </label>
            <label className="flex items-center gap-1.5">
              Fulfilment Weight:
              <input type="number" step="0.1" min={0} max={1} value={fulWeight} onChange={(e) => setFulWeight(Number(e.target.value) || 0)} className={`${INPUT} w-16`} />
            </label>
            <label className="flex items-center gap-1.5">
              Consistency Weight:
              <input type="number" step="0.1" min={0} max={1} value={conWeight} onChange={(e) => setConWeight(Number(e.target.value) || 0)} className={`${INPUT} w-16`} />
            </label>
          </div>

          {chartSuppliers.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className={`${CARD} p-5`}>
                <h3 className="text-sm font-bold mb-3">On-Time Delivery &amp; Fulfilment Rate (%)</h3>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartSuppliers}>
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} />
                      <XAxis dataKey="supplier_name" tick={{ fontSize: 10, fill: colors.axisTick }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: colors.axisTick }} />
                      <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="on_time_delivery_rate" name="On-Time %" fill={colors.healthy} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="fulfilment_rate" name="Fulfilment %" fill={colors.actualSales} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className={`${CARD} p-5`}>
                <h3 className="text-sm font-bold mb-3">Actual vs Empirical P75 Lead Time (Days)</h3>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartSuppliers}>
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} />
                      <XAxis dataKey="supplier_name" tick={{ fontSize: 10, fill: colors.axisTick }} />
                      <YAxis tick={{ fontSize: 10, fill: colors.axisTick }} />
                      <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="avg_actual_lead_time" name="Avg Actual LT" fill={colors.inventoryInfo} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="p75_actual_lead_time" name="P75 Lead Time" fill={colors.lowStock} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          <div className={`${CARD} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                    <th className="py-2.5 px-4">Supplier</th>
                    <th className="py-2.5 px-4 text-right">Deliveries</th>
                    <th className="py-2.5 px-4 text-right">On-Time Rate</th>
                    <th className="py-2.5 px-4 text-right">Fulfilment</th>
                    <th className="py-2.5 px-4 text-right">Avg / Med LT</th>
                    <th className="py-2.5 px-4 text-right">Empirical P75 LT</th>
                    <th className="py-2.5 px-4 text-right">Score</th>
                    <th className="py-2.5 px-4">Standing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                  {(perfData.suppliers || []).map((p) => (
                    <tr key={p.supplier_code}>
                      <td className="py-2.5 px-4 font-semibold">{p.supplier_name} <span className="font-mono text-[11px] text-zinc-500">({p.supplier_code})</span></td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{p.eligible_deliveries}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{p.on_time_delivery_rate !== null ? `${p.on_time_delivery_rate}%` : "—"}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{p.fulfilment_rate !== null ? `${p.fulfilment_rate}%` : "—"}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{p.avg_actual_lead_time !== null ? `${p.avg_actual_lead_time}d / ${p.median_actual_lead_time}d` : "—"}</td>
                      <td className="py-2.5 px-4 text-right font-semibold tabular-nums">{p.empirical_lead_time_estimate ? `${p.empirical_lead_time_estimate}d` : "Insufficient Data"}</td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums">{p.reliability_score !== null ? `${p.reliability_score}%` : "—"}</td>
                      <td className="py-2.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.sufficient_data ? (p.reliability_status === "Reliable" ? STATUS_BADGE_CLASSES.healthy : p.reliability_status === "Frequent Delays" ? STATUS_BADGE_CLASSES.critical : STATUS_BADGE_CLASSES.low) : STATUS_BADGE_CLASSES.neutral}`}>
                          {p.reliability_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === "history" && (
        <div className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                  <th className="py-2.5 px-4">PO ID</th>
                  <th className="py-2.5 px-4">Supplier</th>
                  <th className="py-2.5 px-4">SKU</th>
                  <th className="py-2.5 px-4">Order Date</th>
                  <th className="py-2.5 px-4">Promised</th>
                  <th className="py-2.5 px-4">Actual Delivery</th>
                  <th className="py-2.5 px-4 text-right">Ordered / Received</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {deliveryHistory.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-4 font-mono font-bold">{p.purchase_order_id}</td>
                    <td className="py-2.5 px-4 font-mono">{p.supplier_code}</td>
                    <td className="py-2.5 px-4 font-mono">{p.product_sku}</td>
                    <td className="py-2.5 px-4 text-zinc-500">{p.order_date || "—"}</td>
                    <td className="py-2.5 px-4 text-zinc-500">{p.promised_delivery_date || "—"}</td>
                    <td className="py-2.5 px-4 text-zinc-500">{p.actual_delivery_date || "—"}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{p.ordered_quantity} / {p.received_quantity ?? "—"}</td>
                    <td className="py-2.5 px-4 capitalize">{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
