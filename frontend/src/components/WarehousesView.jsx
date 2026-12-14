import { useEffect, useMemo, useState } from "react";
import {
  Warehouse,
  Plus,
  ArrowLeftRight,
  History,
  Boxes,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  UploadCloud,
  Truck,
  PackageCheck,
} from "lucide-react";
import { apiRequest } from "../utils/apiClient";
import { STATUS_BADGE_CLASSES } from "../utils/semanticColors";
import { useToast } from "./ui/ToastProvider";

const CARD = "bg-white dark:bg-[#181B22] rounded-[8px] border border-[#E2E8F0] dark:border-[#262A34]";
const INPUT = "px-3 py-1.5 text-xs rounded-[6px] bg-zinc-50 dark:bg-[#111318] border border-zinc-200 dark:border-slate-700 text-zinc-900 dark:text-white focus:outline-none focus:border-[#0F766E]";

export default function WarehousesView({ searchQuery = "", initialSubTab = "warehouses" }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState(initialSubTab);
  const [warehousesData, setWarehousesData] = useState({ has_warehouse_forecasting: false, warehouses: [] });
  const [whInventory, setWhInventory] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [transferRecs, setTransferRecs] = useState([]);
  const [movements, setMovements] = useState([]);
  const [selectedWhDetail, setSelectedWhDetail] = useState(null);
  const [loading, setLoading] = useState(true);

  // Create warehouse form
  const [newWh, setNewWh] = useState({ name: "", code: "", location: "", capacity: "", contact: "" });
  // Create warehouse inventory form
  const [newInv, setNewInv] = useState({ warehouse_id: "", sku: "", on_hand_stock: "", reserved_stock: "0", min_stock_level: "", safety_stock: "" });
  // Create transfer form
  const [newTrf, setNewTrf] = useState({ from_warehouse: "", to_warehouse: "", sku: "", qty: "10" });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [whRes, invRes, trfRes, recRes, movRes] = await Promise.all([
        apiRequest("/api/sc/warehouses/"),
        apiRequest("/api/sc/warehouse-inventory/"),
        apiRequest("/api/sc/transfers/"),
        apiRequest("/api/sc/transfers/recommendations/"),
        apiRequest("/api/sc/movements/"),
      ]);
      setWarehousesData(whRes || { has_warehouse_forecasting: false, warehouses: [] });
      setWhInventory(Array.isArray(invRes) ? invRes : []);
      setTransfers(Array.isArray(trfRes) ? trfRes : []);
      setTransferRecs(recRes?.recommendations || []);
      setMovements(Array.isArray(movRes) ? movRes : []);
    } catch (err) {
      toast.error(err.message || "Failed to load warehouse data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const openWarehouseDetail = async (whId) => {
    try {
      const detail = await apiRequest(`/api/sc/warehouses/${whId}/`);
      setSelectedWhDetail(detail);
    } catch (err) {
      toast.error(err.message || "Failed to load warehouse details.");
    }
  };

  const handleCreateWarehouse = async (e) => {
    e.preventDefault();
    if (!newWh.name.trim()) return;
    try {
      await apiRequest("/api/sc/warehouses/", { method: "POST", body: newWh });
      setNewWh({ name: "", code: "", location: "", capacity: "", contact: "" });
      toast.success("Warehouse created.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleImportWarehousesCsv = async (file) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await apiRequest("/api/sc/warehouses/import-csv/", { method: "POST", body: form });
      toast.success(`Imported warehouses (${res.created} created, ${res.updated} updated).`);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveWhInventory = async (e) => {
    e.preventDefault();
    if (!newInv.warehouse_id || !newInv.sku) return;
    try {
      await apiRequest("/api/sc/warehouse-inventory/", { method: "POST", body: newInv });
      setNewInv({ warehouse_id: "", sku: "", on_hand_stock: "", reserved_stock: "0", min_stock_level: "", safety_stock: "" });
      toast.success("Warehouse inventory updated.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateTransfer = async (payload) => {
    try {
      await apiRequest("/api/sc/transfers/", { method: "POST", body: payload });
      toast.success("Stock transfer planned.");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDispatchTransfer = async (id) => {
    try {
      await apiRequest(`/api/sc/transfers/${id}/dispatch/`, { method: "POST", body: {} });
      toast.success("Transfer dispatched (deducted from source warehouse).");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReceiveTransfer = async (id) => {
    try {
      await apiRequest(`/api/sc/transfers/${id}/receive/`, { method: "POST", body: {} });
      toast.success("Transfer received (destination stock updated).");
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const q = searchQuery.toLowerCase();
  const warehouses = useMemo(
    () => (warehousesData.warehouses || []).filter((w) => !q || w.name.toLowerCase().includes(q) || (w.location || "").toLowerCase().includes(q)),
    [warehousesData, q]
  );

  const filteredInv = useMemo(
    () => whInventory.filter((r) => !q || r.sku.toLowerCase().includes(q) || r.product_name.toLowerCase().includes(q) || r.warehouse_name.toLowerCase().includes(q)),
    [whInventory, q]
  );

  if (selectedWhDetail) {
    const wh = selectedWhDetail.warehouse;
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelectedWhDetail(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] dark:text-[#14B8A6] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Warehouses
        </button>

        <div className={`${CARD} p-5 flex flex-wrap items-center justify-between gap-4`}>
          <div>
            <h1 className="text-lg font-bold text-zinc-950 dark:text-white">{wh.name} ({wh.code})</h1>
            <p className="text-xs text-zinc-500 dark:text-slate-400">
              {wh.location || "Location not specified"} {wh.address ? `• ${wh.address}` : ""} • Contact: {wh.contact}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            <div className="px-3 py-1.5 rounded bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 font-semibold">
              Available: {wh.total_available} u
            </div>
            {wh.utilization_pct !== null && (
              <div className="px-3 py-1.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-400 font-semibold">
                Utilization: {wh.utilization_pct}%
              </div>
            )}
            <div className="px-3 py-1.5 rounded bg-red-500/10 text-red-700 dark:text-red-400 font-semibold">
              Critical Items: {wh.critical_count}
            </div>
          </div>
        </div>

        {selectedWhDetail.forecast_notice && (
          <div className="p-3 rounded-[8px] bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{selectedWhDetail.forecast_notice}</span>
          </div>
        )}

        <div className={`${CARD} p-5 space-y-3`}>
          <h2 className="text-sm font-bold text-zinc-950 dark:text-white">Warehouse Product Inventory</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500">
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3 text-right">On-Hand</th>
                  <th className="py-2 pr-3 text-right">Reserved</th>
                  <th className="py-2 pr-3 text-right">Available</th>
                  <th className="py-2 pr-3 text-right">Damaged</th>
                  <th className="py-2 pr-3 text-right">Min / Safety</th>
                  <th className="py-2 text-right">Forecast (Daily / 28D)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {(selectedWhDetail.inventory || []).map((item) => (
                  <tr key={item.inventory_id}>
                    <td className="py-2 pr-3 font-mono">{item.sku}</td>
                    <td className="py-2 pr-3 font-semibold">{item.product_name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{item.on_hand_stock}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{item.reserved_stock}</td>
                    <td className="py-2 pr-3 text-right font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">{item.available_stock}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{item.damaged_stock ?? "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{item.min_stock_level ?? "—"} / {item.safety_stock ?? "—"}</td>
                    <td className="py-2 text-right tabular-nums text-violet-600 dark:text-violet-400">
                      {item.forecasted_daily_demand !== null ? `${item.forecasted_daily_demand}/d (${item.forecasted_28d_demand})` : "No WH sales"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${CARD} p-5 space-y-3`}>
          <h2 className="text-sm font-bold text-zinc-950 dark:text-white">Warehouse Movement History</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3 text-right">Delta</th>
                  <th className="py-2 pr-3 text-right">Balance</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {(selectedWhDetail.movements || []).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 text-zinc-500">{new Date(m.occurred_at).toLocaleString()}</td>
                    <td className="py-2 pr-3 font-mono">{m.sku}</td>
                    <td className="py-2 pr-3">{m.movement_type}</td>
                    <td className={`py-2 pr-3 text-right font-semibold tabular-nums ${m.quantity_delta >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                      {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{m.balance_after ?? "—"}</td>
                    <td className="py-2 text-zinc-500">{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-zinc-950 dark:text-white flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-[#0891B2]" /> Multi-Warehouse Management
          </h1>
          <p className="text-xs text-zinc-500 dark:text-slate-400">
            Track warehouse-specific stock, capacity utilization, transfer recommendations, and movement history.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-zinc-100 dark:bg-[#161922] p-1 rounded-[8px] border border-zinc-200 dark:border-slate-700/70">
          {[
            { id: "warehouses", label: "Warehouses", icon: Warehouse },
            { id: "inventory", label: "Warehouse Inventory", icon: Boxes },
            { id: "transfers", label: "Stock Transfers", icon: ArrowLeftRight },
            { id: "movements", label: "Movement History", icon: History },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-semibold cursor-pointer ${
                subTab === t.id
                  ? "bg-white dark:bg-[#181B22] text-[#0891B2] dark:text-[#06B6D4] shadow-xs"
                  : "text-zinc-600 dark:text-slate-400"
              }`}
            >
              <t.icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {!warehousesData.has_warehouse_forecasting && (
        <div className="p-3 rounded-[8px] bg-slate-500/10 border border-slate-500/25 text-xs text-slate-600 dark:text-slate-300">
          Company-level forecasting is active. Upload Sales History with a <code className="font-mono">warehouse_id</code> column to enable warehouse-specific demand forecasts.
        </div>
      )}

      {subTab === "warehouses" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className={`${CARD} p-4`}>
              <div className="text-zinc-500">Total Warehouses</div>
              <div className="text-xl font-bold mt-1 tabular-nums">{warehouses.length}</div>
            </div>
            <div className={`${CARD} p-4`}>
              <div className="text-zinc-500">Total Available Stock</div>
              <div className="text-xl font-bold text-cyan-600 dark:text-cyan-400 mt-1 tabular-nums">
                {warehouses.reduce((s, w) => s + (w.total_available || 0), 0).toLocaleString()}
              </div>
            </div>
            <div className={`${CARD} p-4`}>
              <div className="text-zinc-500">Critical Stock Items</div>
              <div className="text-xl font-bold text-red-600 dark:text-red-400 mt-1 tabular-nums">
                {warehouses.reduce((s, w) => s + (w.critical_count || 0), 0)}
              </div>
            </div>
            <div className={`${CARD} p-4`}>
              <div className="text-zinc-500">Excess Stock Items</div>
              <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                {warehouses.reduce((s, w) => s + (w.excess_count || 0), 0)}
              </div>
            </div>
          </div>

          <form onSubmit={handleCreateWarehouse} className={`${CARD} p-4 flex flex-wrap items-end gap-2.5`}>
            <input value={newWh.name} onChange={(e) => setNewWh({ ...newWh, name: e.target.value })} placeholder="Warehouse Name *" className={INPUT} required />
            <input value={newWh.code} onChange={(e) => setNewWh({ ...newWh, code: e.target.value })} placeholder="Code (e.g. WH-DHK)" className={INPUT} />
            <input value={newWh.location} onChange={(e) => setNewWh({ ...newWh, location: e.target.value })} placeholder="Location / City" className={INPUT} />
            <input type="number" value={newWh.capacity} onChange={(e) => setNewWh({ ...newWh, capacity: e.target.value })} placeholder="Capacity (units)" className={INPUT} />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F766E] text-white text-xs font-bold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add Warehouse
            </button>
            <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-zinc-100 dark:bg-slate-800 text-xs font-semibold cursor-pointer">
              <UploadCloud className="w-3.5 h-3.5" /> Import CSV
              <input type="file" accept=".csv" className="hidden" onChange={(e) => handleImportWarehousesCsv(e.target.files?.[0])} />
            </label>
          </form>

          <div className={`${CARD} overflow-hidden`}>
            {loading ? (
              <div className="p-8 text-center text-xs text-zinc-500">Loading warehouses...</div>
            ) : warehouses.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">No warehouses yet. Add one above or import an Inventory History CSV.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                      <th className="py-2.5 px-4">Warehouse</th>
                      <th className="py-2.5 px-4">Location</th>
                      <th className="py-2.5 px-4 text-right">SKUs</th>
                      <th className="py-2.5 px-4 text-right">Available</th>
                      <th className="py-2.5 px-4 text-right">Value</th>
                      <th className="py-2.5 px-4 text-right">Utilization</th>
                      <th className="py-2.5 px-4 text-right">Critical / Excess</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                    {warehouses.map((w) => (
                      <tr key={w.id} className="hover:bg-zinc-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-bold">{w.name} <span className="text-[11px] font-mono text-zinc-500">({w.code})</span></td>
                        <td className="py-2.5 px-4 text-zinc-500">{w.location || "—"}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.products_count}</td>
                        <td className="py-2.5 px-4 text-right font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums">{w.total_available}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.inventory_value !== null ? `$${w.inventory_value.toLocaleString()}` : "—"}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.utilization_pct !== null ? `${w.utilization_pct}%` : "—"}</td>
                        <td className="py-2.5 px-4 text-right">
                          <span className="text-red-600 font-semibold">{w.critical_count}</span> / <span className="text-amber-600 font-semibold">{w.excess_count}</span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button type="button" onClick={() => openWarehouseDetail(w.id)} className="px-2.5 py-1 rounded bg-[#0891B2]/15 text-[#0891B2] dark:text-[#06B6D4] font-semibold cursor-pointer">
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === "inventory" && (
        <div className="space-y-4">
          <form onSubmit={handleSaveWhInventory} className={`${CARD} p-4 flex flex-wrap items-end gap-2.5`}>
            <select value={newInv.warehouse_id} onChange={(e) => setNewInv({ ...newInv, warehouse_id: e.target.value })} className={INPUT} required>
              <option value="">Select Warehouse *</option>
              {(warehousesData.warehouses || []).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <input value={newInv.sku} onChange={(e) => setNewInv({ ...newInv, sku: e.target.value })} placeholder="SKU / Product ID *" className={INPUT} required />
            <input type="number" value={newInv.on_hand_stock} onChange={(e) => setNewInv({ ...newInv, on_hand_stock: e.target.value })} placeholder="On-hand *" className={INPUT} required />
            <input type="number" value={newInv.reserved_stock} onChange={(e) => setNewInv({ ...newInv, reserved_stock: e.target.value })} placeholder="Reserved" className={INPUT} />
            <input type="number" value={newInv.min_stock_level} onChange={(e) => setNewInv({ ...newInv, min_stock_level: e.target.value })} placeholder="Min Stock" className={INPUT} />
            <input type="number" value={newInv.safety_stock} onChange={(e) => setNewInv({ ...newInv, safety_stock: e.target.value })} placeholder="Safety Stock" className={INPUT} />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F766E] text-white text-xs font-bold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Update Stock
            </button>
          </form>

          <div className={`${CARD} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                    <th className="py-2.5 px-4">Warehouse</th>
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4 text-right">On-Hand</th>
                    <th className="py-2.5 px-4 text-right">Reserved</th>
                    <th className="py-2.5 px-4 text-right">Available</th>
                    <th className="py-2.5 px-4 text-right">Min / Safety</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                  {filteredInv.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-4 font-semibold">{r.warehouse_name}</td>
                      <td className="py-2.5 px-4 font-mono">{r.sku}</td>
                      <td className="py-2.5 px-4">{r.product_name}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{r.on_hand_stock}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{r.reserved_stock}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">{r.available_stock}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{r.min_stock_level ?? "—"} / {r.safety_stock ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === "transfers" && (
        <div className="space-y-4">
          {transferRecs.length > 0 && (
            <div className={`${CARD} p-4 space-y-3`}>
              <h2 className="text-sm font-bold text-zinc-950 dark:text-white">Recommended Stock Transfers (Surplus → Deficit)</h2>
              <div className="space-y-2">
                {transferRecs.map((rec, i) => (
                  <div key={i} className="p-3 rounded-[8px] bg-zinc-50 dark:bg-[#111318] border border-zinc-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold">{rec.sku} ({rec.product_name}) — Transfer {rec.recommended_qty} units: {rec.from_warehouse} → {rec.to_warehouse}</div>
                      <div className="text-zinc-500 mt-0.5">{rec.reason}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCreateTransfer({ from_warehouse: rec.from_warehouse, to_warehouse: rec.to_warehouse, sku: rec.sku, qty: rec.recommended_qty })}
                      className="px-3 py-1.5 rounded bg-[#0F766E] text-white font-semibold cursor-pointer"
                    >
                      Plan Transfer
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateTransfer(newTrf);
            }}
            className={`${CARD} p-4 flex flex-wrap items-end gap-2.5`}
          >
            <select value={newTrf.from_warehouse} onChange={(e) => setNewTrf({ ...newTrf, from_warehouse: e.target.value })} className={INPUT} required>
              <option value="">From Warehouse *</option>
              {(warehousesData.warehouses || []).map((w) => (
                <option key={w.id} value={w.name}>{w.name}</option>
              ))}
            </select>
            <select value={newTrf.to_warehouse} onChange={(e) => setNewTrf({ ...newTrf, to_warehouse: e.target.value })} className={INPUT} required>
              <option value="">To Warehouse *</option>
              {(warehousesData.warehouses || []).map((w) => (
                <option key={w.id} value={w.name}>{w.name}</option>
              ))}
            </select>
            <input value={newTrf.sku} onChange={(e) => setNewTrf({ ...newTrf, sku: e.target.value })} placeholder="SKU *" className={INPUT} required />
            <input type="number" min={1} value={newTrf.qty} onChange={(e) => setNewTrf({ ...newTrf, qty: e.target.value })} placeholder="Qty" className={INPUT} required />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F766E] text-white text-xs font-bold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Plan Manual Transfer
            </button>
          </form>

          <div className={`${CARD} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                    <th className="py-2.5 px-4">Ref</th>
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-4">From → To</th>
                    <th className="py-2.5 px-4 text-right">Planned / Dispatched / Received</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                  {transfers.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-4 font-mono font-bold">{t.ref}</td>
                      <td className="py-2.5 px-4 font-mono">{t.sku}</td>
                      <td className="py-2.5 px-4">{t.from_warehouse} → {t.to_warehouse}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{t.qty} / {t.dispatched_qty} / {t.received_qty}</td>
                      <td className="py-2.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${t.status === "Received" ? STATUS_BADGE_CLASSES.healthy : t.status === "In Transit" ? STATUS_BADGE_CLASSES.info : STATUS_BADGE_CLASSES.low}`}>
                          {t.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right space-x-1.5">
                        {t.status === "Planned" && (
                          <button type="button" onClick={() => handleDispatchTransfer(t.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold cursor-pointer">
                            <Truck className="w-3 h-3" /> Dispatch
                          </button>
                        )}
                        {t.status === "In Transit" && (
                          <button type="button" onClick={() => handleReceiveTransfer(t.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer">
                            <PackageCheck className="w-3 h-3" /> Mark Received
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === "movements" && (
        <div className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-slate-700 text-[11px] uppercase text-zinc-500 bg-zinc-50 dark:bg-[#111318]">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Warehouse</th>
                  <th className="py-2.5 px-4">SKU</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4 text-right">Delta</th>
                  <th className="py-2.5 px-4 text-right">Balance</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-slate-800">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 text-zinc-500">{new Date(m.occurred_at).toLocaleString()}</td>
                    <td className="py-2.5 px-4 font-semibold">{m.warehouse}</td>
                    <td className="py-2.5 px-4 font-mono">{m.sku}</td>
                    <td className="py-2.5 px-4">{m.movement_type}</td>
                    <td className={`py-2.5 px-4 text-right font-bold tabular-nums ${m.quantity_delta >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                      {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{m.balance_after ?? "—"}</td>
                    <td className="py-2.5 px-4 text-zinc-500">{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
