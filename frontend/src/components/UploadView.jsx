import { useState, useRef, useEffect } from "react";
import {
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Info,
  Sparkles,
  RefreshCw,
  Table2,
  ShieldCheck,
  XCircle,
  ArrowRight,
  Lock,
  Trash2,
  Eye,
  Database,
} from "lucide-react";
import { apiRequest } from "../utils/apiClient";
import { getStoredTokens } from "../hooks/useAuth";
import { useSaas } from "../context/SaasContext";

const PIPELINE_STEPS = [
  { step: 1, title: "Preparing Your Sales Data", desc: "Applying confirmed columns and organizing daily sales" },
  { step: 2, title: "28-Day Demand Forecasting", desc: "Evaluating historical accuracy and predicting next 28 days" },
  { step: 3, title: "Stock & Reorder Planning", desc: "Calculating stockout dates, safety stock, and order quantities" },
  { step: 4, title: "Replenishment Strategy Check", desc: "Comparing restocking strategies to minimize cost" },
  { step: 5, title: "Executive Summary", desc: "Writing your actionable inventory insights" },
];

const FIELD_DEFINITIONS_BY_TYPE = {
  "Sales History": [
    { key: "date", label: "Date / Transaction Date", required: true },
    { key: "product_id", label: "Product ID / SKU", required: true },
    { key: "quantity", label: "Quantity Sold / Units", required: true },
    { key: "transaction_id", label: "Transaction ID", required: false },
    { key: "product_name", label: "Product Name", required: false },
    { key: "selling_price", label: "Selling Price", required: false },
    { key: "revenue", label: "Revenue", required: false },
    { key: "discount", label: "Discount", required: false },
    { key: "category", label: "Category", required: false },
    { key: "warehouse_id", label: "Warehouse ID", required: false },
    { key: "store_id", label: "Store ID", required: false },
    { key: "current_stock", label: "Current Stock", required: false },
    { key: "unit_cost", label: "Unit Cost", required: false },
    { key: "min_stock_level", label: "Minimum Stock Level", required: false },
    { key: "safety_stock", label: "Safety Stock", required: false },
  ],
  "Product Catalog": [
    { key: "product_id", label: "Product ID / SKU", required: true },
    { key: "product_name", label: "Product Name", required: false },
    { key: "category", label: "Category", required: false },
    { key: "brand", label: "Brand", required: false },
    { key: "description", label: "Description", required: false },
    { key: "unit_cost", label: "Unit Cost", required: false },
    { key: "selling_price", label: "Selling Price", required: false },
    { key: "unit_of_measure", label: "Unit of Measure", required: false },
    { key: "barcode", label: "Barcode", required: false },
    { key: "active_status", label: "Active Status", required: false },
  ],
  "Inventory History": [
    { key: "date", label: "Snapshot / Movement Date", required: true },
    { key: "product_id", label: "Product ID / SKU", required: true },
    { key: "warehouse_id", label: "Warehouse ID", required: false },
    { key: "opening_stock", label: "Opening Stock", required: false },
    { key: "closing_stock", label: "Closing Stock", required: false },
    { key: "available_stock", label: "Available Stock", required: false },
    { key: "reserved_stock", label: "Reserved Stock", required: false },
    { key: "damaged_stock", label: "Damaged Stock", required: false },
    { key: "stock_adjustment", label: "Stock Adjustment", required: false },
    { key: "min_stock_level", label: "Minimum Stock Level", required: false },
    { key: "safety_stock", label: "Safety Stock", required: false },
  ],
  "Supplier Information": [
    { key: "supplier_id", label: "Supplier ID", required: true },
    { key: "supplier_name", label: "Supplier Name", required: false },
    { key: "supplier_contact", label: "Contact Person", required: false },
    { key: "supplier_email", label: "Email", required: false },
    { key: "supplier_phone", label: "Phone", required: false },
    { key: "address", label: "Address", required: false },
    { key: "product_id", label: "Product ID / SKU", required: false },
    { key: "unit_cost", label: "Unit Cost", required: false },
    { key: "stated_lead_time", label: "Stated Lead Time (Days)", required: false },
    { key: "minimum_order_quantity", label: "Minimum Order Qty (MOQ)", required: false },
    { key: "order_multiple", label: "Order Multiple", required: false },
    { key: "payment_terms", label: "Payment Terms", required: false },
  ],
  "Purchase Orders": [
    { key: "purchase_order_id", label: "Purchase Order ID", required: true },
    { key: "supplier_id", label: "Supplier ID", required: true },
    { key: "product_id", label: "Product ID / SKU", required: true },
    { key: "warehouse_id", label: "Warehouse ID", required: false },
    { key: "order_date", label: "Order Date", required: false },
    { key: "promised_delivery_date", label: "Promised Delivery Date", required: false },
    { key: "ordered_quantity", label: "Ordered Quantity", required: false },
    { key: "received_quantity", label: "Received Quantity", required: false },
    { key: "actual_delivery_date", label: "Actual Delivery Date", required: false },
    { key: "purchase_order_status", label: "PO Status", required: false },
    { key: "unit_cost", label: "Unit Cost", required: false },
  ],
  "Marketing Data": [
    { key: "campaign_id", label: "Campaign ID", required: true },
    { key: "product_id", label: "Product ID / SKU", required: true },
    { key: "start_date", label: "Start Date", required: false },
    { key: "end_date", label: "End Date", required: false },
    { key: "discount", label: "Discount", required: false },
    { key: "promotion_type", label: "Promotion Type", required: false },
  ],
};

const DATASET_TYPES = Object.keys(FIELD_DEFINITIONS_BY_TYPE);

const MAX_FILE_BYTES = 200 * 1024 * 1024;

export default function UploadView({
  onUploadSuccess,
  onSelectJob,
  activeJobId,
  activeWsJobId,
  wsProgress,
  wsEvents,
  wsStreamedSummary,
  wsError,
}) {
  const { saasState, saasLoading, setOnboardingOpen } = useSaas();
  const isOnboardingCompleted = Boolean(saasState?.onboarding?.completed);
  const onboardingData = saasState?.onboarding?.data || {};
  const fileInputRef = useRef(null);
  const companyDirtyRef = useRef(false);
  const leadTimeDirtyRef = useRef(false);
  const [file, setFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [companyName, setCompanyName] = useState(onboardingData.company_name || "Freshmart Retail Corp");
  const [leadTimeDays, setLeadTimeDays] = useState(Number(onboardingData.default_lead_time) || 4);

  useEffect(() => {
    if (!companyDirtyRef.current && onboardingData.company_name) {
      setCompanyName(onboardingData.company_name);
    }
    if (!leadTimeDirtyRef.current && onboardingData.default_lead_time) {
      setLeadTimeDays(Number(onboardingData.default_lead_time));
    }
  }, [onboardingData.company_name, onboardingData.default_lead_time]);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [revalidating, setRevalidating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const [inspection, setInspection] = useState(null);
  const [editableMapping, setEditableMapping] = useState({});
  const [selectedClassification, setSelectedClassification] = useState("Sales History");
  const [updateStrategy, setUpdateStrategy] = useState("replace");
  const [batchQueue, setBatchQueue] = useState([]);
  const [activeSubTab, setActiveSubTab] = useState("uploads");
  const [relationships, setRelationships] = useState(null);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [integrationBanner, setIntegrationBanner] = useState("");
  const [previewTab, setPreviewTab] = useState("standardized");
  const [datasets, setDatasets] = useState([]);
  const [datasetsLoading, setDatasetsLoading] = useState(true);

  const loadDatasets = async () => {
    setDatasetsLoading(true);
    try {
      const [list, rel, hist] = await Promise.all([
        apiRequest("/api/ingestion/datasets/", { retries: 1 }),
        apiRequest("/api/ingestion/relationships/", { retries: 1 }).catch(() => null),
        apiRequest("/api/ingestion/history/", { retries: 1 }).catch(() => []),
      ]);
      setDatasets(Array.isArray(list) ? list : []);
      if (rel) setRelationships(rel);
      setUploadHistory(Array.isArray(hist) ? hist : []);
    } catch {
      // ignore if offline
    } finally {
      setDatasetsLoading(false);
    }
  };

  useEffect(() => {
    loadDatasets();
  }, [activeWsJobId]);

  const handleInspectStoredDataset = async (datasetId) => {
    try {
      const detail = await apiRequest(`/api/ingestion/${datasetId}/`);
      setInspection(detail);
      setEditableMapping(detail.column_mapping || {});
      setSelectedClassification(
        DATASET_TYPES.includes(detail.classification) ? detail.classification : "Sales History"
      );
      setUpdateStrategy(detail.update_strategy || "replace");
      setActiveSubTab("uploads");
      setPreviewTab(detail.standardized_preview?.length ? "standardized" : "raw");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setUploadError(err.message || "Failed to load dataset details.");
    }
  };

  const handleDeleteDataset = async (datasetId, force = false) => {
    try {
      const suffix = force ? "?force=true" : "";
      await apiRequest(`/api/ingestion/${datasetId}/${suffix}`, { method: "DELETE" });
      setDatasets((prev) => prev.filter((d) => d.dataset_id !== datasetId));
      if (inspection?.dataset_id === datasetId) {
        setInspection(null);
      }
      loadDatasets();
    } catch (err) {
      if (err?.status === 409 || String(err.message || "").includes("AnalysisJob")) {
        if (window.confirm("This dataset powers an existing Forecast Job. Delete the dataset link anyway?")) {
          await handleDeleteDataset(datasetId, true);
        }
        return;
      }
      setUploadError(err.message || "Failed to delete dataset.");
    }
  };

  const handleFilesSelected = async (fileList) => {
    const selectedFiles = Array.from(fileList || []).filter(Boolean);
    if (selectedFiles.length === 0) return;
    if (!isOnboardingCompleted) {
      setUploadError("Please complete workspace onboarding setup before uploading a CSV.");
      return;
    }
    setUploadError("");
    setIntegrationBanner("");
    for (const f of selectedFiles) {
      if (!f.name.toLowerCase().endsWith(".csv")) {
        setUploadError(`Unsupported file format (${f.name}). Only .csv files are accepted.`);
        return;
      }
      if (f.size > MAX_FILE_BYTES) {
        setUploadError(`${f.name} exceeds the 200 MB upload limit.`);
        return;
      }
    }
    setFile(selectedFiles[0]);
    if (selectedFiles.length === 1) {
      setBatchQueue([]);
      inspectFile(selectedFiles[0]);
      return;
    }
    setUploading(true);
    setUploadProgress(25);
    try {
      const form = new FormData();
      selectedFiles.forEach((f) => form.append("files", f));
      form.append("company_name", companyName);
      form.append("update_strategy", updateStrategy);
      const data = await apiRequest("/api/ingestion/batch-upload/", {
        method: "POST",
        body: form,
        timeoutMs: 120000,
      });
      const list = data.datasets || [];
      setBatchQueue(list);
      if (list.length > 0) {
        const first = list[0];
        setInspection(first);
        setEditableMapping(first.column_mapping || {});
        setSelectedClassification(
          DATASET_TYPES.includes(first.classification) ? first.classification : "Sales History"
        );
        setPreviewTab(first.standardized_preview?.length ? "standardized" : "raw");
      }
      if (data.errors?.length) {
        setUploadError(data.errors.map((e) => `${e.filename}: ${e.error}`).join("; "));
      }
      loadDatasets();
    } catch (err) {
      setUploadError(err.message || "Batch upload failed.");
    } finally {
      setUploading(false);
      setUploadProgress(100);
    }
  };

  const handleFileSelected = (selected) => handleFilesSelected(selected ? [selected] : []);

  const inspectFile = (selectedFile) => {
    setUploading(true);
    setUploadProgress(10);
    setUploadError("");
    setInspection(null);

    const form = new FormData();
    form.append("file", selectedFile);
    form.append("company_name", companyName);

    const { access } = getStoredTokens();
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/ingestion/upload/");
    xhr.withCredentials = true;
    if (access) {
      xhr.setRequestHeader("Authorization", `Bearer ${access}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const pct = Math.min(85, Math.round((ev.loaded / ev.total) * 85));
        setUploadProgress(pct);
      }
    };

    xhr.onload = async () => {
      if (xhr.status === 401) {
        // Token may have expired; retry via apiRequest which refreshes JWT automatically
        try {
          const data = await apiRequest("/api/ingestion/upload/", {
            method: "POST",
            body: form,
            timeoutMs: 60000,
          });
          setUploadProgress(100);
          setUploading(false);
          setInspection(data);
          setEditableMapping(data.column_mapping || {});
          setPreviewTab(data.standardized_preview?.length ? "standardized" : "raw");
          return;
        } catch (err) {
          setUploading(false);
          setUploadProgress(0);
          setUploadError(err.message || "Authentication required. Please sign in again.");
          return;
        }
      }

      setUploadProgress(100);
      setUploading(false);
      try {
        const data = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          setInspection(data);
          setEditableMapping(data.column_mapping || {});
          setSelectedClassification(
            DATASET_TYPES.includes(data.classification) ? data.classification : "Sales History"
          );
          setPreviewTab(data.standardized_preview?.length ? "standardized" : "raw");
          loadDatasets();
        } else {
          setUploadError(data.error || "Failed to inspect CSV file.");
        }
      } catch {
        setUploadError("Invalid response from server during CSV inspection.");
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      setUploadProgress(0);
      setUploadError("Network error while uploading CSV.");
    };

    xhr.send(form);
  };

  const handleMappingChange = (targetField, sourceCol) => {
    setEditableMapping((prev) => {
      const next = { ...prev };
      if (!sourceCol) {
        delete next[targetField];
      } else {
        next[targetField] = sourceCol;
      }
      return next;
    });
  };

  const handleRevalidate = async () => {
    if (!inspection?.dataset_id) return;
    setRevalidating(true);
    setUploadError("");
    try {
      const data = await apiRequest(`/api/ingestion/${inspection.dataset_id}/validate/`, {
        method: "POST",
        body: {
          column_mapping: editableMapping,
          classification: selectedClassification,
          update_strategy: updateStrategy,
        },
      });
      setInspection(data);
      setEditableMapping(data.column_mapping || {});
      if (data.standardized_preview?.length) setPreviewTab("standardized");
      loadDatasets();
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setRevalidating(false);
    }
  };

  const handleConfirmForecast = async () => {
    if (!inspection?.dataset_id) return;
    setConfirming(true);
    setUploadError("");
    setIntegrationBanner("");
    try {
      const data = await apiRequest(`/api/ingestion/${inspection.dataset_id}/confirm/`, {
        method: "POST",
        body: {
          company_name: companyName,
          lead_time_days: leadTimeDays,
          column_mapping: editableMapping,
          update_strategy: updateStrategy,
        },
        timeoutMs: 60000,
      });
      await loadDatasets();
      if (data.job_id) {
        onUploadSuccess(data.job_id);
      } else {
        const ins = data.ingestion_counts || {};
        setIntegrationBanner(
          `Integrated ${data.classification} (${ins.inserted || 0} inserted, ${ins.updated || 0} updated).`
        );
      }
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  const handleConfirmById = async (dsItem) => {
    if (!dsItem?.dataset_id) return;
    setConfirming(true);
    setUploadError("");
    setIntegrationBanner("");
    try {
      const data = await apiRequest(`/api/ingestion/${dsItem.dataset_id}/confirm/`, {
        method: "POST",
        body: {
          company_name: companyName,
          lead_time_days: leadTimeDays,
          update_strategy: updateStrategy,
        },
        timeoutMs: 60000,
      });
      await loadDatasets();
      if (data.job_id) {
        onUploadSuccess(data.job_id);
      } else {
        const ins = data.ingestion_counts || {};
        setIntegrationBanner(
          `Integrated ${data.classification} (${ins.inserted || 0} inserted, ${ins.updated || 0} updated).`
        );
      }
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  const handleConfirmAllReady = async (list) => {
    const ready = (list || []).filter(
      (d) => d.status === "validated" && d.classification_result?.accepted !== false && d.validation_report?.can_proceed !== false
    );
    if (ready.length === 0) return;
    // Integrate non-Sales datasets first, then launch Sales History forecast last
    const ordered = [
      ...ready.filter((d) => d.classification !== "Sales History"),
      ...ready.filter((d) => d.classification === "Sales History"),
    ];
    setConfirming(true);
    setUploadError("");
    setIntegrationBanner("");
    let integratedCount = 0;
    let lastJobId = null;
    try {
      for (const item of ordered) {
        const data = await apiRequest(`/api/ingestion/${item.dataset_id}/confirm/`, {
          method: "POST",
          body: {
            company_name: companyName,
            lead_time_days: leadTimeDays,
            update_strategy: updateStrategy,
          },
          timeoutMs: 60000,
        });
        if (data.job_id) {
          lastJobId = data.job_id;
        } else {
          integratedCount += 1;
        }
      }
      await loadDatasets();
      if (integratedCount > 0) {
        setIntegrationBanner(`Integrated ${integratedCount} dataset(s) into your workspace.`);
      }
      if (lastJobId) {
        onUploadSuccess(lastJobId);
      }
    } catch (err) {
      setUploadError(err.message || "Failed while confirming datasets.");
    } finally {
      setConfirming(false);
    }
  };

  const completedSteps = new Set(
    wsEvents.filter((ev) => ev.status === "done" || ev.status === "complete").map((ev) => ev.step)
  );
  const runningStep = wsEvents.length > 0 ? wsEvents[wsEvents.length - 1].step : 0;

  const clf = inspection?.classification_result || {};
  const report = inspection?.validation_report || {};
  const headers = inspection?.profile?.headers || [];
  const mappingDetails = Object.fromEntries(
    (clf.mappings || []).map((m) => [m.target_field, m])
  );

  const canConfirm =
    Boolean(inspection) &&
    clf.accepted === true &&
    report.can_proceed === true &&
    !uploading &&
    !revalidating &&
    !confirming;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-zinc-950 dark:text-white">
            Data Management &amp; Multi-CSV Integration
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-0.5">
            Upload Sales History, Product Catalog, Inventory History, Supplier Information, Purchase Orders, or Marketing CSVs.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-zinc-100 dark:bg-[#161922] p-1 rounded-[8px] border border-zinc-200 dark:border-slate-700/70">
          {[
            { id: "uploads", label: "Dataset Uploads" },
            { id: "connections", label: "Dataset Connections" },
            { id: "quality", label: "Data Quality" },
            { id: "history", label: "Upload History" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-[6px] text-xs font-semibold transition cursor-pointer ${
                activeSubTab === tab.id
                  ? "bg-white dark:bg-[#1E222D] text-[#0F766E] dark:text-[#14B8A6] shadow-xs"
                  : "text-zinc-600 dark:text-slate-400 hover:text-zinc-900 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {integrationBanner && (
        <div className="flex items-center gap-2 p-3 rounded-[8px] bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{integrationBanner}</span>
        </div>
      )}

      {activeSubTab === "connections" && (
        <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-zinc-900 dark:text-white">Dataset Relationship Engine</h2>
              <p className="text-xs text-zinc-500 dark:text-slate-400">
                Cross-dataset referential integrity across products, warehouses, suppliers, and purchase orders
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#0F766E]/15 text-[#0F766E] dark:text-[#14B8A6]">
              Health: {relationships?.summary?.health_score ?? 100}%
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              ["Active Datasets", relationships?.summary?.active_dataset_count ?? 0],
              ["Catalog Products", relationships?.summary?.products_count ?? 0],
              ["Suppliers / Links", `${relationships?.summary?.suppliers_count ?? 0} / ${relationships?.summary?.supplier_product_links ?? 0}`],
              ["Purchase Orders", relationships?.summary?.purchase_orders_count ?? 0],
            ].map(([lbl, val]) => (
              <div key={lbl} className="p-3 rounded-[8px] bg-zinc-50 dark:bg-[#161922] border border-zinc-200/70 dark:border-slate-800">
                <div className="text-[11px] text-zinc-500 dark:text-slate-400">{lbl}</div>
                <div className="text-base font-bold text-zinc-950 dark:text-white mt-0.5 tabular-nums">{val}</div>
              </div>
            ))}
          </div>
          {(relationships?.connections || []).length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-700 dark:text-slate-300">Established Links</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {relationships.connections.map((c, idx) => (
                  <div key={idx} className="p-3 rounded-[8px] bg-zinc-50 dark:bg-[#161922] border border-zinc-200/70 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <span className="font-semibold">{c.from}</span> → <span className="font-semibold">{c.to}</span>
                      <div className="text-[11px] text-zinc-500">Key: <code>{c.join_key}</code></div>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{c.matched_count} matched</span>
                      {c.unmatched_count > 0 && (
                        <div className="text-amber-600 dark:text-amber-400 text-[11px]">{c.unmatched_count} unmatched</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(relationships?.issues || []).length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">Referential Integrity Warnings</div>
              {relationships.issues.map((iss, idx) => (
                <div key={idx} className="p-2.5 rounded-[8px] bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
                  <span className="font-semibold">{iss.message}</span>
                  {iss.samples?.length > 0 && (
                    <span className="ml-2 font-mono text-[11px] opacity-80">[{iss.samples.join(", ")}]</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-zinc-500 dark:text-slate-400">
              No referential integrity conflicts detected across active datasets.
            </div>
          )}
        </div>
      )}

      {activeSubTab === "quality" && (
        <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-5 space-y-3">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-white">Data Quality Overview</h2>
          {datasets.length === 0 ? (
            <div className="text-xs text-zinc-500">Upload datasets to inspect quality metrics.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {datasets.map((ds) => (
                <div key={ds.dataset_id} className="p-3.5 rounded-[8px] bg-zinc-50 dark:bg-[#161922] border border-zinc-200/70 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-900 dark:text-white">{ds.filename}</span>
                    <span className="font-bold text-[#0F766E] dark:text-[#14B8A6]">{ds.quality_score != null ? `${ds.quality_score}%` : "—"}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">{ds.classification} • v{ds.version || 1} • {ds.record_count} valid rows</div>
                  {(ds.validation_report?.issues || []).slice(0, 2).map((iss, i) => (
                    <div key={i} className="text-[11px] text-amber-600 dark:text-amber-400">• {iss.message}</div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeSubTab === "history" && (
        <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-5 space-y-3">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-white">Dataset Upload &amp; Version History</h2>
          {uploadHistory.length === 0 ? (
            <div className="text-xs text-zinc-500">No confirmed dataset versions yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500">
                    <th className="py-2 pr-3">Filename</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Version</th>
                    <th className="py-2 pr-3">Strategy</th>
                    <th className="py-2 pr-3 text-right">Records</th>
                    <th className="py-2 pr-3">Checksum</th>
                    <th className="py-2">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                  {uploadHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 pr-3 font-semibold">{h.filename}</td>
                      <td className="py-2 pr-3">{h.classification}</td>
                      <td className="py-2 pr-3">v{h.version}</td>
                      <td className="py-2 pr-3 capitalize">{h.update_strategy}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{h.record_count}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-zinc-500">{(h.file_checksum || "").slice(0, 10) || "—"}</td>
                      <td className="py-2 text-zinc-500">{new Date(h.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeSubTab === "uploads" && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Upload, Classification, Mapping, Validation, Preview */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-5 space-y-4">
            {saasLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs font-medium text-zinc-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                <span>Checking workspace setup...</span>
              </div>
            ) : !isOnboardingCompleted ? (
              <div className="flex flex-col items-center justify-center text-center border-2 border-dashed border-zinc-300 dark:border-slate-700 rounded-[8px] p-8 bg-zinc-50 dark:bg-[#161922]/70 space-y-3">
                <div className="w-12 h-12 rounded-full bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#14B8A6] flex items-center justify-center">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-md">
                  <h2 className="text-sm font-bold text-zinc-950 dark:text-white">
                    Complete Workspace Setup to Upload CSV
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-slate-400">
                    Finish the quick onboarding wizard (company name, industry, SKU scale, and default supplier lead time) before uploading sales data.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOnboardingOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#0F766E] hover:bg-[#0E9384] text-white text-xs font-bold transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Complete Onboarding Setup
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-600 dark:text-slate-400 mb-1.5">
                      Company Name
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => {
                        companyDirtyRef.current = true;
                        setCompanyName(e.target.value);
                      }}
                      className="w-full px-3.5 py-2 text-sm bg-zinc-50 dark:bg-[#161922] text-zinc-900 dark:text-white border border-zinc-200 dark:border-slate-700 rounded-[8px] focus:outline-none focus:border-[#0F766E]"
                      placeholder="Acme Retail Ltd."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-600 dark:text-slate-400 mb-1.5">
                      Supplier Lead Time (Days)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={leadTimeDays}
                      onChange={(e) => {
                        leadTimeDirtyRef.current = true;
                        setLeadTimeDays(Number(e.target.value) || 4);
                      }}
                      className="w-full px-3.5 py-2 text-sm bg-zinc-50 dark:bg-[#161922] text-zinc-900 dark:text-white border border-zinc-200 dark:border-slate-700 rounded-[8px] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>

                {/* Drag-and-Drop Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    handleFilesSelected(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex flex-col items-center justify-center border-2 border-dashed rounded-[8px] p-6 cursor-pointer transition ${isDragging
                    ? "border-[#0F766E] bg-[#0F766E]/10"
                    : "border-zinc-300 dark:border-slate-700 hover:border-[#0F766E] bg-zinc-50 dark:bg-[#161922]/70"
                    }`}
                >
                  <div className="w-11 h-11 rounded-full bg-zinc-900 dark:bg-slate-800 text-white flex items-center justify-center mb-2.5">
                    {uploading ? (
                      <Loader2 className="w-5 h-5 text-[#0F766E] animate-spin" />
                    ) : (
                      <UploadCloud className="w-5 h-5 text-[#0F766E]" />
                    )}
                  </div>
                  <div className="text-sm font-semibold text-zinc-900 dark:text-white text-center break-all">
                    {file ? file.name : "Drag & drop one or multiple CSVs here, or click to browse"}
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-slate-400 mt-1 text-center">
                    Supports Sales, Product Catalog, Inventory, Suppliers, Purchase Orders &amp; Marketing CSVs · Max 200 MB
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv"
                    multiple
                    className="hidden"
                    onChange={(e) => handleFilesSelected(e.target.files)}
                  />
                </div>
              </>
            )}

            {uploading && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-500 dark:text-slate-400">
                  <span>Uploading and analyzing your file...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-1.5 bg-zinc-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-[#0F766E] transition-all duration-200" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}

            {(uploadError || wsError) && (
              <div className="flex items-start gap-2 p-3 rounded-[8px] bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{uploadError || wsError}</span>
              </div>
            )}
          </div>

          {/* Classification Status Card */}
          {inspection && (
            <div
              className={`rounded-[8px] border p-4 sm:p-5 space-y-3 ${clf.accepted
                ? "bg-emerald-500/5 border-emerald-500/30"
                : "bg-red-500/5 border-red-500/30"
                }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {clf.accepted ? (
                    <ShieldCheck className="w-5 h-5 text-emerald-500" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-500" />
                  )}
                  <span className="text-sm font-bold text-zinc-900 dark:text-white">
                    Detected File Type: {inspection.classification}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <span className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-slate-800 text-zinc-700 dark:text-slate-300">
                    Match Confidence: {Math.round((inspection.classification_confidence || 0) * 100)}%
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#0F766E]/15 text-[#0F766E]">
                    {inspection.analysis_source === "gemini" ? "AI-Assisted" : "Auto-Detected"}
                  </span>
                </div>
              </div>

              <p className="text-xs text-zinc-600 dark:text-slate-300 leading-relaxed">
                {clf.accepted ? clf.classification_reason : clf.rejection_reason}
              </p>
            </div>
          )}

          {batchQueue.length > 1 && (
            <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-zinc-900 dark:text-white">
                  Batch Uploaded Files ({batchQueue.length}) — Click one to review or confirm all
                </div>
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => handleConfirmAllReady(batchQueue)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#0F766E] hover:bg-[#0E9384] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Confirm &amp; Integrate All Ready
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {batchQueue.map((item) => (
                  <button
                    key={item.dataset_id}
                    type="button"
                    onClick={() => {
                      setInspection(item);
                      setEditableMapping(item.column_mapping || {});
                      setSelectedClassification(
                        DATASET_TYPES.includes(item.classification) ? item.classification : "Sales History"
                      );
                    }}
                    className={`px-3 py-1.5 rounded-[6px] text-xs font-semibold border cursor-pointer ${
                      inspection?.dataset_id === item.dataset_id
                        ? "bg-[#0F766E] text-white border-[#0F766E]"
                        : "bg-zinc-50 dark:bg-[#161922] text-zinc-700 dark:text-slate-300 border-zinc-200 dark:border-slate-700"
                    }`}
                  >
                    {item.filename} ({item.classification})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Column Mapping Editor */}
          {inspection && (
            <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-5 space-y-4">
              {inspection.duplicate_detected && (
                <div className="p-2.5 rounded-[8px] bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-medium">
                  Duplicate file checksum detected (matches an earlier upload). Choose <strong>Replace</strong> or <strong>Upsert</strong> below to avoid double-counting.
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                    Column Mapping &amp; Update Strategy
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-slate-400">
                    Confirm dataset type, update strategy, and column mappings.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedClassification}
                    onChange={(e) => setSelectedClassification(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-zinc-50 dark:bg-[#161922] border border-zinc-200 dark:border-slate-700 rounded-[6px]"
                  >
                    {DATASET_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <select
                    value={updateStrategy}
                    onChange={(e) => setUpdateStrategy(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-zinc-50 dark:bg-[#161922] border border-zinc-200 dark:border-slate-700 rounded-[6px]"
                  >
                    <option value="replace">Replace Existing</option>
                    <option value="upsert">Upsert Records</option>
                    <option value="append">Append Version</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleRevalidate}
                    disabled={revalidating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-zinc-100 dark:bg-slate-800 hover:bg-[#0F766E] hover:text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${revalidating ? "animate-spin" : ""}`} />
                    {revalidating ? "Validating..." : "Re-Validate Mapping"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(FIELD_DEFINITIONS_BY_TYPE[selectedClassification] || FIELD_DEFINITIONS_BY_TYPE["Sales History"]).map((field) => {
                  const selectedCol = editableMapping[field.key] || "";
                  const meta = mappingDetails[field.key];
                  const conf = meta?.confidence;
                  return (
                    <div
                      key={field.key}
                      className="p-2.5 rounded-[8px] bg-zinc-50 dark:bg-[#161922] border border-zinc-200/80 dark:border-slate-700/70 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-800 dark:text-slate-200">
                          {field.label}
                          {field.required && <span className="text-red-500 ml-0.5">*</span>}
                        </span>
                        {selectedCol && typeof conf === "number" && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${conf >= 0.75
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "bg-amber-500/15 text-amber-500"
                              }`}
                          >
                            {Math.round(conf * 100)}%
                          </span>
                        )}
                      </div>
                      <select
                        value={selectedCol}
                        onChange={(e) => handleMappingChange(field.key, e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#1E222D] text-zinc-900 dark:text-white border border-zinc-200 dark:border-slate-700 rounded-[6px] focus:outline-none focus:border-[#0F766E]"
                      >
                        <option value="">-- Not Mapped --</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Validation Report */}
          {inspection && report.total_rows !== undefined && (
            <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  Data Quality Check
                </h2>
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${report.can_proceed
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-red-500/15 text-red-500"
                    }`}
                >
                  {report.can_proceed ? "Ready to Forecast" : "Action Required"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded bg-zinc-50 dark:bg-[#161922]">
                  <div className="text-zinc-500 dark:text-slate-400">Valid / Total Rows</div>
                  <div className="font-bold text-zinc-900 dark:text-white mt-0.5">
                    {report.valid_rows} / {report.total_rows}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-zinc-50 dark:bg-[#161922]">
                  <div className="text-zinc-500 dark:text-slate-400">Invalid Records</div>
                  <div className="font-bold text-red-500 mt-0.5">{report.invalid_records_count || 0}</div>
                </div>
                <div className="p-2.5 rounded bg-zinc-50 dark:bg-[#161922]">
                  <div className="text-zinc-500 dark:text-slate-400">Valid Zero-Sales</div>
                  <div className="font-bold text-zinc-900 dark:text-white mt-0.5">{report.valid_zero_sales_count || 0}</div>
                </div>
                <div className="p-2.5 rounded bg-zinc-50 dark:bg-[#161922]">
                  <div className="text-zinc-500 dark:text-slate-400">Potential Stockouts</div>
                  <div className="font-bold text-amber-500 mt-0.5">
                    {report.potential_stockout_observations_count || 0}
                  </div>
                </div>
              </div>

              {report.issues?.length > 0 && (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {report.issues.map((iss, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start gap-2 p-2.5 rounded-[6px] text-xs border ${iss.severity === "error"
                        ? "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
                        : iss.severity === "warning"
                          ? "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400"
                          : "bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-300"
                        }`}
                    >
                      {iss.severity === "error" ? (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : iss.severity === "warning" ? (
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{iss.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Confirm & Launch Forecasting */}
              <div className="flex justify-end pt-2 border-t border-zinc-200 dark:border-slate-700/70">
                <button
                  type="button"
                  onClick={handleConfirmForecast}
                  disabled={!canConfirm}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[8px] bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {confirming ? "Launching Pipeline..." : "Confirm & Run 28-Day Forecast"}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Data Preview */}
          {inspection && (
            <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
                  <Table2 className="w-4 h-4 text-[#0F766E]" />
                  Data Preview (First 8 Rows)
                </div>
                <div className="flex rounded-[6px] bg-zinc-100 dark:bg-[#161922] p-0.5 text-xs">
                  {inspection.standardized_preview?.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewTab("standardized")}
                      className={`px-2.5 py-1 rounded-[5px] font-semibold cursor-pointer ${previewTab === "standardized"
                        ? "bg-white dark:bg-[#1E222D] text-zinc-900 dark:text-white shadow-sm"
                        : "text-zinc-500"
                        }`}
                    >
                      Cleaned Data
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewTab("raw")}
                    className={`px-2.5 py-1 rounded-[5px] font-semibold cursor-pointer ${previewTab === "raw"
                      ? "bg-white dark:bg-[#1E222D] text-zinc-900 dark:text-white shadow-sm"
                      : "text-zinc-500"
                      }`}
                  >
                    Original File
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                {previewTab === "standardized" && inspection.standardized_preview?.length > 0 ? (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200 dark:border-slate-700 text-zinc-500 dark:text-slate-400">
                        {Object.keys(inspection.standardized_preview[0]).map((col) => (
                          <th key={col} className="py-2 px-2.5 font-semibold whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {inspection.standardized_preview.map((row, idx) => (
                        <tr key={idx} className="border-b border-zinc-100 dark:border-slate-800/70">
                          {Object.values(row).map((val, cIdx) => (
                            <td key={cIdx} className="py-1.5 px-2.5 whitespace-nowrap text-zinc-700 dark:text-slate-300">
                              {String(val)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200 dark:border-slate-700 text-zinc-500 dark:text-slate-400">
                        {headers.map((col) => (
                          <th key={col} className="py-2 px-2.5 font-semibold whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(inspection.profile?.preview_rows || []).map((row, idx) => (
                        <tr key={idx} className="border-b border-zinc-100 dark:border-slate-800/70">
                          {headers.map((h) => (
                            <td key={h} className="py-1.5 px-2.5 whitespace-nowrap text-zinc-700 dark:text-slate-300">
                              {row[h] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Live Analysis Progress */}
        <div className="lg:col-span-5 bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-6 flex flex-col justify-between h-fit">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">Forecast Progress</h2>
              <span className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA]">{wsProgress}%</span>
            </div>

            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mb-5">
              <div
                className="h-full bg-[#2563EB] dark:bg-[#3B82F6] transition-all duration-300"
                style={{ width: `${wsProgress}%` }}
              />
            </div>

            <div className="space-y-2.5">
              {PIPELINE_STEPS.map((s) => {
                const isDone = completedSteps.has(s.step) || wsProgress === 100;
                const isActive = !isDone && activeWsJobId && runningStep === s.step;
                return (
                  <div
                    key={s.step}
                    className={`flex items-start gap-3 p-2.5 rounded-[8px] border ${isDone
                      ? "bg-green-600/10 border-green-600/25"
                      : isActive
                        ? "bg-blue-600/12 border-blue-600/35 text-[#1E293B] dark:text-white"
                        : "bg-slate-50 dark:bg-[#161922]/60 border-slate-200/70 dark:border-slate-700/60"
                      }`}
                  >
                    <div className="mt-0.5">
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-green-600 dark:text-green-400" />
                      ) : isActive ? (
                        <Loader2 className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] animate-spin" />
                      ) : (
                        <div className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-600" />
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-zinc-900 dark:text-white">{s.title}</div>
                      <div className="text-[11px] text-zinc-500 dark:text-slate-400">{s.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {wsStreamedSummary && (
            <div className="mt-4 p-3 rounded-[8px] bg-[#161922] border border-slate-700 text-white text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
                <Sparkles className="w-3.5 h-3.5" />
                Executive Summary Preview
              </div>
              <p className="text-slate-300 line-clamp-4 leading-relaxed">{wsStreamedSummary}</p>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Uploaded Datasets Management Table */}
      <div className="bg-white dark:bg-[#1E222D] rounded-[8px] border border-zinc-200 dark:border-slate-700/70 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#0F766E] dark:text-[#14B8A6]" />
            <div>
              <h2 className="text-sm font-bold text-zinc-900 dark:text-white">Uploaded Datasets</h2>
              <p className="text-xs text-zinc-500 dark:text-slate-400">
                Inspect, preview, or manage your uploaded sales CSV files
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {datasets.some((d) => d.status === "validated") && (
              <button
                type="button"
                disabled={confirming}
                onClick={() => handleConfirmAllReady(datasets)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#0F766E] hover:bg-[#0E9384] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Confirm All Validated ({datasets.filter((d) => d.status === "validated").length})
              </button>
            )}
            <span className="text-[11px] text-zinc-500 dark:text-slate-400">
              {datasets.length} dataset{datasets.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        {datasetsLoading ? (
          <div className="py-8 text-center text-xs text-zinc-500">Loading uploaded datasets...</div>
        ) : datasets.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500 dark:text-slate-400">
            No datasets uploaded yet. Upload a sales CSV above to get started.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3">Filename</th>
                  <th className="py-2.5 pr-3">Upload Date</th>
                  <th className="py-2.5 pr-3 text-right">Records</th>
                  <th className="py-2.5 pr-3 text-right">Products</th>
                  <th className="py-2.5 pr-3">Date Range</th>
                  <th className="py-2.5 pr-3">Classification</th>
                  <th className="py-2.5 pr-3 text-right">Quality</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {datasets.map((ds) => {
                  const prof = ds.profile || {};
                  const valRep = ds.validation_report || {};
                  const dateRangeStr =
                    valRep.date_min && valRep.date_max
                      ? `${valRep.date_min} → ${valRep.date_max}`
                      : "—";
                  const isActiveJob = activeJobId && ds.analysis_job_id === activeJobId;
                  return (
                    <tr key={ds.dataset_id} className="hover:bg-zinc-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 pr-3 font-semibold text-[#1E293B] dark:text-white">
                        {ds.filename}
                        {isActiveJob && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400 text-[10px]">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-500 dark:text-slate-400">
                        {ds.created_at ? new Date(ds.created_at).toLocaleDateString() : "—"}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {(prof.row_count ?? valRep.total_rows ?? 0).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {valRep.unique_products ?? "—"}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-500 dark:text-slate-400 font-mono text-[11px]">
                        {dateRangeStr}
                      </td>
                      <td className="py-2.5 pr-3">{ds.classification}</td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                        {ds.quality_score != null ? `${ds.quality_score}%` : "—"}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            ds.analysis_job_status === "completed" || ds.status === "confirmed" || ds.status === "validated"
                              ? "bg-green-600/12 text-green-700 dark:bg-green-500/15 dark:text-green-400 border border-green-600/25"
                              : ds.analysis_job_status === "failed" || ds.status === "rejected"
                              ? "bg-red-600/12 text-red-700 dark:bg-red-500/15 dark:text-red-400 border border-red-600/25"
                              : ds.analysis_job_status === "processing" || ds.analysis_job_status === "running"
                              ? "bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400 border border-blue-600/25"
                              : "bg-amber-600/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400 border border-amber-600/25"
                          }`}
                        >
                          {ds.analysis_job_status || ds.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleInspectStoredDataset(ds.dataset_id)}
                            title="Inspect dataset mapping & preview"
                            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {ds.status === "validated" && (
                            <button
                              type="button"
                              disabled={confirming}
                              onClick={() => handleConfirmById(ds)}
                              className="px-2 py-1 rounded bg-[#0F766E]/15 text-[#0F766E] dark:text-[#14B8A6] text-[11px] font-semibold hover:bg-[#0F766E]/25 cursor-pointer disabled:opacity-60"
                            >
                              Confirm
                            </button>
                          )}
                          {ds.analysis_job_id && ds.analysis_job_status === "completed" && onSelectJob && (
                            <button
                              type="button"
                              onClick={() => onSelectJob(ds.analysis_job_id)}
                              className="px-2 py-1 rounded bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400 text-[11px] font-semibold hover:bg-blue-600/20 cursor-pointer"
                            >
                              Load
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteDataset(ds.dataset_id)}
                            title="Delete dataset"
                            className="p-1.5 rounded hover:bg-red-500/15 text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
