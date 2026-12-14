"""Data Transformation Service: converts validated raw CSV into Universal Internal Schema."""

from __future__ import annotations

import logging
from pathlib import Path
import numpy as np
import pandas as pd
from django.conf import settings

from .schemas import DatasetClassification, StandardField

logger = logging.getLogger(__name__)

UNIVERSAL_SCHEMA_COLUMNS = [
    "date",
    "product_id",
    "quantity",
    "product_name",
    "selling_price",
    "unit_cost",
    "revenue",
    "discount",
    "category",
    "store_id",
    "current_stock",
    "min_stock_level",
    "safety_stock",
]


class DataTransformationService:
    """
    Transforms a mapped raw CSV into the standardized internal schema without mutating
    the original uploaded file. Handles observation calendars explicitly.
    """

    def __init__(self):
        self.processed_dir = Path(settings.MEDIA_ROOT) / "uploads" / "processed"
        self.processed_dir.mkdir(parents=True, exist_ok=True)

    def transform(
        self,
        raw_df: pd.DataFrame,
        resolved_mapping: dict[str, str],
        dataset_id: str | None = None,
    ) -> tuple[pd.DataFrame, dict]:
        """
        Produce a standardized daily product-level DataFrame and transformation metadata.
        Explicitly tracks observed days vs zero-sales days vs missing calendar gaps.
        """
        date_col = resolved_mapping[StandardField.DATE.value]
        pid_col = resolved_mapping[StandardField.PRODUCT_ID.value]
        qty_col = resolved_mapping[StandardField.QUANTITY.value]

        work = pd.DataFrame()
        work["date"] = pd.to_datetime(raw_df[date_col], errors="coerce")
        work["product_id"] = raw_df[pid_col].astype(str).str.strip()
        work["quantity"] = pd.to_numeric(raw_df[qty_col], errors="coerce")

        # Filter only rows with valid required fields (invalid rows were already surfaced in ValidationReport)
        valid_mask = (
            work["date"].notna()
            & work["product_id"].ne("")
            & work["product_id"].str.lower().ne("nan")
            & work["quantity"].notna()
            & (work["quantity"] >= 0)
        )
        work = work.loc[valid_mask].copy()
        if work.empty:
            raise ValueError("No valid rows available for transformation.")

        idx = work.index
        name_col = resolved_mapping.get(StandardField.PRODUCT_NAME.value)
        price_col = resolved_mapping.get(StandardField.SELLING_PRICE.value)
        rev_col = resolved_mapping.get(StandardField.REVENUE.value)
        disc_col = resolved_mapping.get(StandardField.DISCOUNT.value)
        cat_col = resolved_mapping.get(StandardField.CATEGORY.value)
        store_col = resolved_mapping.get(StandardField.STORE_ID.value)
        wh_col = resolved_mapping.get(StandardField.WAREHOUSE_ID.value)
        stock_col = resolved_mapping.get(StandardField.CURRENT_STOCK.value)
        cost_col = resolved_mapping.get(StandardField.UNIT_COST.value)
        min_stock_col = resolved_mapping.get(StandardField.MIN_STOCK_LEVEL.value)
        safety_col = resolved_mapping.get(StandardField.SAFETY_STOCK.value)

        work["product_name"] = raw_df.loc[idx, name_col].fillna(work["product_id"]).astype(str).str.strip() if name_col else work["product_id"]
        work["category"] = raw_df.loc[idx, cat_col].fillna("General").astype(str).str.strip() if cat_col else "General"
        work["store_id"] = raw_df.loc[idx, store_col].fillna("MAIN_STORE").astype(str).str.strip() if store_col else "MAIN_STORE"
        has_warehouse_id = bool(wh_col is not None and raw_df.loc[idx, wh_col].notna().any())
        if wh_col:
            work["warehouse_id"] = raw_df.loc[idx, wh_col].fillna("").astype(str).str.strip()
        else:
            work["warehouse_id"] = ""
        work["selling_price"] = pd.to_numeric(raw_df.loc[idx, price_col], errors="coerce") if price_col else np.nan
        work["unit_cost"] = pd.to_numeric(raw_df.loc[idx, cost_col], errors="coerce") if cost_col else np.nan
        work["revenue"] = pd.to_numeric(raw_df.loc[idx, rev_col], errors="coerce") if rev_col else np.nan
        work["discount"] = pd.to_numeric(raw_df.loc[idx, disc_col], errors="coerce").fillna(0.0) if disc_col else 0.0
        work["current_stock"] = pd.to_numeric(raw_df.loc[idx, stock_col], errors="coerce") if stock_col else np.nan
        work["min_stock_level"] = pd.to_numeric(raw_df.loc[idx, min_stock_col], errors="coerce") if min_stock_col else np.nan
        work["safety_stock"] = pd.to_numeric(raw_df.loc[idx, safety_col], errors="coerce") if safety_col else np.nan

        has_real_price = bool(
            (price_col is not None and work["selling_price"].notna().any())
            or (rev_col is not None and work["revenue"].notna().any())
        )

        # Derive selling_price from revenue/quantity if price is missing
        if work["selling_price"].isna().all() and not work["revenue"].isna().all():
            safe_qty = work["quantity"].replace(0, np.nan)
            work["selling_price"] = (work["revenue"] / safe_qty).round(2)

        work["selling_price"] = work["selling_price"].fillna(0.0).clip(lower=0.0)
        if work["revenue"].isna().all():
            work["revenue"] = (work["quantity"] * work["selling_price"] - work["discount"]).clip(lower=0.0)
        else:
            work["revenue"] = work["revenue"].fillna(work["quantity"] * work["selling_price"]).clip(lower=0.0)

        # Aggregate transaction-level records into daily product-level (or product-warehouse) sales.
        # For stock/threshold snapshots, take the latest valid observation (never sum).
        group_keys = ["product_id", "warehouse_id", "date"] if has_warehouse_id else ["product_id", "date"]
        if has_warehouse_id:
            work["warehouse_id"] = work["warehouse_id"].replace("", "UNSPECIFIED")

        daily = (
            work.groupby(group_keys, as_index=False)
            .agg(
                quantity=("quantity", "sum"),
                revenue=("revenue", "sum"),
                discount=("discount", "sum"),
                selling_price=("selling_price", "mean"),
                unit_cost=("unit_cost", "last"),
                product_name=("product_name", "last"),
                category=("category", "last"),
                store_id=("store_id", "last"),
                current_stock=("current_stock", "last"),
                min_stock_level=("min_stock_level", "last"),
                safety_stock=("safety_stock", "last"),
            )
        )
        daily["observation_status"] = np.where(daily["quantity"] == 0, "zero_sales", "observed")

        # Establish explicit observation calendar without blindly pretending missing dates = 0 demand
        min_date = daily["date"].min()
        max_date = daily["date"].max()
        all_dates = pd.date_range(min_date, max_date, freq="D")
        products = daily["product_id"].unique()

        entity_keys = ["product_id", "warehouse_id"] if has_warehouse_id else ["product_id"]
        meta_cols = entity_keys + [
            "product_name", "category", "store_id",
            "selling_price", "unit_cost", "current_stock",
            "min_stock_level", "safety_stock",
        ]
        latest_meta = (
            daily.sort_values("date")
            .groupby(entity_keys, as_index=False)
            .last()[meta_cols]
        )

        if has_warehouse_id:
            wh_pairs = daily[["product_id", "warehouse_id"]].drop_duplicates()
            date_df = pd.DataFrame({"date": all_dates})
            grid = wh_pairs.merge(date_df, how="cross")
            merged = grid.merge(
                daily[["product_id", "warehouse_id", "date", "quantity", "revenue", "discount", "observation_status"]],
                on=["product_id", "warehouse_id", "date"],
                how="left",
            )
            merged = merged.merge(latest_meta, on=["product_id", "warehouse_id"], how="left")
        else:
            grid = pd.MultiIndex.from_product([products, all_dates], names=["product_id", "date"]).to_frame(index=False)
            merged = grid.merge(
                daily[["product_id", "date", "quantity", "revenue", "discount", "observation_status"]],
                on=["product_id", "date"],
                how="left",
            )
            merged = merged.merge(latest_meta, on="product_id", how="left")

        missing_gap_mask = merged["observation_status"].isna()
        missing_calendar_days = int(missing_gap_mask.sum())
        merged["observation_status"] = merged["observation_status"].fillna("missing_calendar_gap")

        # Explicit calendar gap policy: preserve non-negative numeric series for time-series models
        # while flagging missing_calendar_gap rows in observation_status and metadata.
        merged["quantity"] = merged["quantity"].fillna(0.0).astype(float)
        merged["revenue"] = merged["revenue"].fillna(0.0).astype(float)
        merged["discount"] = merged["discount"].fillna(0.0).astype(float)
        merged["selling_price"] = merged["selling_price"].fillna(0.0).round(2)

        # Never invent missing stock or threshold values
        has_real_stock = bool(stock_col is not None and merged["current_stock"].notna().any())
        has_unit_cost = bool(cost_col is not None and merged["unit_cost"].notna().any())
        has_min_stock = bool(min_stock_col is not None and merged["min_stock_level"].notna().any())
        has_safety_stock = bool(safety_col is not None and merged["safety_stock"].notna().any())

        sort_cols = ["product_id", "warehouse_id", "date"] if has_warehouse_id else ["product_id", "date"]
        merged = merged.sort_values(sort_cols).reset_index(drop=True)

        processed_path = ""
        if dataset_id:
            out_path = self.processed_dir / f"{dataset_id}_standardized.csv"
            save_cols = UNIVERSAL_SCHEMA_COLUMNS + (["warehouse_id"] if has_warehouse_id else []) + ["observation_status"]
            merged[save_cols].to_csv(out_path, index=False)
            processed_path = str(out_path)
            logger.info("Saved standardized dataset (%d rows) to %s", len(merged), out_path)

        meta = {
            "num_rows": int(len(merged)),
            "num_skus": int(len(products)),
            "num_days": int(len(all_dates)),
            "date_start": min_date.strftime("%Y-%m-%d"),
            "date_end": max_date.strftime("%Y-%m-%d"),
            "categories": sorted(merged["category"].unique().tolist()),
            "has_real_stock": has_real_stock,
            "has_real_price": has_real_price,
            "has_unit_cost": has_unit_cost,
            "has_min_stock_level": has_min_stock,
            "has_safety_stock": has_safety_stock,
            "has_warehouse_id": has_warehouse_id,
            "observed_days": int((merged["observation_status"] == "observed").sum()),
            "explicit_zero_days": int((merged["observation_status"] == "zero_sales").sum()),
            "missing_calendar_days": missing_calendar_days,
            "calendar_policy": "explicit_calendar_with_gap_tracking",
            "processed_file_path": processed_path,
        }
        return merged, meta

    @staticmethod
    def to_forecaster_df(standardized_df: pd.DataFrame) -> pd.DataFrame:
        """Adapt Universal Internal Schema DataFrame to the columns expected by ml_engine.forecaster."""
        df = pd.DataFrame({
            "date": pd.to_datetime(standardized_df["date"]),
            "sku": standardized_df["product_id"].astype(str),
            "sales": standardized_df["quantity"].astype(float),
            "product_name": standardized_df["product_name"].astype(str),
            "category": standardized_df["category"].astype(str),
            "store_id": standardized_df["store_id"].astype(str),
            "warehouse_id": standardized_df["warehouse_id"].astype(str) if "warehouse_id" in standardized_df.columns else "",
            "price": standardized_df["selling_price"].astype(float),
            "unit_cost": pd.to_numeric(standardized_df["unit_cost"], errors="coerce") if "unit_cost" in standardized_df.columns else np.nan,
            "current_stock": pd.to_numeric(standardized_df["current_stock"], errors="coerce") if "current_stock" in standardized_df.columns else np.nan,
            "min_stock_level": pd.to_numeric(standardized_df["min_stock_level"], errors="coerce") if "min_stock_level" in standardized_df.columns else np.nan,
            "safety_stock": pd.to_numeric(standardized_df["safety_stock"], errors="coerce") if "safety_stock" in standardized_df.columns else np.nan,
        })
        return df.sort_values(["sku", "date"]).reset_index(drop=True)

    def transform_for_category(
        self,
        raw_df: pd.DataFrame,
        resolved_mapping: dict[str, str],
        classification: str,
        dataset_id: str | None = None,
    ) -> tuple[pd.DataFrame, dict]:
        """Standardize any supported dataset category without mutating the raw file."""
        if classification == DatasetClassification.SALES_HISTORY.value:
            return self.transform(raw_df, resolved_mapping, dataset_id=dataset_id)

        out = pd.DataFrame(index=raw_df.index)
        for target_field, src_col in resolved_mapping.items():
            if target_field == StandardField.UNMAPPED.value or src_col not in raw_df.columns:
                continue
            series = raw_df[src_col]
            if target_field in (
                StandardField.DATE.value,
                StandardField.ORDER_DATE.value,
                StandardField.PROMISED_DELIVERY_DATE.value,
                StandardField.ACTUAL_DELIVERY_DATE.value,
                StandardField.START_DATE.value,
                StandardField.END_DATE.value,
            ):
                out[target_field] = pd.to_datetime(series, errors="coerce")
            elif target_field in (
                StandardField.SELLING_PRICE.value,
                StandardField.UNIT_COST.value,
                StandardField.DISCOUNT.value,
                StandardField.OPENING_STOCK.value,
                StandardField.CLOSING_STOCK.value,
                StandardField.AVAILABLE_STOCK.value,
                StandardField.RESERVED_STOCK.value,
                StandardField.DAMAGED_STOCK.value,
                StandardField.STOCK_ADJUSTMENT.value,
                StandardField.STATED_LEAD_TIME.value,
                StandardField.MINIMUM_ORDER_QUANTITY.value,
                StandardField.ORDER_MULTIPLE.value,
                StandardField.ORDERED_QUANTITY.value,
                StandardField.RECEIVED_QUANTITY.value,
                StandardField.MIN_STOCK_LEVEL.value,
                StandardField.SAFETY_STOCK.value,
            ):
                out[target_field] = pd.to_numeric(series, errors="coerce")
            else:
                out[target_field] = series.where(series.notna(), None)
                out[target_field] = out[target_field].apply(lambda v: str(v).strip() if v is not None else None)

        out = out.dropna(how="all").reset_index(drop=True)
        processed_path = ""
        if dataset_id and not out.empty:
            out_path = self.processed_dir / f"{dataset_id}_standardized.csv"
            out.to_csv(out_path, index=False)
            processed_path = str(out_path)

        meta = {
            "classification": classification,
            "num_rows": int(len(out)),
            "columns": list(out.columns),
            "processed_file_path": processed_path,
        }
        return out, meta
