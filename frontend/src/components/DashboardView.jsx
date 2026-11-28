import { useEffect, useMemo, useState } from "react";
import {
  ArrowUp,
  Package,
  AlertTriangle,
  DollarSign,
  TrendingUp,
  TrendingDown,
  ShoppingCart,
  SlidersHorizontal,
  Info,
  ArrowRight,
  Download,
  Activity,
  BarChart3,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  ReferenceLine,
} from "recharts";
import { useThrottledCallback } from "../hooks/useThrottle";
import { useSaas } from "../context/SaasContext";
import { RECHARTS_TOOLTIP_PROPS } from "../utils/chartTheme";
import { getChartColors } from "../utils/semanticColors";
import { downloadAuthenticatedFile } from "../utils/apiClient";
import { useToast } from "./ui/ToastProvider";
import { AnimatedNumber } from "./ui/AnimatedNumber";
import DateRangePicker, { normalizeDateString } from "./ui/DateRangePicker";
import {
  getSupportedHorizons,
  hasRealStockData,
  hasRealPriceData,
  getSkuHorizonStats,
  getSkuTrendPct,
  getSkuHistAvg,
  computeSkuDepletionForHorizon,
  classifyInventoryStatus,
} from "../utils/forecastMetrics";

export default function DashboardView({ job, onNavigate, darkMode, user }) {
  const colors = useMemo(() => getChartColors(darkMode), [darkMode]);
  const supportedHorizons = useMemo(() => getSupportedHorizons(job), [job]);
  const maxAvailableHorizon = useMemo(
    () => job?.skus?.[0]?.forecast_payload?.forecast_dates?.length || 28,
    [job]
  );
  const [forecastHorizon, setForecastHorizon] = useState(28);
  const [customHorizonInput, setCustomHorizonInput] = useState("");
  const [dateRange, setDateRange] = useState({ from: "", to: "" });
  const [trendMode, setTrendMode] = useState("units"); // "units" | "revenue"
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [alertIndex, setAlertIndex] = useState(0);
  const [alertVisible, setAlertVisible] = useState(true);
  const { saasState, setOnboardingOpen } = useSaas();
  const toast = useToast();

  const handleExportPdf = async () => {
    if (!job?.id || exportingPdf) return;
    setExportingPdf(true);
    try {
      await downloadAuthenticatedFile(`/api/jobs/${job.id}/pdf/`, `inventory_forecast_report_${job.id}.pdf`);
    } catch (err) {
      toast.error(err.message || "Failed to export PDF report");
    } finally {
      setExportingPdf(false);
    }
  };

  useEffect(() => {
    if (supportedHorizons.length > 0 && forecastHorizon > maxAvailableHorizon) {
      setForecastHorizon(supportedHorizons.includes(28) ? 28 : supportedHorizons[supportedHorizons.length - 1]);
    }
  }, [supportedHorizons, forecastHorizon, maxAvailableHorizon]);

  const onScroll = useThrottledCallback(() => {
    setShowScrollTop(window.scrollY > 360);
  }, 150);

  useEffect(() => {
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [onScroll]);

  const onboarding = saasState?.onboarding || {};
  const profile = onboarding.data || {};
  const isSetupCompleted = Boolean(onboarding.completed);
  const firstName = user?.first_name?.trim() || user?.name?.trim()?.split(/\s+/)[0] || "";

  const realStock = hasRealStockData(job);
  const realPrice = hasRealPriceData(job);

  const skus = job?.skus || [];
  const kpis = job?.summary_kpis || {};

  const alertSkus = useMemo(() => {
    if (!realStock || skus.length === 0) return [];
    const rank = { out_of_stock: 0, critical: 1, low: 2 };
    return skus
      .map((s) => ({ ...s, _alertStatus: classifyInventoryStatus(s, realStock) }))
      .filter((s) => s._alertStatus.key in rank)
      .sort((a, b) => {
        const diff = rank[a._alertStatus.key] - rank[b._alertStatus.key];
        if (diff !== 0) return diff;
        return Number(a.days_left ?? 999) - Number(b.days_left ?? 999);
      });
  }, [skus, realStock]);

  useEffect(() => {
    setAlertIndex(0);
    setAlertVisible(true);
  }, [alertSkus.length, job?.id]);

  useEffect(() => {
    if (!realStock || alertSkus.length <= 1) return undefined;
    let fadeTimer;
    const interval = setInterval(() => {
      setAlertVisible(false);
      fadeTimer = setTimeout(() => {
        setAlertIndex((prev) => (prev + 1) % alertSkus.length);
        setAlertVisible(true);
      }, 450);
    }, 5000);
    return () => {
      clearInterval(interval);
      if (fadeTimer) clearTimeout(fadeTimer);
    };
  }, [realStock, alertSkus.length]);

  // Build trajectory sliced by selected forecast horizon & date range
  const trajectoryData = useMemo(() => {
    const full = job?.aggregate_trajectory || [];
    const histPts = full.filter((p) => p.actual !== null && p.actual !== undefined);
    const fcstPts = full.filter((p) => p.forecast !== null && p.forecast !== undefined).slice(0, forecastHorizon);
    const combined = [...histPts.slice(-Math.max(30, forecastHorizon)), ...fcstPts].map((pt) => {
      const lo = pt.forecast_lower;
      const hi = pt.forecast_upper;
      return {
        ...pt,
        uncertaintyBand: lo != null && hi != null ? [lo, hi] : null,
      };
    });

    if (dateRange.from || dateRange.to) {
      return combined.filter((pt) => {
        const d = normalizeDateString(pt.date);
        if (dateRange.from && (!d || d < dateRange.from)) return false;
        if (dateRange.to && (!d || d > dateRange.to)) return false;
        return true;
      });
    }
    return combined;
  }, [job, forecastHorizon, dateRange]);

  // Compute horizon-aware KPIs & depletion curve from actual backend SKU payloads
  const { computedMetrics, depletionChartData, demandTrendSummary } = useMemo(() => {
    if (!job || skus.length === 0) {
      return {
        computedMetrics: {
          totalProducts: 0,
          forecastedUnits: 0,
          expectedRevenue: 0,
          stockoutRiskCount: 0,
          criticalCount: 0,
          reorderCount: 0,
          totalCurrentStock: 0,
          totalReplenishQty: 0,
          inventoryValue: 0,
        },
        depletionChartData: [],
        demandTrendSummary: { increasing: 0, decreasing: 0, stable: 0, chart: [] },
      };
    }

    let forecastedUnits = 0;
    let expectedRevenue = 0;
    let inventoryValue = 0;
    let totalCurrentStock = 0;
    let totalReplenishQty = 0;
    let reorderCount = 0;
    let stockoutRiskCount = 0;
    let criticalCount = 0;
    let increasing = 0;
    let decreasing = 0;
    let stable = 0;

    const dailyAgg = {};
    let totalThreshold = 0;
    let anyThreshold = false;

    for (const s of skus) {
      const h = getSkuHorizonStats(s, forecastHorizon);
      const dep = computeSkuDepletionForHorizon(s, forecastHorizon, realStock);
      forecastedUnits += h.predictedTotal;
      expectedRevenue += h.expectedRevenue;

      if (h.trendPct > 3) increasing += 1;
      else if (h.trendPct < -3) decreasing += 1;
      else stable += 1;

      if (dep.hasStock) {
        totalCurrentStock += dep.currentStock;
        inventoryValue += dep.currentStock * Number(s.price || 0);
        totalReplenishQty += dep.suggestedOrderQty || 0;
        if ((dep.suggestedOrderQty || 0) > 0) reorderCount += 1;
        if (dep.daysUntilStockout !== null && dep.daysUntilStockout <= forecastHorizon) {
          stockoutRiskCount += 1;
        }
        if (dep.currentStock <= 0 || (dep.daysUntilStockout !== null && dep.daysUntilStockout <= 7)) {
          criticalCount += 1;
        }
        if (dep.hasThreshold) {
          anyThreshold = true;
          totalThreshold += dep.threshold;
        }
        for (const pt of dep.depletionSeries) {
          if (!dailyAgg[pt.date]) {
            dailyAgg[pt.date] = { date: pt.date, projected_stock: 0, cumulative_demand: 0 };
          }
          dailyAgg[pt.date].projected_stock += pt.projected_stock;
          dailyAgg[pt.date].cumulative_demand += pt.cumulative_demand;
        }
      }
    }

    const depletionData = Object.values(dailyAgg).map((d) => ({
      date: d.date,
      projected_stock: Number(d.projected_stock.toFixed(1)),
      cumulative_demand: Number(d.cumulative_demand.toFixed(1)),
      current_stock: Number(totalCurrentStock.toFixed(1)),
      threshold: anyThreshold ? totalThreshold : null,
    }));

    return {
      computedMetrics: {
        totalProducts: skus.length,
        forecastedUnits: Number(forecastedUnits.toFixed(1)),
        expectedRevenue: Number(expectedRevenue.toFixed(2)),
        stockoutRiskCount,
        criticalCount,
        reorderCount,
        totalCurrentStock: Number(totalCurrentStock.toFixed(1)),
        totalReplenishQty,
        inventoryValue: Number(inventoryValue.toFixed(2)),
      },
      depletionChartData: depletionData,
      demandTrendSummary: {
        increasing,
        decreasing,
        stable,
        chart: [
          { trend: "Increasing", count: increasing, fill: colors.healthy },
          { trend: "Stable", count: stable, fill: colors.neutral },
          { trend: "Decreasing", count: decreasing, fill: colors.critical },
        ],
      },
    };
  }, [job, skus, forecastHorizon, realStock, colors]);

  const { topSelling, lowestPerforming, demandMovers } = useMemo(() => {
    const withStats = skus.map((s) => ({
      ...s,
      ...getSkuHorizonStats(s, forecastHorizon),
      trendPct: getSkuTrendPct(s),
    }));
    const sortedByDemand = [...withStats].sort((a, b) => b.predictedTotal - a.predictedTotal);
    const sortedByTrend = [...withStats].sort((a, b) => b.trendPct - a.trendPct);
    return {
      topSelling: sortedByDemand.slice(0, 5),
      lowestPerforming: [...sortedByDemand].reverse().slice(0, 5),
      demandMovers: {
        growing: sortedByTrend.filter((x) => x.trendPct > 0).slice(0, 4),
        declining: [...sortedByTrend].reverse().filter((x) => x.trendPct < 0).slice(0, 4),
      },
    };
  }, [skus, forecastHorizon]);

  if (!job) {
    return (
      <div className="space-y-4">
        {!isSetupCompleted && (
          <div className="rounded-[8px] bg-[#0F766E]/8 dark:bg-[#14B8A6]/10 border border-[#0F766E]/25 dark:border-[#14B8A6]/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <SlidersHorizontal className="w-4 h-4 text-[#0F766E] dark:text-[#14B8A6] shrink-0" />
              <span>
                <strong>Complete your workspace setup</strong> to personalize lead times, company defaults, and dashboard insights.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="px-3 py-1.5 rounded-[6px] bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-zinc-950 text-xs font-semibold hover:opacity-90 transition cursor-pointer"
            >
              Start setup
            </button>
          </div>
        )}
        <div className="bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#14B8A6] mx-auto flex items-center justify-center">
            <Package className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-zinc-950 dark:text-white">
            {isSetupCompleted && firstName
              ? `Welcome, ${firstName} — Ready to Forecast`
              : "No Sales Dataset Loaded Yet"}
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            {isSetupCompleted
              ? `Upload your ${profile.company_name || "company"}'s sales CSV in Data Management to generate demand forecasts, inventory risk alerts, and reorder recommendations.`
              : "Upload your historical sales CSV to generate demand forecasts, inventory alerts, and reorder recommendations."}
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              onClick={() => onNavigate("upload")}
              className="px-4 py-2 rounded-[8px] bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              Upload Sales CSV
            </button>
            {isSetupCompleted && (
              <button
                type="button"
                onClick={() => setOnboardingOpen(true)}
                className="px-4 py-2 rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Edit Setup
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const activeAlertSku = alertSkus.length > 0 ? alertSkus[alertIndex % alertSkus.length] : null;
  const isCriticalAlert =
    activeAlertSku?._alertStatus?.key === "out_of_stock" || activeAlertSku?._alertStatus?.key === "critical";
  const CARD = "bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E2E8F0] dark:border-[#262A34]";
  const gridStroke = colors.grid;

  return (
    <div className="space-y-6">
      {showScrollTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Scroll to top"
          className="fixed bottom-5 right-5 z-40 p-2.5 rounded-full bg-[#1E293B] dark:bg-white text-white dark:text-[#1E293B] shadow-md hover:bg-[#2563EB] hover:text-white transition cursor-pointer"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      )}

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1E293B] dark:text-white">
            Business Overview — {isSetupCompleted && profile.company_name ? profile.company_name : job.company_name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Dataset: <span className="font-semibold text-[#1E293B] dark:text-slate-200">{job.filename}</span> •{" "}
            {job.dataset_meta?.date_start} to {job.dataset_meta?.date_end} • {skus.length} products
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Forecast Period Selector (Presets + Custom Days) */}
          <div className="flex items-center gap-1 bg-white dark:bg-[#181B22] p-1 rounded-[6px] border border-[#E2E8F0] dark:border-[#262A34]">
            {supportedHorizons.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setForecastHorizon(h);
                  setCustomHorizonInput("");
                }}
                className={`px-2.5 py-1 rounded-[4px] text-[11px] font-semibold transition cursor-pointer ${
                  forecastHorizon === h
                    ? "bg-[#2563EB] dark:bg-[#3B82F6] text-white"
                    : "text-slate-500 hover:text-[#1E293B] dark:hover:text-white"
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
                  setForecastHorizon(Math.min(maxAvailableHorizon, parsed));
                }
              }}
              placeholder={`Custom (1-${maxAvailableHorizon})`}
              aria-label="Custom forecast horizon days"
              className="w-24 px-2 py-1 text-[11px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] rounded-[4px] text-[#1E293B] dark:text-white focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="px-2 py-1 rounded-[6px] bg-white dark:bg-[#181B22] border border-[#E2E8F0] dark:border-[#262A34]">
            <DateRangePicker value={dateRange} onChange={setDateRange} label="Date Filter" />
          </div>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-white dark:bg-[#181B22] border border-[#E2E8F0] dark:border-[#262A34] hover:border-[#2563EB] dark:hover:border-[#3B82F6] text-xs font-semibold text-[#1E293B] dark:text-white transition cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingPdf ? "Exporting..." : "Export PDF"}
          </button>
        </div>
      </div>

      {/* Dynamic Critical & Low-Stock Alert Banner (rotates every 5s) */}
      {realStock && activeAlertSku && (
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-2.5 rounded-[6px] border text-xs transition-all duration-500 ease-in-out ${
            alertVisible ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-1"
          } ${
            isCriticalAlert
              ? "bg-red-600/8 border-red-600/25"
              : "bg-amber-600/8 border-amber-600/25"
          }`}
        >
          <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 min-w-0">
            {isCriticalAlert ? (
              <Info className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <span>
              <span
                className={`font-semibold ${
                  isCriticalAlert ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"
                }`}
              >
                {activeAlertSku._alertStatus.key === "out_of_stock"
                  ? "Out of stock:"
                  : isCriticalAlert
                  ? "Critical risk:"
                  : "Low stock:"}
              </span>{" "}
              <strong
                className={
                  isCriticalAlert ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"
                }
              >
                {activeAlertSku.product_name}
              </strong>{" "}
              ({activeAlertSku.sku}) has{" "}
              <strong className="tabular-nums">{activeAlertSku.current_stock}</strong> units on hand
              {Number(activeAlertSku.current_stock) <= 0 ? (
                <> and requires immediate restocking.</>
              ) : (
                <>
                  {" "}
                  and is projected to stock out in{" "}
                  <strong
                    className={`tabular-nums ${
                      isCriticalAlert ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {activeAlertSku.days_left} days
                  </strong>{" "}
                  ({activeAlertSku.run_out_date}).
                </>
              )}
            </span>
          </div>
          <button
            onClick={() => onNavigate("replenishment")}
            className={`font-semibold hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer ${
              isCriticalAlert ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"
            }`}
          >
            Review Replenishment <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Missing Stock / Price Notice when applicable */}
      {(!realStock || !realPrice) && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-[6px] bg-amber-500/8 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {!realStock && !realPrice
              ? "Your uploaded dataset did not include current stock or unit price columns. Inventory value and stockout risk metrics require actual stock and pricing data."
              : !realStock
              ? "Current stock quantities were not included in the uploaded CSV. Stockout risk and inventory value require actual stock data."
              : "Unit selling prices were not included in the uploaded CSV. Revenue and inventory valuation are unavailable."}
          </span>
        </div>
      )}

      {/* 6 Core Business KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* 1. Total Products (Neutral) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Products</div>
            <div className="text-2xl font-bold tabular-nums text-[#1E293B] dark:text-white mt-1">
              <AnimatedNumber value={computedMetrics.totalProducts} suffix=" SKUs" />
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              <button onClick={() => onNavigate("products")} className="underline hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer">
                View product forecasts →
              </button>
            </div>
          </div>
          <Package className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
        </div>

        {/* 2. Forecasted Demand (Forecast Purple + Revenue Teal) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Forecasted Demand ({forecastHorizon}D)
            </div>
            <div className="text-2xl font-bold tabular-nums text-[#8B5CF6] dark:text-[#A78BFA] mt-1">
              <AnimatedNumber value={computedMetrics.forecastedUnits} suffix=" units" />
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {realPrice ? (
                <>Expected revenue: <strong className="text-[#0D9488] dark:text-[#2DD4BF]">${computedMetrics.expectedRevenue.toLocaleString()}</strong></>
              ) : (
                "Predicted total demand over horizon"
              )}
            </div>
          </div>
          <TrendingUp className="w-4 h-4 text-[#8B5CF6] dark:text-[#A78BFA] shrink-0 mt-0.5" />
        </div>

        {/* 3. Products Requiring Replenishment (Warning Amber) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Products Requiring Replenishment</div>
            {realStock ? (
              <>
                <div className="text-2xl font-bold tabular-nums text-[#1E293B] dark:text-white mt-1">
                  <AnimatedNumber value={computedMetrics.reorderCount} suffix=" products" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Planning window: {forecastHorizon}d •{" "}
                  <button onClick={() => onNavigate("replenishment")} className="text-[#2563EB] dark:text-[#60A5FA] font-semibold hover:underline cursor-pointer">
                    View orders →
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="text-lg font-semibold text-slate-400 dark:text-slate-500 mt-1">Unavailable</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  <button onClick={() => onNavigate("replenishment")} className="underline hover:text-[#2563EB] cursor-pointer">
                    Enter current stock →
                  </button>
                </div>
              </>
            )}
          </div>
          <ShoppingCart className="w-4 h-4 text-[#D97706] dark:text-[#F59E0B] shrink-0 mt-0.5" />
        </div>

        {/* 4. Products at Stockout Risk (Danger Red) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Products at Stockout Risk</div>
            {realStock ? (
              <>
                <div className="text-2xl font-bold tabular-nums text-[#DC2626] dark:text-[#EF4444] mt-1">
                  <AnimatedNumber value={computedMetrics.stockoutRiskCount} suffix=" SKUs" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  <span className="text-[#DC2626] dark:text-[#EF4444] font-semibold">{computedMetrics.criticalCount} critical (&le;7d)</span> •{" "}
                  <button onClick={() => onNavigate("replenishment")} className="underline hover:text-[#2563EB] cursor-pointer">
                    Inspect risk
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="text-lg font-semibold text-slate-400 dark:text-slate-500 mt-1">Unavailable</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Requires current stock data</div>
              </>
            )}
          </div>
          <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-[#EF4444] shrink-0 mt-0.5" />
        </div>

        {/* 5. Total Current Stock (Information Cyan) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Current Stock</div>
            {realStock ? (
              <>
                <div className="text-2xl font-bold tabular-nums text-[#1E293B] dark:text-white mt-1">
                  <AnimatedNumber value={computedMetrics.totalCurrentStock} suffix=" units" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {realPrice ? `Est. value: $${computedMetrics.inventoryValue.toLocaleString()}` : "Across all uploaded SKUs"}
                </div>
              </>
            ) : (
              <>
                <div className="text-lg font-semibold text-slate-400 dark:text-slate-500 mt-1">Unavailable</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">No current stock column in CSV</div>
              </>
            )}
          </div>
          <Activity className="w-4 h-4 text-[#0891B2] dark:text-[#22D3EE] shrink-0 mt-0.5" />
        </div>

        {/* 6. Estimated Replenishment Quantity (Warning Amber) */}
        <div className={`${CARD} p-5 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Estimated Replenishment Qty ({forecastHorizon}D)
            </div>
            {realStock ? (
              <>
                <div className="text-2xl font-bold tabular-nums text-[#1E293B] dark:text-white mt-1">
                  <AnimatedNumber value={computedMetrics.totalReplenishQty} suffix=" units" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  To cover {forecastHorizon}-day demand{job?.dataset_meta?.has_safety_stock ? " + safety stock" : " (no safety buffer)"}
                </div>
              </>
            ) : (
              <>
                <div className="text-lg font-semibold text-slate-400 dark:text-slate-500 mt-1">Unavailable</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Requires current stock data</div>
              </>
            )}
          </div>
          <DollarSign className="w-4 h-4 text-[#D97706] dark:text-[#F59E0B] shrink-0 mt-0.5" />
        </div>
      </div>

      {/* Main Chart: Historical Sales vs Forecasted Sales + Uncertainty + Daily/Revenue Toggle */}
      <div className={`${CARD} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              {trendMode === "units" ? "Historical Sales vs. Forecasted Sales (Units)" : "Revenue Trend — Historical vs. Projected ($)"}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Solid blue line: actual historical sales • Dashed purple line: {forecastHorizon}-day forecast with prediction interval
            </p>
          </div>
          <div className="flex items-center gap-1 bg-[#F8FAFC] dark:bg-[#111318] p-1 rounded-[6px] border border-[#E2E8F0] dark:border-[#262A34]">
            <button
              type="button"
              onClick={() => setTrendMode("units")}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-semibold transition cursor-pointer ${
                trendMode === "units"
                  ? "bg-[#2563EB] dark:bg-[#3B82F6] text-white"
                  : "text-slate-500 hover:text-[#1E293B] dark:hover:text-white"
              }`}
            >
              Daily Units
            </button>
            <button
              type="button"
              disabled={!realPrice}
              onClick={() => setTrendMode("revenue")}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-semibold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                trendMode === "revenue"
                  ? "bg-[#2563EB] dark:bg-[#3B82F6] text-white"
                  : "text-slate-500 hover:text-[#1E293B] dark:hover:text-white"
              }`}
            >
              Revenue Trend
            </button>
          </div>
        </div>

        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            {trendMode === "units" ? (
              <ComposedChart data={trajectoryData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: colors.axisTick }} minTickGap={24} />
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
                  name="Actual Sales (Observed)"
                  stroke={colors.actualSales}
                  fill={colors.actualSalesFill}
                  fillOpacity={0.12}
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="forecast"
                  name={`Forecasted Sales (${forecastHorizon}D)`}
                  stroke={colors.forecast}
                  strokeWidth={2.25}
                  strokeDasharray="5 4"
                  dot={false}
                />
              </ComposedChart>
            ) : (
              <AreaChart data={trajectoryData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: colors.axisTick }} minTickGap={24} />
                <YAxis tick={{ fontSize: 11, fill: colors.axisTick }} />
                <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <ReferenceLine y={0} stroke={colors.zeroRef} strokeDasharray="2 2" />
                <Area
                  type="monotone"
                  dataKey="revenue_actual"
                  name="Actual Revenue ($)"
                  stroke={colors.revenue}
                  fill={colors.revenue}
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="revenue_forecast"
                  name={`Projected Revenue (${forecastHorizon}D)`}
                  stroke={colors.revenueProjected}
                  fill={colors.revenueProjected}
                  fillOpacity={0.16}
                  strokeWidth={2.25}
                  strokeDasharray="5 4"
                />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>

      {/* B. Product Demand Trends & C. Inventory Depletion */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`lg:col-span-5 ${CARD} p-5`}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">Product Demand Trends</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Increasing (&gt;+3%), Stable (-3% to +3%), and Decreasing (&lt;-3%) demand
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 mb-3 text-center">
            <div className="p-2.5 rounded-[6px] bg-emerald-500/10 border border-emerald-500/20">
              <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{demandTrendSummary.increasing}</div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400">Increasing</div>
            </div>
            <div className="p-2.5 rounded-[6px] bg-zinc-500/10 border border-zinc-500/20">
              <div className="text-lg font-bold tabular-nums text-zinc-700 dark:text-zinc-300">{demandTrendSummary.stable}</div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400">Stable</div>
            </div>
            <div className="p-2.5 rounded-[6px] bg-red-500/10 border border-red-500/20">
              <div className="text-lg font-bold tabular-nums text-red-600 dark:text-red-400">{demandTrendSummary.decreasing}</div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400">Decreasing</div>
            </div>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={demandTrendSummary.chart}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="trend" tick={{ fontSize: 11, fill: "#71717A" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#71717A" }} />
                <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                <Bar dataKey="count" name="Products" radius={[4, 4, 0, 0]}>
                  {demandTrendSummary.chart.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className={`lg:col-span-7 ${CARD} p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Inventory Depletion ({forecastHorizon}D Horizon)
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Projected remaining stock vs cumulative demand (assumes no new deliveries or stock adjustments)
              </p>
            </div>
          </div>
          {realStock && depletionChartData.length > 0 ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={depletionChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: colors.axisTick }} minTickGap={20} />
                  <YAxis tick={{ fontSize: 11, fill: colors.axisTick }} />
                  <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <ReferenceLine y={0} stroke={colors.zeroRef} strokeDasharray="2 2" />
                  <Area
                    type="monotone"
                    dataKey="projected_stock"
                    name="Projected Remaining Stock"
                    stroke={colors.projectedDepletion}
                    fill={colors.projectedDepletion}
                    fillOpacity={0.16}
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulative_demand"
                    name="Cumulative Forecasted Demand"
                    stroke={colors.actualSales}
                    strokeWidth={2}
                    dot={false}
                  />
                  {depletionChartData.some((d) => d.threshold !== null) && (
                    <Line
                      type="monotone"
                      dataKey="threshold"
                      name="Minimum / Safety Threshold"
                      stroke={colors.threshold}
                      strokeDasharray="4 4"
                      strokeWidth={1.75}
                      dot={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-60 flex flex-col items-center justify-center text-center p-4 bg-[#F8FAFC] dark:bg-[#111318] rounded-[6px] text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <AlertTriangle className="w-5 h-5 text-[#D97706] dark:text-[#F59E0B]" />
              <p>Current stock quantities are required to project inventory depletion.</p>
              <button
                type="button"
                onClick={() => onNavigate("replenishment")}
                className="px-3 py-1.5 rounded-[6px] bg-[#2563EB] dark:bg-[#3B82F6] text-white text-xs font-semibold cursor-pointer"
              >
                Enter Current Stock
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Category Performance & Daily Sales Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`lg:col-span-7 ${CARD} p-5`}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">Product Category Performance</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Predicted demand &amp; revenue by category</p>
            </div>
            <BarChart3 className="w-4 h-4 text-[#0891B2] dark:text-[#22D3EE]" />
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={job.category_breakdown || []}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: colors.axisTick }} />
                <YAxis tick={{ fontSize: 11, fill: colors.axisTick }} />
                <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <Bar dataKey="demand_units" name="Predicted Units (28D)" fill={colors.forecast} radius={[4, 4, 0, 0]} />
                {realPrice && <Bar dataKey="revenue" name="Est. Revenue ($)" fill={colors.revenue} radius={[4, 4, 0, 0]} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className={`lg:col-span-5 ${CARD} p-5 flex flex-col justify-between`}>
          <div>
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white mb-1">Category Share</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Unit demand distribution</p>
            <div className="h-40">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={job.category_breakdown || []}
                    dataKey="demand_units"
                    nameKey="category"
                    innerRadius={40}
                    outerRadius={64}
                    paddingAngle={3}
                  >
                    {(job.category_breakdown || []).map((_, idx) => (
                      <Cell key={idx} fill={colors.categorical[idx % colors.categorical.length]} />
                    ))}
                  </Pie>
                  <Tooltip {...RECHARTS_TOOLTIP_PROPS} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1.5 mt-2">
              {(job.category_breakdown || []).map((c, idx) => (
                <div key={c.category} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.categorical[idx % colors.categorical.length] }} />
                    <span className="font-medium">{c.category}</span>
                  </div>
                  <span className="font-semibold tabular-nums">{c.demand_units} units ({c.sku_count} SKUs)</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Top-Selling, Lowest-Performing, and Demand Growth & Decline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Top-Selling Products */}
        <div className={`${CARD} p-5`}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">Top-Selling Products</h3>
            <button onClick={() => onNavigate("sales-forecast")} className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer">
              Forecasts →
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {topSelling.map((s) => (
              <div key={s.sku} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#1E293B] dark:text-white truncate">{s.product_name}</div>
                  <div className="text-slate-500 dark:text-slate-400 truncate">
                    {s.sku} • {s.category}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-[5px] bg-violet-600/12 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400 font-semibold shrink-0 tabular-nums">
                  {s.predictedTotal} units
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Lowest-Performing Products */}
        <div className={`${CARD} p-5`}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">Lowest-Performing Products</h3>
            <button onClick={() => onNavigate("products")} className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer">
              All products →
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {lowestPerforming.map((s) => (
              <div key={s.sku} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#1E293B] dark:text-white truncate">{s.product_name}</div>
                  <div className="text-slate-500 dark:text-slate-400 truncate">
                    {s.sku} • {s.category}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-[5px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold shrink-0 tabular-nums">
                  {s.predictedTotal} units
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Demand Growth & Decline */}
        <div className={`${CARD} p-5`}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">Demand Growth &amp; Decline</h3>
            <button onClick={() => onNavigate("analytics")} className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer">
              Analytics →
            </button>
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <div className="text-[11px] font-semibold uppercase text-green-600 dark:text-green-400 mb-1">Fastest Growing</div>
              {demandMovers.growing.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400 py-1">No growing SKUs detected in current window.</div>
              ) : (
                demandMovers.growing.map((s) => (
                  <div key={s.sku} className="py-1 flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[#1E293B] dark:text-slate-100">{s.product_name}</span>
                    <span className="font-bold text-green-600 dark:text-green-400 shrink-0 tabular-nums">+{s.trendPct}%</span>
                  </div>
                ))
              )}
            </div>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
              <div className="text-[11px] font-semibold uppercase text-red-600 dark:text-red-400 mb-1">Fastest Declining</div>
              {demandMovers.declining.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400 py-1">No declining SKUs detected in current window.</div>
              ) : (
                demandMovers.declining.map((s) => (
                  <div key={s.sku} className="py-1 flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[#1E293B] dark:text-slate-100">{s.product_name}</span>
                    <span className="font-bold text-red-600 dark:text-red-400 shrink-0 tabular-nums">{s.trendPct}%</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Executive Summary */}
      {job.gemini_executive_summary && (
        <div className={`${CARD} border-l-4 border-l-[#8B5CF6] dark:border-l-[#A78BFA] p-5`}>
          <div className="text-xs font-semibold text-[#8B5CF6] dark:text-[#A78BFA] mb-2">
            Executive Forecast Summary
          </div>
          <div className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
            {job.gemini_executive_summary}
          </div>
        </div>
      )}
    </div>
  );
}
