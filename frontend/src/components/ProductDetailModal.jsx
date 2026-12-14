import { useMemo } from "react";
import { X, TrendingUp, TrendingDown, Package, AlertTriangle, ShieldCheck, ShoppingCart } from "lucide-react";
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from "recharts";
import { RECHARTS_TOOLTIP_PROPS } from "../utils/chartTheme";
import { getChartColors } from "../utils/semanticColors";
import {
  getSkuHorizonStats,
  classifyInventoryStatus,
  hasRealStockData,
  hasRealPriceData,
  computeSkuDepletionForHorizon,
} from "../utils/forecastMetrics";

export default function ProductDetailModal({ sku, job, horizon = 28, darkMode, onClose }) {
  if (!sku) return null;

  const realStock = hasRealStockData(job);
  const realPrice = hasRealPriceData(job);
  const stats = useMemo(() => getSkuHorizonStats(sku, horizon), [sku, horizon]);
  const depletion = useMemo(() => computeSkuDepletionForHorizon(sku, horizon, realStock), [sku, horizon, realStock]);
  const invStatus = useMemo(() => classifyInventoryStatus(sku, depletion.hasStock), [sku, depletion.hasStock]);
  const skuBacktest = sku?.forecast_payload?.backtest_metrics;
  const backtest = job?.dataset_meta?.backtest;
  const colors = useMemo(() => getChartColors(darkMode), [darkMode]);
  const gridStroke = colors.grid;

  const dailyChartData = useMemo(() => {
    const payload = sku.forecast_payload || {};
    const hDates = payload.history_dates || [];
    const hSales = payload.history_sales || [];
    const histPts = hDates.slice(-60).map((d, idx) => {
      const realIdx = Math.max(0, hDates.length - 60) + idx;
      return {
        date: d,
        actual: hSales[realIdx] ?? 0,
        forecast: null,
        uncertaintyBand: null,
      };
    });
    const fcstPts = stats.fDates.map((d, idx) => ({
      date: d,
      actual: null,
      forecast: stats.fSales[idx] ?? 0,
      uncertaintyBand:
        stats.fLower[idx] != null && stats.fUpper[idx] != null
          ? [stats.fLower[idx], stats.fUpper[idx]]
          : null,
    }));
    return [...histPts, ...fcstPts];
  }, [sku, stats]);

  const monthlyTrendData = useMemo(() => {
    const payload = sku.forecast_payload || {};
    const hDates = payload.history_dates || [];
    const hSales = payload.history_sales || [];
    const monthMap = {};
    hDates.forEach((d, idx) => {
      const m = String(d).slice(0, 7);
      if (!monthMap[m]) monthMap[m] = { month: m, units: 0, days: 0 };
      monthMap[m].units += Number(hSales[idx] || 0);
      monthMap[m].days += 1;
    });
    return Object.values(monthMap).map((m) => ({
      month: m.month,
      units: Number(m.units.toFixed(1)),
      avgDaily: Number((m.units / Math.max(1, m.days)).toFixed(2)),
    }));
  }, [sku]);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white dark:bg-[#181B22] border border-[#E5E3DC] dark:border-[#262A34] rounded-[12px] max-w-5xl w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E3DC] dark:border-[#262A34] pb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-zinc-950 dark:text-white truncate">
                {sku.product_name}
              </h2>
              <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[11px] font-mono text-zinc-700 dark:text-zinc-300">
                {sku.sku}
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${invStatus.cls}`}>
                {invStatus.label}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Category: <strong>{sku.category}</strong> • {sku.forecast_payload?.warehouse_id ? <>Warehouse: <strong>{sku.forecast_payload.warehouse_id}</strong></> : <>Store: <strong>{sku.store_id || "MAIN_STORE"}</strong></>} •{" "}
              {realPrice ? `Price: $${Number(sku.price || 0).toFixed(2)}` : "Price: Unavailable"} • Forecast Method: {sku.method}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="p-1.5 rounded-[6px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Key Product Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-[8px] bg-[#F7F6F2] dark:bg-[#111318] border border-[#E5E3DC] dark:border-[#262A34]">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Historical Daily Avg</div>
            <div className="text-lg font-bold tabular-nums text-zinc-950 dark:text-white mt-0.5">
              {stats.histAvg} <span className="text-xs font-normal text-zinc-500">units/d</span>
            </div>
          </div>
          <div className="p-3.5 rounded-[8px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34]">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Predicted ({horizon}D)</div>
            <div className="text-lg font-bold tabular-nums text-[#8B5CF6] dark:text-[#A78BFA] mt-0.5">
              {stats.predictedTotal} <span className="text-xs font-normal text-slate-500">({stats.forecastAvg}/d)</span>
            </div>
          </div>
          <div className="p-3.5 rounded-[8px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34]">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Demand Trend</div>
            <div className={`text-lg font-bold tabular-nums mt-0.5 flex items-center gap-1 ${stats.trendPct > 0 ? "text-green-600 dark:text-green-400" : stats.trendPct < 0 ? "text-red-600 dark:text-red-400" : "text-slate-500"}`}>
              {stats.trendPct >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {stats.trendPct >= 0 ? `+${stats.trendPct}%` : `${stats.trendPct}%`}
            </div>
          </div>
          <div className="p-3.5 rounded-[8px] bg-[#F7F6F2] dark:bg-[#111318] border border-[#E5E3DC] dark:border-[#262A34]">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Current Stock</div>
            <div className="text-lg font-bold tabular-nums text-zinc-950 dark:text-white mt-0.5">
              {depletion.hasStock ? `${depletion.currentStock} units` : <span className="text-sm text-zinc-400">Unavailable</span>}
            </div>
          </div>
        </div>

        {/* Historical & Future Demand Forecast Chart */}
        <div className="p-4 rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
                Historical Sales &amp; {horizon}-Day Demand Forecast
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Observed sales (solid) vs predicted demand (dashed) with prediction intervals
              </p>
            </div>
            {(skuBacktest || backtest?.evaluated) && (
              <span className="px-2.5 py-1 rounded bg-violet-600/10 text-violet-700 dark:text-violet-400 text-[11px] font-semibold">
                {skuBacktest
                  ? `Product Backtest (${skuBacktest.eval_days}d) — MAE: ${skuBacktest.lgb_mae} (Naive: ${skuBacktest.naive_mae}) • RMSE: ${skuBacktest.lgb_rmse}`
                  : `Backtest MAE: ${backtest.lgb_mae ?? backtest.naive_mae} • RMSE: ${backtest.lgb_rmse ?? backtest.naive_rmse}`}
              </span>
            )}
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: colors.axisTick }} minTickGap={20} />
                <YAxis tick={{ fontSize: 11, fill: colors.axisTick }} />
                <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <ReferenceLine y={0} stroke={colors.zeroRef} strokeDasharray="2 2" />
                <Area
                  type="monotone"
                  dataKey="uncertaintyBand"
                  name="Prediction Interval"
                  stroke="none"
                  fill={colors.uncertaintyBand}
                  fillOpacity={darkMode ? 0.18 : 0.14}
                />
                <Area
                  type="monotone"
                  dataKey="actual"
                  name="Historical Sales"
                  stroke={colors.actualSales}
                  fill={colors.actualSalesFill}
                  fillOpacity={0.12}
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="forecast"
                  name={`Forecast (${horizon}D)`}
                  stroke={colors.forecast}
                  strokeWidth={2.25}
                  strokeDasharray="5 4"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Projected Inventory Depletion + Replenishment Parameters */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 p-4 rounded-[8px] border border-[#E2E8F0] dark:border-[#262A34]">
            <h3 className="text-sm font-semibold text-[#1E293B] dark:text-white">
              Projected Inventory Depletion ({horizon}D)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
              Assumes no new inventory deliveries or stock adjustments during the forecast period.
            </p>
            {depletion.hasStock && depletion.depletionSeries.length > 0 ? (
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={depletion.depletionSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: colors.axisTick }} minTickGap={18} />
                    <YAxis tick={{ fontSize: 10, fill: colors.axisTick }} />
                    <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                    <Legend wrapperStyle={{ fontSize: "10px" }} />
                    <ReferenceLine y={0} stroke={colors.zeroRef} strokeDasharray="2 2" />
                    <Area
                      type="monotone"
                      dataKey="projected_stock"
                      name="Projected Stock"
                      stroke={colors.projectedDepletion}
                      fill={colors.projectedDepletion}
                      fillOpacity={0.16}
                      strokeWidth={2}
                      strokeDasharray="4 3"
                    />
                    {depletion.hasThreshold && (
                      <Line
                        type="monotone"
                        dataKey="threshold"
                        name="Safety / Min Threshold"
                        stroke={colors.threshold}
                        strokeDasharray="4 4"
                        dot={false}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-zinc-500">
                Current stock is required to project daily inventory depletion.
              </div>
            )}
          </div>

          <div className="lg:col-span-6 p-4 rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] space-y-3">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Inventory &amp; Replenishment Calculation</h3>
            {depletion.hasStock ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded bg-[#F7F6F2] dark:bg-[#111318]">
                    <div className="text-zinc-500 flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" /> Safety / Min Stock</div>
                    <div className="font-bold text-sm mt-0.5 tabular-nums">
                      {depletion.hasThreshold ? `${depletion.safetyStock || depletion.threshold} units` : "Not provided (0)"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded bg-[#F7F6F2] dark:bg-[#111318]">
                    <div className="text-zinc-500 flex items-center gap-1"><Package className="w-3.5 h-3.5" /> Projected Remaining</div>
                    <div className="font-bold text-sm mt-0.5 tabular-nums">{depletion.projectedRemainingStock} units</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#F7F6F2] dark:bg-[#111318]">
                    <div className="text-zinc-500 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Est. Stockout Date</div>
                    <div className="font-bold text-sm mt-0.5 tabular-nums">
                      {depletion.daysUntilStockout >= 999 ? `Safe (>${horizon}d)` : `${depletion.daysUntilStockout}d (${depletion.stockoutDate})`}
                    </div>
                  </div>
                  <div className="p-2.5 rounded bg-[#F8FAFC] dark:bg-[#111318]">
                    <div className="text-slate-500 flex items-center gap-1"><ShoppingCart className="w-3.5 h-3.5" /> Suggested Order</div>
                    <div className={`font-bold text-sm mt-0.5 tabular-nums ${depletion.suggestedOrderQty > 0 ? "text-[#2563EB] dark:text-[#60A5FA]" : "text-green-600 dark:text-green-400"}`}>
                      {depletion.suggestedOrderQty > 0 ? `${depletion.suggestedOrderQty} units` : "No order needed"}
                    </div>
                  </div>
                </div>
                <div className="p-2.5 rounded bg-blue-600/6 border border-blue-600/20 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  <strong>Calculation:</strong> Target Inventory = {depletion.forecastedDemand} ({horizon}d demand) + {depletion.safetyStock} (safety stock) ={" "}
                  <strong>{Number((depletion.forecastedDemand + depletion.safetyStock).toFixed(1))}</strong>. Suggested Order = max(0, Target − {depletion.currentStock} current stock) ={" "}
                  <strong>{depletion.suggestedOrderQty} units</strong>.
                  {!depletion.hasThreshold && " Calculated without a safety buffer because no safety-stock threshold was provided."}
                  {depletion.criticalStockDate && ` Reaches threshold on ${depletion.criticalStockDate}.`}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded bg-amber-500/8 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                <div className="font-semibold">Actual Current Stock Unavailable</div>
                <p>
                  This dataset did not include an on-hand stock column. Enter current stock on the Replenishment page or upload a dataset with current stock to calculate depletion, stockout dates, and suggested order quantities.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
