import { useMemo, useState } from "react";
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
  Trophy,
  Sparkles,
  HelpCircle,
  TrendingUp,
  Package,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  DollarSign,
} from "lucide-react";
import { RECHARTS_TOOLTIP_PROPS } from "../utils/chartTheme";
import { AnimatedNumber, AnimatedProgressBar } from "./ui/AnimatedNumber";

const POLICY_META = {
  eoq: {
    badge: "Traditional Rule",
    shortTitle: "Fixed Reorder (EOQ)",
    plainDesc:
      "Orders a fixed batch size whenever stock drops to a set level. Simple, but slow to react when demand suddenly spikes or dips.",
  },
  safety_stock: {
    badge: "Buffer Strategy",
    shortTitle: "Safety-Stock Buffer",
    plainDesc:
      "Keeps extra 'just-in-case' inventory on the shelf to prevent stockouts. Safer than EOQ, but ties up extra cash in storage.",
  },
  ml: {
    badge: "AI-Powered",
    shortTitle: "Dynamic AI Policy",
    plainDesc:
      "Uses your LightGBM demand forecast to order the right quantity right before it's needed—avoiding empty shelves without overstocking.",
  },
};

function formatMoney(value) {
  const num = Number(value || 0);
  const abs = Math.abs(num).toLocaleString(undefined, { maximumFractionDigits: 0 });
  return num < 0 ? `-$${abs}` : `$${abs}`;
}

export default function PolicyBenchmarkView({ job, darkMode }) {
  const [showGuide, setShowGuide] = useState(false);
  const policies = job?.policies || [];

  const horizonDays = job?.skus?.[0]?.forecast_payload?.forecast_dates?.length || 28;
  const leadTimeDays = job?.lead_time_days ?? 4;

  const { winner, baseline, profitGain, costSavings, stockoutsAvoided, chartData } = useMemo(() => {
    if (!policies.length) {
      return {
        winner: null,
        baseline: null,
        profitGain: 0,
        costSavings: 0,
        stockoutsAvoided: 0,
        chartData: [],
      };
    }

    const sortedByProfit = [...policies].sort((a, b) => (b.net_profit ?? 0) - (a.net_profit ?? 0));
    const best = sortedByProfit[0];
    const eoq = policies.find((p) => p.policy_key === "eoq") || sortedByProfit[sortedByProfit.length - 1];

    const pGain = (best.net_profit ?? 0) - (eoq.net_profit ?? 0);
    const cSavings = (eoq.total_cost ?? 0) - (best.total_cost ?? 0);
    const sAvoided = Math.round((eoq.stockout_units ?? 0) - (best.stockout_units ?? 0));

    const formatted = policies.map((p) => {
      const meta = POLICY_META[p.policy_key] || {};
      const holding = Number(p.holding_cost ?? 0);
      const stockout = Number(p.stockout_cost ?? 0);
      const ordering = Math.max(0, Number(p.total_cost ?? 0) - holding - stockout);
      return {
        ...p,
        short_name: meta.shortTitle || p.policy_name,
        holding_cost: Math.round(holding),
        stockout_cost: Math.round(stockout),
        ordering_cost: Math.round(ordering),
        total_cost_rounded: Math.round(Number(p.total_cost ?? 0)),
        net_profit_rounded: Math.round(Number(p.net_profit ?? 0)),
      };
    });

    return {
      winner: best,
      baseline: eoq,
      profitGain: pGain,
      costSavings: cSavings,
      stockoutsAvoided: sAvoided,
      chartData: formatted,
    };
  }, [policies]);

  if (!job || policies.length === 0) {
    return (
      <div className="bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] p-10 text-center">
        <Package className="w-8 h-8 text-zinc-400 mx-auto mb-3" />
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          No Policy Simulation Data Yet
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-md mx-auto">
          Upload your inventory data and run an analysis first. We will simulate 3 restocking strategies side-by-side so you can see which one maximizes profit and prevents stockouts.
        </p>
      </div>
    );
  }

  const winnerMeta = POLICY_META[winner?.policy_key] || {};
  const baselineMeta = POLICY_META[baseline?.policy_key] || {};

  return (
    <div className="space-y-6">
      {/* Header + "How it works" toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-zinc-950 dark:text-white">
            Restocking Policy Benchmark
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            A {horizonDays}-day simulation testing 3 different ways to restock your inventory (assuming a {leadTimeDays}-day supplier delivery time).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowGuide((prev) => !prev)}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 rounded-[6px] text-xs font-medium border border-[#E5E3DC] dark:border-[#262A34] bg-white dark:bg-[#181B22] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-[#1F242E] transition-colors"
        >
          <HelpCircle className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
          <span>How to read this page</span>
          {showGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Collapsible Plain-English Guide */}
      {showGuide && (
        <div className="bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] p-4 sm:p-5 text-xs space-y-3">
          <div className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#0F766E] dark:text-[#14B8A6]" />
            <span>What is this simulation testing?</span>
          </div>
          <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed">
            Every business has to decide <strong>when</strong> to reorder stock and <strong>how much</strong> to buy. Order too little and you run out of stock (losing sales). Order too much and cash sits idle on warehouse shelves (paying storage costs). Here we replay the next {horizonDays} days of forecasted customer demand across all your products using three competing strategies:
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div className="p-3 rounded-[6px] bg-zinc-50 dark:bg-[#12141A] border border-[#E5E3DC] dark:border-[#262A34]">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">1. Fixed Reorder (EOQ)</div>
              <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                The classic textbook formula. Buys the same fixed batch every time stock hits a set point—blind to upcoming spikes or slowdowns.
              </p>
            </div>
            <div className="p-3 rounded-[6px] bg-zinc-50 dark:bg-[#12141A] border border-[#E5E3DC] dark:border-[#262A34]">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">2. Safety-Stock Buffer</div>
              <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                Holds extra cushion inventory to guard against surprises. Fewer empty shelves, but higher warehouse storage bills.
              </p>
            </div>
            <div className="p-3 rounded-[6px] bg-teal-50/60 dark:bg-[#0F766E]/10 border border-[#0F766E]/30 dark:border-[#14B8A6]/30">
              <div className="font-semibold text-[#0F766E] dark:text-[#14B8A6]">3. Dynamic AI Policy</div>
              <p className="text-zinc-600 dark:text-zinc-300 mt-1">
                Adapts order sizes daily using LightGBM demand forecasts—keeping shelves full during busy periods and lean during quiet ones.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Line Takeaway Banner */}
      {winner && (
        <div className="rounded-[8px] border border-[#0F766E]/40 dark:border-[#14B8A6]/40 bg-gradient-to-r from-[#0F766E]/[0.06] to-transparent dark:from-[#14B8A6]/[0.08] dark:to-transparent p-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#14B8A6]">
                <Trophy className="w-3.5 h-3.5" />
                <span>Bottom-Line Verdict</span>
              </div>
              <h2 className="text-base font-bold text-zinc-950 dark:text-white">
                {winnerMeta.shortTitle || winner.policy_name} delivers the highest profit
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-300 max-w-2xl leading-relaxed">
                {winner.policy_key !== baseline?.policy_key ? (
                  <>
                    Compared to the traditional <strong>{baselineMeta.shortTitle || baseline?.policy_name}</strong>,{" "}
                    <strong>{winnerMeta.shortTitle || winner.policy_name}</strong>{" "}
                    {profitGain >= 0 ? (
                      <>
                        generates <strong className="text-[#0F766E] dark:text-[#14B8A6]">{formatMoney(profitGain)} more net profit</strong>
                      </>
                    ) : (
                      <>performs best overall</>
                    )}
                    {stockoutsAvoided > 0 && (
                      <>
                        {" "}and prevents <strong>{stockoutsAvoided.toLocaleString()} missed unit sales</strong>
                      </>
                    )}
                    {" "}over the {horizonDays}-day window.
                  </>
                ) : (
                  <>
                    Over the {horizonDays}-day simulation, <strong>{winnerMeta.shortTitle || winner.policy_name}</strong> achieved the best balance between keeping shelves stocked and minimizing storage costs.
                  </>
                )}
              </p>
            </div>

            {winner.policy_key !== baseline?.policy_key && (
              <div className="grid grid-cols-3 gap-3 shrink-0">
                <div className="bg-white dark:bg-[#181B22] rounded-[6px] border border-[#E5E3DC] dark:border-[#262A34] px-3.5 py-2.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                    <TrendingUp className="w-3 h-3 text-[#0F766E] dark:text-[#14B8A6]" />
                    <span>Extra Profit</span>
                  </div>
                  <div className="text-sm font-bold text-[#0F766E] dark:text-[#14B8A6] tabular-nums mt-0.5">
                    {profitGain >= 0 ? `+${formatMoney(profitGain)}` : formatMoney(profitGain)}
                  </div>
                </div>

                <div className="bg-white dark:bg-[#181B22] rounded-[6px] border border-[#E5E3DC] dark:border-[#262A34] px-3.5 py-2.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                    <DollarSign className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Cost Saved</span>
                  </div>
                  <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100 tabular-nums mt-0.5">
                    {costSavings >= 0 ? formatMoney(costSavings) : `-${formatMoney(Math.abs(costSavings))}`}
                  </div>
                </div>

                <div className="bg-white dark:bg-[#181B22] rounded-[6px] border border-[#E5E3DC] dark:border-[#262A34] px-3.5 py-2.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Sales Saved</span>
                  </div>
                  <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100 tabular-nums mt-0.5">
                    {stockoutsAvoided >= 0 ? `+${stockoutsAvoided.toLocaleString()}` : stockoutsAvoided.toLocaleString()} units
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3 Policy Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {policies.map((p) => {
          const isWinner = winner && p.policy_key === winner.policy_key;
          const isMl = p.policy_key === "ml";
          const meta = POLICY_META[p.policy_key] || {};
          const holdingCost = Number(p.holding_cost ?? 0);
          const stockoutCost = Number(p.stockout_cost ?? 0);

          return (
            <div
              key={p.policy_key}
              className={`rounded-[8px] p-5 border bg-white dark:bg-[#181B22] flex flex-col justify-between ${
                isWinner || isMl
                  ? "border-[#0F766E] dark:border-[#14B8A6] ring-1 ring-[#0F766E]/20 dark:ring-[#14B8A6]/20"
                  : "border-[#E5E3DC] dark:border-[#262A34]"
              }`}
            >
              <div>
                {/* Card Header */}
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      {meta.badge || "Policy"}
                    </span>
                    <h3 className="text-sm font-bold text-zinc-950 dark:text-white mt-0.5">
                      {p.policy_name}
                    </h3>
                  </div>
                  {isWinner && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#0F766E]/10 text-[#0F766E] dark:bg-[#14B8A6]/15 dark:text-[#14B8A6] shrink-0">
                      <Trophy className="w-3 h-3" />
                      Best Choice
                    </span>
                  )}
                </div>

                {/* Plain-English description */}
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed mb-4 pb-3 border-b border-[#E5E3DC] dark:border-[#262A34]">
                  {meta.plainDesc || "Simulated inventory replenishment strategy."}
                </p>

                {/* Metrics */}
                <div className="space-y-3 text-xs tabular-nums">
                  {/* Orders Fulfilled (Fill Rate) */}
                  <div>
                    <div className="flex justify-between items-baseline">
                      <span className="text-zinc-600 dark:text-zinc-300 font-medium">
                        Orders fulfilled (fill rate)
                      </span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        <AnimatedNumber value={p.fill_rate} decimals={1} suffix="%" />
                      </span>
                    </div>
                    <AnimatedProgressBar
                      value={p.fill_rate}
                      barClassName={isWinner || isMl ? "bg-[#0F766E] dark:bg-[#14B8A6]" : "bg-emerald-500"}
                      className="mt-1.5"
                    />
                    <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
                      % of customer demand met right away from shelf stock
                    </p>
                  </div>

                  {/* Missed Sales (Stockouts) */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="text-zinc-600 dark:text-zinc-300 font-medium flex items-center gap-1">
                        Missed sales (stockouts)
                        {p.stockout_units > 0 && (
                          <AlertTriangle className="w-3 h-3 text-amber-500" />
                        )}
                      </span>
                      <span className="block text-[10px] text-zinc-400 dark:text-zinc-500">
                        Units customers wanted when out of stock
                      </span>
                    </div>
                    <span
                      className={`font-semibold ${
                        p.stockout_units > 0
                          ? "text-red-600 dark:text-red-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      <AnimatedNumber value={p.stockout_units} suffix=" units" />
                    </span>
                  </div>

                  {/* Avg Shelf Inventory */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="text-zinc-600 dark:text-zinc-300 font-medium">
                        Avg stock on shelf
                      </span>
                      <span className="block text-[10px] text-zinc-400 dark:text-zinc-500">
                        Daily average units sitting in storage
                      </span>
                    </div>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      <AnimatedNumber value={p.avg_inventory} suffix=" units" />
                    </span>
                  </div>

                  {/* Total Supply Cost + Breakdown */}
                  <div className="pt-2 border-t border-dashed border-[#E5E3DC] dark:border-[#262A34]">
                    <div className="flex justify-between items-baseline">
                      <span className="text-zinc-600 dark:text-zinc-300 font-medium">
                        Total supply cost
                      </span>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        <AnimatedNumber value={p.total_cost} prefix="$" />
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
                      <span>Storage: {formatMoney(holdingCost)}</span>
                      <span>Lost-sale penalty: {formatMoney(stockoutCost)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Net Profit Footer */}
              <div className="flex justify-between items-center pt-3 mt-4 border-t border-[#E5E3DC] dark:border-[#262A34] tabular-nums">
                <div>
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    Estimated net profit
                  </span>
                  <span className="block text-[10px] text-zinc-400 dark:text-zinc-500">
                    Sales margin minus all costs
                  </span>
                </div>
                <span className="text-base font-bold text-[#0F766E] dark:text-[#14B8A6]">
                  <AnimatedNumber value={p.net_profit} prefix="$" />
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Visual Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: Cost vs Net Profit */}
        <div className="bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              Profitability: Total Cost vs. Net Profit ($)
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              Shorter red bars (lower cost) and taller green bars (higher take-home profit) are better.
            </p>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? "#262A34" : "#E5E3DC"} />
                <XAxis dataKey="short_name" tick={{ fontSize: 11, fill: "#71717A" }} />
                <YAxis
                  tick={{ fontSize: 11, fill: "#71717A" }}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  {...RECHARTS_TOOLTIP_PROPS}
                  formatter={(value) => formatMoney(value)}
                />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar
                  dataKey="total_cost_rounded"
                  name="Total Supply Cost ($)"
                  fill={darkMode ? "#EF4444" : "#DC2626"}
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="net_profit_rounded"
                  name="Net Profit ($)"
                  fill={darkMode ? "#22C55E" : "#16A34A"}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Where Your Money Goes (Cost Breakdown) */}
        <div className="bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E5E3DC] dark:border-[#262A34] p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              Where the Costs Come From ($)
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              See the trade-off: paying to store extra stock vs. losing money from empty shelves.
            </p>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? "#262A34" : "#E5E3DC"} />
                <XAxis dataKey="short_name" tick={{ fontSize: 11, fill: "#71717A" }} />
                <YAxis
                  tick={{ fontSize: 11, fill: "#71717A" }}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  {...RECHARTS_TOOLTIP_PROPS}
                  formatter={(value) => formatMoney(value)}
                />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar
                  dataKey="holding_cost"
                  stackId="cost"
                  name="Warehouse Storage Cost"
                  fill={darkMode ? "#3B82F6" : "#2563EB"}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="stockout_cost"
                  stackId="cost"
                  name="Missed-Sale (Stockout) Penalty"
                  fill={darkMode ? "#F59E0B" : "#D97706"}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="ordering_cost"
                  stackId="cost"
                  name="Reordering Fees"
                  fill={darkMode ? "#8B5CF6" : "#7C3AED"}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
