/**
 * Centralized semantic color tokens for charts, KPIs, badges, and tables.
 * Every color communicates a specific domain meaning across light and dark modes.
 */

export const SEMANTIC_HEX = {
  primary: "#2563EB",       // Actual sales, primary actions
  primaryDark: "#3B82F6",
  forecast: "#8B5CF6",      // Predicted demand and forecasts
  forecastDark: "#A78BFA",
  success: "#16A34A",       // Healthy inventory, positive growth
  successDark: "#22C55E",
  danger: "#DC2626",        // Critical stock, negative growth, stockout risk
  dangerDark: "#EF4444",
  outOfStock: "#991B1B",    // Out of stock (Dark Red)
  outOfStockDark: "#DC2626",
  warning: "#D97706",       // Low stock, attention, reorder warnings
  warningDark: "#F59E0B",
  info: "#0891B2",          // Inventory information & informational metrics
  infoDark: "#06B6D4",
  revenue: "#0D9488",       // Revenue & financial metrics
  revenueDark: "#14B8A6",
  neutral: "#64748B",       // Neutral information, historical context
  neutralDark: "#94A3B8",
  mainText: "#1E293B",      // Headings and important numerical values
  mainTextDark: "#F1F5F9",
};

/**
 * Returns theme-appropriate chart colors so Recharts strokes, fills, and axes
 * remain accessible and consistent across light and dark modes.
 */
export function getChartColors(darkMode = false) {
  return {
    actualSales: darkMode ? "#3B82F6" : "#2563EB",
    actualSalesFill: darkMode ? "#3B82F6" : "#2563EB",
    forecast: darkMode ? "#A78BFA" : "#8B5CF6",
    uncertaintyBand: darkMode ? "#A78BFA" : "#8B5CF6",
    revenue: darkMode ? "#14B8A6" : "#0D9488",
    revenueProjected: darkMode ? "#A78BFA" : "#8B5CF6",
    healthy: darkMode ? "#22C55E" : "#16A34A",
    lowStock: darkMode ? "#F59E0B" : "#D97706",
    critical: darkMode ? "#EF4444" : "#DC2626",
    outOfStock: darkMode ? "#DC2626" : "#991B1B",
    inventoryInfo: darkMode ? "#06B6D4" : "#0891B2",
    projectedDepletion: darkMode ? "#A78BFA" : "#8B5CF6",
    threshold: darkMode ? "#F59E0B" : "#D97706",
    zeroRef: darkMode ? "#64748B" : "#94A3B8",
    neutral: darkMode ? "#94A3B8" : "#64748B",
    grid: darkMode ? "#262A34" : "#E2E8F0",
    axisTick: darkMode ? "#94A3B8" : "#64748B",
    // Categorical palette for multi-product / category comparisons (excludes red & green)
    categorical: darkMode
      ? ["#3B82F6", "#A78BFA", "#06B6D4", "#14B8A6", "#F59E0B"]
      : ["#2563EB", "#8B5CF6", "#0891B2", "#0D9488", "#D97706"],
  };
}

/**
 * Standardized status badge class strings (subtle tinted backgrounds + readable text + border).
 */
export const STATUS_BADGE_CLASSES = {
  healthy:
    "bg-green-600/12 text-green-700 dark:bg-green-500/15 dark:text-green-400 border border-green-600/25 dark:border-green-500/30",
  low:
    "bg-amber-600/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400 border border-amber-600/25 dark:border-amber-500/30",
  critical:
    "bg-red-600/12 text-red-700 dark:bg-red-500/15 dark:text-red-400 border border-red-600/25 dark:border-red-500/30",
  out_of_stock:
    "bg-red-900/15 text-red-900 dark:bg-red-950/60 dark:text-red-300 border border-red-900/30 dark:border-red-700/40",
  forecast:
    "bg-violet-600/12 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400 border border-violet-600/25 dark:border-violet-500/30",
  processing:
    "bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400 border border-blue-600/25 dark:border-blue-500/30",
  info:
    "bg-cyan-600/12 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-400 border border-cyan-600/25 dark:border-cyan-500/30",
  neutral:
    "bg-slate-500/12 text-slate-600 dark:bg-slate-500/15 dark:text-slate-400 border border-slate-500/25 dark:border-slate-500/30",
};
