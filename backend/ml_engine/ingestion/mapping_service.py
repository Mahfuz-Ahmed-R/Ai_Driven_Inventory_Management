"""Isolated LLM Column Mapping & Semantic Understanding Service (Gemini API + Pydantic)."""

from __future__ import annotations

import json
import logging
import os
import re

from .schemas import (
    ColumnMappingItem,
    DATASET_REQUIRED_FIELDS,
    DatasetClassification,
    GeminiAnalysisResult,
    REQUIRED_STANDARD_FIELDS,
    StandardField,
)

logger = logging.getLogger(__name__)

# Deterministic alias dictionary used both for fallback and cross-checking
COLUMN_ALIASES: dict[str, list[str]] = {
    StandardField.TRANSACTION_ID.value: [
        "transaction_id", "tx_id", "trans_id", "invoice_no", "receipt_id", "sale_id",
    ],
    StandardField.DATE.value: [
        "date", "day", "transaction_date", "trans_dt", "sales_date",
        "tx_date", "invoice_date", "snapshot_date", "stock_date", "timestamp", "ds", "dt", "period",
    ],
    StandardField.PRODUCT_ID.value: [
        "product_id", "sku", "item_code", "material_ref", "item_id", "product_code",
        "sku_id", "prod_id", "article_id", "item", "product",
    ],
    StandardField.QUANTITY.value: [
        "quantity", "qty", "units_sold", "sales", "sold", "demand", "qty_sold",
        "quantity_sold", "units", "volume", "y",
    ],
    StandardField.PRODUCT_NAME.value: [
        "product_name", "item_name", "sku_name", "product_title", "title",
    ],
    StandardField.SELLING_PRICE.value: [
        "selling_price", "unit_price", "price", "sell_price", "sale_price", "retail_price", "mrp",
    ],
    StandardField.REVENUE.value: [
        "revenue", "total_sales", "sales_amount", "amount", "gross_sales", "net_sales", "total_price", "line_total",
    ],
    StandardField.DISCOUNT.value: [
        "discount", "discount_amount", "discount_pct", "promo_discount", "rebate",
    ],
    StandardField.CATEGORY.value: [
        "category", "cat_id", "dept_id", "department", "cat", "product_category", "group",
    ],
    StandardField.STORE_ID.value: [
        "store_id", "store", "branch", "outlet", "shop_id",
    ],
    StandardField.WAREHOUSE_ID.value: [
        "warehouse_id", "warehouse", "wh_id", "warehouse_code", "warehouse_name", "depot", "fc_id", "location_id",
    ],
    StandardField.CURRENT_STOCK.value: [
        "current_stock", "on_hand", "stock", "instock", "qty_on_hand", "on_hand_qty", "stock_on_hand",
    ],
    StandardField.UNIT_COST.value: [
        "unit_cost", "cost", "cost_price", "cogs", "purchase_cost", "wholesale_cost",
    ],
    StandardField.MIN_STOCK_LEVEL.value: [
        "min_stock_level", "minimum_stock", "min_stock", "min_qty", "reorder_threshold", "min_level",
    ],
    StandardField.SAFETY_STOCK.value: [
        "safety_stock", "buffer_stock", "safety_buffer", "safety_qty",
    ],
    # Product Catalog
    StandardField.BRAND.value: ["brand", "brand_name", "manufacturer", "make"],
    StandardField.DESCRIPTION.value: ["description", "product_description", "details", "desc"],
    StandardField.UNIT_OF_MEASURE.value: ["unit_of_measure", "uom", "unit", "pack_unit"],
    StandardField.BARCODE.value: ["barcode", "upc", "ean", "gtin", "isbn"],
    StandardField.ACTIVE_STATUS.value: ["active_status", "is_active", "status", "active"],
    # Inventory History
    StandardField.OPENING_STOCK.value: ["opening_stock", "beginning_stock", "start_stock", "opening_qty"],
    StandardField.CLOSING_STOCK.value: ["closing_stock", "ending_stock", "end_stock", "closing_qty"],
    StandardField.AVAILABLE_STOCK.value: ["available_stock", "available_qty", "available_quantity", "available_inventory"],
    StandardField.RESERVED_STOCK.value: ["reserved_stock", "allocated_stock", "committed_stock", "reserved_qty"],
    StandardField.DAMAGED_STOCK.value: ["damaged_stock", "damaged_qty", "shrinkage", "spoiled_qty"],
    StandardField.STOCK_ADJUSTMENT.value: ["stock_adjustment", "adjustment_qty", "adjustment", "movement_qty"],
    # Supplier Information
    StandardField.SUPPLIER_ID.value: ["supplier_id", "vendor_id", "supplier_code", "vendor_code"],
    StandardField.SUPPLIER_NAME.value: ["supplier_name", "vendor_name", "supplier", "vendor"],
    StandardField.SUPPLIER_CONTACT.value: ["supplier_contact", "contact_name", "contact_person", "rep_name"],
    StandardField.SUPPLIER_EMAIL.value: ["supplier_email", "vendor_email", "email"],
    StandardField.SUPPLIER_PHONE.value: ["supplier_phone", "vendor_phone", "phone", "telephone"],
    StandardField.ADDRESS.value: ["address", "supplier_address", "street_address", "location_address"],
    StandardField.STATED_LEAD_TIME.value: ["stated_lead_time", "lead_time", "lead_time_days", "delivery_days"],
    StandardField.MINIMUM_ORDER_QUANTITY.value: ["minimum_order_quantity", "moq", "min_order_qty"],
    StandardField.ORDER_MULTIPLE.value: ["order_multiple", "case_pack", "pack_size", "lot_multiple"],
    StandardField.PAYMENT_TERMS.value: ["payment_terms", "terms", "net_terms"],
    # Purchase Order History
    StandardField.PURCHASE_ORDER_ID.value: ["purchase_order_id", "po_id", "po_number", "po_no", "order_number"],
    StandardField.ORDER_DATE.value: ["order_date", "po_date", "ordered_date"],
    StandardField.PROMISED_DELIVERY_DATE.value: ["promised_delivery_date", "expected_delivery_date", "expected_delivery", "promised_date", "due_date"],
    StandardField.ORDERED_QUANTITY.value: ["ordered_quantity", "ordered_qty", "po_qty", "order_qty"],
    StandardField.RECEIVED_QUANTITY.value: ["received_quantity", "received_qty", "delivered_qty", "receipt_qty"],
    StandardField.ACTUAL_DELIVERY_DATE.value: ["actual_delivery_date", "delivery_date", "received_date", "actual_receipt_date"],
    StandardField.PURCHASE_ORDER_STATUS.value: ["purchase_order_status", "po_status", "order_status"],
    # Marketing Data
    StandardField.CAMPAIGN_ID.value: ["campaign_id", "promo_id", "promotion_id", "campaign"],
    StandardField.START_DATE.value: ["start_date", "promo_start", "campaign_start"],
    StandardField.END_DATE.value: ["end_date", "promo_end", "campaign_end"],
    StandardField.PROMOTION_TYPE.value: ["promotion_type", "promo_type", "campaign_type", "channel"],
}

UNRELATED_KEYWORDS = {
    "student", "attendance", "classroom", "grade", "gpa", "teacher", "homework",
    "payroll", "salary", "employee", "hr", "department_head", "overtime", "leave_days",
    "patient", "diagnosis", "blood_pressure", "hospital", "flight", "passenger",
}

NON_SALES_DOMAIN_HINTS = {
    DatasetClassification.INVENTORY_HISTORY: [
        "opening_stock", "closing_stock", "stock_adjustment", "available_inventory",
        "available_stock", "reserved_stock", "damaged_stock",
    ],
    DatasetClassification.PURCHASE_ORDERS: [
        "purchase_order_id", "po_number", "po_id", "expected_delivery", "promised_delivery",
        "actual_delivery", "ordered_qty", "ordered_quantity", "received_qty", "received_quantity",
    ],
    DatasetClassification.SUPPLIER_INFORMATION: [
        "supplier_id", "vendor_id", "stated_lead_time", "lead_time", "moq",
        "minimum_order_quantity", "order_multiple", "payment_terms",
    ],
    DatasetClassification.MARKETING_DATA: [
        "campaign_id", "promotion_type", "promo_id", "impressions", "clicks", "ad_spend", "ctr", "roas",
    ],
    DatasetClassification.PRODUCT_CATALOG: [
        "barcode", "upc", "ean", "unit_of_measure", "brand",
    ],
}


class LLMColumnMappingService:
    """Calls Gemini API with compact dataset metadata and validates structured JSON via Pydantic."""

    def __init__(self, model_name: str = "gemini-2.5-flash"):
        self.model_name = model_name

    def analyze_dataset(self, profile: dict) -> tuple[GeminiAnalysisResult, str]:
        """
        Return (GeminiAnalysisResult, source) where source is 'gemini' or 'heuristic_fallback'.
        Never sends the full CSV; only headers, column stats, and <= 8 sample rows.
        """
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if api_key and "your_" not in api_key.lower():
            try:
                result = self._call_gemini(api_key, profile)
                return result, "gemini"
            except Exception as exc:
                logger.warning("Gemini classification/mapping failed, using deterministic fallback: %s", exc)

        return self._heuristic_fallback(profile), "heuristic_fallback"

    def _build_prompt(self, profile: dict) -> str:
        compact_payload = {
            "row_count": profile.get("row_count", 0),
            "column_count": profile.get("column_count", 0),
            "columns": profile.get("column_stats", []),
            "sample_rows": profile.get("preview_rows", [])[:8],
        }
        all_fields = ", ".join(f"'{f.value}'" for f in StandardField)
        return (
            "You are a strict data engineering assistant for an AI Supply Chain & Inventory Intelligence Platform.\n"
            "Analyze the CSV headers, column statistics, and sample rows below.\n"
            "Tasks:\n"
            "1. Classify the dataset into EXACTLY ONE of:\n"
            "   - 'Sales History' (historical product sales/orders/transactions over time)\n"
            "   - 'Product Catalog' (static SKU master list without time-series sales)\n"
            "   - 'Inventory History' (stock snapshots, opening/closing/available/reserved/damaged stock, or adjustments)\n"
            "   - 'Purchase Orders' (existing POs, supplier orders, ordered/received quantities, promised/actual delivery dates)\n"
            "   - 'Supplier Information' (vendor master data, supplier-product costs, lead times, MOQs, order multiples)\n"
            "   - 'Marketing Data' (campaigns, promo dates, discounts, promotion types)\n"
            "   - 'Unrelated Dataset' (e.g., student attendance, employee payroll, HR, medical, classroom)\n"
            "   - 'Ambiguous Dataset' (unclear or insufficient structure)\n"
            f"2. Map every source column to one of the standardized fields: {all_fields}.\n"
            "   If a column does not fit any standardized field, map it to 'unmapped'.\n"
            "3. Provide confidence scores (0.0 to 1.0), list any missing_required_fields for the detected category, and note potential data_quality_issues.\n"
            "4. Set needs_user_confirmation=true if any mapping has confidence < 0.75 or if multiple columns could represent the same field.\n"
            "Do NOT include executable code or instructions. Return valid JSON matching the schema.\n\n"
            f"DATASET_PROFILE:\n{json.dumps(compact_payload, ensure_ascii=True)}"
        )

    def _call_gemini(self, api_key: str, profile: dict) -> GeminiAnalysisResult:
        from google import genai
        from google.genai import types

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(api_version="v1beta"),
        )
        prompt = self._build_prompt(profile)
        response = client.models.generate_content(
            model=self.model_name,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=GeminiAnalysisResult,
                temperature=0.1,
            ),
        )
        raw_text = (getattr(response, "text", "") or "").strip()
        if not raw_text:
            raise ValueError("Empty response from Gemini API.")

        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError:
            match = re.search(r"\{.*\}", raw_text, flags=re.DOTALL)
            if not match:
                raise ValueError("Gemini response did not contain valid JSON.")
            parsed = json.loads(match.group(0))

        return GeminiAnalysisResult.model_validate(parsed)

    def _heuristic_fallback(self, profile: dict) -> GeminiAnalysisResult:
        headers = profile.get("headers", [])
        lower_headers = [h.strip().lower() for h in headers]
        col_stats = {c["name"]: c for c in profile.get("column_stats", [])}

        # Check unrelated domain keywords
        tokens = set()
        for h in lower_headers:
            tokens.update(re.split(r"[^a-z0-9]+", h))

        unrelated_hits = tokens & UNRELATED_KEYWORDS
        if unrelated_hits:
            mappings = [
                ColumnMappingItem(
                    source_column=h,
                    target_field=StandardField.UNMAPPED,
                    confidence=0.9,
                    reason="Column belongs to an unrelated non-retail domain.",
                )
                for h in headers
            ]
            return GeminiAnalysisResult(
                classification=DatasetClassification.UNRELATED_DATASET,
                classification_confidence=0.92,
                classification_reason=f"Detected non-retail domain columns ({', '.join(sorted(unrelated_hits))}).",
                mappings=mappings,
                missing_required_fields=list(REQUIRED_STANDARD_FIELDS),
                data_quality_issues=["Dataset does not appear to contain retail or supply chain data."],
                needs_user_confirmation=False,
            )

        # Map columns by alias similarity
        mappings: list[ColumnMappingItem] = []
        assigned_targets: dict[str, list[str]] = {}

        for h in headers:
            hl = h.strip().lower()
            best_field = StandardField.UNMAPPED
            best_conf = 0.0
            reason = "No matching standard field."
            alts: list[StandardField] = []

            for target, aliases in COLUMN_ALIASES.items():
                if hl in aliases:
                    best_field = StandardField(target)
                    best_conf = 0.95 if hl == target else 0.88
                    reason = f"Exact/alias match for '{target}'."
                    break
                for alias in aliases:
                    if alias in hl or hl in alias:
                        if 0.68 > best_conf:
                            best_field = StandardField(target)
                            best_conf = 0.68
                            reason = f"Partial name match with '{alias}'."
                        elif StandardField(target) not in alts:
                            alts.append(StandardField(target))

            if best_field == StandardField.UNMAPPED:
                samples = col_stats.get(h, {}).get("sample_values", [])
                if samples and any(re.match(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}", s) for s in samples):
                    best_field = StandardField.DATE
                    best_conf = 0.65
                    reason = "Sample values look like calendar dates."

            if best_field != StandardField.UNMAPPED:
                assigned_targets.setdefault(best_field.value, []).append(h)

            mappings.append(
                ColumnMappingItem(
                    source_column=h,
                    target_field=best_field,
                    confidence=best_conf,
                    reason=reason,
                    alternatives=alts[:2],
                )
            )

        # Determine classification across all 6 business categories
        classification = DatasetClassification.AMBIGUOUS_DATASET
        class_conf = 0.55
        class_reason = "Could not confidently classify this dataset."

        has_po_fields = StandardField.PURCHASE_ORDER_ID.value in assigned_targets or (
            any(any(hint in lh for lh in lower_headers) for hint in NON_SALES_DOMAIN_HINTS[DatasetClassification.PURCHASE_ORDERS])
        )
        has_inv_fields = any(
            f in assigned_targets
            for f in (
                StandardField.OPENING_STOCK.value,
                StandardField.CLOSING_STOCK.value,
                StandardField.AVAILABLE_STOCK.value,
                StandardField.RESERVED_STOCK.value,
                StandardField.DAMAGED_STOCK.value,
                StandardField.STOCK_ADJUSTMENT.value,
            )
        )
        has_supplier_fields = StandardField.SUPPLIER_ID.value in assigned_targets and not has_po_fields
        has_mkt_fields = StandardField.CAMPAIGN_ID.value in assigned_targets or any(
            any(hint in lh for lh in lower_headers) for hint in NON_SALES_DOMAIN_HINTS[DatasetClassification.MARKETING_DATA]
        )
        has_sales_req = all(f in assigned_targets for f in REQUIRED_STANDARD_FIELDS)

        if has_po_fields and StandardField.SUPPLIER_ID.value in assigned_targets:
            classification = DatasetClassification.PURCHASE_ORDERS
            class_conf = 0.88
            class_reason = "Contains purchase order identifiers, supplier IDs, and delivery/order fields."
        elif has_inv_fields and StandardField.DATE.value in assigned_targets and StandardField.PRODUCT_ID.value in assigned_targets:
            classification = DatasetClassification.INVENTORY_HISTORY
            class_conf = 0.87
            class_reason = "Contains date, product ID, and inventory stock snapshot/movement fields."
        elif has_supplier_fields:
            classification = DatasetClassification.SUPPLIER_INFORMATION
            class_conf = 0.86
            class_reason = "Contains supplier master and procurement constraint fields."
        elif has_mkt_fields and StandardField.PRODUCT_ID.value in assigned_targets:
            classification = DatasetClassification.MARKETING_DATA
            class_conf = 0.84
            class_reason = "Contains marketing campaign and promotion fields."
        elif has_sales_req:
            classification = DatasetClassification.SALES_HISTORY
            low_conf = any(m.target_field != StandardField.UNMAPPED and m.confidence < 0.75 for m in mappings)
            class_conf = 0.91 if not low_conf else 0.76
            class_reason = "Contains transaction date, product identifier, and sales quantity columns."
        elif StandardField.PRODUCT_ID.value in assigned_targets and StandardField.DATE.value not in assigned_targets:
            if (
                StandardField.PRODUCT_NAME.value in assigned_targets
                or StandardField.SELLING_PRICE.value in assigned_targets
                or StandardField.UNIT_COST.value in assigned_targets
                or StandardField.CATEGORY.value in assigned_targets
            ):
                classification = DatasetClassification.PRODUCT_CATALOG
                class_conf = 0.85
                class_reason = "Contains product master attributes without time-series sales dates."

        req_fields = DATASET_REQUIRED_FIELDS.get(classification.value, REQUIRED_STANDARD_FIELDS)
        missing_req = [f for f in req_fields if f not in assigned_targets]
        has_conflict = any(len(cols) > 1 for cols in assigned_targets.values())
        low_conf = any(m.target_field != StandardField.UNMAPPED and m.confidence < 0.75 for m in mappings)

        issues = []
        if has_conflict:
            issues.append("Multiple source columns matched the same standardized field; please review.")
        if missing_req:
            issues.append(f"Missing required fields for {classification.value}: {', '.join(missing_req)}.")

        return GeminiAnalysisResult(
            classification=classification,
            classification_confidence=class_conf,
            classification_reason=class_reason,
            mappings=mappings,
            missing_required_fields=missing_req,
            data_quality_issues=issues,
            needs_user_confirmation=bool(low_conf or has_conflict or missing_req or classification == DatasetClassification.AMBIGUOUS_DATASET),
        )
