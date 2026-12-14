import uuid
from django.conf import settings
from django.db import models


class AnalysisJob(models.Model):
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("processing", "Processing"),
        ("completed", "Completed"),
        ("failed", "Failed"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="analysis_jobs",
    )
    company_name = models.CharField(max_length=255, default="Demo Retail Co.")
    filename = models.CharField(max_length=255)
    lead_time_days = models.PositiveIntegerField(default=4)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")
    error_message = models.TextField(blank=True, default="")
    dataset_meta = models.JSONField(default=dict)
    summary_kpis = models.JSONField(default=dict)
    category_breakdown = models.JSONField(default=list)
    aggregate_trajectory = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class UploadedDataset(models.Model):
    """Stores metadata, classification, column mapping, and validation report for an uploaded CSV."""

    STATUS_CHOICES = [
        ("uploaded", "Uploaded"),
        ("needs_mapping", "Needs Mapping Confirmation"),
        ("rejected", "Rejected"),
        ("validated", "Validated"),
        ("confirmed", "Confirmed for Forecasting"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="uploaded_datasets",
    )
    company_name = models.CharField(max_length=255, default="Partner Retail Corp")
    original_filename = models.CharField(max_length=255)
    file_size_bytes = models.PositiveBigIntegerField(default=0)
    raw_file_path = models.TextField(blank=True, default="")
    processed_file_path = models.TextField(blank=True, default="")
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="uploaded")
    classification = models.CharField(max_length=64, default="Ambiguous Dataset")
    classification_confidence = models.FloatField(default=0.0)
    analysis_source = models.CharField(max_length=40, default="gemini")
    classification_payload = models.JSONField(default=dict)
    column_mapping = models.JSONField(default=dict)
    validation_report = models.JSONField(default=dict)
    dataset_profile = models.JSONField(default=dict)
    file_checksum = models.CharField(max_length=64, blank=True, default="", db_index=True)
    version = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)
    update_strategy = models.CharField(max_length=20, default="replace")
    record_count = models.PositiveIntegerField(default=0)
    relationship_report = models.JSONField(default=dict)
    analysis_job = models.ForeignKey(
        AnalysisJob,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="source_datasets",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.original_filename} [{self.classification}] ({self.status})"


class DatasetVersion(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    dataset = models.ForeignKey(UploadedDataset, on_delete=models.CASCADE, related_name="versions")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="dataset_versions",
    )
    version = models.PositiveIntegerField(default=1)
    original_filename = models.CharField(max_length=255)
    file_checksum = models.CharField(max_length=64, blank=True, default="")
    classification = models.CharField(max_length=64)
    column_mapping = models.JSONField(default=dict)
    validation_report = models.JSONField(default=dict)
    status = models.CharField(max_length=30, default="validated")
    update_strategy = models.CharField(max_length=20, default="replace")
    record_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class SKUForecast(models.Model):
    job = models.ForeignKey(AnalysisJob, on_delete=models.CASCADE, related_name="skus")
    sku = models.CharField(max_length=120)
    product_name = models.CharField(max_length=255)
    category = models.CharField(max_length=120, default="General")
    store_id = models.CharField(max_length=120, default="MAIN_STORE")
    price = models.FloatField(default=18.0)
    current_stock = models.FloatField(default=0.0)
    avg_daily_velocity = models.FloatField(default=0.0)
    total_28d_demand = models.FloatField(default=0.0)
    days_left = models.IntegerField(default=28)
    run_out_date = models.CharField(max_length=40, default="Safe (>28d)")
    urgency = models.CharField(max_length=20, default="healthy")
    safety_stock = models.IntegerField(default=0)
    reorder_point = models.IntegerField(default=0)
    suggested_order_qty = models.IntegerField(default=0)
    order_cost = models.FloatField(default=0.0)
    reorder_by = models.CharField(max_length=40, default="No action needed")
    method = models.CharField(max_length=60, default="LightGBM (Tweedie)")
    forecast_payload = models.JSONField(default=dict)
    sawtooth_payload = models.JSONField(default=list)

    class Meta:
        ordering = ["days_left", "-total_28d_demand"]


class PolicyBenchmark(models.Model):
    job = models.ForeignKey(AnalysisJob, on_delete=models.CASCADE, related_name="policies")
    policy_key = models.CharField(max_length=40)
    policy_name = models.CharField(max_length=120)
    total_cost = models.FloatField(default=0.0)
    holding_cost = models.FloatField(default=0.0)
    stockout_cost = models.FloatField(default=0.0)
    stockout_units = models.FloatField(default=0.0)
    avg_inventory = models.FloatField(default=0.0)
    fill_rate = models.FloatField(default=0.0)
    net_profit = models.FloatField(default=0.0)


class BusinessReport(models.Model):
    job = models.OneToOneField(AnalysisJob, on_delete=models.CASCADE, related_name="report")
    gemini_executive_summary = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)


# ---------------------------------------------------------------------------
# Dynamic ERP & POS Inventory Models
# ---------------------------------------------------------------------------

class Category(models.Model):
    name = models.CharField(max_length=120, unique=True)
    slug = models.SlugField(max_length=140, unique=True)
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class SubCategory(models.Model):
    code = models.CharField(max_length=40, unique=True)
    category = models.CharField(max_length=120)
    sub_category = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    status = models.CharField(max_length=20, default="Active")

    class Meta:
        ordering = ["-id"]


class Brand(models.Model):
    name = models.CharField(max_length=120, unique=True)
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class Unit(models.Model):
    name = models.CharField(max_length=120, unique=True)
    short_name = models.CharField(max_length=30)
    products_count = models.IntegerField(default=0)
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class VariantAttribute(models.Model):
    variant = models.CharField(max_length=120, unique=True)
    values = models.JSONField(default=list)
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class Warranty(models.Model):
    name = models.CharField(max_length=150, unique=True)
    description = models.TextField(blank=True, default="")
    duration = models.CharField(max_length=60, default="1 Year")
    status = models.CharField(max_length=20, default="Active")

    class Meta:
        ordering = ["-id"]


class Warehouse(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="warehouses",
    )
    code = models.CharField(max_length=64, blank=True, default="")
    name = models.CharField(max_length=150)
    location = models.CharField(max_length=150, blank=True, default="")
    address = models.TextField(blank=True, default="")
    capacity = models.PositiveIntegerField(null=True, blank=True)
    contact = models.CharField(max_length=120, default="Manager")
    phone = models.CharField(max_length=40, default="+10000000000")
    products_count = models.IntegerField(default=0)
    stock = models.IntegerField(default=0)
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "name"], name="uniq_warehouse_user_name"),
        ]


class Store(models.Model):
    name = models.CharField(max_length=150, unique=True)
    username = models.CharField(max_length=120, default="storeadmin")
    email = models.EmailField(default="store@example.com")
    phone = models.CharField(max_length=40, default="+10000000000")
    status = models.CharField(max_length=20, default="Active")

    class Meta:
        ordering = ["-id"]


class Product(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="products",
    )
    sku = models.CharField(max_length=120)
    product_name = models.CharField(max_length=255)
    category = models.CharField(max_length=120, default="General")
    sub_category = models.CharField(max_length=120, default="General")
    brand = models.CharField(max_length=120, default="Generic")
    description = models.TextField(blank=True, default="")
    unit = models.CharField(max_length=40, default="Pc")
    warehouse = models.CharField(max_length=150, default="Lavish Warehouse")
    store_id = models.CharField(max_length=150, default="Electro Mart")
    product_type = models.CharField(max_length=40, default="Single")
    price = models.FloatField(default=0.0)
    unit_cost = models.FloatField(null=True, blank=True)
    barcode = models.CharField(max_length=120, blank=True, default="")
    active_status = models.BooleanField(default=True)
    current_stock = models.IntegerField(default=0)
    qty_alert = models.IntegerField(default=15)
    mfg_date = models.CharField(max_length=40, blank=True, default="2025-01-01")
    exp_date = models.CharField(max_length=40, blank=True, default="2027-01-01")
    warranty = models.CharField(max_length=120, blank=True, default="1 Year")
    total_28d_demand = models.IntegerField(default=0)
    method = models.CharField(max_length=60, default="Database")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "sku"], name="uniq_product_user_sku"),
        ]


class Customer(models.Model):
    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=150)
    email = models.EmailField(default="customer@example.com")
    phone = models.CharField(max_length=40, default="+10000000000")
    country = models.CharField(max_length=80, default="USA")
    status = models.CharField(max_length=20, default="Active")

    class Meta:
        ordering = ["-id"]


class Biller(models.Model):
    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=150)
    company = models.CharField(max_length=150, default="Retail Corp")
    email = models.EmailField(default="biller@example.com")
    phone = models.CharField(max_length=40, default="+10000000000")
    country = models.CharField(max_length=80, default="USA")
    status = models.CharField(max_length=20, default="Active")

    class Meta:
        ordering = ["-id"]


class Supplier(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="suppliers",
    )
    code = models.CharField(max_length=64)
    name = models.CharField(max_length=150)
    contact_name = models.CharField(max_length=150, blank=True, default="")
    email = models.EmailField(default="supplier@example.com")
    phone = models.CharField(max_length=40, default="+10000000000")
    address = models.TextField(blank=True, default="")
    country = models.CharField(max_length=80, default="USA")
    payment_terms = models.CharField(max_length=120, blank=True, default="")
    status = models.CharField(max_length=20, default="Active")
    created_at = models.DateTimeField(auto_now_add=True, null=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "code"], name="uniq_supplier_user_code"),
        ]


class StockTransfer(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="stock_transfers",
    )
    ref = models.CharField(max_length=40, unique=True)
    from_warehouse = models.CharField(max_length=150)
    to_warehouse = models.CharField(max_length=150)
    sku = models.CharField(max_length=120, blank=True, default="")
    product_name = models.CharField(max_length=255, blank=True, default="")
    products_count = models.IntegerField(default=1)
    qty = models.IntegerField(default=1)
    dispatched_qty = models.IntegerField(default=0)
    received_qty = models.IntegerField(default=0)
    date = models.CharField(max_length=40, default="Today")
    status = models.CharField(max_length=30, default="Completed")
    notes = models.TextField(blank=True, default="")
    dispatched_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class StockAdjustment(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="stock_adjustments",
    )
    warehouse = models.CharField(max_length=150)
    store = models.CharField(max_length=150)
    product_name = models.CharField(max_length=255)
    sku = models.CharField(max_length=120)
    date = models.CharField(max_length=40, default="Today")
    person = models.CharField(max_length=120, default="Admin")
    qty = models.IntegerField(default=0)
    adjustment_type = models.CharField(max_length=40, default="Addition (+)")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class POSOrder(models.Model):
    tx_id = models.CharField(max_length=40, unique=True)
    customer_name = models.CharField(max_length=150, default="Walk-in Customer")
    payment_method = models.CharField(max_length=40, default="Cash")
    subtotal = models.FloatField(default=0.0)
    discount_pct = models.FloatField(default=0.0)
    tax_amount = models.FloatField(default=0.0)
    grand_total = models.FloatField(default=0.0)
    status = models.CharField(max_length=30, default="Completed")
    items = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class Invoice(models.Model):
    inv_number = models.CharField(max_length=40, unique=True)
    customer_name = models.CharField(max_length=150)
    due_date = models.CharField(max_length=40, default="30 Days")
    amount = models.FloatField(default=0.0)
    paid = models.FloatField(default=0.0)
    due = models.FloatField(default=0.0)
    status = models.CharField(max_length=30, default="Paid")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


class UserSession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="auth_sessions")
    refresh_jti = models.CharField(max_length=64, unique=True)
    user_agent = models.CharField(max_length=255, blank=True, default="")
    ip_address = models.CharField(max_length=64, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    expires_at = models.DateTimeField()

    class Meta:
        ordering = ["-last_seen_at"]


class EmailOTP(models.Model):
    PURPOSE_CHOICES = [
        ("register", "Register Verification"),
        ("forgot_password", "Forgot Password"),
        ("two_step", "Two-Step Verification"),
    ]
    email = models.EmailField(db_index=True)
    code = models.CharField(max_length=6)
    purpose = models.CharField(max_length=20, choices=PURPOSE_CHOICES, default="register")
    is_used = models.BooleanField(default=False)
    attempts = models.PositiveIntegerField(default=0)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class WorkspaceProfile(models.Model):
    TIER_CHOICES = [
        ("free", "Free"),
        ("basic", "Basic"),
        ("pro", "Pro"),
        ("enterprise", "Enterprise"),
    ]
    key = models.CharField(max_length=64, unique=True, default="default")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="workspace_profiles",
    )
    plan_tier = models.CharField(max_length=20, choices=TIER_CHOICES, default="free")
    onboarding_completed = models.BooleanField(default=False)
    onboarding_step = models.PositiveIntegerField(default=0)
    onboarding_data = models.JSONField(default=dict)
    referral_code = models.CharField(max_length=32, unique=True, default="DREAMS-AI-2026")
    referral_clicks = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]


class ReferralEvent(models.Model):
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("active", "Active"),
        ("rewarded", "Rewarded"),
    ]
    referrer_code = models.CharField(max_length=32, db_index=True)
    referred_email = models.EmailField()
    referred_company = models.CharField(max_length=150, default="Retail Partner")
    plan_tier = models.CharField(max_length=20, default="pro")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")
    reward_amount = models.FloatField(default=25.0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


# ---------------------------------------------------------------------------
# Multi-Dataset, Multi-Warehouse & Supplier Intelligence Models
# ---------------------------------------------------------------------------

class WarehouseInventory(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="warehouse_inventories",
    )
    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="inventory_items")
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="warehouse_stocks")
    on_hand_stock = models.FloatField(default=0.0)
    reserved_stock = models.FloatField(default=0.0)
    damaged_stock = models.FloatField(null=True, blank=True)
    damaged_excluded_from_on_hand = models.BooleanField(default=True)
    min_stock_level = models.FloatField(null=True, blank=True)
    safety_stock = models.FloatField(null=True, blank=True)
    last_stock_update = models.DateTimeField(auto_now=True)
    source_dataset = models.ForeignKey(
        UploadedDataset,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="warehouse_inventory_records",
    )

    class Meta:
        ordering = ["-last_stock_update"]
        constraints = [
            models.UniqueConstraint(fields=["user", "warehouse", "product"], name="uniq_wh_inv_user_wh_prod"),
        ]

    @property
    def available_stock(self) -> float:
        base = float(self.on_hand_stock or 0.0) - float(self.reserved_stock or 0.0)
        if not self.damaged_excluded_from_on_hand and self.damaged_stock is not None:
            base -= float(self.damaged_stock)
        return max(0.0, base)


class InventoryMovement(models.Model):
    MOVEMENT_CHOICES = [
        ("initial_import", "Initial Import"),
        ("snapshot_sync", "Snapshot Sync"),
        ("adjustment", "Manual Adjustment"),
        ("transfer_out", "Transfer Dispatch"),
        ("transfer_in", "Transfer Receipt"),
        ("po_receipt", "PO Receipt"),
        ("sale", "Sale Deduction"),
    ]
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="inventory_movements",
    )
    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="movements")
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="movements")
    movement_type = models.CharField(max_length=30, choices=MOVEMENT_CHOICES, default="adjustment")
    quantity_delta = models.FloatField(default=0.0)
    balance_after = models.FloatField(null=True, blank=True)
    reference_type = models.CharField(max_length=40, blank=True, default="")
    reference_id = models.CharField(max_length=120, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    occurred_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-occurred_at"]
        indexes = [
            models.Index(fields=["user", "warehouse", "product", "-occurred_at"]),
        ]


class InventoryHistoryRecord(models.Model):
    RECORD_TYPE_CHOICES = [
        ("snapshot", "Snapshot"),
        ("movement", "Movement"),
        ("snapshot_and_movement", "Snapshot & Movement"),
    ]
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="inventory_history_records",
    )
    dataset = models.ForeignKey(UploadedDataset, on_delete=models.CASCADE, related_name="inventory_history_rows")
    date = models.DateField(db_index=True)
    product_sku = models.CharField(max_length=120, db_index=True)
    warehouse_code = models.CharField(max_length=150, blank=True, default="MAIN_WAREHOUSE")
    record_type = models.CharField(max_length=30, choices=RECORD_TYPE_CHOICES, default="snapshot")
    opening_stock = models.FloatField(null=True, blank=True)
    closing_stock = models.FloatField(null=True, blank=True)
    available_stock = models.FloatField(null=True, blank=True)
    reserved_stock = models.FloatField(null=True, blank=True)
    damaged_stock = models.FloatField(null=True, blank=True)
    stock_adjustment = models.FloatField(null=True, blank=True)

    class Meta:
        ordering = ["-date", "product_sku"]
        indexes = [
            models.Index(fields=["user", "product_sku", "warehouse_code", "-date"]),
        ]


class SupplierProduct(models.Model):
    PLANNING_SOURCE_CHOICES = [
        ("stated", "Supplier Stated"),
        ("empirical_p75", "Empirical P75"),
        ("empirical_median", "Empirical Median"),
        ("empirical_mean", "Empirical Mean"),
        ("custom", "Custom Override"),
    ]
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="supplier_products",
    )
    supplier = models.ForeignKey(Supplier, on_delete=models.CASCADE, related_name="supplied_products")
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="supplier_options")
    unit_cost = models.FloatField(null=True, blank=True)
    stated_lead_time = models.PositiveIntegerField(null=True, blank=True)
    minimum_order_quantity = models.PositiveIntegerField(default=1)
    order_multiple = models.PositiveIntegerField(default=1)
    currency = models.CharField(max_length=12, default="USD")
    effective_from = models.DateField(null=True, blank=True)
    effective_to = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    preferred_planning_lead_time = models.PositiveIntegerField(null=True, blank=True)
    planning_lead_time_source = models.CharField(
        max_length=30,
        choices=PLANNING_SOURCE_CHOICES,
        default="stated",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["supplier__name", "product__sku"]
        constraints = [
            models.UniqueConstraint(fields=["user", "supplier", "product"], name="uniq_sup_prod_user"),
        ]


class PurchaseOrderRecord(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="purchase_order_records",
    )
    dataset = models.ForeignKey(
        UploadedDataset,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="purchase_order_rows",
    )
    purchase_order_id = models.CharField(max_length=120, db_index=True)
    supplier = models.ForeignKey(
        Supplier,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="purchase_orders",
    )
    supplier_code = models.CharField(max_length=120, db_index=True)
    product_sku = models.CharField(max_length=120, db_index=True)
    warehouse_code = models.CharField(max_length=150, blank=True, default="")
    order_date = models.DateField(null=True, blank=True)
    promised_delivery_date = models.DateField(null=True, blank=True)
    actual_delivery_date = models.DateField(null=True, blank=True)
    ordered_quantity = models.FloatField(default=0.0)
    received_quantity = models.FloatField(null=True, blank=True)
    unit_cost = models.FloatField(null=True, blank=True)
    status = models.CharField(max_length=40, default="open")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-order_date", "purchase_order_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "purchase_order_id", "supplier_code", "product_sku", "warehouse_code"],
                name="uniq_po_line_user",
            ),
        ]
        indexes = [
            models.Index(fields=["user", "supplier_code", "status"]),
            models.Index(fields=["user", "product_sku", "status"]),
        ]


class DeliveryReceipt(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="delivery_receipts",
    )
    dataset = models.ForeignKey(
        UploadedDataset,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="delivery_receipt_rows",
    )
    purchase_order = models.ForeignKey(
        PurchaseOrderRecord,
        on_delete=models.CASCADE,
        related_name="receipts",
    )
    receipt_reference = models.CharField(max_length=120, blank=True, default="")
    delivery_date = models.DateField(null=True, blank=True)
    received_quantity = models.FloatField(default=0.0)
    notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-delivery_date", "-created_at"]


class MarketingCampaignRecord(models.Model):
    """Stored for future Phase 6 use only; never alters current demand forecasting."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="marketing_campaigns",
    )
    dataset = models.ForeignKey(UploadedDataset, on_delete=models.CASCADE, related_name="marketing_rows")
    campaign_id = models.CharField(max_length=120, db_index=True)
    product_sku = models.CharField(max_length=120, db_index=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    discount = models.FloatField(null=True, blank=True)
    promotion_type = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        ordering = ["-start_date", "campaign_id"]
