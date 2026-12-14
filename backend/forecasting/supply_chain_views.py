"""REST endpoints for Phases 2, 3 & 4: Multi-Warehouse Inventory, Stock Transfers,
Supplier & Procurement Intelligence, Lead-Time-Aware Replenishment & Supplier Performance."""

from __future__ import annotations

import csv
import io
import random
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from .auth_utils import require_auth
from .models import (
    AnalysisJob,
    DeliveryReceipt,
    InventoryMovement,
    Product,
    PurchaseOrderRecord,
    SKUForecast,
    StockTransfer,
    Supplier,
    SupplierProduct,
    Warehouse,
    WarehouseInventory,
)
from ml_engine.supply_chain_engine import (
    compute_supplier_aware_replenishment,
    compute_supplier_performance_metrics,
    compute_transfer_recommendations,
)


def _serialize_wh_summary(wh: Warehouse, inv_rows: list[WarehouseInventory], forecast_by_sku_wh: dict) -> dict:
    total_on_hand = sum(r.on_hand_stock for r in inv_rows)
    total_available = sum(r.available_stock for r in inv_rows)
    inv_value = sum(
        r.on_hand_stock * float(r.product.unit_cost if r.product.unit_cost is not None else r.product.price or 0.0)
        for r in inv_rows
    )
    has_cost = any(r.product.unit_cost is not None or (r.product.price or 0) > 0 for r in inv_rows)
    critical_count = 0
    excess_count = 0
    stockout_risk_count = 0

    for r in inv_rows:
        avail = r.available_stock
        min_lvl = max(float(r.min_stock_level or 0.0), float(r.safety_stock or 0.0), float(r.product.qty_alert or 0))
        if avail <= 0 or (min_lvl > 0 and avail <= min_lvl):
            critical_count += 1
        elif min_lvl > 0 and avail >= min_lvl * 3.0:
            excess_count += 1

        f_sku = forecast_by_sku_wh.get((r.product.sku, wh.name))
        if f_sku and float(f_sku.avg_daily_velocity or 0.0) > 0:
            days_cov = avail / float(f_sku.avg_daily_velocity)
            if days_cov <= 7:
                stockout_risk_count += 1

    utilization_pct = round((total_on_hand / wh.capacity) * 100.0, 1) if wh.capacity and wh.capacity > 0 else None
    return {
        "id": wh.id,
        "code": wh.code or f"WH-{wh.id}",
        "name": wh.name,
        "location": wh.location,
        "address": wh.address,
        "capacity": wh.capacity,
        "utilization_pct": utilization_pct,
        "contact": wh.contact,
        "phone": wh.phone,
        "status": wh.status,
        "products_count": len(inv_rows),
        "total_on_hand": round(total_on_hand, 1),
        "total_available": round(total_available, 1),
        "inventory_value": round(inv_value, 2) if has_cost else None,
        "critical_count": critical_count,
        "excess_count": excess_count,
        "stockout_risk_count": stockout_risk_count,
        "created_at": wh.created_at.isoformat(),
    }


@api_view(["GET", "POST"])
@parser_classes([JSONParser])
@require_auth
def sc_warehouses_view(request):
    if request.method == "GET":
        warehouses = list(Warehouse.objects.filter(user=request.user))
        inv_all = list(WarehouseInventory.objects.filter(user=request.user).select_related("product", "warehouse"))
        by_wh: dict[int, list[WarehouseInventory]] = {}
        for inv in inv_all:
            by_wh.setdefault(inv.warehouse_id, []).append(inv)

        latest_job = AnalysisJob.objects.filter(user=request.user, status="completed").first()
        forecast_by_sku_wh: dict[tuple[str, str], SKUForecast] = {}
        has_wh_forecast = False
        if latest_job:
            has_wh_forecast = bool((latest_job.dataset_meta or {}).get("has_warehouse_id"))
            for s in SKUForecast.objects.filter(job=latest_job):
                wh_name = (s.forecast_payload or {}).get("warehouse_id") or ""
                if wh_name:
                    forecast_by_sku_wh[(s.sku, wh_name)] = s

        items = [_serialize_wh_summary(wh, by_wh.get(wh.id, []), forecast_by_sku_wh) for wh in warehouses]
        return Response({
            "has_warehouse_forecasting": has_wh_forecast,
            "warehouses": items,
        })

    name = (request.data.get("name") or "").strip()
    if not name:
        return Response({"error": "Warehouse name is required."}, status=status.HTTP_400_BAD_REQUEST)
    if Warehouse.objects.filter(user=request.user, name=name).exists():
        return Response({"error": f"Warehouse '{name}' already exists."}, status=status.HTTP_400_BAD_REQUEST)

    cap = request.data.get("capacity")
    wh = Warehouse.objects.create(
        user=request.user,
        code=(request.data.get("code") or "").strip(),
        name=name,
        location=(request.data.get("location") or "").strip(),
        address=(request.data.get("address") or "").strip(),
        capacity=int(cap) if cap not in (None, "") else None,
        contact=(request.data.get("contact") or "Manager").strip(),
        phone=(request.data.get("phone") or "+10000000000").strip(),
        status=request.data.get("status") or "Active",
    )
    return Response(_serialize_wh_summary(wh, [], {}), status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
@parser_classes([JSONParser])
@require_auth
def sc_warehouse_detail_view(request, pk: int):
    wh = get_object_or_404(Warehouse, id=pk, user=request.user)
    if request.method == "DELETE":
        wh.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if request.method == "PATCH":
        for f in ("code", "name", "location", "address", "contact", "phone", "status"):
            if f in request.data:
                setattr(wh, f, request.data[f])
        if "capacity" in request.data:
            wh.capacity = int(request.data["capacity"]) if request.data["capacity"] not in (None, "") else None
        wh.save()

    inv_rows = list(WarehouseInventory.objects.filter(user=request.user, warehouse=wh).select_related("product"))
    latest_job = AnalysisJob.objects.filter(user=request.user, status="completed").first()
    has_wh_forecast = bool(latest_job and (latest_job.dataset_meta or {}).get("has_warehouse_id"))
    forecast_by_sku: dict[str, SKUForecast] = {}
    if latest_job and has_wh_forecast:
        for s in SKUForecast.objects.filter(job=latest_job):
            if ((s.forecast_payload or {}).get("warehouse_id") or "") == wh.name:
                forecast_by_sku[s.sku] = s

    products = []
    for r in inv_rows:
        f = forecast_by_sku.get(r.product.sku)
        products.append({
            "inventory_id": r.id,
            "product_id": r.product_id,
            "sku": r.product.sku,
            "product_name": r.product.product_name,
            "category": r.product.category,
            "on_hand_stock": r.on_hand_stock,
            "reserved_stock": r.reserved_stock,
            "available_stock": r.available_stock,
            "damaged_stock": r.damaged_stock,
            "min_stock_level": r.min_stock_level,
            "safety_stock": r.safety_stock,
            "last_stock_update": r.last_stock_update.isoformat(),
            "forecasted_daily_demand": round(float(f.avg_daily_velocity), 2) if f else None,
            "forecasted_28d_demand": round(float(f.total_28d_demand), 1) if f else None,
        })

    movements = [
        {
            "id": m.id,
            "sku": m.product.sku,
            "product_name": m.product.product_name,
            "movement_type": m.movement_type,
            "quantity_delta": m.quantity_delta,
            "balance_after": m.balance_after,
            "reference_type": m.reference_type,
            "reference_id": m.reference_id,
            "notes": m.notes,
            "occurred_at": m.occurred_at.isoformat(),
        }
        for m in InventoryMovement.objects.filter(user=request.user, warehouse=wh).select_related("product")[:100]
    ]

    summary = _serialize_wh_summary(wh, inv_rows, {(k, wh.name): v for k, v in forecast_by_sku.items()})
    return Response({
        "warehouse": summary,
        "has_warehouse_forecasting": has_wh_forecast,
        "forecast_notice": (
            "" if has_wh_forecast
            else "Warehouse-specific demand prediction requires warehouse-level sales information (warehouse_id in Sales History)."
        ),
        "inventory": products,
        "movements": movements,
    })


@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
@require_auth
def sc_warehouses_import_csv(request):
    f = request.FILES.get("file")
    if not f:
        return Response({"error": "Upload a CSV file under 'file'."}, status=status.HTTP_400_BAD_REQUEST)
    text = f.read().decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    created_cnt = 0
    updated_cnt = 0
    with transaction.atomic():
        for row in reader:
            norm = {str(k).strip().lower(): (str(v).strip() if v is not None else "") for k, v in row.items()}
            name = norm.get("warehouse_name") or norm.get("name") or norm.get("warehouse_id")
            if not name:
                continue
            cap_raw = norm.get("capacity")
            cap_val = int(float(cap_raw)) if cap_raw else None
            _, created = Warehouse.objects.update_or_create(
                user=request.user,
                name=name,
                defaults={
                    "code": norm.get("warehouse_id") or norm.get("code") or "",
                    "location": norm.get("location") or "",
                    "address": norm.get("address") or "",
                    "capacity": cap_val,
                    "contact": norm.get("contact") or "Manager",
                    "phone": norm.get("phone") or "+10000000000",
                    "status": "Inactive" if norm.get("active_status", "active").lower() in ("false", "0", "inactive") else "Active",
                },
            )
            if created:
                created_cnt += 1
            else:
                updated_cnt += 1
    return Response({"created": created_cnt, "updated": updated_cnt})


@api_view(["GET", "POST"])
@parser_classes([JSONParser])
@require_auth
def sc_warehouse_inventory_view(request):
    if request.method == "GET":
        wh_id = request.query_params.get("warehouse_id")
        qs = WarehouseInventory.objects.filter(user=request.user).select_related("warehouse", "product")
        if wh_id:
            qs = qs.filter(warehouse_id=wh_id)
        return Response([
            {
                "id": r.id,
                "warehouse_id": r.warehouse_id,
                "warehouse_name": r.warehouse.name,
                "product_id": r.product_id,
                "sku": r.product.sku,
                "product_name": r.product.product_name,
                "category": r.product.category,
                "on_hand_stock": r.on_hand_stock,
                "reserved_stock": r.reserved_stock,
                "available_stock": r.available_stock,
                "damaged_stock": r.damaged_stock,
                "min_stock_level": r.min_stock_level,
                "safety_stock": r.safety_stock,
                "last_stock_update": r.last_stock_update.isoformat(),
            }
            for r in qs
        ])

    wh_id = request.data.get("warehouse_id")
    sku = (request.data.get("sku") or "").strip()
    if not wh_id or not sku:
        return Response({"error": "warehouse_id and sku are required."}, status=status.HTTP_400_BAD_REQUEST)
    wh = get_object_or_404(Warehouse, id=wh_id, user=request.user)
    prod, _ = Product.objects.get_or_create(user=request.user, sku=sku, defaults={"product_name": request.data.get("product_name") or sku})

    on_hand = max(0.0, float(request.data.get("on_hand_stock", 0) or 0))
    reserved = max(0.0, float(request.data.get("reserved_stock", 0) or 0))
    damaged = request.data.get("damaged_stock")
    min_lvl = request.data.get("min_stock_level")
    safety = request.data.get("safety_stock")

    with transaction.atomic():
        prev = WarehouseInventory.objects.filter(user=request.user, warehouse=wh, product=prod).first()
        delta = on_hand - (prev.on_hand_stock if prev else 0.0)
        inv, _ = WarehouseInventory.objects.update_or_create(
            user=request.user,
            warehouse=wh,
            product=prod,
            defaults={
                "on_hand_stock": on_hand,
                "reserved_stock": reserved,
                "damaged_stock": float(damaged) if damaged not in (None, "") else None,
                "min_stock_level": float(min_lvl) if min_lvl not in (None, "") else None,
                "safety_stock": float(safety) if safety not in (None, "") else None,
            },
        )
        InventoryMovement.objects.create(
            user=request.user,
            warehouse=wh,
            product=prod,
            movement_type="adjustment",
            quantity_delta=delta,
            balance_after=inv.on_hand_stock,
            reference_type="Manual",
            notes=request.data.get("notes") or "Manual warehouse inventory update",
        )
    return Response({"id": inv.id, "available_stock": inv.available_stock, "on_hand_stock": inv.on_hand_stock}, status=status.HTTP_201_CREATED)


@api_view(["GET"])
@require_auth
def sc_inventory_movements_view(request):
    qs = InventoryMovement.objects.filter(user=request.user).select_related("warehouse", "product")[:200]
    return Response([
        {
            "id": m.id,
            "warehouse": m.warehouse.name,
            "sku": m.product.sku,
            "product_name": m.product.product_name,
            "movement_type": m.movement_type,
            "quantity_delta": m.quantity_delta,
            "balance_after": m.balance_after,
            "reference_type": m.reference_type,
            "reference_id": m.reference_id,
            "notes": m.notes,
            "occurred_at": m.occurred_at.isoformat(),
        }
        for m in qs
    ])


@api_view(["GET"])
@require_auth
def sc_transfer_recommendations_view(request):
    return Response({"recommendations": compute_transfer_recommendations(request.user)})


@api_view(["GET", "POST"])
@parser_classes([JSONParser])
@require_auth
def sc_transfers_view(request):
    if request.method == "GET":
        qs = StockTransfer.objects.filter(user=request.user)
        return Response([
            {
                "id": t.id,
                "ref": t.ref,
                "from_warehouse": t.from_warehouse,
                "to_warehouse": t.to_warehouse,
                "sku": t.sku,
                "product_name": t.product_name,
                "qty": t.qty,
                "dispatched_qty": t.dispatched_qty,
                "received_qty": t.received_qty,
                "status": t.status,
                "notes": t.notes,
                "dispatched_at": t.dispatched_at.isoformat() if t.dispatched_at else None,
                "received_at": t.received_at.isoformat() if t.received_at else None,
                "created_at": t.created_at.isoformat(),
            }
            for t in qs
        ])

    from_wh = (request.data.get("from_warehouse") or "").strip()
    to_wh = (request.data.get("to_warehouse") or "").strip()
    sku = (request.data.get("sku") or "").strip()
    qty = max(1, int(request.data.get("qty", 1) or 1))
    if not from_wh or not to_wh or from_wh == to_wh or not sku:
        return Response({"error": "Distinct from_warehouse, to_warehouse, and sku are required."}, status=status.HTTP_400_BAD_REQUEST)

    prod = Product.objects.filter(user=request.user, sku=sku).first()
    ref = f"TRF-{random.randint(100000, 999999)}"
    t = StockTransfer.objects.create(
        user=request.user,
        ref=ref,
        from_warehouse=from_wh,
        to_warehouse=to_wh,
        sku=sku,
        product_name=prod.product_name if prod else sku,
        qty=qty,
        date=timezone.now().strftime("%Y-%m-%d"),
        status="Planned",
        notes=request.data.get("notes") or "",
    )
    return Response({"id": t.id, "ref": t.ref, "status": t.status}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@parser_classes([JSONParser])
@require_auth
def sc_transfer_dispatch_view(request, pk: int):
    t = get_object_or_404(StockTransfer, id=pk, user=request.user)
    if t.status != "Planned":
        return Response({"error": f"Cannot dispatch transfer in '{t.status}' status."}, status=status.HTTP_400_BAD_REQUEST)
    dispatch_qty = max(1, int(request.data.get("dispatched_qty", t.qty) or t.qty))

    with transaction.atomic():
        src_wh = get_object_or_404(Warehouse, user=request.user, name=t.from_warehouse)
        prod = get_object_or_404(Product, user=request.user, sku=t.sku)
        src_inv = WarehouseInventory.objects.filter(user=request.user, warehouse=src_wh, product=prod).first()
        if not src_inv or src_inv.available_stock < dispatch_qty:
            return Response({"error": "Insufficient available stock at source warehouse."}, status=status.HTTP_400_BAD_REQUEST)
        src_inv.on_hand_stock = max(0.0, src_inv.on_hand_stock - dispatch_qty)
        src_inv.save()
        InventoryMovement.objects.create(
            user=request.user,
            warehouse=src_wh,
            product=prod,
            movement_type="transfer_out",
            quantity_delta=-dispatch_qty,
            balance_after=src_inv.on_hand_stock,
            reference_type="StockTransfer",
            reference_id=t.ref,
            notes=f"Dispatched to {t.to_warehouse}",
        )
        t.dispatched_qty = dispatch_qty
        t.status = "In Transit"
        t.dispatched_at = timezone.now()
        t.save()

    return Response({"id": t.id, "status": t.status, "dispatched_qty": t.dispatched_qty})


@api_view(["POST"])
@parser_classes([JSONParser])
@require_auth
def sc_transfer_receive_view(request, pk: int):
    t = get_object_or_404(StockTransfer, id=pk, user=request.user)
    if t.status != "In Transit":
        return Response({"error": f"Transfer must be 'In Transit' to receive (currently '{t.status}')."}, status=status.HTTP_400_BAD_REQUEST)
    rec_qty = max(1, int(request.data.get("received_qty", t.dispatched_qty or t.qty) or (t.dispatched_qty or t.qty)))

    with transaction.atomic():
        dst_wh = get_object_or_404(Warehouse, user=request.user, name=t.to_warehouse)
        prod = get_object_or_404(Product, user=request.user, sku=t.sku)
        dst_inv, _ = WarehouseInventory.objects.get_or_create(
            user=request.user,
            warehouse=dst_wh,
            product=prod,
            defaults={"on_hand_stock": 0.0, "reserved_stock": 0.0},
        )
        dst_inv.on_hand_stock += rec_qty
        dst_inv.save()
        InventoryMovement.objects.create(
            user=request.user,
            warehouse=dst_wh,
            product=prod,
            movement_type="transfer_in",
            quantity_delta=rec_qty,
            balance_after=dst_inv.on_hand_stock,
            reference_type="StockTransfer",
            reference_id=t.ref,
            notes=f"Received from {t.from_warehouse}",
        )
        t.received_qty = rec_qty
        t.status = "Received"
        t.received_at = timezone.now()
        t.save()

    return Response({"id": t.id, "status": t.status, "received_qty": t.received_qty})


# ---------------------------------------------------------------------------
# Phase 3 & 4: Suppliers, Supplier-Products, Replenishment & Performance
# ---------------------------------------------------------------------------

@api_view(["GET", "POST"])
@parser_classes([JSONParser])
@require_auth
def sc_suppliers_view(request):
    if request.method == "GET":
        suppliers = list(Supplier.objects.filter(user=request.user))
        sp_counts: dict[int, int] = {}
        for sp in SupplierProduct.objects.filter(user=request.user):
            sp_counts[sp.supplier_id] = sp_counts.get(sp.supplier_id, 0) + 1
        return Response([
            {
                "id": s.id,
                "code": s.code,
                "name": s.name,
                "contact_name": s.contact_name,
                "email": s.email,
                "phone": s.phone,
                "address": s.address,
                "country": s.country,
                "payment_terms": s.payment_terms,
                "status": s.status,
                "products_supplied_count": sp_counts.get(s.id, 0),
            }
            for s in suppliers
        ])

    name = (request.data.get("name") or "").strip()
    if not name:
        return Response({"error": "Supplier name is required."}, status=status.HTTP_400_BAD_REQUEST)
    code = (request.data.get("code") or f"SUP-{Supplier.objects.filter(user=request.user).count() + 1:03d}").strip()
    if Supplier.objects.filter(user=request.user, code=code).exists():
        return Response({"error": f"Supplier code '{code}' already exists."}, status=status.HTTP_400_BAD_REQUEST)
    s = Supplier.objects.create(
        user=request.user,
        code=code,
        name=name,
        contact_name=(request.data.get("contact_name") or "").strip(),
        email=(request.data.get("email") or "supplier@example.com").strip(),
        phone=(request.data.get("phone") or "+10000000000").strip(),
        address=(request.data.get("address") or "").strip(),
        country=(request.data.get("country") or "USA").strip(),
        payment_terms=(request.data.get("payment_terms") or "").strip(),
        status=request.data.get("status") or "Active",
    )
    return Response({"id": s.id, "code": s.code, "name": s.name, "status": s.status}, status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
@parser_classes([JSONParser])
@require_auth
def sc_supplier_detail_view(request, pk: int):
    sup = get_object_or_404(Supplier, id=pk, user=request.user)
    if request.method == "DELETE":
        sup.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if request.method == "PATCH":
        for f in ("name", "contact_name", "email", "phone", "address", "country", "payment_terms", "status"):
            if f in request.data:
                setattr(sup, f, request.data[f])
        sup.save()

    perf = compute_supplier_performance_metrics(request.user)
    sup_perf = perf["by_code"].get(sup.code, {})
    products = [
        {
            "id": sp.id,
            "sku": sp.product.sku,
            "product_name": sp.product.product_name,
            "unit_cost": sp.unit_cost,
            "stated_lead_time": sp.stated_lead_time,
            "minimum_order_quantity": sp.minimum_order_quantity,
            "order_multiple": sp.order_multiple,
            "planning_lead_time_source": sp.planning_lead_time_source,
            "preferred_planning_lead_time": sp.preferred_planning_lead_time,
        }
        for sp in SupplierProduct.objects.filter(user=request.user, supplier=sup).select_related("product")
    ]
    return Response({
        "supplier": {
            "id": sup.id,
            "code": sup.code,
            "name": sup.name,
            "contact_name": sup.contact_name,
            "email": sup.email,
            "phone": sup.phone,
            "address": sup.address,
            "country": sup.country,
            "payment_terms": sup.payment_terms,
            "status": sup.status,
        },
        "products": products,
        "performance": sup_perf,
    })


@api_view(["GET", "POST"])
@parser_classes([JSONParser])
@require_auth
def sc_supplier_products_view(request):
    if request.method == "GET":
        qs = SupplierProduct.objects.filter(user=request.user).select_related("supplier", "product")
        return Response([
            {
                "id": sp.id,
                "supplier_id": sp.supplier_id,
                "supplier_code": sp.supplier.code,
                "supplier_name": sp.supplier.name,
                "product_id": sp.product_id,
                "sku": sp.product.sku,
                "product_name": sp.product.product_name,
                "unit_cost": sp.unit_cost,
                "stated_lead_time": sp.stated_lead_time,
                "minimum_order_quantity": sp.minimum_order_quantity,
                "order_multiple": sp.order_multiple,
                "currency": sp.currency,
                "is_active": sp.is_active,
                "planning_lead_time_source": sp.planning_lead_time_source,
                "preferred_planning_lead_time": sp.preferred_planning_lead_time,
            }
            for sp in qs
        ])

    sup_id = request.data.get("supplier_id")
    sku = (request.data.get("sku") or "").strip()
    if not sup_id or not sku:
        return Response({"error": "supplier_id and sku are required."}, status=status.HTTP_400_BAD_REQUEST)
    sup = get_object_or_404(Supplier, id=sup_id, user=request.user)
    prod, _ = Product.objects.get_or_create(user=request.user, sku=sku, defaults={"product_name": sku})
    sp, _ = SupplierProduct.objects.update_or_create(
        user=request.user,
        supplier=sup,
        product=prod,
        defaults={
            "unit_cost": float(request.data["unit_cost"]) if request.data.get("unit_cost") not in (None, "") else None,
            "stated_lead_time": int(request.data["stated_lead_time"]) if request.data.get("stated_lead_time") not in (None, "") else None,
            "minimum_order_quantity": max(1, int(request.data.get("minimum_order_quantity", 1) or 1)),
            "order_multiple": max(1, int(request.data.get("order_multiple", 1) or 1)),
            "currency": (request.data.get("currency") or "USD").strip(),
            "planning_lead_time_source": request.data.get("planning_lead_time_source") or "stated",
            "preferred_planning_lead_time": int(request.data["preferred_planning_lead_time"]) if request.data.get("preferred_planning_lead_time") not in (None, "") else None,
        },
    )
    return Response({"id": sp.id, "supplier_code": sup.code, "sku": prod.sku}, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@parser_classes([JSONParser])
@require_auth
def sc_supplier_product_detail_view(request, pk: int):
    sp = get_object_or_404(SupplierProduct, id=pk, user=request.user)
    if request.method == "DELETE":
        sp.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    for f in ("unit_cost", "stated_lead_time", "minimum_order_quantity", "order_multiple", "currency", "is_active", "planning_lead_time_source", "preferred_planning_lead_time"):
        if f in request.data:
            setattr(sp, f, request.data[f])
    sp.save()
    return Response({"id": sp.id, "planning_lead_time_source": sp.planning_lead_time_source})


@api_view(["GET"])
@require_auth
def sc_replenishment_view(request):
    job_id = request.query_params.get("job_id")
    try:
        coverage_days = max(1, min(90, int(request.query_params.get("coverage_days", 14))))
    except (TypeError, ValueError):
        coverage_days = 14
    return Response(compute_supplier_aware_replenishment(request.user, job_id=job_id, coverage_days=coverage_days))


@api_view(["GET"])
@require_auth
def sc_supplier_performance_view(request):
    def _num(key: str, default: float) -> float:
        try:
            return float(request.query_params.get(key, default))
        except (TypeError, ValueError):
            return default

    min_sample = max(1, int(_num("min_sample_size", 3)))
    otd_w = max(0.0, _num("otd_weight", 0.5))
    ful_w = max(0.0, _num("fulfilment_weight", 0.3))
    con_w = max(0.0, _num("consistency_weight", 0.2))
    win_d = max(0, int(_num("window_days", 1)))

    res = compute_supplier_performance_metrics(
        request.user,
        min_sample_size=min_sample,
        otd_weight=otd_w,
        fulfilment_weight=ful_w,
        consistency_weight=con_w,
        window_days=win_d,
    )
    res.pop("by_code", None)
    return Response(res)


@api_view(["GET"])
@require_auth
def sc_delivery_history_view(request):
    pos = PurchaseOrderRecord.objects.filter(user=request.user)[:200]
    return Response([
        {
            "id": p.id,
            "purchase_order_id": p.purchase_order_id,
            "supplier_code": p.supplier_code,
            "product_sku": p.product_sku,
            "warehouse_code": p.warehouse_code,
            "order_date": p.order_date.isoformat() if p.order_date else None,
            "promised_delivery_date": p.promised_delivery_date.isoformat() if p.promised_delivery_date else None,
            "actual_delivery_date": p.actual_delivery_date.isoformat() if p.actual_delivery_date else None,
            "ordered_quantity": p.ordered_quantity,
            "received_quantity": p.received_quantity,
            "status": p.status,
        }
        for p in pos
    ])
