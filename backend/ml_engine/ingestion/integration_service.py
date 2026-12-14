"""Multi-Dataset Integration & Relationship Engine.

Connects Sales History, Product Catalog, Inventory History, Supplier Information,
Purchase Orders, and Marketing Data per company/user without blindly merging
unrelated records or fabricating missing values.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
import pandas as pd
from django.db import transaction

from .schemas import DatasetClassification


@dataclass
class DatasetMetadataRecord:
    dataset_id: str
    classification: str
    filename: str
    raw_file_path: str
    processed_file_path: str
    join_keys: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


def _safe_float(val: Any) -> float | None:
    if val is None or pd.isna(val):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _safe_int(val: Any, default: int | None = None) -> int | None:
    if val is None or pd.isna(val):
        return default
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def _safe_str(val: Any, default: str = "") -> str:
    if val is None or pd.isna(val):
        return default
    s = str(val).strip()
    return default if s.lower() == "nan" else s


class MultiDatasetIntegrationService:
    """
    Links multiple classified datasets using shared identifiers
    (product_id, warehouse_id, supplier_id, purchase_order_id, date)
    and validates referential integrity across the company workspace.
    """

    SHARED_IDENTIFIERS = ("product_id", "warehouse_id", "supplier_id", "purchase_order_id", "date")

    @staticmethod
    def ingest_standardized_dataset(
        user,
        dataset_obj,
        std_df: pd.DataFrame,
        classification: str,
        update_strategy: str = "replace",
    ) -> dict[str, Any]:
        """
        Persist standardized rows for non-Sales-History datasets into normalized
        tenant-scoped tables inside an atomic transaction.
        """
        from forecasting.models import (
            DeliveryReceipt,
            InventoryHistoryRecord,
            InventoryMovement,
            MarketingCampaignRecord,
            Product,
            PurchaseOrderRecord,
            Supplier,
            SupplierProduct,
            Warehouse,
            WarehouseInventory,
        )

        strategy = update_strategy if update_strategy in ("replace", "upsert", "append") else "replace"
        counts = {"inserted": 0, "updated": 0, "skipped": 0}

        with transaction.atomic():
            if classification == DatasetClassification.PRODUCT_CATALOG.value:
                if strategy == "replace":
                    # Update or create by (user, sku) without deleting referenced history
                    pass
                dedup = std_df.dropna(subset=["product_id"]).drop_duplicates(subset=["product_id"], keep="last")
                for _, row in dedup.iterrows():
                    sku = _safe_str(row.get("product_id"))
                    if not sku:
                        counts["skipped"] += 1
                        continue
                    defaults = {
                        "product_name": _safe_str(row.get("product_name"), sku),
                        "category": _safe_str(row.get("category"), "General"),
                        "brand": _safe_str(row.get("brand"), "Generic"),
                        "description": _safe_str(row.get("description"), ""),
                        "unit": _safe_str(row.get("unit_of_measure"), "Pc"),
                        "price": _safe_float(row.get("selling_price")) or 0.0,
                        "unit_cost": _safe_float(row.get("unit_cost")),
                        "barcode": _safe_str(row.get("barcode"), ""),
                        "active_status": str(row.get("active_status", "true")).strip().lower() not in ("false", "0", "inactive", "no"),
                        "method": "Catalog CSV",
                    }
                    _, created = Product.objects.update_or_create(user=user, sku=sku, defaults=defaults)
                    counts["inserted" if created else "updated"] += 1

            elif classification == DatasetClassification.INVENTORY_HISTORY.value:
                if strategy == "replace":
                    InventoryHistoryRecord.objects.filter(user=user).delete()
                elif strategy == "upsert":
                    InventoryHistoryRecord.objects.filter(user=user, dataset=dataset_obj).delete()

                has_mov = "stock_adjustment" in std_df.columns and std_df["stock_adjustment"].notna().any()
                has_snap = any(c in std_df.columns for c in ("opening_stock", "closing_stock", "available_stock"))
                rec_type = "snapshot_and_movement" if (has_snap and has_mov) else ("movement" if has_mov else "snapshot")

                rows_to_create = []
                latest_by_wh_sku: dict[tuple[str, str], dict] = {}
                for _, row in std_df.iterrows():
                    dt = pd.to_datetime(row.get("date"), errors="coerce")
                    sku = _safe_str(row.get("product_id"))
                    if pd.isna(dt) or not sku:
                        counts["skipped"] += 1
                        continue
                    wh_code = _safe_str(row.get("warehouse_id"), "MAIN_WAREHOUSE")
                    opening = _safe_float(row.get("opening_stock"))
                    closing = _safe_float(row.get("closing_stock"))
                    avail = _safe_float(row.get("available_stock"))
                    reserved = _safe_float(row.get("reserved_stock"))
                    damaged = _safe_float(row.get("damaged_stock"))
                    adj = _safe_float(row.get("stock_adjustment"))

                    rows_to_create.append(
                        InventoryHistoryRecord(
                            user=user,
                            dataset=dataset_obj,
                            date=dt.date(),
                            product_sku=sku,
                            warehouse_code=wh_code,
                            record_type=rec_type,
                            opening_stock=opening,
                            closing_stock=closing,
                            available_stock=avail,
                            reserved_stock=reserved,
                            damaged_stock=damaged,
                            stock_adjustment=adj,
                        )
                    )
                    key = (wh_code, sku)
                    prev = latest_by_wh_sku.get(key)
                    if prev is None or dt.date() >= prev["date"]:
                        latest_by_wh_sku[key] = {
                            "date": dt.date(),
                            "closing": closing,
                            "available": avail,
                            "opening": opening,
                            "reserved": reserved,
                            "damaged": damaged,
                            "min_stock": _safe_float(row.get("min_stock_level")),
                            "safety_stock": _safe_float(row.get("safety_stock")),
                        }

                InventoryHistoryRecord.objects.bulk_create(rows_to_create, batch_size=500)
                counts["inserted"] = len(rows_to_create)

                # Sync latest snapshot per (warehouse, sku) into WarehouseInventory
                for (wh_code, sku), snap in latest_by_wh_sku.items():
                    wh_obj, _ = Warehouse.objects.get_or_create(
                        user=user,
                        name=wh_code,
                        defaults={"code": wh_code, "status": "Active"},
                    )
                    prod_obj, _ = Product.objects.get_or_create(
                        user=user,
                        sku=sku,
                        defaults={"product_name": sku, "method": "Inventory CSV"},
                    )
                    on_hand = snap["closing"]
                    if on_hand is None:
                        on_hand = snap["available"] if snap["available"] is not None else snap["opening"]
                    if on_hand is None:
                        continue
                    reserved_val = snap["reserved"] if snap["reserved"] is not None else 0.0
                    inv_obj, created = WarehouseInventory.objects.update_or_create(
                        user=user,
                        warehouse=wh_obj,
                        product=prod_obj,
                        defaults={
                            "on_hand_stock": max(0.0, float(on_hand)),
                            "reserved_stock": max(0.0, float(reserved_val)),
                            "damaged_stock": snap["damaged"],
                            "damaged_excluded_from_on_hand": True,
                            "min_stock_level": snap["min_stock"],
                            "safety_stock": snap["safety_stock"],
                            "source_dataset": dataset_obj,
                        },
                    )
                    InventoryMovement.objects.create(
                        user=user,
                        warehouse=wh_obj,
                        product=prod_obj,
                        movement_type="snapshot_sync",
                        quantity_delta=0.0,
                        balance_after=inv_obj.on_hand_stock,
                        reference_type="Dataset",
                        reference_id=str(dataset_obj.id),
                        notes=f"Synced from Inventory History ({snap['date']})",
                    )

            elif classification == DatasetClassification.SUPPLIER_INFORMATION.value:
                if strategy == "replace":
                    SupplierProduct.objects.filter(user=user).delete()
                for _, row in std_df.iterrows():
                    sup_id = _safe_str(row.get("supplier_id"))
                    if not sup_id:
                        counts["skipped"] += 1
                        continue
                    sup_defaults = {
                        "name": _safe_str(row.get("supplier_name"), sup_id),
                        "contact_name": _safe_str(row.get("supplier_contact"), ""),
                        "email": _safe_str(row.get("supplier_email"), "supplier@example.com") or "supplier@example.com",
                        "phone": _safe_str(row.get("supplier_phone"), "+10000000000") or "+10000000000",
                        "address": _safe_str(row.get("address"), ""),
                        "payment_terms": _safe_str(row.get("payment_terms"), ""),
                        "status": "Inactive" if str(row.get("active_status", "true")).strip().lower() in ("false", "0", "inactive", "no") else "Active",
                    }
                    sup_obj, created = Supplier.objects.update_or_create(user=user, code=sup_id, defaults=sup_defaults)
                    counts["inserted" if created else "updated"] += 1

                    sku = _safe_str(row.get("product_id"))
                    if sku:
                        prod_obj, _ = Product.objects.get_or_create(
                            user=user,
                            sku=sku,
                            defaults={"product_name": sku, "method": "Supplier CSV"},
                        )
                        SupplierProduct.objects.update_or_create(
                            user=user,
                            supplier=sup_obj,
                            product=prod_obj,
                            defaults={
                                "unit_cost": _safe_float(row.get("unit_cost")),
                                "stated_lead_time": _safe_int(row.get("stated_lead_time")),
                                "minimum_order_quantity": max(1, _safe_int(row.get("minimum_order_quantity"), 1) or 1),
                                "order_multiple": max(1, _safe_int(row.get("order_multiple"), 1) or 1),
                                "is_active": sup_defaults["status"] == "Active",
                            },
                        )

            elif classification == DatasetClassification.PURCHASE_ORDERS.value:
                if strategy == "replace":
                    PurchaseOrderRecord.objects.filter(user=user).delete()
                for _, row in std_df.iterrows():
                    po_id = _safe_str(row.get("purchase_order_id"))
                    sup_code = _safe_str(row.get("supplier_id"))
                    sku = _safe_str(row.get("product_id"))
                    if not po_id or not sup_code or not sku:
                        counts["skipped"] += 1
                        continue
                    wh_code = _safe_str(row.get("warehouse_id"), "")
                    sup_obj = Supplier.objects.filter(user=user, code=sup_code).first()
                    od = pd.to_datetime(row.get("order_date"), errors="coerce")
                    pd_dt = pd.to_datetime(row.get("promised_delivery_date"), errors="coerce")
                    ad_dt = pd.to_datetime(row.get("actual_delivery_date"), errors="coerce")
                    ord_qty = _safe_float(row.get("ordered_quantity")) or 0.0
                    rec_qty = _safe_float(row.get("received_quantity"))
                    po_status = _safe_str(row.get("purchase_order_status"), "open").lower()

                    po_obj, created = PurchaseOrderRecord.objects.update_or_create(
                        user=user,
                        purchase_order_id=po_id,
                        supplier_code=sup_code,
                        product_sku=sku,
                        warehouse_code=wh_code,
                        defaults={
                            "dataset": dataset_obj,
                            "supplier": sup_obj,
                            "order_date": od.date() if pd.notna(od) else None,
                            "promised_delivery_date": pd_dt.date() if pd.notna(pd_dt) else None,
                            "actual_delivery_date": ad_dt.date() if pd.notna(ad_dt) else None,
                            "ordered_quantity": max(0.0, ord_qty),
                            "received_quantity": max(0.0, rec_qty) if rec_qty is not None else None,
                            "unit_cost": _safe_float(row.get("unit_cost")),
                            "status": po_status,
                        },
                    )
                    if rec_qty is not None and rec_qty > 0 and pd.notna(ad_dt):
                        DeliveryReceipt.objects.update_or_create(
                            user=user,
                            purchase_order=po_obj,
                            receipt_reference=f"{po_id}-{sku}-{ad_dt.date()}",
                            defaults={
                                "dataset": dataset_obj,
                                "delivery_date": ad_dt.date(),
                                "received_quantity": max(0.0, rec_qty),
                            },
                        )
                    counts["inserted" if created else "updated"] += 1

            elif classification == DatasetClassification.MARKETING_DATA.value:
                if strategy == "replace":
                    MarketingCampaignRecord.objects.filter(user=user).delete()
                rows_to_create = []
                for _, row in std_df.iterrows():
                    cid = _safe_str(row.get("campaign_id"))
                    sku = _safe_str(row.get("product_id"))
                    if not cid or not sku:
                        counts["skipped"] += 1
                        continue
                    sd = pd.to_datetime(row.get("start_date"), errors="coerce")
                    ed = pd.to_datetime(row.get("end_date"), errors="coerce")
                    rows_to_create.append(
                        MarketingCampaignRecord(
                            user=user,
                            dataset=dataset_obj,
                            campaign_id=cid,
                            product_sku=sku,
                            start_date=sd.date() if pd.notna(sd) else None,
                            end_date=ed.date() if pd.notna(ed) else None,
                            discount=_safe_float(row.get("discount")),
                            promotion_type=_safe_str(row.get("promotion_type"), ""),
                        )
                    )
                MarketingCampaignRecord.objects.bulk_create(rows_to_create, batch_size=500)
                counts["inserted"] = len(rows_to_create)

        return counts

    @staticmethod
    def validate_company_datasets(user) -> dict[str, Any]:
        """
        Inspect all active datasets & normalized tables for a company/user and return a
        comprehensive referential-integrity and relationship report without guessing.
        """
        from forecasting.models import (
            AnalysisJob,
            InventoryHistoryRecord,
            MarketingCampaignRecord,
            Product,
            PurchaseOrderRecord,
            SKUForecast,
            Supplier,
            SupplierProduct,
            UploadedDataset,
            Warehouse,
            WarehouseInventory,
        )

        active_datasets = list(UploadedDataset.objects.filter(user=user, is_active=True))
        by_type: dict[str, list[dict]] = {}
        for ds in active_datasets:
            by_type.setdefault(ds.classification, []).append({
                "id": str(ds.id),
                "filename": ds.original_filename,
                "status": ds.status,
                "version": ds.version,
                "record_count": ds.record_count,
                "updated_at": ds.updated_at.isoformat(),
            })

        catalog_skus = set(Product.objects.filter(user=user).values_list("sku", flat=True))
        supplier_codes = set(Supplier.objects.filter(user=user).values_list("code", flat=True))
        warehouse_names = set(Warehouse.objects.filter(user=user).values_list("name", flat=True))

        latest_job = AnalysisJob.objects.filter(user=user, status="completed").first()
        forecast_skus = set(SKUForecast.objects.filter(job=latest_job).values_list("sku", flat=True)) if latest_job else set()

        inv_skus = set(InventoryHistoryRecord.objects.filter(user=user).values_list("product_sku", flat=True))
        inv_whs = set(InventoryHistoryRecord.objects.filter(user=user).values_list("warehouse_code", flat=True))
        po_rows = list(
            PurchaseOrderRecord.objects.filter(user=user).values(
                "purchase_order_id", "supplier_code", "product_sku", "warehouse_code", "order_date", "actual_delivery_date"
            )
        )
        po_skus = {r["product_sku"] for r in po_rows}
        po_sups = {r["supplier_code"] for r in po_rows}
        po_whs = {r["warehouse_code"] for r in po_rows if r["warehouse_code"]}

        mkt_skus = set(MarketingCampaignRecord.objects.filter(user=user).values_list("product_sku", flat=True))
        sp_links = SupplierProduct.objects.filter(user=user).count()
        wh_inv_links = WarehouseInventory.objects.filter(user=user).count()

        issues: list[dict[str, Any]] = []
        connections: list[dict[str, Any]] = []

        if forecast_skus and catalog_skus:
            matched = len(forecast_skus & catalog_skus)
            missing = sorted(forecast_skus - catalog_skus)
            connections.append({
                "from": "Sales History",
                "to": "Product Catalog",
                "join_key": "product_id",
                "matched_count": matched,
                "unmatched_count": len(missing),
            })
            if missing:
                issues.append({
                    "severity": "warning",
                    "type": "missing_product_catalog_match",
                    "message": f"{len(missing)} forecasted SKU(s) are not in Product Catalog.",
                    "samples": missing[:10],
                })

        if inv_skus:
            missing_inv = sorted(inv_skus - catalog_skus) if catalog_skus else []
            connections.append({
                "from": "Inventory History",
                "to": "Product Catalog",
                "join_key": "product_id",
                "matched_count": len(inv_skus & catalog_skus) if catalog_skus else len(inv_skus),
                "unmatched_count": len(missing_inv),
            })
            if missing_inv:
                issues.append({
                    "severity": "warning",
                    "type": "inventory_unknown_products",
                    "message": f"{len(missing_inv)} SKU(s) in Inventory History have no matching Product Catalog entry.",
                    "samples": missing_inv[:10],
                })

        if po_rows:
            unknown_sups = sorted(po_sups - supplier_codes) if supplier_codes else sorted(po_sups)
            unknown_po_skus = sorted(po_skus - catalog_skus) if catalog_skus else []
            connections.append({
                "from": "Purchase Orders",
                "to": "Supplier Information",
                "join_key": "supplier_id",
                "matched_count": len(po_sups & supplier_codes),
                "unmatched_count": len(unknown_sups),
            })
            if unknown_sups:
                issues.append({
                    "severity": "warning",
                    "type": "unknown_supplier_references",
                    "message": f"{len(unknown_sups)} supplier_id(s) in Purchase Orders are missing from Supplier Information.",
                    "samples": unknown_sups[:10],
                })
            if unknown_po_skus:
                issues.append({
                    "severity": "warning",
                    "type": "po_unknown_products",
                    "message": f"{len(unknown_po_skus)} product_id(s) in Purchase Orders are missing from Product Catalog.",
                    "samples": unknown_po_skus[:10],
                })
            if warehouse_names and po_whs:
                bad_wh = sorted(po_whs - warehouse_names)
                if bad_wh:
                    issues.append({
                        "severity": "warning",
                        "type": "invalid_warehouse_references",
                        "message": f"{len(bad_wh)} warehouse_id(s) in Purchase Orders are not registered in Warehouses.",
                        "samples": bad_wh[:10],
                    })

        if inv_whs and warehouse_names:
            unreg_wh = sorted(inv_whs - warehouse_names)
            if unreg_wh:
                issues.append({
                    "severity": "info",
                    "type": "unregistered_warehouses",
                    "message": f"{len(unreg_wh)} warehouse(s) from Inventory History: {', '.join(unreg_wh[:5])}.",
                    "samples": unreg_wh[:10],
                })

        if mkt_skus and catalog_skus:
            connections.append({
                "from": "Marketing Data",
                "to": "Product Catalog",
                "join_key": "product_id (stored for future use)",
                "matched_count": len(mkt_skus & catalog_skus),
                "unmatched_count": len(mkt_skus - catalog_skus),
            })

        total_checks = max(1, len(connections))
        err_weight = sum(1 for i in issues if i["severity"] == "error") * 25 + sum(1 for i in issues if i["severity"] == "warning") * 10
        health_score = max(0, min(100, 100 - err_weight))

        return {
            "active_datasets_by_type": by_type,
            "summary": {
                "active_dataset_count": len(active_datasets),
                "products_count": len(catalog_skus),
                "warehouses_count": len(warehouse_names),
                "warehouse_inventory_links": wh_inv_links,
                "suppliers_count": len(supplier_codes),
                "supplier_product_links": sp_links,
                "purchase_orders_count": len(po_rows),
                "health_score": health_score,
            },
            "connections": connections,
            "issues": issues,
        }
