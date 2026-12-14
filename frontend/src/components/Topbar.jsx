import { useEffect, useRef, useState } from "react";
import {
  Search,
  Bell,
  Building2,
  Moon,
  Sun,
  User,
  Globe,
  Lock,
  LogOut,
  Menu,
  X,
  Keyboard,
  SlidersHorizontal,
  Gift,
  AlertTriangle,
  ArrowLeftRight,
  Truck,
  Database,
  CheckCheck,
} from "lucide-react";
import { useSaas } from "../context/SaasContext";
import { TierBadge } from "./ui/TierComponents";
import { apiRequest } from "../utils/apiClient";

export default function Topbar({
  activeJob,
  user,
  onLogout,
  searchQuery,
  setSearchQuery,
  darkMode,
  setDarkMode,
  onNavigate,
  onOpenMobileMenu,
  onOpenPalette,
  onOpenShortcuts,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("dreams_dismissed_notifs") || "[]"));
    } catch {
      return new Set();
    }
  });
  const notifRef = useRef(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { saasState, openUpgradeModal, setOnboardingOpen } = useSaas();
  const criticalCount = activeJob?.summary_kpis?.critical_count || 0;

  const loadNotifications = async () => {
    setNotifLoading(true);
    const items = [];
    try {
      const [repRes, trfRes, perfRes, relRes] = await Promise.all([
        apiRequest(`/api/sc/replenishment/${activeJob?.id ? `?job_id=${encodeURIComponent(activeJob.id)}` : ""}`).catch(() => null),
        apiRequest("/api/sc/transfers/recommendations/").catch(() => null),
        apiRequest("/api/sc/supplier-performance/").catch(() => null),
        apiRequest("/api/ingestion/relationships/").catch(() => null),
      ]);

      (repRes?.items || [])
        .filter((i) => i.priority === "Critical" || i.priority === "Urgent")
        .slice(0, 5)
        .forEach((i) => {
          items.push({
            id: `rep-${i.sku}-${i.warehouse}`,
            type: "critical",
            title: `${i.priority}: ${i.product_name} (${i.warehouse})`,
            desc: `Avail: ${i.available_stock ?? "—"}u • Order ${i.recommended_order_qty}u (${i.supplier_name})`,
            target: "replenishment",
          });
        });

      (trfRes?.recommendations || []).slice(0, 3).forEach((r) => {
        items.push({
          id: `trf-${r.sku}-${r.from_warehouse}-${r.to_warehouse}`,
          type: "transfer",
          title: `Transfer ${r.recommended_qty}u of ${r.sku}`,
          desc: `${r.from_warehouse} → ${r.to_warehouse}`,
          target: "warehouses",
        });
      });

      (perfRes?.suppliers || [])
        .filter((s) => s.reliability_status === "Frequent Delays")
        .slice(0, 3)
        .forEach((s) => {
          items.push({
            id: `sup-${s.supplier_code}`,
            type: "supplier",
            title: `Frequent Delays: ${s.supplier_name}`,
            desc: `On-Time: ${s.on_time_delivery_rate ?? "—"}% • Avg LT: ${s.avg_actual_lead_time ?? "—"}d`,
            target: "suppliers",
          });
        });

      (relRes?.issues || []).slice(0, 3).forEach((iss, idx) => {
        items.push({
          id: `rel-${iss.type}-${idx}`,
          type: "data",
          title: "Dataset Connection Warning",
          desc: iss.message,
          target: "upload",
        });
      });
    } finally {
      if (items.length === 0 && criticalCount > 0) {
        items.push({
          id: `job-crit-${activeJob?.id || "0"}`,
          type: "critical",
          title: `${criticalCount} Critical Stock SKU(s)`,
          desc: "Click to inspect low-stock products requiring immediate attention.",
          target: "low-stocks",
        });
      }
      setNotifications(items);
      setNotifLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [activeJob?.id]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const unreadNotifications = notifications.filter((n) => !dismissedIds.has(n.id));
  const badgeCount = unreadNotifications.length || criticalCount;

  const markAllRead = () => {
    const next = new Set(dismissedIds);
    notifications.forEach((n) => next.add(n.id));
    setDismissedIds(next);
    try {
      localStorage.setItem("dreams_dismissed_notifs", JSON.stringify(Array.from(next)));
    } catch {
      // ignore
    }
  };

  return (
    <header className="sticky top-0 z-20 bg-white dark:bg-[#181B22] border-b border-[#E5E3DC] dark:border-[#262A34]">
      <div className="h-16 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Mobile Menu + Search bar */}
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          <button
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="md:hidden p-2 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="relative w-full max-w-xs hidden sm:block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU or product..."
              className="w-full pl-9 pr-12 py-2 text-sm bg-[#F8FAFC] dark:bg-[#111318] text-[#1E293B] dark:text-white border border-[#E2E8F0] dark:border-[#262A34] rounded-[6px] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#3B82F6]"
            />
            <button
              type="button"
              onClick={onOpenPalette}
              title="Open Command Palette (Ctrl+K)"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono font-medium text-slate-500 hover:text-[#1E293B] dark:hover:text-white bg-white dark:bg-[#181B22] border border-[#E2E8F0] dark:border-[#262A34] px-1.5 py-0.5 rounded cursor-pointer"
            >
              ⌘K
            </button>
          </div>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setOnboardingOpen(true)}
            title={saasState?.onboarding?.completed ? "Edit workspace setup & personalization" : "Complete workspace setup"}
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-[#2563EB]/10 dark:bg-[#3B82F6]/15 text-[#2563EB] dark:text-[#60A5FA] border border-[#2563EB]/25 dark:border-[#3B82F6]/30 text-xs font-semibold hover:bg-[#2563EB]/15 transition cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span className="max-w-[120px] truncate">
              {saasState?.onboarding?.completed
                ? saasState?.onboarding?.data?.company_name || "Setup"
                : "Setup"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openUpgradeModal("Manage your DreamsAI subscription tier.")}
            title="Current Subscription Plan"
            className="hidden sm:inline-flex items-center cursor-pointer"
          >
            <TierBadge tier={saasState?.plan_tier} />
          </button>

          {activeJob && (
            <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-xs font-medium text-[#1E293B] dark:text-slate-100">
              <Building2 className="w-3.5 h-3.5 text-[#0891B2] dark:text-[#22D3EE]" />
              <span className="max-w-[160px] truncate">{activeJob.company_name}</span>
            </div>
          )}

          <button
            onClick={() => setMobileSearchOpen((v) => !v)}
            aria-label="Toggle search"
            className="sm:hidden p-2 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] transition cursor-pointer"
          >
            {mobileSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard Shortcuts (Shift + ?)"
            className="hidden md:flex p-2 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition cursor-pointer"
          >
            <Keyboard className="w-4 h-4" />
          </button>

          <button
            onClick={() => setDarkMode(!darkMode)}
            aria-label="Toggle dark mode"
            title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className="p-2 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                const next = !notifOpen;
                setNotifOpen(next);
                if (next) loadNotifications();
              }}
              aria-label="Notifications"
              title="Supply Chain Notifications"
              className="relative p-2 rounded-[6px] bg-[#F8FAFC] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#262A34] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {badgeCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {badgeCount > 9 ? "9+" : badgeCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[8px] bg-white dark:bg-[#181B22] border border-[#E5E3DC] dark:border-[#262A34] shadow-xl z-50 text-xs overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#E5E3DC] dark:border-[#262A34] flex items-center justify-between">
                  <span className="font-bold text-zinc-900 dark:text-white">
                    Notifications ({unreadNotifications.length})
                  </span>
                  <div className="flex items-center gap-2">
                    {unreadNotifications.length > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6] hover:underline cursor-pointer"
                      >
                        <CheckCheck className="w-3 h-3" /> Mark all read
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-zinc-100 dark:divide-slate-800">
                  {notifLoading && notifications.length === 0 ? (
                    <div className="p-6 text-center text-zinc-500">Checking supply chain alerts...</div>
                  ) : unreadNotifications.length === 0 ? (
                    <div className="p-6 text-center text-zinc-500">
                      All clear — no unread supply chain alerts.
                    </div>
                  ) : (
                    unreadNotifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate?.(n.target);
                        }}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-zinc-50 dark:hover:bg-slate-800/40 flex items-start gap-2.5 transition cursor-pointer"
                      >
                        <div className="mt-0.5 shrink-0">
                          {n.type === "critical" ? (
                            <AlertTriangle className="w-4 h-4 text-red-500" />
                          ) : n.type === "transfer" ? (
                            <ArrowLeftRight className="w-4 h-4 text-cyan-500" />
                          ) : n.type === "supplier" ? (
                            <Truck className="w-4 h-4 text-amber-500" />
                          ) : (
                            <Database className="w-4 h-4 text-blue-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-zinc-900 dark:text-white truncate">{n.title}</div>
                          <div className="text-[11px] text-zinc-500 dark:text-slate-400 line-clamp-2 mt-0.5">{n.desc}</div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Account menu"
              className="p-2 rounded-[6px] bg-[#1E293B] dark:bg-slate-800 border border-transparent dark:border-[#262A34] text-white hover:bg-[#2563EB] dark:hover:bg-[#3B82F6] transition cursor-pointer"
            >
              <User className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                onMouseLeave={() => setMenuOpen(false)}
                className="absolute right-0 mt-2 w-56 rounded-[8px] bg-white dark:bg-[#181B22] border border-[#E5E3DC] dark:border-[#262A34] shadow-lg py-1.5 z-50 text-xs animate-modal-pop"
              >
                <div className="px-3.5 py-2 border-b border-[#E5E3DC] dark:border-[#262A34]">
                  <div className="font-semibold text-zinc-900 dark:text-white truncate">{user ? user.name : "Guest User"}</div>
                  <div className="text-[11px] text-zinc-500 truncate">{user ? user.email : "Not signed in"}</div>
                </div>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate?.("referrals");
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Gift className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#14B8A6]" /> Referrals & Affiliates
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate?.("landing");
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#14B8A6]" /> Landing Page
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate?.("lock");
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-zinc-500" /> Lock Screen
                </button>
                <div className="my-1 border-t border-[#E5E3DC] dark:border-[#262A34]" />
                {user ? (
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout?.();
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-red-600 dark:text-red-400 hover:bg-red-500/10 font-semibold cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Sign Out
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate?.("signin");
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-[#0F766E] dark:text-[#14B8A6] hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Sign In
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {mobileSearchOpen && (
        <div className="sm:hidden px-3 pb-3 pt-1 border-t border-[#E5E3DC] dark:border-[#262A34]">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU or product..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#F7F6F2] dark:bg-[#111318] text-zinc-900 dark:text-white border border-[#E5E3DC] dark:border-[#262A34] rounded-[6px] focus:outline-none focus:border-[#0F766E] dark:focus:border-[#14B8A6]"
            />
          </div>
        </div>
      )}
    </header>
  );
}
