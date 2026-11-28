import { STATUS_BADGE_CLASSES } from "./semanticColors";

/**
 * Shared business & forecasting metric helpers derived strictly from backend job data.
 * Never invents hardcoded or fake numbers.
 */

export const ALL_HORIZONS = [7, 14, 28, 60, 90];

export function getSupportedHorizons(job) {
  if (!job) return [7, 14, 28];
  const fromMeta = job.dataset_meta?.supported_horizons || job.summary_kpis?.supported_horizons;
  const firstLen = job.skus?.[0]?.forecast_payload?.forecast_dates?.length || 28;
  if (Array.isArray(fromMeta) && fromMeta.length > 0) {
    return fromMeta.filter((h) => h <= firstLen);
  }
  const available = ALL_HORIZONS.filter((h) => h <= firstLen);
  return available.length > 0 ? available : [Math.min(28, firstLen)];
}

export function hasRealStockData(job) {
  if (!job) return false;
  if (typeof job.dataset_meta?.has_real_stock === "boolean") return job.dataset_meta.has_real_stock;
  if (typeof job.summary_kpis?.has_real_stock === "boolean") return job.summary_kpis.has_real_stock;
  return true;
}

export function hasRealPriceData(job) {
  if (!job) return false;
  if (typeof job.dataset_meta?.has_real_price === "boolean") return job.dataset_meta.has_real_price;
  if (typeof job.summary_kpis?.has_real_price === "boolean") return job.summary_kpis.has_real_price;
  return true;
}

export function getSkuHistAvg(sku) {
  const payload = sku?.forecast_payload;
  if (typeof payload?.hist_avg_daily === "number") return payload.hist_avg_daily;
  const hist = payload?.history_sales || [];
  if (hist.length === 0) return 0;
  const sum = hist.reduce((a, b) => a + Number(b || 0), 0);
  return Number((sum / hist.length).toFixed(2));
}

export function getSkuTrendPct(sku) {
  const payload = sku?.forecast_payload;
  if (typeof payload?.demand_trend_pct === "number") return payload.demand_trend_pct;
  const hist = payload?.history_sales || [];
  const win = Math.min(28, Math.floor(hist.length / 2));
  if (win < 3) return 0;
  const recent = hist.slice(-win).reduce((a, b) => a + Number(b || 0), 0) / win;
  const prev = hist.slice(-2 * win, -win).reduce((a, b) => a + Number(b || 0), 0) / win;
  if (prev <= 0) return recent > 0 ? 100 : 0;
  return Number((((recent - prev) / prev) * 100).toFixed(1));
}

export function getSkuHorizonStats(sku, horizon = 28) {
  const payload = sku?.forecast_payload || {};
  const fSales = (payload.forecast_sales || []).slice(0, horizon);
  const fDates = (payload.forecast_dates || []).slice(0, horizon);
  const fLower = (payload.forecast_lower || []).slice(0, horizon);
  const fUpper = (payload.forecast_upper || []).slice(0, horizon);

  const predictedTotal = fSales.length
    ? Number(fSales.reduce((a, b) => a + Number(b || 0), 0).toFixed(1))
    : Number(((sku?.avg_daily_velocity || 0) * horizon).toFixed(1));

  const forecastAvg = fSales.length
    ? Number((predictedTotal / fSales.length).toFixed(2))
    : Number((sku?.avg_daily_velocity || 0).toFixed(2));

  const histAvg = getSkuHistAvg(sku);
  const trendPct =
    histAvg > 0
      ? Number((((forecastAvg - histAvg) / histAvg) * 100).toFixed(1))
      : getSkuTrendPct(sku);

  const price = Number(sku?.price || 0);
  const expectedRevenue = Number((predictedTotal * price).toFixed(2));

  return {
    horizon,
    fDates,
    fSales,
    fLower,
    fUpper,
    predictedTotal,
    forecastAvg,
    histAvg,
    trendPct,
    expectedRevenue,
  };
}

export function classifyInventoryStatus(sku, realStockAvailable = true) {
  if (!realStockAvailable) {
    return {
      key: "unavailable",
      label: "Stock Unavailable",
      cls: STATUS_BADGE_CLASSES.neutral,
    };
  }
  const stock = Number(sku?.current_stock ?? 0);
  const safety = Number(sku?.safety_stock ?? 0);
  const rop = Number(sku?.reorder_point ?? 0);
  const daysLeft = Number(sku?.days_left ?? 999);

  if (stock <= 0) {
    return {
      key: "out_of_stock",
      label: "Out of Stock",
      cls: STATUS_BADGE_CLASSES.out_of_stock,
    };
  }
  if (sku?.urgency === "critical" || (safety > 0 && stock <= safety)) {
    return {
      key: "critical",
      label: "Critical Stock",
      cls: STATUS_BADGE_CLASSES.critical,
    };
  }
  if (sku?.urgency === "watch" || (rop > 0 && stock <= rop)) {
    return {
      key: "low",
      label: "Low Stock",
      cls: STATUS_BADGE_CLASSES.low,
    };
  }
  if (sku?.urgency === "overstock" || daysLeft >= 60) {
    return {
      key: "excess",
      label: "Excess Stock",
      cls: STATUS_BADGE_CLASSES.info,
    };
  }
  return {
    key: "healthy",
    label: "Healthy Stock",
    cls: STATUS_BADGE_CLASSES.healthy,
  };
}

export function computeSkuDepletionForHorizon(sku, horizon = 28, realStock = true) {
  const payload = sku?.forecast_payload || {};
  const fSales = (payload.forecast_sales || []).slice(0, horizon);
  const fDates = (payload.forecast_dates || []).slice(0, horizon);
  const forecastedDemand = fSales.length
    ? Number(fSales.reduce((a, b) => a + Number(b || 0), 0).toFixed(1))
    : Number(((sku?.avg_daily_velocity || 0) * horizon).toFixed(1));

  const skuHasStock = realStock && payload.has_real_stock !== false;
  if (!skuHasStock) {
    return {
      hasStock: false,
      currentStock: null,
      forecastedDemand,
      projectedRemainingStock: null,
      daysUntilStockout: null,
      stockoutDate: null,
      criticalStockDate: null,
      hasThreshold: false,
      threshold: 0,
      safetyStock: 0,
      suggestedOrderQty: null,
      depletionSeries: [],
    };
  }

  const currentStock = Math.max(0, Number(sku?.current_stock ?? 0));
  const hasThreshold = Boolean(payload.has_threshold);
  const safetyStock = hasThreshold ? Math.max(0, Number(sku?.safety_stock || 0)) : 0;
  const threshold = hasThreshold ? Math.max(safetyStock, Number(sku?.reorder_point || 0)) : 0;

  let cumDemand = 0;
  let daysUntilStockout = null;
  let stockoutDate = null;
  let criticalStockDate = null;
  const depletionSeries = [];

  for (let i = 0; i < fSales.length; i += 1) {
    const d = Math.max(0, Number(fSales[i] || 0));
    cumDemand += d;
    const rawRem = currentStock - cumDemand;
    const projectedStock = Math.max(0, Number(rawRem.toFixed(1)));
    if (rawRem <= 0 && daysUntilStockout === null) {
      daysUntilStockout = i + 1;
      stockoutDate = fDates[i] || null;
    }
    if (hasThreshold && criticalStockDate === null && projectedStock <= threshold) {
      criticalStockDate = fDates[i] || null;
    }
    depletionSeries.push({
      date: fDates[i],
      projected_stock: projectedStock,
      cumulative_demand: Number(cumDemand.toFixed(1)),
      daily_demand: Number(d.toFixed(1)),
      threshold: hasThreshold ? threshold : null,
    });
  }

  if (daysUntilStockout === null) {
    const avgDaily = fSales.length ? forecastedDemand / fSales.length : Number(sku?.avg_daily_velocity || 0);
    daysUntilStockout = avgDaily > 0 ? Math.min(999, Math.max(fSales.length + 1, Math.round(currentStock / avgDaily))) : 999;
    stockoutDate = `Safe (>${fSales.length || horizon}d)`;
  }

  const projectedRemainingStock = Math.max(0, Number((currentStock - forecastedDemand).toFixed(1)));
  const targetInventory = forecastedDemand + safetyStock;
  const suggestedOrderQty = Math.max(0, Math.ceil(targetInventory - currentStock));

  return {
    hasStock: true,
    currentStock,
    forecastedDemand,
    projectedRemainingStock,
    daysUntilStockout,
    stockoutDate,
    criticalStockDate,
    hasThreshold,
    threshold,
    safetyStock,
    suggestedOrderQty,
    depletionSeries,
  };
}

export function classifyReplenishmentPriority(sku, depletion = null, horizon = 28) {
  const stock = depletion ? depletion.currentStock : Number(sku?.current_stock ?? 0);
  const qty = depletion ? depletion.suggestedOrderQty : Number(sku?.suggested_order_qty ?? 0);
  const daysLeft = depletion ? depletion.daysUntilStockout : Number(sku?.days_left ?? 999);
  const hasThreshold = depletion ? depletion.hasThreshold : Boolean(sku?.forecast_payload?.has_threshold);
  const threshold = depletion ? depletion.threshold : Number(sku?.reorder_point ?? 0);

  if (stock === null || qty === null) {
    return {
      key: "unavailable",
      label: "Stock Required",
      cls: STATUS_BADGE_CLASSES.neutral,
    };
  }
  if (stock <= 0 || (daysLeft !== null && daysLeft <= 7)) {
    return {
      key: "critical",
      label: "Critical",
      cls: STATUS_BADGE_CLASSES.critical,
    };
  }
  if ((hasThreshold && stock <= threshold) || (daysLeft !== null && daysLeft <= horizon)) {
    return {
      key: "high",
      label: "High Priority",
      cls: STATUS_BADGE_CLASSES.low,
    };
  }
  if (qty > 0) {
    return {
      key: "normal",
      label: "Normal",
      cls: STATUS_BADGE_CLASSES.processing,
    };
  }
  return {
    key: "none",
    label: "No Reorder Required",
    cls: STATUS_BADGE_CLASSES.healthy,
  };
}
