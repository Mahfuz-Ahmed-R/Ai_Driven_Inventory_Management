import { useEffect, useMemo, useState } from "react";
import { ShoppingCart, AlertTriangle, Download, Save, Loader2, Info } from "lucide-react";
import DataTable from "./ui/DataTable";
import { AnimatedNumber } from "./ui/AnimatedNumber";
import ProductDetailModal from "./ProductDetailModal";
import { apiRequest, downloadAuthenticatedFile } from "../utils/apiClient";
import { useToast } from "./ui/ToastProvider";
import {
  getSupportedHorizons,
  hasRealStockData,
  hasRealPriceData,
  computeSkuDepletionForHorizon,
  classifyReplenishmentPriority,
} from "../utils/forecastMetrics";

const CARD = "bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E2E8F0] dark:border-[#262A34]";

export default function ReplenishmentView({ job, onJobUpdated, searchQuery, darkMode, onNavigate }) {
  const supportedHorizons = useMemo(() => getSupportedHorizons(job), [job]);
  const maxAvailableHorizon = useMemo(
    () => job?.skus?.[0]?.forecast_payload?.forecast_dates?.length || 28,
    [job]
  );
  const [horizon, setHorizon] = useState(28);
  const [customHorizonInput, setCustomHorizonInput] = useState("");
  const [selectedSku, setSelectedSku] = useState(null);

  // Manual stock entry state when CSV lacked current_stock
  const [manualStocks, setManualStocks] = useState({});
  const [manualSafety, setManualSafety] = useState({});
  const [savingStock, setSavingStock] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [stockError, setStockError] = useState("");
  const [scReplenish, setScReplenish] = useState(null);
  const [expandedSkuOptions, setExpandedSkuOptions] = useState(null);
  const toast = useToast();

  useEffect(() => {
    if (!job?.id) {
      setScReplenish(null);
      return;
    }
    apiRequest(`/api/sc/replenishment/?job_id=${encodeURIComponent(job.id)}&coverage_days=${Math.min(90, horizon)}`)
      .then((res) => setScReplenish(res))
      .catch(() => setScReplenish(null));
  }, [job?.id, horizon]);

  const handleExportCsv = async () => {
    if (!job?.id || exportingCsv) return;
    setExportingCsv(true);
    try {
      await downloadAuthenticatedFile(`/api/jobs/${job.id}/export-csv/`, `replenishment_plan_${job.id}.csv`);
    } catch (err) {
      toast.error(err.message || "Failed to export replenishment CSV");
    } finally {
      setExportingCsv(false);
    }
  };

  useEffect(() => {
    if (supportedHorizons.length > 0 && horizon > maxAvailableHorizon) {
      setHorizon(supportedHorizons.includes(28) ? 28 : supportedHorizons[supportedHorizons.length - 1]);
    }
  }, [supportedHorizons, horizon, maxAvailableHorizon]);

  const realStock = hasRealStockData(job);
  const realPrice = hasRealPriceData(job);
  const skus = job?.skus || [];

  const handleSaveManualStock = async () => {
    if (!job) return;
    const stock_updates = {};
    const safety_stock_updates = {};
    for (const s of skus) {
      const val = manualStocks[s.sku];
      if (val !== undefined && val !== "" && !Number.isNaN(Number(val))) {
        stock_updates[s.sku] = Math.max(0, Number(val));
      }
      const sVal = manualSafety[s.sku];
      if (sVal !== undefined && sVal !== "" && !Number.isNaN(Number(sVal))) {
        safety_stock_updates[s.sku] = Math.max(0, Number(sVal));
      }
    }
    if (Object.keys(stock_updates).length === 0) {
      setStockError("Enter current stock for at least one product before saving.");
      return;
    }
    setSavingStock(true);
    setStockError("");
    try {
      const updated = await apiRequest(`/api/jobs/${job.id}/stock/`, {
        method: "PATCH",
        body: { stock_updates, safety_stock_updates, horizon_days: horizon },
      });
      onJobUpdated?.(updated);
    } catch (err) {
      setStockError(err.message || "Failed to save stock quantities.");
    } finally {
      setSavingStock(false);
    }
  };

  const { rows, summary } = useMemo(() => {
    if (!job || !realStock) {
      return {
        rows: [],
        summary: { critical: 0, high: 0, normal: 0, noReorder: 0, totalUnits: 0, anyThreshold: false },
      };
    }

    let anyThreshold = false;
    const mapped = skus.map((s) => {
      const dep = computeSkuDepletionForHorizon(s, horizon, realStock);
      const priority = classifyReplenishmentPriority(s, dep, horizon);
      if (dep.hasThreshold) anyThreshold = true;

      const criticalDateLabel = dep.hasThreshold
        ? dep.criticalStockDate
          ? `${dep.criticalStockDate} (Threshold: ${dep.threshold}u)`
          : dep.stockoutDate
        : dep.daysUntilStockout >= 999
        ? `Safe (>${horizon}d)`
        : `Stockout: ${dep.stockoutDate} (${dep.daysUntilStockout}d)`;

      let explanation = "";
      if (dep.suggestedOrderQty > 0) {
        explanation = dep.hasThreshold
          ? `Order ${dep.suggestedOrderQty}u to cover ${dep.forecastedDemand}u (${horizon}d demand) + ${dep.safetyStock}u safety stock minus ${dep.currentStock}u on hand.`
          : `Order ${dep.suggestedOrderQty}u to cover ${dep.forecastedDemand}u (${horizon}d demand) minus ${dep.currentStock}u on hand (no safety buffer configured).`;
      } else {
        explanation = `Current stock (${dep.currentStock}u) covers ${horizon}-day demand (${dep.forecastedDemand}u)${dep.hasThreshold ? ` + ${dep.safetyStock}u safety stock` : ""}.`;
      }

      return {
        ...s,
        dep_stock: dep.currentStock,
        dep_demand: dep.forecastedDemand,
        dep_order_qty: dep.suggestedOrderQty,
        dep_days_left: dep.daysUntilStockout,
        dep_stockout_date: dep.stockoutDate,
        dep_critical_date: criticalDateLabel,
        dep_has_threshold: dep.hasThreshold,
        dep_safety: dep.safetyStock,
        explanation,
        priority_key: priority.key,
        priority_label: priority.label,
        priority_cls: priority.cls,
      };
    });

    const critical = mapped.filter((r) => r.priority_key === "critical").length;
    const high = mapped.filter((r) => r.priority_key === "high").length;
    const normal = mapped.filter((r) => r.priority_key === "normal").length;
    const noReorder = mapped.filter((r) => r.priority_key === "none").length;
    const totalUnits = mapped.reduce((a, r) => a + Number(r.dep_order_qty || 0), 0);

    return {
      rows: mapped,
      summary: { critical, high, normal, noReorder, totalUnits, anyThreshold },
    };
  }, [job, skus, realStock, horizon]);

  if (!job) {
    return (
      <div className={`${CARD} p-10 text-center space-y-3`}>
        <ShoppingCart className="w-8 h-8 text-[#2563EB] dark:text-[#60A5FA] mx-auto" />
        <h2 className="text-base font-bold text-[#1E293B] dark:text-white">No Replenishment Plan Available</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Upload a historical sales CSV in Data Management to forecast demand and generate inventory replenishment recommendations.
        </p>
        <button
          type="button"
          onClick={() => onNavigate?.("upload")}
          className="px-4 py-2 rounded-[8px] bg-[#2563EB] dark:bg-[#3B82F6] text-white text-xs font-semibold cursor-pointer"
        >
          Go to Data Management
        </button>
      </div>
    );
  }

  const categories = Array.from(new Set(rows.map((r) => r.category)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-zinc-950 dark:text-white">Replenishment &amp; Reorder Recommendations</h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Planning Horizon: {horizon} days • Assumes no new deliveries or stock adjustments during the forecast period
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-white dark:bg-[#181B22] p-1 rounded-[6px] border border-[#E5E3DC] dark:border-[#262A34]">
            {supportedHorizons.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setHorizon(h);
                  setCustomHorizonInput("");
                }}
                className={`px-2.5 py-1 rounded-[4px] text-xs font-semibold transition cursor-pointer ${
                  horizon === h
                    ? "bg-[#2563EB] dark:bg-[#3B82F6] text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {h}D
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={maxAvailableHorizon}
              value={customHorizonInput}
              onChange={(e) => {
                const raw = e.target.value;
                setCustomHorizonInput(raw);
                const parsed = parseInt(raw, 10);
                if (!Number.isNaN(parsed) && parsed >= 1) {
                  setHorizon(Math.min(maxAvailableHorizon, parsed));
                }
              }}
              placeholder="Custom"
              aria-label="Custom planning horizon days"
              className="w-20 px-2 py-1 text-xs bg-[#F7F6F2] dark:bg-[#111318] border border-[#E5E3DC] dark:border-[#262A34] rounded-[4px] text-zinc-900 dark:text-white focus:outline-none focus:border-[#0F766E]"
            />
          </div>

          {realStock && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-white dark:bg-[#181B22] border border-[#E2E8F0] dark:border-[#262A34] hover:border-[#2563EB] text-xs font-semibold text-[#1E293B] dark:text-white transition cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" /> {exportingCsv ? "Exporting..." : "Export Plan (CSV)"}
            </button>
          )}
        </div>
      </div>

      {!realStock ? (
        <div className={`${CARD} p-6 border-l-4 border-l-amber-500 space-y-4`}>
          <div className="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-4 h-4" /> Current Stock Required for Replenishment Recommendations
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            Your uploaded CSV contained historical sales but did not include current inventory levels. Demand forecasting is active, and you can enter your current stock below to calculate projected stockout dates and suggested order quantities.
          </p>

          {stockError && (
            <div className="p-2.5 rounded bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {stockError}
            </div>
          )}

          <div className="max-h-72 overflow-y-auto border border-[#E5E3DC] dark:border-[#262A34] rounded-[6px]">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F6F2] dark:bg-[#111318] text-zinc-600 dark:text-zinc-400 sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">Product</th>
                  <th className="px-3 py-2 font-semibold text-right">Forecasted ({horizon}D)</th>
                  <th className="px-3 py-2 font-semibold text-right">Current Stock *</th>
                  <th className="px-3 py-2 font-semibold text-right">Safety Stock (Optional)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E3DC] dark:divide-[#262A34]">
                {skus.slice(0, 50).map((s) => (
                  <tr key={s.sku}>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-zinc-950 dark:text-white">{s.product_name}</div>
                      <div className="text-[11px] font-mono text-zinc-500">{s.sku}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.total_28d_demand} u</td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min={0}
                        value={manualStocks[s.sku] ?? ""}
                        onChange={(e) => setManualStocks((p) => ({ ...p, [s.sku]: e.target.value }))}
                        placeholder="0"
                        className="w-24 px-2 py-1 text-right bg-white dark:bg-[#111318] border border-[#E5E3DC] dark:border-[#262A34] rounded-[4px]"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min={0}
                        value={manualSafety[s.sku] ?? ""}
                        onChange={(e) => setManualSafety((p) => ({ ...p, [s.sku]: e.target.value }))}
                        placeholder="0"
                        className="w-24 px-2 py-1 text-right bg-white dark:bg-[#111318] border border-[#E5E3DC] dark:border-[#262A34] rounded-[4px]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={savingStock}
              onClick={handleSaveManualStock}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#2563EB] dark:bg-[#3B82F6] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingStock ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {savingStock ? "Calculating..." : "Save Stock & Calculate Replenishment"}
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.("upload")}
              className="px-3.5 py-2 rounded-[6px] border border-[#E5E3DC] dark:border-[#262A34] text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
            >
              Or Upload CSV with Stock Column
            </button>
          </div>
        </div>
      ) : (
        <>
          {!summary.anyThreshold && (
            <div className="flex items-start gap-2.5 px-4 py-2.5 rounded-[6px] bg-blue-500/8 border border-blue-500/25 text-xs text-blue-800 dark:text-blue-300">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                No safety-stock or minimum-stock thresholds were provided in your CSV. Suggested order quantities are calculated to cover your {horizon}-day forecasted demand without a safety buffer, and projected stockout dates are shown separately as warnings.
              </span>
            </div>
          )}

          {/* Priority Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className={`${CARD} p-4`}>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Critical</div>
              <div className="text-xl font-bold tabular-nums text-[#DC2626] dark:text-[#EF4444] mt-1">
                <AnimatedNumber value={summary.critical} />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Out of stock or &le;7d left</div>
            </div>

            <div className={`${CARD} p-4`}>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">High Priority</div>
              <div className="text-xl font-bold tabular-nums text-[#D97706] dark:text-[#F59E0B] mt-1">
                <AnimatedNumber value={summary.high} />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Reaches critical/stockout in {horizon}d</div>
            </div>

            <div className={`${CARD} p-4`}>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Normal</div>
              <div className="text-xl font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA] mt-1">
                <AnimatedNumber value={summary.normal} />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Replenish to cover {horizon}d</div>
            </div>

            <div className={`${CARD} p-4`}>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">No Reorder Required</div>
              <div className="text-xl font-bold tabular-nums text-[#16A34A] dark:text-[#22C55E] mt-1">
                <AnimatedNumber value={summary.noReorder} />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Sufficient for {horizon}d</div>
            </div>

            <div className={`${CARD} p-4`}>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Suggested Units</div>
              <div className="text-xl font-bold tabular-nums text-[#1E293B] dark:text-white mt-1">
                <AnimatedNumber value={summary.totalUnits} />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{horizon}-day planning horizon</div>
            </div>
          </div>

          {/* Replenishment Table */}
          <DataTable
            data={rows}
            rowKey="id"
            persistKey="replenishment_table_v2"
            externalSearch={searchQuery}
            searchPlaceholder="Search product or SKU..."
            onRowClick={(row) => setSelectedSku(row)}
            exportFilename={`replenishment_plan_${horizon}d_${job.id}.csv`}
            filters={[
              {
                key: "priority_label",
                label: "Priority",
                options: ["Critical", "High Priority", "Normal", "No Reorder Required"],
              },
              { key: "category", label: "Category", options: categories },
            ]}
            columns={[
              {
                key: "product_name",
                label: "Product",
                sortable: true,
                render: (s) => (
                  <div className="max-w-xs">
                    <div className="font-semibold text-zinc-950 dark:text-white">{s.product_name}</div>
                    <div className="text-[11px] text-zinc-500 font-mono">{s.sku} • {s.category}</div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 line-clamp-2">{s.explanation}</div>
                  </div>
                ),
              },
              {
                key: "dep_stock",
                label: "Current Stock",
                sortable: true,
                align: "right",
                render: (s) => (
                  <span
                    className={`font-semibold tabular-nums ${
                      s.priority_key === "critical"
                        ? "text-red-600 dark:text-red-400"
                        : s.priority_key === "high"
                        ? "text-amber-600 dark:text-amber-400"
                        : s.priority_key === "none"
                        ? "text-green-600 dark:text-green-400"
                        : ""
                    }`}
                  >
                    {s.dep_stock} u
                  </span>
                ),
              },
              {
                key: "dep_days_left",
                label: "Critical Stock Date",
                sortable: true,
                render: (s) => (
                  <div className="text-xs">
                    <div className="font-medium text-[#1E293B] dark:text-slate-100">{s.dep_critical_date}</div>
                    {s.dep_has_threshold && s.dep_stockout_date && (
                      <div className="text-[10px] text-slate-500">Est. zero stock: {s.dep_stockout_date}</div>
                    )}
                  </div>
                ),
              },
              {
                key: "dep_demand",
                label: `Forecasted Demand (${horizon}D)`,
                sortable: true,
                align: "right",
                render: (s) => <span className="font-semibold tabular-nums text-[#8B5CF6] dark:text-[#A78BFA]">{s.dep_demand} u</span>,
              },
              {
                key: "dep_order_qty",
                label: "Suggested Order",
                sortable: true,
                align: "right",
                render: (s) => (
                  <div className="text-right">
                    <div className={`font-bold tabular-nums ${s.dep_order_qty > 0 ? "text-[#2563EB] dark:text-[#60A5FA]" : "text-slate-400"}`}>
                      {s.dep_order_qty > 0 ? `${s.dep_order_qty} units` : "0"}
                    </div>
                    {realPrice && s.dep_order_qty > 0 && s.price > 0 && (
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        Est. ${(s.dep_order_qty * Number(s.forecast_payload?.unit_cost || s.price)).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: "priority_label",
                label: "Priority",
                sortable: true,
                align: "center",
                render: (s) => <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${s.priority_cls}`}>{s.priority_label}</span>,
              },
            ]}
          />
        </>
      )}

      <ProductDetailModal
        sku={selectedSku}
        job={job}
        horizon={horizon}
        darkMode={darkMode}
        onClose={() => setSelectedSku(null)}
      />

      {/* Phase 3 & 4: Supplier-Aware & Lead-Time-Aware Replenishment */}
      {scReplenish && (scReplenish.items || []).length > 0 && (
        <div className={`${CARD} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-zinc-950 dark:text-white">
                Supplier-Aware &amp; Lead-Time Replenishment Plan
              </h2>
              <p className="text-xs text-zinc-500 dark:text-slate-400">
                Inventory Position (On-Hand + Confirmed Incoming − Reserved), daily-forecast lead-time ROP, MOQ &amp; order-multiple constraints, and empirical supplier lead times.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-bold">
              {Object.entries(scReplenish.summary || {}).map(([k, v]) => (
                <span key={k} className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-[#111318] text-zinc-700 dark:text-slate-300">
                  {k}: {v}
                </span>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                  <th className="py-2.5 px-3">Product / WH</th>
                  <th className="py-2.5 px-3 text-right">Avail / Inv Pos</th>
                  <th className="py-2.5 px-3">Supplier &amp; Lead Time</th>
                  <th className="py-2.5 px-3 text-right">LT Demand / ROP</th>
                  <th className="py-2.5 px-3">Reorder / Stockout</th>
                  <th className="py-2.5 px-3 text-right">Suggested Order</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3 text-right">Options</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {scReplenish.items.map((item, idx) => (
                  <tr key={`${item.sku}-${item.warehouse}-${idx}`} className="hover:bg-zinc-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-zinc-950 dark:text-white">{item.product_name}</div>
                      <div className="text-[11px] text-zinc-500 font-mono">{item.sku} • {item.warehouse}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {item.has_stock ? (
                        <>
                          <div className="font-semibold">{item.available_stock} / {item.inventory_position}</div>
                          {item.confirmed_incoming_stock > 0 && (
                            <div className="text-[10px] text-cyan-600 dark:text-cyan-400">+{item.confirmed_incoming_stock} incoming</div>
                          )}
                        </>
                      ) : (
                        <span className="text-amber-600">Missing stock</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold">{item.supplier_name}</div>
                      <div className="text-[10px] text-zinc-500">{item.lead_time_days}d ({item.lead_time_source})</div>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      <div>{item.demand_during_lead_time} u</div>
                      <div className="text-[10px] text-zinc-500">ROP: {item.reorder_point ?? "—"} (SS: {item.safety_stock})</div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] font-mono">
                      <div>ROP: {item.expected_reorder_date || "Safe"}</div>
                      <div className="text-zinc-500">Out: {item.estimated_stockout_date || "Safe"}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="font-bold text-blue-600 dark:text-blue-400 tabular-nums">{item.recommended_order_qty} u</div>
                      <div className="text-[10px] text-zinc-500 max-w-[180px] ml-auto truncate" title={item.adjustment_reason}>
                        {item.adjustment_reason}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        item.priority === "Critical" ? "bg-red-600/15 text-red-600" :
                        item.priority === "Urgent" ? "bg-amber-600/15 text-amber-600" :
                        item.priority === "High" ? "bg-blue-600/15 text-blue-600" :
                        item.priority === "Normal" ? "bg-cyan-600/15 text-cyan-600" :
                        "bg-emerald-600/15 text-emerald-600"
                      }`}>
                        {item.priority}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {(item.supplier_options || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedSkuOptions(expandedSkuOptions === item.sku ? null : item.sku)}
                          className="px-2 py-1 rounded bg-zinc-100 dark:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                        >
                          Compare ({item.supplier_options.length})
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {expandedSkuOptions && (
            <div className="p-3.5 rounded-[8px] bg-zinc-50 dark:bg-[#111318] border border-zinc-200 dark:border-slate-700 space-y-2 text-xs">
              <div className="flex items-center justify-between font-bold">
                <span>Supplier Options for {expandedSkuOptions}</span>
                <button type="button" onClick={() => setExpandedSkuOptions(null)} className="text-zinc-500 cursor-pointer">Close</button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {(scReplenish.items.find((i) => i.sku === expandedSkuOptions)?.supplier_options || []).map((opt) => (
                  <div key={opt.supplier_product_id} className="p-2.5 rounded bg-white dark:bg-[#181B22] border border-zinc-200/70 dark:border-slate-800 space-y-1">
                    <div className="font-semibold">{opt.supplier_name} ({opt.supplier_code})</div>
                    <div className="text-[11px] text-zinc-500">
                      Cost: {opt.unit_cost !== null ? `$${opt.unit_cost}` : "—"} • Effective LT: {opt.effective_lead_time}d ({opt.lead_time_source})
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      MOQ: {opt.minimum_order_quantity} • Multiple: {opt.order_multiple} • OTD: {opt.on_time_delivery_rate !== null ? `${opt.on_time_delivery_rate}%` : "Insufficient Data"}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
