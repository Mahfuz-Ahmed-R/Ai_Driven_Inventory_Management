"""Inventory Depletion & Replenishment Calculation Engine."""

from __future__ import annotations

import numpy as np


def simulate_sku_digital_twin(
    sku_forecast: dict,
    lead_time_days: int = 4,
    horizon_days: int = 28,
) -> dict:
    """
    Calculate projected daily inventory depletion and replenishment quantities
    over the planning horizon, assuming no new deliveries or stock adjustments.
    Never invents missing stock or missing safety-stock thresholds.
    """
    preds = np.array(sku_forecast["forecast_sales"], dtype=float)
    f_dates = sku_forecast["forecast_dates"]
    raw_stock = sku_forecast.get("current_stock")
    has_real_stock = raw_stock is not None and not (isinstance(raw_stock, float) and np.isnan(raw_stock))

    if not has_real_stock:
        return {
            "has_real_stock": False,
            "days_left": 0,
            "run_out_date": "Stock not provided",
            "critical_stock_date": None,
            "has_threshold": False,
            "urgency": "unknown",
            "safety_stock": 0,
            "reorder_point": 0,
            "suggested_order_qty": 0,
            "order_cost": 0.0,
            "reorder_by": "Enter current stock",
            "stockout_days": 0,
            "unfulfilled_units": 0.0,
            "sawtooth": [],
        }

    on_hand_start = max(0.0, float(raw_stock))
    velocity = max(0.0, float(sku_forecast.get("avg_daily_velocity", 0.0)))
    price = float(sku_forecast.get("price") or 0.0)
    unit_cost = sku_forecast.get("unit_cost")
    cost_per_unit = float(unit_cost) if unit_cost is not None and not (isinstance(unit_cost, float) and np.isnan(unit_cost)) else price

    raw_safety = sku_forecast.get("safety_stock")
    raw_min = sku_forecast.get("min_stock_level")
    safety_val = int(np.ceil(max(0.0, float(raw_safety)))) if raw_safety is not None and not (isinstance(raw_safety, float) and np.isnan(raw_safety)) else 0
    min_val = int(np.ceil(max(0.0, float(raw_min)))) if raw_min is not None and not (isinstance(raw_min, float) and np.isnan(raw_min)) else 0
    threshold_val = max(safety_val, min_val)
    has_threshold = (raw_safety is not None and not (isinstance(raw_safety, float) and np.isnan(raw_safety))) or (
        raw_min is not None and not (isinstance(raw_min, float) and np.isnan(raw_min))
    )

    # 1. Daily Inventory Depletion: Projected Stock = Current Stock - Cumulative Forecasted Demand
    # Assumes no new inventory deliveries or additional stock adjustments during the forecast period.
    cum_demand = 0.0
    days_left = None
    run_out_date = None
    critical_stock_date = None
    stockout_days = 0
    unfulfilled_units = 0.0
    depletion_series = []

    for t in range(len(preds)):
        demand = float(max(0.0, preds[t]))
        cum_demand += demand
        raw_remaining = on_hand_start - cum_demand
        projected_stock = max(0.0, raw_remaining)

        if raw_remaining <= 0:
            if days_left is None:
                days_left = t + 1
                run_out_date = f_dates[t]
            stockout_days += 1
            unfulfilled_units += min(demand, abs(raw_remaining))

        if has_threshold and critical_stock_date is None and projected_stock <= threshold_val:
            critical_stock_date = f_dates[t]

        depletion_series.append({
            "date": f_dates[t],
            "on_hand": round(projected_stock, 1),
            "projected_stock": round(projected_stock, 1),
            "demand": round(demand, 1),
            "cumulative_demand": round(cum_demand, 1),
            "rop": threshold_val,
            "threshold": threshold_val if has_threshold else None,
            "restock": 0.0,
            "stockout": 1 if raw_remaining <= 0 else 0,
        })

    if days_left is None:
        if velocity > 0:
            days_left = min(999, max(len(preds) + 1, int(round(on_hand_start / velocity))))
        else:
            days_left = 999
        run_out_date = f"Safe (>{len(preds)}d)"

    # 2. Recommended Reorder Quantity over planning_horizon
    plan_h = min(len(preds), max(1, int(horizon_days)))
    forecasted_demand = float(np.sum(preds[:plan_h]))
    target_inventory = forecasted_demand + safety_val
    suggested_order_qty = max(0, int(np.ceil(target_inventory - on_hand_start)))
    order_cost = round(suggested_order_qty * cost_per_unit, 2) if cost_per_unit > 0 else 0.0

    # 3. Urgency & Warning (based on depletion & threshold, without inventing supplier lead times)
    if on_hand_start <= 0 or days_left <= 7:
        urgency = "critical"
    elif (has_threshold and on_hand_start <= threshold_val) or days_left <= plan_h:
        urgency = "watch"
    elif days_left >= 60 and suggested_order_qty == 0:
        urgency = "overstock"
    else:
        urgency = "healthy"

    if on_hand_start <= 0:
        reorder_by = "Out of stock — replenish now"
    elif has_threshold and critical_stock_date:
        reorder_by = f"Threshold on {critical_stock_date}"
    elif days_left <= plan_h:
        reorder_by = f"Stockout on {run_out_date}"
    elif suggested_order_qty > 0:
        reorder_by = f"Cover {plan_h}d demand"
    else:
        reorder_by = "Sufficient for period"

    return {
        "has_real_stock": True,
        "days_left": int(days_left),
        "run_out_date": run_out_date,
        "critical_stock_date": critical_stock_date,
        "has_threshold": has_threshold,
        "urgency": urgency,
        "safety_stock": int(safety_val),
        "reorder_point": int(threshold_val),
        "suggested_order_qty": int(suggested_order_qty),
        "order_cost": float(order_cost),
        "reorder_by": reorder_by,
        "stockout_days": int(stockout_days),
        "unfulfilled_units": round(float(unfulfilled_units), 1),
        "sawtooth": depletion_series,
    }
