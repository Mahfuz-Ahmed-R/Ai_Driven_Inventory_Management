"""REST endpoints for Multi-Dataset CSV Upload, Classification, Mapping, Validation, Versioning & Integration."""

from __future__ import annotations

import logging
import uuid
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes
from rest_framework.parsers import JSONParser, MultiPartParser, FormParser
from rest_framework.response import Response

from .auth_utils import require_auth
from .models import AnalysisJob, DatasetVersion, UploadedDataset
from .pipeline_runner import launch_analysis_thread
from .saas_views import TIER_CONFIGS, get_active_workspace_profile
from ml_engine.ingestion import (
    CSVUploadService,
    DataTransformationService,
    DataValidationService,
    DatasetClassificationService,
    LLMColumnMappingService,
    MultiDatasetIntegrationService,
)
from ml_engine.ingestion.schemas import (
    ACCEPTED_BUSINESS_CLASSIFICATIONS,
    DATASET_REQUIRED_FIELDS,
    DatasetClassification,
)
from ml_engine.ingestion.upload_service import CSVUploadError

logger = logging.getLogger(__name__)


def _build_standardized_preview(
    raw_df,
    resolved_mapping: dict[str, str],
    classification: str = DatasetClassification.SALES_HISTORY.value,
) -> tuple[list[dict], dict]:
    try:
        transformer = DataTransformationService()
        std_df, trans_meta = transformer.transform_for_category(raw_df, resolved_mapping, classification)
        preview_df = std_df.head(8).copy()
        for col in preview_df.columns:
            if str(preview_df[col].dtype).startswith("datetime64"):
                preview_df[col] = preview_df[col].dt.strftime("%Y-%m-%d")
        rows = preview_df.fillna("").to_dict(orient="records")
        return rows, trans_meta
    except Exception:
        return [], {}


def _serialize_dataset_response(
    ds: UploadedDataset,
    standardized_preview: list[dict] | None = None,
    trans_meta: dict | None = None,
    duplicate_of: str | None = None,
) -> dict:
    val_rep = ds.validation_report or {}
    total_rows = max(1, int(val_rep.get("total_rows") or (ds.dataset_profile or {}).get("row_count") or 1))
    valid_rows = int(val_rep.get("valid_rows") or total_rows)
    quality_score = round(min(100.0, max(0.0, (valid_rows / total_rows) * 100.0)), 1) if val_rep else None
    return {
        "dataset_id": str(ds.id),
        "filename": ds.original_filename,
        "file_size_bytes": ds.file_size_bytes,
        "file_checksum": ds.file_checksum,
        "version": ds.version,
        "is_active": ds.is_active,
        "update_strategy": ds.update_strategy,
        "record_count": ds.record_count or int(val_rep.get("valid_rows") or (ds.dataset_profile or {}).get("row_count") or 0),
        "duplicate_detected": bool(duplicate_of),
        "duplicate_of_dataset_id": duplicate_of,
        "company_name": ds.company_name,
        "status": ds.status,
        "classification": ds.classification,
        "classification_confidence": ds.classification_confidence,
        "analysis_source": ds.analysis_source,
        "classification_result": ds.classification_payload,
        "column_mapping": ds.column_mapping,
        "validation_report": val_rep,
        "relationship_report": ds.relationship_report or {},
        "profile": ds.dataset_profile,
        "quality_score": quality_score,
        "analysis_job_id": str(ds.analysis_job_id) if ds.analysis_job_id else None,
        "analysis_job_status": ds.analysis_job.status if ds.analysis_job else None,
        "created_at": ds.created_at.isoformat(),
        "updated_at": ds.updated_at.isoformat(),
        "standardized_preview": standardized_preview if standardized_preview is not None else [],
        "transformation_meta": trans_meta if trans_meta is not None else {},
    }


def _check_onboarding_completed(profile):
    if not profile.onboarding_completed:
        return Response(
            {
                "error": "Please complete workspace onboarding setup before uploading a CSV.",
                "code": "ONBOARDING_REQUIRED",
            },
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def _process_single_upload(user, uploaded, company_name: str, update_strategy: str = "replace") -> tuple[UploadedDataset, list[dict], dict, str | None]:
    dataset_id = uuid.uuid4()
    upload_svc = CSVUploadService()
    stored = upload_svc.validate_and_store_raw(str(dataset_id), uploaded.name, uploaded.read())

    raw_df = stored["raw_df"]
    file_profile = stored["profile"]
    checksum = stored.get("file_checksum", "")

    existing_dup = None
    if checksum:
        dup_obj = UploadedDataset.objects.filter(user=user, file_checksum=checksum, is_active=True).first()
        if dup_obj:
            existing_dup = str(dup_obj.id)

    mapping_svc = LLMColumnMappingService()
    llm_result, analysis_source = mapping_svc.analyze_dataset(file_profile)

    clf_svc = DatasetClassificationService()
    clf_result = clf_svc.evaluate(raw_df, llm_result)
    resolved_mapping = clf_result["resolved_mapping"]
    classification = clf_result["classification"]

    val_svc = DataValidationService()
    val_report = val_svc.validate_for_category(raw_df, resolved_mapping, classification).model_dump()

    std_preview: list[dict] = []
    trans_meta: dict = {}
    if clf_result["accepted"] and val_report["can_proceed"]:
        std_preview, trans_meta = _build_standardized_preview(raw_df, resolved_mapping, classification)

    if not clf_result["accepted"] and classification != DatasetClassification.AMBIGUOUS_DATASET.value:
        ds_status = "rejected"
    elif clf_result["needs_user_confirmation"] or not val_report["can_proceed"]:
        ds_status = "needs_mapping"
    else:
        ds_status = "validated"

    prev_version = (
        UploadedDataset.objects.filter(user=user, classification=classification)
        .order_by("-version")
        .values_list("version", flat=True)
        .first()
        or 0
    )

    ds = UploadedDataset.objects.create(
        id=dataset_id,
        user=user,
        company_name=company_name,
        original_filename=stored["safe_filename"],
        file_size_bytes=stored["file_size_bytes"],
        file_checksum=checksum,
        version=prev_version + 1,
        update_strategy=update_strategy if update_strategy in ("replace", "upsert", "append") else "replace",
        record_count=int(val_report.get("valid_rows") or file_profile.get("row_count") or 0),
        raw_file_path=stored["raw_file_path"],
        status=ds_status,
        classification=classification,
        classification_confidence=clf_result["classification_confidence"],
        analysis_source=analysis_source,
        classification_payload=clf_result,
        column_mapping=resolved_mapping,
        validation_report=val_report,
        dataset_profile=file_profile,
    )
    return ds, std_preview, trans_meta, existing_dup


@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
@require_auth
def inspect_uploaded_csv(request):
    """Step 1: Upload CSV, preserve original file, classify with Gemini + backend checks, map columns, and validate."""
    profile = get_active_workspace_profile(request)
    blocked = _check_onboarding_completed(profile)
    if blocked is not None:
        return blocked

    uploaded = request.FILES.get("file")
    if not uploaded:
        return Response({"error": "No CSV file uploaded under 'file'."}, status=status.HTTP_400_BAD_REQUEST)

    company_name = (request.data.get("company_name") or "Partner Retail Corp").strip()
    update_strategy = (request.data.get("update_strategy") or "replace").strip().lower()

    try:
        ds, std_preview, trans_meta, dup_id = _process_single_upload(
            request.user, uploaded, company_name, update_strategy=update_strategy
        )
    except CSVUploadError as exc:
        return Response({"error": str(exc), "code": "UPLOAD_ERROR"}, status=status.HTTP_400_BAD_REQUEST)

    return Response(
        _serialize_dataset_response(ds, std_preview, trans_meta, duplicate_of=dup_id),
        status=status.HTTP_201_CREATED,
    )


@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
@require_auth
def batch_upload_csvs(request):
    """Upload multiple CSV files simultaneously and return inspection results for each."""
    profile = get_active_workspace_profile(request)
    blocked = _check_onboarding_completed(profile)
    if blocked is not None:
        return blocked

    files = request.FILES.getlist("files") or request.FILES.getlist("file")
    if not files:
        return Response({"error": "No CSV files uploaded under 'files'."}, status=status.HTTP_400_BAD_REQUEST)

    company_name = (request.data.get("company_name") or "Partner Retail Corp").strip()
    update_strategy = (request.data.get("update_strategy") or "replace").strip().lower()

    results = []
    errors = []
    for f in files:
        try:
            ds, std_preview, trans_meta, dup_id = _process_single_upload(
                request.user, f, company_name, update_strategy=update_strategy
            )
            results.append(_serialize_dataset_response(ds, std_preview, trans_meta, duplicate_of=dup_id))
        except CSVUploadError as exc:
            errors.append({"filename": f.name, "error": str(exc)})

    return Response({"datasets": results, "errors": errors}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@parser_classes([JSONParser])
@require_auth
def revalidate_dataset_mapping(request, dataset_id):
    """Step 2: Apply user-edited column mapping & optional classification override, then re-validate."""
    ds = get_object_or_404(UploadedDataset, id=dataset_id, user=request.user)
    user_mapping = request.data.get("column_mapping")
    if not isinstance(user_mapping, dict):
        return Response({"error": "column_mapping must be an object mapping target_field -> source_column."}, status=status.HTTP_400_BAD_REQUEST)

    try:
        raw_df = CSVUploadService.read_raw_from_path(ds.raw_file_path)
    except CSVUploadError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_404_NOT_FOUND)

    valid_cols = set(str(c) for c in raw_df.columns)
    cleaned_mapping = {
        str(k): str(v)
        for k, v in user_mapping.items()
        if v and str(v) in valid_cols
    }

    requested_cls = (request.data.get("classification") or "").strip()
    target_cls = requested_cls if requested_cls in ACCEPTED_BUSINESS_CLASSIFICATIONS else ds.classification
    if target_cls == DatasetClassification.AMBIGUOUS_DATASET.value:
        # Infer Sales History if user explicitly mapped required sales columns
        if all(f in cleaned_mapping for f in ("date", "product_id", "quantity")):
            target_cls = DatasetClassification.SALES_HISTORY.value

    backend_checks = DatasetClassificationService._verify_category_columns(raw_df, cleaned_mapping, target_cls)
    val_report = DataValidationService().validate_for_category(raw_df, cleaned_mapping, target_cls).model_dump()

    req_fields = DATASET_REQUIRED_FIELDS.get(target_cls, ["date", "product_id", "quantity"])
    clf_payload = dict(ds.classification_payload or {})
    clf_payload["resolved_mapping"] = cleaned_mapping
    clf_payload["backend_checks"] = backend_checks
    clf_payload["missing_required_fields"] = [f for f in req_fields if f not in cleaned_mapping]

    is_rejected_domain = target_cls == DatasetClassification.UNRELATED_DATASET.value
    if not is_rejected_domain and target_cls in ACCEPTED_BUSINESS_CLASSIFICATIONS and backend_checks.get("all_required_valid"):
        clf_payload["accepted"] = True
        clf_payload["rejection_reason"] = ""
        clf_payload["classification"] = target_cls
        ds.classification = target_cls

    std_preview: list[dict] = []
    trans_meta: dict = {}
    if clf_payload.get("accepted") and val_report["can_proceed"]:
        std_preview, trans_meta = _build_standardized_preview(raw_df, cleaned_mapping, ds.classification)
        ds.status = "validated"
    elif is_rejected_domain:
        ds.status = "rejected"
    else:
        ds.status = "needs_mapping"

    if request.data.get("update_strategy") in ("replace", "upsert", "append"):
        ds.update_strategy = request.data["update_strategy"]

    ds.column_mapping = cleaned_mapping
    ds.classification_payload = clf_payload
    ds.validation_report = val_report
    ds.record_count = int(val_report.get("valid_rows") or ds.record_count)
    ds.save()

    return Response(_serialize_dataset_response(ds, std_preview, trans_meta))


@api_view(["POST"])
@parser_classes([JSONParser])
@require_auth
def confirm_and_run_forecast(request, dataset_id):
    """Step 3: Transform validated dataset and either launch forecasting (Sales History) or integrate into DB."""
    profile = get_active_workspace_profile(request)
    blocked = _check_onboarding_completed(profile)
    if blocked is not None:
        return blocked

    ds = get_object_or_404(UploadedDataset, id=dataset_id, user=request.user)
    if ds.status == "rejected" or not (ds.classification_payload or {}).get("accepted"):
        return Response(
            {"error": (ds.classification_payload or {}).get("rejection_reason") or "Dataset was rejected and cannot be processed."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if not (ds.validation_report or {}).get("can_proceed"):
        return Response(
            {"error": "Dataset has blocking validation errors. Please fix mappings before confirming."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    company_name = (request.data.get("company_name") or ds.company_name or "Partner Retail Corp").strip()
    update_strategy = (request.data.get("update_strategy") or ds.update_strategy or "replace").strip().lower()
    if update_strategy not in ("replace", "upsert", "append"):
        update_strategy = "replace"

    try:
        raw_df = CSVUploadService.read_raw_from_path(ds.raw_file_path)
    except CSVUploadError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_404_NOT_FOUND)

    transformer = DataTransformationService()

    # Non-Sales datasets: standardize, persist to normalized tables, version, and check relationships
    if ds.classification != DatasetClassification.SALES_HISTORY.value:
        std_df, trans_meta = transformer.transform_for_category(
            raw_df, ds.column_mapping, ds.classification, dataset_id=str(ds.id)
        )
        ingestion_counts = MultiDatasetIntegrationService.ingest_standardized_dataset(
            user=request.user,
            dataset_obj=ds,
            std_df=std_df,
            classification=ds.classification,
            update_strategy=update_strategy,
        )
        if update_strategy == "replace":
            UploadedDataset.objects.filter(
                user=request.user, classification=ds.classification, is_active=True
            ).exclude(id=ds.id).update(is_active=False)

        ds.processed_file_path = trans_meta.get("processed_file_path", "")
        ds.company_name = company_name
        ds.update_strategy = update_strategy
        ds.is_active = True
        ds.status = "confirmed"
        ds.record_count = int(trans_meta.get("num_rows") or len(std_df))
        rel_report = MultiDatasetIntegrationService.validate_company_datasets(request.user)
        ds.relationship_report = rel_report
        ds.save()

        DatasetVersion.objects.create(
            dataset=ds,
            user=request.user,
            version=ds.version,
            original_filename=ds.original_filename,
            file_checksum=ds.file_checksum,
            classification=ds.classification,
            column_mapping=ds.column_mapping,
            validation_report=ds.validation_report,
            status="confirmed",
            update_strategy=update_strategy,
            record_count=ds.record_count,
        )

        return Response(
            {
                "dataset_id": str(ds.id),
                "classification": ds.classification,
                "status": "confirmed",
                "ingestion_counts": ingestion_counts,
                "relationship_report": rel_report,
            },
            status=status.HTTP_200_OK,
        )

    # Sales History: preserve existing forecasting pipeline + tier check
    tier_cfg = TIER_CONFIGS.get(profile.plan_tier, TIER_CONFIGS["free"])
    if AnalysisJob.objects.filter(user=request.user).count() >= tier_cfg["max_jobs"]:
        return Response(
            {
                "error": f"Forecast job limit ({tier_cfg['max_jobs']}) reached for {tier_cfg['label']} plan. Upgrade or delete old jobs.",
                "code": "TIER_LIMIT",
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        lead_time_days = max(1, min(30, int(request.data.get("lead_time_days", 4))))
    except (TypeError, ValueError):
        lead_time_days = 4

    std_df, trans_meta = transformer.transform(raw_df, ds.column_mapping, dataset_id=str(ds.id))
    forecaster_df = transformer.to_forecaster_df(std_df)

    if update_strategy == "replace":
        UploadedDataset.objects.filter(
            user=request.user, classification=ds.classification, is_active=True
        ).exclude(id=ds.id).update(is_active=False)

    ds.processed_file_path = trans_meta.get("processed_file_path", "")
    ds.company_name = company_name
    ds.update_strategy = update_strategy
    ds.is_active = True
    ds.status = "confirmed"
    ds.record_count = int(trans_meta.get("num_rows") or len(std_df))

    job = AnalysisJob.objects.create(
        user=request.user,
        company_name=company_name,
        filename=ds.original_filename,
        lead_time_days=lead_time_days,
        status="pending",
    )
    ds.analysis_job = job
    ds.save()

    DatasetVersion.objects.create(
        dataset=ds,
        user=request.user,
        version=ds.version,
        original_filename=ds.original_filename,
        file_checksum=ds.file_checksum,
        classification=ds.classification,
        column_mapping=ds.column_mapping,
        validation_report=ds.validation_report,
        status="confirmed",
        update_strategy=update_strategy,
        record_count=ds.record_count,
    )

    extra_meta = {
        **trans_meta,
        "dataset_id": str(ds.id),
        "classification": ds.classification,
        "column_mapping": ds.column_mapping,
    }
    launch_analysis_thread(str(job.id), standardized_df=forecaster_df, extra_meta=extra_meta)
    return Response({"job_id": str(job.id), "dataset_id": str(ds.id), "status": "pending"}, status=status.HTTP_201_CREATED)


@api_view(["GET"])
@require_auth
def list_uploaded_datasets(request):
    """List uploaded datasets belonging to the authenticated user."""
    datasets = UploadedDataset.objects.filter(user=request.user).select_related("analysis_job")[:50]
    return Response([_serialize_dataset_response(ds) for ds in datasets])


@api_view(["GET", "DELETE"])
@require_auth
def dataset_detail(request, dataset_id):
    """Inspect or safely delete a single uploaded dataset owned by the authenticated user."""
    ds = get_object_or_404(UploadedDataset, id=dataset_id, user=request.user)
    if request.method == "DELETE":
        force = request.query_params.get("force", "false").lower() == "true"
        if ds.analysis_job_id and not force:
            return Response(
                {
                    "error": "Dataset is linked to an existing AnalysisJob. Pass ?force=true to delete anyway.",
                    "code": "DATASET_IN_USE",
                    "analysis_job_id": str(ds.analysis_job_id),
                },
                status=status.HTTP_409_CONFLICT,
            )
        ds.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    std_preview: list[dict] = []
    trans_meta: dict = {}
    if ds.raw_file_path and ds.column_mapping:
        try:
            raw_df = CSVUploadService.read_raw_from_path(ds.raw_file_path)
            std_preview, trans_meta = _build_standardized_preview(raw_df, ds.column_mapping, ds.classification)
        except Exception:
            pass
    return Response(_serialize_dataset_response(ds, std_preview, trans_meta))


@api_view(["GET"])
@require_auth
def dataset_relationships(request):
    """Return cross-dataset relationship & referential integrity report for the authenticated user."""
    report = MultiDatasetIntegrationService.validate_company_datasets(request.user)
    return Response(report)


@api_view(["GET"])
@require_auth
def dataset_upload_history(request):
    """Return dataset version history for the authenticated user."""
    versions = DatasetVersion.objects.filter(user=request.user).select_related("dataset")[:100]
    return Response([
        {
            "id": str(v.id),
            "dataset_id": str(v.dataset_id),
            "filename": v.original_filename,
            "classification": v.classification,
            "version": v.version,
            "file_checksum": v.file_checksum,
            "status": v.status,
            "update_strategy": v.update_strategy,
            "record_count": v.record_count,
            "created_at": v.created_at.isoformat(),
        }
        for v in versions
    ])
