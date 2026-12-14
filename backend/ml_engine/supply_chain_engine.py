"""Supply Chain Intelligence Engine (Phases 2, 3 & 4).

Provides deterministic, transparent calculations for:
- Phase 2: Multi-warehouse stock transfer recommendations.
- Phase 3: Lead-time-aware replenishment, inventory position, MOQ/order-multiple rounding,
  and multi-supplier comparison.
- Phase 4: Historical supplier performance metrics (OTD, actual lead time, delay, fulfilment,
  consistency) and evidence-based dynamic lead-time estimation.
"""

from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any
import numpy as np


CANCELLED_STATUSES = {"cancelled", "canceled", "void"}
CLOSED_PO_STATUSES = {"cancelled", "canceled", "void", "completed", "received", "closed"}


def _p75(values: list[float]) -> float:
    if not values:
        return 0.0
    return float(np.percentile(values, 75))


def _mad(values: list[float]) -> float:
    if not values:
        return 0.0
    med = float(np.median(values))
    return float(np.median([abs(v - med) for v in values]))


def compute_supplier_performance_metrics(
    user,
    min_sample_size: int = 3,
    otd_weight: float = 0.5,
    fulfilment_weight: float = 0.3,
    consistency_weight: float = 0.2,
    window_days: int = 1,
) -> dict[str, Any]:
    """
    Phase 4: Compute historical delivery performance per supplier from imported PurchaseOrderRecords.
    Excludes cancelled orders, never infers actual delivery dates from promised dates,
    and returns 'Insufficient Data' when eligible deliveries < min_sample_size.
    """
    from forecasting.models import PurchaseOrderRecord, Supplier

    suppliers = list(Supplier.objects.filter(user=user))
    sup_by_code = {s.code: s for s in suppliers}

    po_rows = list(PurchaseOrderRecord.objects.filter(user=user))
    grouped: dict[str, list[PurchaseOrderRecord]] = {}
    for po in po_rows:
        st = (po.status or "").strip().lower()
        if st in CANCELLED_STATUSES:
            continue
        grouped.setdefault(po.supplier_code, []).append(po)

    all_codes = sorted(set(sup_by_code.keys()) | set(grouped.keys()))
    profiles: list[dict[str, Any]] = []
    by_code: dict[str, dict[str, Any]] = {}

    for code in all_codes:
        sup = sup_by_code.get(code)
        rows = grouped.get(code, [])

        lead_times: list[float] = []
        delays: list[float] = []
        on_time_count = 0
        eligible_delivery_count = 0
        within_window_count = 0
        total_ordered = 0.0
        total_received = 0.0
        history_points: list[dict[str, Any]] = []

        for po in rows:
            st_lower = (po.status or "").strip().lower()
            is_delivered = po.actual_delivery_date is not None or st_lower in (
                "completed", "received", "closed", "partially_received",
            )
            if is_delivered and po.ordered_quantity and po.ordered_quantity > 0:
                total_ordered += float(po.ordered_quantity)
                if po.received_quantity is not None:
                    total_received += float(po.received_quantity)

            if po.order_date and po.actual_delivery_date:
                actual_lt = (po.actual_delivery_date - po.order_date).days
                if actual_lt >= 0:
                    lead_times.append(float(actual_lt))
                    eligible_delivery_count += 1
                    delay = None
                    is_on_time = None
                    if po.promised_delivery_date:
                        delay = (po.actual_delivery_date - po.promised_delivery_date).days
                        delays.append(float(delay))
                        is_on_time = delay <= 0
                        if is_on_time:
                            on_time_count += 1
                        if abs(delay) <= window_days:
                            within_window_count += 1
                    history_points.append({
                        "purchase_order_id": po.purchase_order_id,
                        "product_sku": po.product_sku,
                        "order_date": po.order_date.isoformat(),
                        "promised_delivery_date": po.promised_delivery_date.isoformat() if po.promised_delivery_date else None,
                        "actual_delivery_date": po.actual_delivery_date.isoformat(),
                        "actual_lead_time": actual_lt,
                        "delay_days": delay,
                        "on_time": is_on_time,
                        "ordered_quantity": po.ordered_quantity,
                        "received_quantity": po.received_quantity,
                    })

        sufficient = eligible_delivery_count >= min_sample_size
        otd_rate = round((on_time_count / len(delays)) * 100.0, 1) if delays else None
        fulfilment_rate = round((total_received / total_ordered) * 100.0, 1) if total_ordered > 0 and any(r.received_quantity is not None for r in rows) else None
        avg_lt = round(float(np.mean(lead_times)), 1) if lead_times else None
        median_lt = round(float(np.median(lead_times)), 1) if lead_times else None
        p75_lt = int(math.ceil(_p75(lead_times))) if lead_times else None
        avg_delay = round(float(np.mean(delays)), 1) if delays else None
        lt_std = round(float(np.std(lead_times)), 2) if len(lead_times) > 1 else (0.0 if lead_times else None)
        lt_mad = round(_mad(lead_times), 2) if lead_times else None
        within_pct = round((within_window_count / len(delays)) * 100.0, 1) if delays else None

        reliability_score = None
        reliability_status = "Insufficient Data"
        if sufficient and otd_rate is not None:
            ful_val = fulfilment_rate if fulfilment_rate is not None else 100.0
            cons_val = max(0.0, 100.0 - min(100.0, (lt_std or 0.0) * 15.0))
            w_sum = max(0.001, otd_weight + fulfilment_weight + consistency_weight)
            reliability_score = round(
                (otd_weight * otd_rate + fulfilment_weight * min(100.0, ful_val) + consistency_weight * cons_val) / w_sum,
                1,
            )
            if reliability_score >= 85:
                reliability_status = "Reliable"
            elif reliability_score >= 65:
                reliability_status = "Moderate Risk"
            else:
                reliability_status = "Frequent Delays"

        item = {
            "supplier_id": sup.id if sup else None,
            "supplier_code": code,
            "supplier_name": sup.name if sup else code,
            "status": sup.status if sup else "Active",
            "eligible_deliveries": eligible_delivery_count,
            "total_po_lines": len(rows),
            "sufficient_data": sufficient,
            "min_sample_required": min_sample_size,
            "on_time_delivery_rate": otd_rate,
            "fulfilment_rate": fulfilment_rate,
            "avg_actual_lead_time": avg_lt,
            "median_actual_lead_time": median_lt,
            "p75_actual_lead_time": p75_lt,
            "avg_delivery_delay": avg_delay,
            "lead_time_std_dev": lt_std,
            "lead_time_mad": lt_mad,
            "within_window_pct": within_pct,
            "empirical_lead_time_estimate": p75_lt if sufficient else None,
            "reliability_score": reliability_score,
            "reliability_status": reliability_status,
            "history": history_points[:50],
        }
        profiles.append(item)
        by_code[code] = item

    evaluated = [p for p in profiles if p["sufficient_data"]]
    kpis = {
        "total_active_suppliers": sum(1 for p in profiles if p["status"] == "Active"),
        "avg_on_time_rate": round(float(np.mean([p["on_time_delivery_rate"] for p in evaluated if p["on_time_delivery_rate"] is not None])), 1) if any(p["on_time_delivery_rate"] is not None for p in evaluated) else None,
        "avg_actual_lead_time": round(float(np.mean([p["avg_actual_lead_time"] for p in evaluated if p["avg_actual_lead_time"] is not None])), 1) if any(p["avg_actual_lead_time"] is not None for p in evaluated) else None,
        "avg_fulfilment_rate": round(float(np.mean([p["fulfilment_rate"] for p in evaluated if p["fulfilment_rate"] is not None])), 1) if any(p["fulfilment_rate"] is not None for p in evaluated) else None,
        "suppliers_with_frequent_delays": sum(1 for p in evaluated if p["reliability_status"] == "Frequent Delays"),
        "suppliers_insufficient_data": sum(1 for p in profiles if not p["sufficient_data"]),
    }

    return {
        "kpis": kpis,
        "formula": {
            "otd_weight": otd_weight,
            "fulfilment_weight": fulfilment_weight,
            "consistency_weight": consistency_weight,
            "min_sample_size": min_sample_size,
            "window_days": window_days,
            "empirical_method": "75th percentile (ceil) of historical actual lead times when sample >= min_sample_size",
        },
        "suppliers": profiles,
        "by_code": by_code,
    }


def compute_transfer_recommendations(user) -> list[dict[str, Any]]:
    """
    Phase 2: Identify products with surplus inventory in one warehouse and deficit in another,
    preserving source minimum stock levels.
    """
    from forecasting.models import AnalysisJob, SKUForecast, WarehouseInventory

    inv_rows = list(
        WarehouseInventory.objects.filter(user=user)
        .select_related("warehouse", "product")
    )
    if not inv_rows:
        return []

    latest_job = AnalysisJob.objects.filter(user=user, status="completed").first()
    demand_by_sku_wh: dict[tuple[str, str], float] = {}
    demand_by_sku: dict[str, float] = {}
    if latest_job:
        for s in SKUForecast.objects.filter(job=latest_job):
            wh = (s.forecast_payload or {}).get("warehouse_id") or ""
            if wh:
                demand_by_sku_wh[(s.sku, wh)] = float(s.avg_daily_velocity or 0.0) * 14.0
            demand_by_sku[s.sku] = float(s.avg_daily_velocity or 0.0) * 14.0

    by_product: dict[int, list[WarehouseInventory]] = {}
    for row in inv_rows:
        by_product.setdefault(row.product_id, []).append(row)

    recommendations: list[dict[str, Any]] = []
    for _pid, rows in by_product.items():
        if len(rows) < 2:
            continue
        surpluses = []
        deficits = []
        for r in rows:
            avail = r.available_stock
            min_keep = max(float(r.min_stock_level or 0.0), float(r.safety_stock or 0.0), float(r.product.qty_alert or 0))
            dest_demand = demand_by_sku_wh.get((r.product.sku, r.warehouse.name), 0.0)
            target = max(min_keep, dest_demand)
            if avail > min_keep * 1.25 + 5:
                surplus_qty = math.floor(avail - min_keep)
                if surplus_qty > 0:
                    surpluses.append((r, avail, min_keep, surplus_qty))
            elif avail < target:
                deficit_qty = math.ceil(target - avail)
                if deficit_qty > 0:
                    deficits.append((r, avail, min_keep, dest_demand, deficit_qty))

        surpluses.sort(key=lambda x: x[3], reverse=True)
        deficits.sort(key=lambda x: x[4], reverse=True)

        for d_row, d_avail, _d_min, d_dem, d_need in deficits:
            remaining_need = d_need
            for idx, (s_row, s_avail, s_min, s_surplus) in enumerate(surpluses):
                if s_surplus <= 0 or remaining_need <= 0 or s_row.warehouse_id == d_row.warehouse_id:
                    continue
                qty = min(s_surplus, remaining_need)
                recommendations.append({
                    "sku": d_row.product.sku,
                    "product_name": d_row.product.product_name,
                    "from_warehouse_id": s_row.warehouse_id,
                    "from_warehouse": s_row.warehouse.name,
                    "source_available": round(s_avail, 1),
                    "source_min_preserved": round(s_min, 1),
                    "source_surplus": s_surplus,
                    "to_warehouse_id": d_row.warehouse_id,
                    "to_warehouse": d_row.warehouse.name,
                    "destination_available": round(d_avail, 1),
                    "destination_deficit": d_need,
                    "destination_14d_demand": round(d_dem, 1),
                    "recommended_qty": int(qty),
                    "reason": f"{s_row.warehouse.name} has {int(s_surplus)} surplus units above min stock ({int(s_min)}), while {d_row.warehouse.name} has a deficit of {int(d_need)} units.",
                })
                surpluses[idx] = (s_row, s_avail, s_min, s_surplus - qty)
                remaining_need -= qty

    return recommendations


def compute_supplier_aware_replenishment(
    user,
    job_id: str | None = None,
    coverage_days: int = 14,
    default_lead_time: int = 4,
) -> dict[str, Any]:
    """
    Phase 3 + Phase 4 integrated replenishment engine:
    - Uses daily forecast arrays (not constant averages).
    - Computes Inventory Position = On-hand + Confirmed Incoming - Reserved.
    - Applies SupplierProduct MOQ & Order Multiples with explicit reasons.
    - Uses selected planning lead time (stated vs empirical P75/median/mean) with transparent source.
    - Explicitly withholds recommendations when stock is missing and labels fallback when supplier lead time is missing.
    """
    from forecasting.models import AnalysisJob, PurchaseOrderRecord, SKUForecast, SupplierProduct, WarehouseInventory

    if job_id:
        job = AnalysisJob.objects.filter(id=job_id, user=user).first()
    else:
        job = AnalysisJob.objects.filter(user=user, status="completed").first()

    if not job:
        return {"job_id": None, "coverage_days": coverage_days, "items": [], "summary": {}}

    perf_data = compute_supplier_performance_metrics(user)
    perf_by_code = perf_data["by_code"]

    # Confirmed incoming stock per (sku, warehouse_code) and per sku
    open_pos = PurchaseOrderRecord.objects.filter(user=user).exclude(status__in=CLOSED_PO_STATUSES)
    incoming_by_sku_wh: dict[tuple[str, str], float] = {}
    incoming_by_sku: dict[str, float] = {}
    for po in open_pos:
        rem = max(0.0, float(po.ordered_quantity or 0.0) - float(po.received_quantity or 0.0))
        if rem <= 0:
            continue
        wh = (po.warehouse_code or "").strip()
        incoming_by_sku_wh[(po.product_sku, wh)] = incoming_by_sku_wh.get((po.product_sku, wh), 0.0) + rem
        incoming_by_sku[po.product_sku] = incoming_by_sku.get(po.product_sku, 0.0) + rem

    # Warehouse inventory per sku
    wh_inv_by_sku: dict[str, list[WarehouseInventory]] = {}
    for inv in WarehouseInventory.objects.filter(user=user).select_related("warehouse", "product"):
        wh_inv_by_sku.setdefault(inv.product.sku, []).append(inv)

    # Supplier options per sku
    sp_by_sku: dict[str, list[SupplierProduct]] = {}
    for sp in SupplierProduct.objects.filter(user=user, is_active=True).select_related("supplier", "product"):
        sp_by_sku.setdefault(sp.product.sku, []).append(sp)

    today = date.today()
    items: list[dict[str, Any]] = []

    for s in SKUForecast.objects.filter(job=job):
        payload = s.forecast_payload or {}
        f_sales = [max(0.0, float(v)) for v in (payload.get("forecast_sales") or [])]
        f_dates = payload.get("forecast_dates") or []
        wh_id = payload.get("warehouse_id") or ""

        # Determine stock & inventory position
        wh_list = wh_inv_by_sku.get(s.sku, [])
        matching_wh = [w for w in wh_list if w.warehouse.name == wh_id] if wh_id else wh_list
        if matching_wh:
            on_hand = sum(w.on_hand_stock for w in matching_wh)
            reserved = sum(w.reserved_stock for w in matching_wh)
            available = sum(w.available_stock for w in matching_wh)
            has_stock = True
            safety_stock = max([float(w.safety_stock or 0.0) for w in matching_wh] + [float(s.safety_stock or 0.0)])
            wh_label = wh_id or (matching_wh[0].warehouse.name if len(matching_wh) == 1 else "All Warehouses")
            incoming = incoming_by_sku_wh.get((s.sku, wh_id), 0.0) if wh_id else incoming_by_sku.get(s.sku, 0.0)
        elif payload.get("has_real_stock"):
            on_hand = float(s.current_stock or 0.0)
            reserved = 0.0
            available = on_hand
            has_stock = True
            safety_stock = float(s.safety_stock or 0.0)
            wh_label = wh_id or "Company-Wide"
            incoming = incoming_by_sku.get(s.sku, 0.0)
        else:
            on_hand = None
            reserved = 0.0
            available = None
            has_stock = False
            safety_stock = float(s.safety_stock or 0.0)
            wh_label = wh_id or "Unassigned"
            incoming = incoming_by_sku.get(s.sku, 0.0)

        # Build supplier options
        sup_options = []
        for sp in sp_by_sku.get(s.sku, []):
            p_info = perf_by_code.get(sp.supplier.code, {})
            empirical_lt = p_info.get("empirical_lead_time_estimate")
            avg_lt = p_info.get("avg_actual_lead_time")
            med_lt = p_info.get("median_actual_lead_time")

            src = sp.planning_lead_time_source or "stated"
            if src == "empirical_p75" and empirical_lt is not None:
                eff_lt = int(empirical_lt)
                lt_source = "Empirical P75 (Historical)"
            elif src == "empirical_median" and med_lt is not None:
                eff_lt = int(math.ceil(med_lt))
                lt_source = "Empirical Median (Historical)"
            elif src == "empirical_mean" and avg_lt is not None:
                eff_lt = int(math.ceil(avg_lt))
                lt_source = "Empirical Mean (Historical)"
            elif src == "custom" and sp.preferred_planning_lead_time:
                eff_lt = int(sp.preferred_planning_lead_time)
                lt_source = "Custom Planning Override"
            elif sp.stated_lead_time:
                eff_lt = int(sp.stated_lead_time)
                lt_source = "Supplier Stated (Unverified)" if not p_info.get("sufficient_data") else "Supplier Stated"
            else:
                eff_lt = int(job.lead_time_days or default_lead_time)
                lt_source = "Workspace Default Fallback (Missing Supplier Lead Time)"

            sup_options.append({
                "supplier_product_id": sp.id,
                "supplier_id": sp.supplier_id,
                "supplier_code": sp.supplier.code,
                "supplier_name": sp.supplier.name,
                "unit_cost": sp.unit_cost,
                "stated_lead_time": sp.stated_lead_time,
                "effective_lead_time": eff_lt,
                "lead_time_source": lt_source,
                "planning_lead_time_source": src,
                "minimum_order_quantity": sp.minimum_order_quantity,
                "order_multiple": sp.order_multiple,
                "on_time_delivery_rate": p_info.get("on_time_delivery_rate"),
                "fulfilment_rate": p_info.get("fulfilment_rate"),
                "avg_actual_lead_time": avg_lt,
                "empirical_lead_time_estimate": empirical_lt,
                "reliability_status": p_info.get("reliability_status", "Insufficient Data"),
            })

        # Select primary option for display (first/best reliability if available, never blindly cheapest)
        selected_sup = None
        if sup_options:
            selected_sup = sorted(
                sup_options,
                key=lambda o: (
                    0 if o["on_time_delivery_rate"] is not None else 1,
                    -(o["on_time_delivery_rate"] or 0.0),
                    o["effective_lead_time"],
                ),
            )[0]

        lead_time_days = selected_sup["effective_lead_time"] if selected_sup else int(job.lead_time_days or default_lead_time)
        lead_time_source = selected_sup["lead_time_source"] if selected_sup else "Non-Supplier-Aware Fallback (Missing Supplier Lead Time)"
        moq = selected_sup["minimum_order_quantity"] if selected_sup else 1
        order_mult = selected_sup["order_multiple"] if selected_sup else 1

        if not has_stock:
            items.append({
                "sku": s.sku,
                "product_name": s.product_name,
                "warehouse": wh_label,
                "has_stock": False,
                "available_stock": None,
                "on_hand_stock": None,
                "confirmed_incoming_stock": round(incoming, 1),
                "inventory_position": None,
                "supplier_name": selected_sup["supplier_name"] if selected_sup else "No Supplier Linked",
                "lead_time_days": lead_time_days,
                "lead_time_source": lead_time_source,
                "demand_during_lead_time": round(sum(f_sales[:lead_time_days]), 1) if f_sales else 0.0,
                "safety_stock": int(math.ceil(safety_stock)),
                "reorder_point": None,
                "expected_reorder_date": None,
                "estimated_stockout_date": None,
                "recommended_order_qty": 0,
                "adjustment_reason": "Stock withheld: current inventory is missing.",
                "expected_delivery_date": None,
                "priority": "Missing Stock",
                "supplier_options": sup_options,
            })
            continue

        inv_position = max(0.0, float(on_hand) + float(incoming) - float(reserved))
        lt_slice = f_sales[:lead_time_days] if f_sales else [float(s.avg_daily_velocity or 0.0)] * lead_time_days
        demand_lt = round(sum(lt_slice), 1)
        rop = int(math.ceil(demand_lt + safety_stock))

        cum = 0.0
        reorder_date = None
        stockout_date = None
        days_to_rop = None
        days_to_stockout = None
        for idx, d_val in enumerate(f_sales):
            cum += d_val
            proj = inv_position - cum
            dt_str = f_dates[idx] if idx < len(f_dates) else (today + timedelta(days=idx + 1)).isoformat()
            if reorder_date is None and proj <= rop:
                reorder_date = dt_str
                days_to_rop = idx + 1
            if stockout_date is None and proj <= 0:
                stockout_date = dt_str
                days_to_stockout = idx + 1

        cov_slice = f_sales[: min(len(f_sales), lead_time_days + coverage_days)]
        if len(cov_slice) < lead_time_days + coverage_days and f_sales:
            avg_tail = float(np.mean(f_sales[-7:]))
            cov_slice = cov_slice + [avg_tail] * (lead_time_days + coverage_days - len(cov_slice))
        target_inventory = sum(cov_slice) + safety_stock
        raw_qty = max(0.0, target_inventory - inv_position)

        rec_qty = 0
        adj_reasons = []
        if raw_qty > 0:
            rec_qty = int(math.ceil(raw_qty))
            if rec_qty < moq:
                adj_reasons.append(f"Raised from {rec_qty} to MOQ ({moq})")
                rec_qty = moq
            if order_mult > 1 and rec_qty % order_mult != 0:
                rounded = int(math.ceil(rec_qty / order_mult) * order_mult)
                adj_reasons.append(f"Rounded from {rec_qty} to multiple of {order_mult} ({rounded})")
                rec_qty = rounded

        # Priority classification
        if inv_position <= 0 or (days_to_stockout is not None and days_to_stockout <= lead_time_days):
            priority = "Critical"
        elif days_to_rop is not None and days_to_rop <= lead_time_days:
            priority = "Urgent"
        elif inv_position <= rop or rec_qty > 0 and (days_to_rop is not None and days_to_rop <= lead_time_days + 7):
            priority = "High"
        elif rec_qty > 0:
            priority = "Normal"
        else:
            priority = "No Action Required"

        est_delivery = (today + timedelta(days=lead_time_days)).isoformat() if rec_qty > 0 else None

        items.append({
            "sku": s.sku,
            "product_name": s.product_name,
            "warehouse": wh_label,
            "has_stock": True,
            "available_stock": round(float(available), 1),
            "on_hand_stock": round(float(on_hand), 1),
            "confirmed_incoming_stock": round(float(incoming), 1),
            "inventory_position": round(inv_position, 1),
            "supplier_name": selected_sup["supplier_name"] if selected_sup else "No Supplier Linked",
            "supplier_code": selected_sup["supplier_code"] if selected_sup else None,
            "lead_time_days": lead_time_days,
            "lead_time_source": lead_time_source,
            "demand_during_lead_time": demand_lt,
            "safety_stock": int(math.ceil(safety_stock)),
            "reorder_point": rop,
            "expected_reorder_date": reorder_date,
            "estimated_stockout_date": stockout_date,
            "recommended_order_qty": rec_qty,
            "raw_order_qty": round(raw_qty, 1),
            "adjustment_reason": "; ".join(adj_reasons) if adj_reasons else ("No adjustment needed" if rec_qty > 0 else "Stock sufficient for coverage period"),
            "expected_delivery_date": est_delivery,
            "delivery_disclaimer": "Estimated date based on planning lead time (not guaranteed)." if est_delivery else "",
            "priority": priority,
            "supplier_options": sup_options,
        })

    priority_counts = {
        "Critical": sum(1 for i in items if i["priority"] == "Critical"),
        "Urgent": sum(1 for i in items if i["priority"] == "Urgent"),
        "High": sum(1 for i in items if i["priority"] == "High"),
        "Normal": sum(1 for i in items if i["priority"] == "Normal"),
        "No Action Required": sum(1 for i in items if i["priority"] == "No Action Required"),
        "Missing Stock": sum(1 for i in items if i["priority"] == "Missing Stock"),
    }

    return {
        "job_id": str(job.id),
        "coverage_days": coverage_days,
        "summary": priority_counts,
        "items": items,
    }
