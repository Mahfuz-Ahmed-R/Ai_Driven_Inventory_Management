"""Tests for Intelligent CSV Upload, Classification, Mapping, Validation, Transformation & Backtesting."""

from __future__ import annotations

import io
from datetime import date, timedelta
from unittest.mock import patch

import numpy as np
import pandas as pd
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from ml_engine.forecaster import forecast_with_backtest
from forecasting.models import WorkspaceProfile
from ml_engine.ingestion import (
    DataTransformationService,
    DataValidationService,
    DatasetClassification,
)


class IngestionPipelineTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username="tester",
            email="tester@example.com",
            password="Password123",
            is_active=True,
        )
        WorkspaceProfile.objects.create(
            key=f"user:{self.user.id}",
            user=self.user,
            referral_code="TEST-REF-001",
            onboarding_completed=True,
        )
        self.client.force_authenticate(user=self.user)

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_upload_blocked_until_onboarding_completed(self, _mock_gemini):
        profile = WorkspaceProfile.objects.get(key=f"user:{self.user.id}")
        profile.onboarding_completed = False
        profile.save(update_fields=["onboarding_completed"])

        csv_bytes = b"date,product_id,quantity\n2026-01-01,SKU-1,5\n"
        res_ingest = self.client.post(
            "/api/ingestion/upload/",
            {"file": SimpleUploadedFile("sales.csv", csv_bytes, content_type="text/csv")},
            format="multipart",
        )
        self.assertEqual(res_ingest.status_code, 403)
        self.assertEqual(res_ingest.json()["code"], "ONBOARDING_REQUIRED")

        res_legacy = self.client.post(
            "/api/uploads/",
            {"file": SimpleUploadedFile("sales.csv", csv_bytes, content_type="text/csv")},
            format="multipart",
        )
        self.assertEqual(res_legacy.status_code, 403)
        self.assertEqual(res_legacy.json()["code"], "ONBOARDING_REQUIRED")

        ob_res = self.client.patch(
            "/api/saas/onboarding/",
            {"step": 3, "data": {"company_name": "TestCo"}, "completed": True},
            format="json",
        )
        self.assertEqual(ob_res.status_code, 200)
        self.assertTrue(ob_res.json()["completed"])

        res_after = self.client.post(
            "/api/ingestion/upload/",
            {"file": SimpleUploadedFile("sales.csv", csv_bytes, content_type="text/csv")},
            format="multipart",
        )
        self.assertEqual(res_after.status_code, 201)

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_rejects_unrelated_student_attendance_csv(self, _mock_gemini):
        csv_content = (
            "student_id,student_name,attendance_pct,classroom\n"
            "S101,Alice,95,Room-4B\n"
            "S102,Bob,88,Room-4B\n"
        ).encode("utf-8")
        uploaded = SimpleUploadedFile("attendance.csv", csv_content, content_type="text/csv")
        res = self.client.post("/api/ingestion/upload/", {"file": uploaded}, format="multipart")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["classification"], DatasetClassification.UNRELATED_DATASET.value)
        self.assertFalse(data["classification_result"]["accepted"])
        self.assertEqual(data["status"], "rejected")

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_accepts_unfamiliar_sales_columns_and_revalidates(self, _mock_gemini):
        rows = ["trans_dt,sku,qty,unit_price"]
        start = date(2026, 1, 1)
        for i in range(45):
            dt = (start + timedelta(days=i)).isoformat()
            rows.append(f"{dt},SKU-A,{10 + (i % 5)},24.50")
            rows.append(f"{dt},SKU-B,{0 if i in (10, 11, 12) else 5},12.00")
        csv_bytes = "\n".join(rows).encode("utf-8")
        uploaded = SimpleUploadedFile("partner_sales.csv", csv_bytes, content_type="text/csv")

        res = self.client.post("/api/ingestion/upload/", {"file": uploaded, "company_name": "TestCo"}, format="multipart")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["classification"], DatasetClassification.SALES_HISTORY.value)
        self.assertTrue(data["classification_result"]["accepted"])
        self.assertEqual(data["column_mapping"]["date"], "trans_dt")
        self.assertEqual(data["column_mapping"]["product_id"], "sku")
        self.assertEqual(data["column_mapping"]["quantity"], "qty")
        self.assertEqual(data["column_mapping"]["selling_price"], "unit_price")
        self.assertTrue(data["validation_report"]["can_proceed"])
        self.assertGreaterEqual(data["validation_report"]["valid_zero_sales_count"], 3)
        self.assertTrue(len(data["standardized_preview"]) > 0)

        # Re-validate endpoint
        reval = self.client.post(
            f"/api/ingestion/{data['dataset_id']}/validate/",
            {"column_mapping": data["column_mapping"]},
            format="json",
        )
        self.assertEqual(reval.status_code, 200)
        self.assertTrue(reval.json()["validation_report"]["can_proceed"])

    def test_validation_distinguishes_invalid_zeros_stockouts_and_duplicates(self):
        df = pd.DataFrame({
            "d": ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "bad-date", "2026-01-01"],
            "p": ["A", "A", "A", "A", "A", "A", "A", "A", "A"],
            "q": [10, 12, 0, 0, 0, 8, -2, 5, 10],
        })
        mapping = {"date": "d", "product_id": "p", "quantity": "q"}
        report = DataValidationService().validate(df, mapping)
        self.assertEqual(report.invalid_records_count, 2)  # bad-date and -2
        self.assertEqual(report.duplicate_records_count, 1)  # 2026-01-01, A, 10
        self.assertEqual(report.valid_zero_sales_count, 3)
        self.assertGreaterEqual(report.potential_stockout_observations_count, 1)

    def test_transformation_tracks_calendar_gaps_explicitly(self):
        raw_df = pd.DataFrame({
            "trans_dt": ["2026-01-01", "2026-01-01", "2026-01-04"],
            "sku": ["P1", "P1", "P1"],
            "qty": [3, 2, 7],
        })
        mapping = {"date": "trans_dt", "product_id": "sku", "quantity": "qty"}
        std_df, meta = DataTransformationService().transform(raw_df, mapping)
        self.assertEqual(meta["num_days"], 4)
        self.assertEqual(meta["observed_days"], 2)
        self.assertEqual(meta["missing_calendar_days"], 2)
        day1_qty = std_df.loc[std_df["date"] == "2026-01-01", "quantity"].iloc[0]
        self.assertEqual(day1_qty, 5.0)

    def test_forecaster_chronological_backtest_selects_model(self):
        dates = pd.date_range("2026-01-01", periods=60, freq="D")
        rows = []
        rng = np.random.default_rng(7)
        for sku in ("SKU-1", "SKU-2"):
            for i, d in enumerate(dates):
                rows.append({
                    "date": d,
                    "sku": sku,
                    "sales": float(10 + (i % 7) + int(rng.integers(0, 3))),
                    "product_name": sku,
                    "category": "General",
                    "store_id": "MAIN",
                    "price": 20.0,
                    "current_stock": 50.0,
                })
        df = pd.DataFrame(rows)
        forecasts, backtest = forecast_with_backtest(df, horizon=28)
        self.assertTrue(backtest["evaluated"])
        self.assertIn(backtest["selected_model"], ("LightGBM (Tweedie)", "Seasonal-Naive (Lag-7)"))
        self.assertEqual(len(forecasts["SKU-1"]["forecast_sales"]), 28)

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_accepts_m5_wide_format_csv(self, _mock_gemini):
        day_cols = [f"d_{i}" for i in range(1, 16)]
        header = "id,item_id,dept_id,cat_id,store_id," + ",".join(day_cols)
        row1 = "FOODS_1_001_CA_1,FOODS_1_001,FOODS_1,FOODS,CA_1," + ",".join(["3"] * 15)
        row2 = "HOBBIES_1_001_CA_1,HOBBIES_1_001,HOBBIES_1,HOBBIES,CA_1," + ",".join(["2"] * 15)
        csv_bytes = "\n".join([header, row1, row2]).encode("utf-8")
        uploaded = SimpleUploadedFile("m5_sample.csv", csv_bytes, content_type="text/csv")

        res = self.client.post("/api/ingestion/upload/", {"file": uploaded}, format="multipart")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["classification"], DatasetClassification.SALES_HISTORY.value)
        self.assertTrue(data["classification_result"]["accepted"])
        self.assertTrue(data["validation_report"]["can_proceed"])
        self.assertEqual(data["profile"]["wide_format"]["format"], "m5_wide")


class AuthFlowTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_register_validation_rejects_weak_inputs(self):
        res = self.client.post(
            "/api/auth/register/",
            {"name": "A", "email": "not-an-email", "password": "short"},
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        body = res.json()
        self.assertIn("field_errors", body)
        self.assertIn("name", body["field_errors"])
        self.assertIn("email", body["field_errors"])
        self.assertIn("password", body["field_errors"])

    def test_register_verify_otp_login_and_refresh_flow(self):
        with self.settings(DEBUG=True):
            reg = self.client.post(
                "/api/auth/register/",
                {"name": "Jane Doe", "email": "jane@example.com", "password": "Password123"},
                format="json",
            )
            self.assertEqual(reg.status_code, 201)
            reg_data = reg.json()
            self.assertTrue(reg_data["requires_otp"])
            self.assertEqual(len(reg_data["dev_otp"]), 6)

            # Resend immediately hits 429 cooldown
            resend = self.client.post(
                "/api/auth/send-otp/",
                {"email": "jane@example.com", "purpose": "register"},
                format="json",
            )
            self.assertEqual(resend.status_code, 429)
            self.assertIn("retry_after", resend.json())

            # Verify OTP activates user and issues tokens
            verify = self.client.post(
                "/api/auth/verify-otp/",
                {"email": "jane@example.com", "code": reg_data["dev_otp"], "purpose": "register"},
                format="json",
            )
            self.assertEqual(verify.status_code, 200)
            v_data = verify.json()
            self.assertIn("access", v_data)
            self.assertIn("refresh", v_data)
            self.assertEqual(v_data["user"]["email"], "jane@example.com")

            # Login succeeds after activation
            login_res = self.client.post(
                "/api/auth/login/",
                {"email": "jane@example.com", "password": "Password123"},
                format="json",
            )
            self.assertEqual(login_res.status_code, 200)
            self.assertIn("access", login_res.json())

            # Refresh rotates tokens
            refresh_res = self.client.post(
                "/api/auth/refresh/",
                {"refresh": login_res.json()["refresh"]},
                format="json",
            )
            self.assertEqual(refresh_res.status_code, 200)
            self.assertIn("access", refresh_res.json())
            self.assertNotEqual(refresh_res.json()["refresh"], login_res.json()["refresh"])

    def test_forgot_password_does_not_leak_unknown_email_otp(self):
        with self.settings(DEBUG=True):
            res = self.client.post(
                "/api/auth/forgot-password/",
                {"email": "unknown@example.com"},
                format="json",
            )
            self.assertEqual(res.status_code, 200)
            self.assertNotIn("dev_otp", res.json())

    def test_workspace_endpoints_require_authentication(self):
        for method, url in [
            ("get", "/api/jobs/"),
            ("get", "/api/erp/bootstrap/"),
            ("get", "/api/saas/state/"),
            ("post", "/api/ingestion/upload/"),
        ]:
            res = getattr(self.client, method)(url)
            self.assertEqual(res.status_code, 401, f"Expected 401 for {url}, got {res.status_code}")

    def test_forgot_reset_password_and_unlock_flow(self):
        user = User.objects.create_user(
            username="resetuser",
            email="reset@example.com",
            password="OldPassword123",
            is_active=True,
        )
        with self.settings(DEBUG=True):
            forgot = self.client.post("/api/auth/forgot-password/", {"email": user.email}, format="json")
            self.assertEqual(forgot.status_code, 200)
            otp_code = forgot.json()["dev_otp"]

            verify = self.client.post(
                "/api/auth/verify-otp/",
                {"email": user.email, "code": otp_code, "purpose": "forgot_password"},
                format="json",
            )
            self.assertEqual(verify.status_code, 200)
            reset_token = verify.json()["reset_token"]

            reset = self.client.post(
                "/api/auth/reset-password/",
                {"reset_token": reset_token, "new_password": "NewPassword123"},
                format="json",
            )
            self.assertEqual(reset.status_code, 200)

            unlock = self.client.post(
                "/api/auth/unlock/",
                {"email": user.email, "password": "NewPassword123"},
                format="json",
            )
            self.assertEqual(unlock.status_code, 200)
            self.assertIn("access", unlock.json())

            access_token = unlock.json()["access"]
            self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access_token}")
            upgrade = self.client.post("/api/saas/upgrade/", {"plan_tier": "pro"}, format="json")
            self.assertEqual(upgrade.status_code, 200)
            self.assertEqual(upgrade.json()["plan_tier"], "pro")

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_bearer_token_sets_request_user_on_ingestion_and_jobs(self, _mock_gemini):
        user = User.objects.create_user(
            username="beareruser",
            email="bearer@example.com",
            password="Password123",
            is_active=True,
        )
        WorkspaceProfile.objects.create(
            key=f"user:{user.id}",
            user=user,
            referral_code="TEST-BEARER-001",
            onboarding_completed=True,
        )
        login_res = self.client.post(
            "/api/auth/login/",
            {"email": user.email, "password": "Password123"},
            format="json",
        )
        self.assertEqual(login_res.status_code, 200)
        access_token = login_res.json()["access"]

        bearer_client = APIClient()
        bearer_client.credentials(HTTP_AUTHORIZATION=f"Bearer {access_token}")

        datasets_res = bearer_client.get("/api/ingestion/datasets/")
        self.assertEqual(datasets_res.status_code, 200)
        self.assertEqual(datasets_res.json(), [])

        jobs_res = bearer_client.get("/api/jobs/")
        self.assertEqual(jobs_res.status_code, 200)
        self.assertEqual(jobs_res.json(), [])

        csv_bytes = b"date,product_id,quantity\n2026-01-01,SKU-1,5\n"
        upload_res = bearer_client.post(
            "/api/ingestion/upload/",
            {"file": SimpleUploadedFile("sales.csv", csv_bytes, content_type="text/csv")},
            format="multipart",
        )
        self.assertEqual(upload_res.status_code, 201)

        datasets_after = bearer_client.get("/api/ingestion/datasets/")
        self.assertEqual(datasets_after.status_code, 200)
        self.assertEqual(len(datasets_after.json()), 1)


class DepletionAndReplenishmentTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username="replenish",
            email="replenish@example.com",
            password="Password123",
            is_active=True,
        )
        WorkspaceProfile.objects.create(
            key=f"user:{self.user.id}",
            user=self.user,
            referral_code="TEST-REP-001",
            onboarding_completed=True,
        )
        self.client.force_authenticate(user=self.user)

    def test_transformation_never_invents_missing_stock_or_sums_repeated_stock(self):
        raw_df = pd.DataFrame({
            "date": ["2026-01-01", "2026-01-02"],
            "sku": ["SKU-1", "SKU-1"],
            "qty": [5, 7],
        })
        std_df, meta = DataTransformationService().transform(
            raw_df, {"date": "date", "product_id": "sku", "quantity": "qty"}
        )
        self.assertFalse(meta["has_real_stock"])
        self.assertTrue(std_df["current_stock"].isna().all())

        # Repeated stock across rows uses latest observation, never sums
        raw_with_stock = pd.DataFrame({
            "date": ["2026-01-01", "2026-01-02"],
            "sku": ["SKU-1", "SKU-1"],
            "qty": [5, 7],
            "current_stock": [50, 43],
            "safety_stock": [10, 10],
        })
        std2, meta2 = DataTransformationService().transform(
            raw_with_stock,
            {
                "date": "date",
                "product_id": "sku",
                "quantity": "qty",
                "current_stock": "current_stock",
                "safety_stock": "safety_stock",
            },
        )
        self.assertTrue(meta2["has_real_stock"])
        self.assertTrue(meta2["has_safety_stock"])
        self.assertEqual(float(std2["current_stock"].iloc[-1]), 43.0)

    def test_depletion_and_reorder_formula_without_invented_safety_stock(self):
        from ml_engine.digital_twin import simulate_sku_digital_twin

        # Matches Section 6 example: Current Stock = 100, 28-Day Demand = 336, Safety Stock = 24 -> Order = 260
        res_with_safety = simulate_sku_digital_twin(
            {
                "forecast_sales": [12.0] * 28,
                "forecast_dates": [(date(2026, 2, 1) + timedelta(days=i)).isoformat() for i in range(28)],
                "current_stock": 100.0,
                "avg_daily_velocity": 12.0,
                "price": 10.0,
                "safety_stock": 24.0,
            },
            horizon_days=28,
        )
        self.assertEqual(res_with_safety["suggested_order_qty"], 260)
        self.assertEqual(res_with_safety["safety_stock"], 24)
        self.assertEqual(res_with_safety["days_left"], 9)

        # Without safety stock: must NOT invent safety stock (safety_stock=0, order=236)
        res_no_safety = simulate_sku_digital_twin(
            {
                "forecast_sales": [12.0] * 28,
                "forecast_dates": [(date(2026, 2, 1) + timedelta(days=i)).isoformat() for i in range(28)],
                "current_stock": 100.0,
                "avg_daily_velocity": 12.0,
                "price": 10.0,
                "safety_stock": None,
            },
            horizon_days=28,
        )
        self.assertEqual(res_no_safety["safety_stock"], 0)
        self.assertFalse(res_no_safety["has_threshold"])
        self.assertEqual(res_no_safety["suggested_order_qty"], 236)

        # Missing stock: must NOT invent stock or orders
        res_missing = simulate_sku_digital_twin(
            {
                "forecast_sales": [12.0] * 28,
                "forecast_dates": [(date(2026, 2, 1) + timedelta(days=i)).isoformat() for i in range(28)],
                "current_stock": None,
                "avg_daily_velocity": 12.0,
                "price": 10.0,
            },
            horizon_days=28,
        )
        self.assertFalse(res_missing["has_real_stock"])
        self.assertEqual(res_missing["suggested_order_qty"], 0)

    def test_manual_stock_entry_endpoint_updates_job(self):
        from forecasting.models import AnalysisJob, SKUForecast

        job = AnalysisJob.objects.create(
            user=self.user,
            company_name="TestCo",
            filename="no_stock.csv",
            status="completed",
            dataset_meta={"has_real_stock": False},
            summary_kpis={"has_real_stock": False},
        )
        SKUForecast.objects.create(
            job=job,
            sku="SKU-1",
            product_name="Widget",
            current_stock=0.0,
            avg_daily_velocity=10.0,
            total_28d_demand=280.0,
            forecast_payload={
                "forecast_sales": [10.0] * 28,
                "forecast_dates": [(date(2026, 2, 1) + timedelta(days=i)).isoformat() for i in range(28)],
                "has_real_stock": False,
            },
        )
        res = self.client.patch(
            f"/api/jobs/{job.id}/stock/",
            {"stock_updates": {"SKU-1": 50}, "safety_stock_updates": {"SKU-1": 20}, "horizon_days": 28},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["summary_kpis"]["has_real_stock"])
        self.assertEqual(data["skus"][0]["current_stock"], 50.0)
        self.assertEqual(data["skus"][0]["suggested_order_qty"], 250)  # 280 + 20 - 50


class MultiDatasetPhase1Tests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username="p1tester",
            email="p1tester@example.com",
            password="Password123",
            is_active=True,
        )
        WorkspaceProfile.objects.create(
            key=f"user:{self.user.id}",
            user=self.user,
            referral_code="TEST-P1-001",
            onboarding_completed=True,
        )
        self.client.force_authenticate(user=self.user)

    @patch("ml_engine.ingestion.mapping_service.LLMColumnMappingService._call_gemini", side_effect=RuntimeError("offline test"))
    def test_batch_upload_and_multi_dataset_integration(self, _mock_gemini):
        catalog_csv = (
            "product_id,product_name,category,brand,unit_cost,selling_price\n"
            "P101,Coffee Beans,Beverages,RoastCo,6.5,12.0\n"
            "P102,Green Tea,Beverages,LeafCo,4.0,9.0\n"
        ).encode("utf-8")
        inv_csv = (
            "date,product_id,warehouse_id,opening_stock,closing_stock,reserved_stock\n"
            "2026-03-01,P101,Dhaka,120,100,10\n"
            "2026-03-01,P102,Chittagong,60,55,5\n"
        ).encode("utf-8")
        sup_csv = (
            "supplier_id,supplier_name,supplier_email,product_id,unit_cost,stated_lead_time,minimum_order_quantity,order_multiple\n"
            "SUP-A,Alpha Supply,alpha@example.com,P101,6.2,5,50,10\n"
        ).encode("utf-8")
        po_csv = (
            "purchase_order_id,supplier_id,product_id,warehouse_id,order_date,promised_delivery_date,actual_delivery_date,ordered_quantity,received_quantity,purchase_order_status\n"
            "PO-1001,SUP-A,P101,Dhaka,2026-02-01,2026-02-06,2026-02-07,100,100,completed\n"
            "PO-1002,SUP-UNKNOWN,P999,Dhaka,2026-02-10,2026-02-15,,50,0,open\n"
        ).encode("utf-8")
        mkt_csv = (
            "campaign_id,product_id,start_date,end_date,discount,promotion_type\n"
            "CMP-1,P101,2026-03-01,2026-03-07,10,Seasonal\n"
        ).encode("utf-8")

        res = self.client.post(
            "/api/ingestion/batch-upload/",
            {
                "files": [
                    SimpleUploadedFile("products.csv", catalog_csv, content_type="text/csv"),
                    SimpleUploadedFile("inventory.csv", inv_csv, content_type="text/csv"),
                    SimpleUploadedFile("suppliers.csv", sup_csv, content_type="text/csv"),
                    SimpleUploadedFile("orders.csv", po_csv, content_type="text/csv"),
                    SimpleUploadedFile("marketing.csv", mkt_csv, content_type="text/csv"),
                ]
            },
            format="multipart",
        )
        self.assertEqual(res.status_code, 201)
        datasets = res.json()["datasets"]
        self.assertEqual(len(datasets), 5)

        by_file = {d["filename"]: d for d in datasets}
        self.assertEqual(by_file["products.csv"]["classification"], DatasetClassification.PRODUCT_CATALOG.value)
        self.assertEqual(by_file["inventory.csv"]["classification"], DatasetClassification.INVENTORY_HISTORY.value)
        self.assertEqual(by_file["suppliers.csv"]["classification"], DatasetClassification.SUPPLIER_INFORMATION.value)
        self.assertEqual(by_file["orders.csv"]["classification"], DatasetClassification.PURCHASE_ORDERS.value)
        self.assertEqual(by_file["marketing.csv"]["classification"], DatasetClassification.MARKETING_DATA.value)

        # Confirm all 5 datasets
        for d in datasets:
            c_res = self.client.post(f"/api/ingestion/{d['dataset_id']}/confirm/", {}, format="json")
            self.assertEqual(c_res.status_code, 200)
            self.assertEqual(c_res.json()["status"], "confirmed")

        # Duplicate checksum detection
        dup_res = self.client.post(
            "/api/ingestion/upload/",
            {"file": SimpleUploadedFile("products_copy.csv", catalog_csv, content_type="text/csv")},
            format="multipart",
        )
        self.assertEqual(dup_res.status_code, 201)
        self.assertTrue(dup_res.json()["duplicate_detected"])

        # Relationship engine detects unknown supplier & unknown product without guessing
        rel_res = self.client.get("/api/ingestion/relationships/")
        self.assertEqual(rel_res.status_code, 200)
        rel_data = rel_res.json()
        issue_types = {i["type"] for i in rel_data["issues"]}
        self.assertIn("unknown_supplier_references", issue_types)
        self.assertIn("po_unknown_products", issue_types)

        # Upload history recorded
        hist_res = self.client.get("/api/ingestion/history/")
        self.assertEqual(hist_res.status_code, 200)
        self.assertGreaterEqual(len(hist_res.json()), 5)


class Phases2To4SupplyChainTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username="sc_tester",
            email="sc_tester@example.com",
            password="Password123",
            is_active=True,
        )
        WorkspaceProfile.objects.create(
            key=f"user:{self.user.id}",
            user=self.user,
            referral_code="TEST-SC-001",
            onboarding_completed=True,
        )
        self.client.force_authenticate(user=self.user)

    def test_phase2_warehouses_transfers_and_warehouse_forecasting(self):
        from forecasting.models import InventoryMovement, Product, Warehouse, WarehouseInventory

        wh1 = self.client.post("/api/sc/warehouses/", {"name": "Dhaka", "code": "DHK", "capacity": 500}, format="json")
        wh2 = self.client.post("/api/sc/warehouses/", {"name": "Chittagong", "code": "CTG", "capacity": 500}, format="json")
        self.assertEqual(wh1.status_code, 201)
        self.assertEqual(wh2.status_code, 201)
        dhk_id = wh1.json()["id"]
        ctg_id = wh2.json()["id"]

        # Dhaka has shortage (10 on-hand, 2 reserved => 8 avail, min=20); Chittagong has surplus (150 on-hand, min=20)
        self.client.post("/api/sc/warehouse-inventory/", {
            "warehouse_id": dhk_id, "sku": "P101", "on_hand_stock": 10, "reserved_stock": 2, "min_stock_level": 20, "safety_stock": 20
        }, format="json")
        self.client.post("/api/sc/warehouse-inventory/", {
            "warehouse_id": ctg_id, "sku": "P101", "on_hand_stock": 150, "reserved_stock": 0, "min_stock_level": 20, "safety_stock": 20
        }, format="json")

        rec_res = self.client.get("/api/sc/transfers/recommendations/")
        self.assertEqual(rec_res.status_code, 200)
        recs = rec_res.json()["recommendations"]
        self.assertEqual(len(recs), 1)
        self.assertEqual(recs[0]["from_warehouse"], "Chittagong")
        self.assertEqual(recs[0]["to_warehouse"], "Dhaka")
        self.assertEqual(recs[0]["recommended_qty"], 12)

        # Plan -> Dispatch -> Receive workflow
        trf = self.client.post("/api/sc/transfers/", {
            "from_warehouse": "Chittagong", "to_warehouse": "Dhaka", "sku": "P101", "qty": 12
        }, format="json")
        self.assertEqual(trf.status_code, 201)
        trf_id = trf.json()["id"]

        disp = self.client.post(f"/api/sc/transfers/{trf_id}/dispatch/", {}, format="json")
        self.assertEqual(disp.status_code, 200)
        # Destination stock MUST NOT update before receipt
        dhk_inv = WarehouseInventory.objects.get(user=self.user, warehouse_id=dhk_id)
        ctg_inv = WarehouseInventory.objects.get(user=self.user, warehouse_id=ctg_id)
        self.assertEqual(ctg_inv.on_hand_stock, 138.0)
        self.assertEqual(dhk_inv.on_hand_stock, 10.0)

        rec = self.client.post(f"/api/sc/transfers/{trf_id}/receive/", {}, format="json")
        self.assertEqual(rec.status_code, 200)
        dhk_inv.refresh_from_db()
        self.assertEqual(dhk_inv.on_hand_stock, 22.0)
        self.assertGreaterEqual(InventoryMovement.objects.filter(user=self.user).count(), 4)

        # Warehouse-level forecasting when warehouse_id is present
        rows = []
        start = date(2026, 1, 1)
        for i in range(45):
            dt = (start + timedelta(days=i)).isoformat()
            rows.append({"date": dt, "sku": "P101", "warehouse_id": "Dhaka", "sales": 10.0, "product_name": "P101", "category": "Food", "store_id": "Dhaka", "price": 5.0})
            rows.append({"date": dt, "sku": "P101", "warehouse_id": "Chittagong", "sales": 3.0, "product_name": "P101", "category": "Food", "store_id": "Chittagong", "price": 5.0})
        df = pd.DataFrame(rows)
        df["date"] = pd.to_datetime(df["date"])
        forecasts, bt = forecast_with_backtest(df, horizon=7)
        self.assertTrue(bt["warehouse_level"])
        self.assertIn("P101::Dhaka", forecasts)
        self.assertIn("P101::Chittagong", forecasts)

    def test_phase3_and_phase4_replenishment_and_supplier_performance(self):
        from forecasting.models import AnalysisJob, Product, PurchaseOrderRecord, SKUForecast, Supplier, SupplierProduct, Warehouse, WarehouseInventory

        wh = Warehouse.objects.create(user=self.user, name="Main WH", code="MAIN")
        prod = Product.objects.create(user=self.user, sku="P200", product_name="Espresso", price=20.0, unit_cost=10.0)
        WarehouseInventory.objects.create(user=self.user, warehouse=wh, product=prod, on_hand_stock=30.0, reserved_stock=5.0, safety_stock=20.0)

        sup_a = Supplier.objects.create(user=self.user, code="SUP-A", name="Alpha Co")
        sup_b = Supplier.objects.create(user=self.user, code="SUP-B", name="Beta Co")
        sp_a = SupplierProduct.objects.create(
            user=self.user, supplier=sup_a, product=prod, unit_cost=10.0, stated_lead_time=5, minimum_order_quantity=100, order_multiple=20
        )
        SupplierProduct.objects.create(
            user=self.user, supplier=sup_b, product=prod, unit_cost=11.0, stated_lead_time=7, minimum_order_quantity=20, order_multiple=10
        )

        # Open PO (+20 incoming) and Cancelled PO (must be excluded!)
        PurchaseOrderRecord.objects.create(
            user=self.user, purchase_order_id="PO-OPEN", supplier=sup_a, supplier_code="SUP-A", product_sku="P200",
            warehouse_code="Main WH", order_date=date(2026, 3, 1), promised_delivery_date=date(2026, 3, 6),
            ordered_quantity=20, received_quantity=0, status="open",
        )
        PurchaseOrderRecord.objects.create(
            user=self.user, purchase_order_id="PO-CANC", supplier=sup_a, supplier_code="SUP-A", product_sku="P200",
            warehouse_code="Main WH", order_date=date(2026, 2, 1), promised_delivery_date=date(2026, 2, 6),
            actual_delivery_date=date(2026, 2, 20), ordered_quantity=50, received_quantity=0, status="cancelled",
        )
        # 3 completed deliveries for SUP-A: lead times 6, 8, 10 (P75 = 9), 1 on-time, 2 late; SUP-B has 0 => Insufficient Data
        for idx, (lt, delay) in enumerate([(6, 1), (8, 3), (10, 0)]):
            od = date(2026, 1, 1 + idx * 10)
            ad = od + timedelta(days=lt)
            pd_dt = ad - timedelta(days=delay)
            PurchaseOrderRecord.objects.create(
                user=self.user, purchase_order_id=f"PO-H{idx}", supplier=sup_a, supplier_code="SUP-A", product_sku="P200",
                order_date=od, promised_delivery_date=pd_dt, actual_delivery_date=ad,
                ordered_quantity=100, received_quantity=95, status="completed",
            )

        perf_res = self.client.get("/api/sc/supplier-performance/?min_sample_size=3")
        self.assertEqual(perf_res.status_code, 200)
        sups = {s["supplier_code"]: s for s in perf_res.json()["suppliers"]}
        self.assertTrue(sups["SUP-A"]["sufficient_data"])
        self.assertEqual(sups["SUP-A"]["eligible_deliveries"], 3)  # cancelled excluded!
        self.assertEqual(sups["SUP-A"]["avg_actual_lead_time"], 8.0)
        self.assertEqual(sups["SUP-A"]["fulfilment_rate"], 95.0)
        self.assertFalse(sups["SUP-B"]["sufficient_data"])
        self.assertEqual(sups["SUP-B"]["reliability_status"], "Insufficient Data")
        self.assertIsNone(sups["SUP-B"]["reliability_score"])

        # Create completed AnalysisJob for P200 (10 units/day)
        job = AnalysisJob.objects.create(user=self.user, filename="sales.csv", status="completed", lead_time_days=4)
        SKUForecast.objects.create(
            job=job, sku="P200", product_name="Espresso", current_stock=30.0, avg_daily_velocity=10.0, total_28d_demand=280.0,
            safety_stock=20, forecast_payload={
                "forecast_sales": [10.0] * 28,
                "forecast_dates": [(date(2026, 3, 10) + timedelta(days=i)).isoformat() for i in range(28)],
                "has_real_stock": True,
                "warehouse_id": "Main WH",
            },
        )

        rep_res = self.client.get(f"/api/sc/replenishment/?job_id={job.id}&coverage_days=14")
        self.assertEqual(rep_res.status_code, 200)
        item = rep_res.json()["items"][0]
        # Inventory position = 30 on_hand + 20 incoming - 5 reserved = 45
        self.assertEqual(item["inventory_position"], 45.0)
        # Lead time = 5 (stated) -> demand_during_lt = 50, ROP = 50 + 20 = 70
        self.assertEqual(item["lead_time_days"], 5)
        self.assertEqual(item["reorder_point"], 70)
        # Target = 10*(5+14) + 20 = 210 -> raw = 210 - 45 = 165 -> rounded to multiple of 20 => 180
        self.assertEqual(item["recommended_order_qty"], 180)
        self.assertIn("multiple of 20", item["adjustment_reason"])

        # Switch planning assumption to empirical_p75 -> recalculates!
        self.client.patch(f"/api/sc/supplier-products/{sp_a.id}/", {"planning_lead_time_source": "empirical_p75"}, format="json")
        rep_res2 = self.client.get(f"/api/sc/replenishment/?job_id={job.id}&coverage_days=14")
        item2 = rep_res2.json()["items"][0]
        self.assertGreater(item2["lead_time_days"], 5)
        self.assertIn("Empirical P75", item2["lead_time_source"])

        # Tenant isolation check: another user sees 0 warehouses & 0 suppliers
        other = User.objects.create_user(username="other_co", email="other@example.com", password="Password123")
        other_client = APIClient()
        other_client.force_authenticate(user=other)
        self.assertEqual(len(other_client.get("/api/sc/warehouses/").json()["warehouses"]), 0)
        self.assertEqual(len(other_client.get("/api/sc/suppliers/").json()), 0)
