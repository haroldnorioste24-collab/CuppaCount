// ============================================================================
// CuppaCount — Cafe Inventory & Supplier Tracker (Supabase + Vanilla JS)
// ============================================================================

// ⬇️ PASTE YOUR REAL SUPABASE VALUES HERE BEFORE COMMITTING ⬇️
const SUPABASE_URL = "https://xuldrkdpcntfzlqomqic.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_YsqjdjcUuS8mxcAgPbiRVw_64svxRhI";
// ⬆️ KEEP YOUR EXISTING URL & PUBLISHABLE/ANON KEY ABOVE ⬆️

const CATEGORIES = ["Coffee (Cafe)", "Tea", "Milk Tea", "Shared / Packaging"];

const state = {
  sb: null,
  user: null,
  authMode: "login",
  showWelcomeNext: false,
  welcomeTimer: null,
  activeTab: "dashboard",
  activeCategory: "All",
  searchQuery: "",
  expiringOnly: false,
  suppliers: [],
  inventory: [],
  reorders: [],
  history: [],
  selectedItemId: null,
  charts: { pie: null, bar: null },
};

// -------------------- Formatting, Rounding & Helpers --------------------

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function formatPHP(val) {
  const num = Number(val) || 0;
  return "₱" + num.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatQty(val) {
  const num = Number(val) || 0;
  return num.toLocaleString("en-PH", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getStockStatus(item) {
  const stock = Number(item.current_stock) || 0;
  const threshold = Number(item.reorder_threshold) || 0;
  if (stock <= 0) return { label: "Sold Out", cls: "badge-red" };
  if (stock <= threshold) return { label: "Low Stock", cls: "badge-amber" };
  return { label: "Available", cls: "badge-green" };
}

function getExpiryStatus(expiryDate) {
  if (!expiryDate) {
    return { label: "N/A", cls: "badge-neutral", atRisk: false, expired: false, diffDays: null };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(expiryDate + "T00:00:00");
  if (Number.isNaN(exp.getTime())) {
    return { label: "N/A", cls: "badge-neutral", atRisk: false, expired: false, diffDays: null };
  }
  const diffDays = Math.ceil((exp - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return { label: "Expired", cls: "badge-red", atRisk: true, expired: true, diffDays };
  if (diffDays === 0) return { label: "Expires Today", cls: "badge-amber", atRisk: true, expired: false, diffDays };
  if (diffDays <= 7) return { label: `Expiring (${diffDays}d)`, cls: "badge-amber", atRisk: true, expired: false, diffDays };
  return { label: "Good", cls: "badge-green", atRisk: false, expired: false, diffDays };
}

function getUserDisplayName() {
  return state.user?.user_metadata?.full_name || state.user?.email?.split("@")[0] || "Cafe Owner";
}

function getCafeName() {
  return state.user?.user_metadata?.cafe_name || "My Cafe Workspace";
}

function isWorkspaceEmpty() {
  return state.suppliers.length === 0 && state.inventory.length === 0 && state.reorders.length === 0;
}

function qsDismissKey() {
  return state.user ? `cuppacount_qs_dismissed_${state.user.id}` : "cuppacount_qs_dismissed";
}

function isQuickStartDismissed() {
  try {
    return localStorage.getItem(qsDismissKey()) === "1";
  } catch {
    return false;
  }
}

function setQuickStartDismissed() {
  try {
    localStorage.setItem(qsDismissKey(), "1");
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

// -------------------- UI Feedback Helpers --------------------

function showToast(msg, isError = false) {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function setLoading(isLoading) {
  document.getElementById("global-loader").classList.toggle("hidden", !isLoading);
}

function showGlobalError(msg) {
  const wrap = document.getElementById("global-error");
  const text = document.getElementById("global-error-text");
  if (!msg) {
    wrap.classList.add("hidden");
    return;
  }
  text.textContent = msg;
  wrap.classList.remove("hidden");
}

function setInlineError(elId, msg) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// -------------------- Supabase Initialization & Auth --------------------

function initSupabase() {
  const keysMissing =
    !SUPABASE_URL ||
    !SUPABASE_ANON_KEY ||
    SUPABASE_URL.includes("YOUR_SUPABASE_URL") ||
    SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY");

  if (keysMissing) {
    document.getElementById("config-warning").classList.remove("hidden");
    return false;
  }

  if (!window.supabase?.createClient) {
    showGlobalError("Failed to load Supabase client library from CDN. Check your internet connection.");
    document.getElementById("config-warning").classList.remove("hidden");
    document.getElementById("config-warning").textContent =
      "Unable to load Supabase library from CDN. Please refresh the page or check your connection.";
    return false;
  }

  state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return true;
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === "signup";
  document.querySelectorAll(".auth-tab").forEach((btn) => {
    const active = btn.dataset.authMode === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.getElementById("signup-fields").classList.toggle("hidden", !isSignup);
  document.getElementById("auth-password").setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
  document.getElementById("auth-submit-btn").textContent = isSignup ? "Create Account" : "Log In";
  setInlineError("auth-error", "");
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const submitBtn = document.getElementById("auth-submit-btn");
  setInlineError("auth-error", "");

  if (!state.sb) {
    setInlineError("auth-error", "Please paste your Supabase URL and Publishable/Anon Key at the top of app.js first.");
    return;
  }

  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const fullName = document.getElementById("auth-fullname").value.trim();
  const cafeName = document.getElementById("auth-cafename").value.trim();

  if (password.length < 6) {
    setInlineError("auth-error", "Password must be at least 6 characters.");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = state.authMode === "login" ? "Logging in..." : "Creating workspace...";

  try {
    if (state.authMode === "signup") {
      if (!fullName) throw new Error("Please enter your Full Name.");
      state.showWelcomeNext = true;
      const { data, error } = await state.sb.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            cafe_name: cafeName || `${fullName}'s Cafe`,
          },
        },
      });
      if (error) throw error;
      if (!data.session) {
        state.showWelcomeNext = false;
        throw new Error(
          "Account created, but Email Confirmation is enabled in Supabase. Turn OFF 'Confirm email' under Authentication > Sign In / Providers > Email, then log in."
        );
      }
    } else {
      state.showWelcomeNext = true;
      const { error } = await state.sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    state.showWelcomeNext = false;
    setInlineError("auth-error", err.message || "Authentication failed. Please check your credentials.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = state.authMode === "login" ? "Log In" : "Create Account";
  }
}

function showWelcomePopup() {
  document.getElementById("welcome-title").textContent = `Welcome to CuppaCount, ${getUserDisplayName()}!`;
  document.getElementById("welcome-subtitle").textContent = `${getCafeName()} is synced and ready to track.`;
  openModal("welcome-modal");

  let seconds = 5;
  const cdEl = document.getElementById("welcome-countdown");
  cdEl.textContent = seconds;

  clearInterval(state.welcomeTimer);
  state.welcomeTimer = setInterval(() => {
    seconds -= 1;
    cdEl.textContent = Math.max(0, seconds);
    if (seconds <= 0) dismissWelcomePopup();
  }, 1000);
}

function dismissWelcomePopup() {
  clearInterval(state.welcomeTimer);
  state.welcomeTimer = null;
  closeModal("welcome-modal");
}

async function onSignedIn(user) {
  state.user = user;
  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-view").classList.remove("hidden");
  document.getElementById("header-user-name").textContent = getUserDisplayName();
  document.getElementById("header-cafe-name").textContent = getCafeName();

  switchTab("dashboard");

  if (state.showWelcomeNext) {
    state.showWelcomeNext = false;
    showWelcomePopup();
  }

  await loadAllData();
}

function onSignedOut() {
  state.user = null;
  state.suppliers = [];
  state.inventory = [];
  state.reorders = [];
  state.history = [];
  state.selectedItemId = null;
  state.activeCategory = "All";
  state.searchQuery = "";
  state.expiringOnly = false;

  if (state.charts.pie) {
    state.charts.pie.destroy();
    state.charts.pie = null;
  }
  if (state.charts.bar) {
    state.charts.bar.destroy();
    state.charts.bar = null;
  }

  dismissWelcomePopup();
  showGlobalError("");
  document.getElementById("inventory-search").value = "";
  document.getElementById("filter-expiring").checked = false;
  document.querySelectorAll(".cat-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.category === "All");
  });
  document.getElementById("calc-widget").classList.add("hidden");
  document.getElementById("app-view").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
  document.getElementById("auth-form").reset();
  setAuthMode("login");
}

// -------------------- Data Fetching & Optional Sample Data --------------------

async function loadAllData() {
  if (!state.sb || !state.user) return;
  setLoading(true);
  showGlobalError("");

  try {
    const [supRes, invRes, reoRes, hisRes] = await Promise.all([
      state.sb.from("suppliers").select("*").order("name", { ascending: true }),
      state.sb.from("inventory_items").select("*").order("name", { ascending: true }),
      state.sb.from("reorder_orders").select("*").order("ordered_at", { ascending: false }),
      state.sb.from("inventory_history").select("*").order("created_at", { ascending: false }),
    ]);

    if (supRes.error) throw supRes.error;
    if (invRes.error) throw invRes.error;
    if (reoRes.error) throw reoRes.error;
    if (hisRes.error) throw hisRes.error;

    state.suppliers = supRes.data || [];
    state.inventory = invRes.data || [];
    state.reorders = reoRes.data || [];
    state.history = hisRes.data || [];

    renderAll();
  } catch (err) {
    showGlobalError(
      `Supabase Query Error: ${err.message}. Check your Supabase URL/Key, RLS policies, and GRANT permissions for authenticated.`
    );
  } finally {
    setLoading(false);
  }
}

async function loadSampleCafeData(triggerBtn = null) {
  if (!state.sb || !state.user) return;

  if (!isWorkspaceEmpty()) {
    showToast("Sample data is available only for empty workspaces.");
    return;
  }

  const originalText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "Loading sample data...";
  }
  setLoading(true);

  try {
    const { error } = await state.sb.rpc("seed_my_workspace");
    if (error) throw error;

    showToast("Sample cafe suppliers, inventory, reorders, and history loaded.");
    await loadAllData();
  } catch (err) {
    showToast(
      `Could not load sample data: ${err.message}. Run GRANT EXECUTE ON FUNCTION public.seed_my_workspace() TO authenticated; in Supabase SQL Editor.`,
      true
    );
  } finally {
    setLoading(false);
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalText;
    }
  }
}

function renderAll() {
  updateNavBadge();
  renderQuickStart();
  renderDashboard();
  renderInventory();
  renderReorders();
  renderHistoryFilters();
  renderHistory();
  renderSuppliers();
}

function updateNavBadge() {
  const activeCount = state.reorders.filter((r) => r.status !== "Delivered").length;
  const badge = document.getElementById("nav-reorder-badge");
  badge.textContent = activeCount;
  badge.classList.toggle("hidden", activeCount === 0);
}

// -------------------- Quick Start Checklist (Blank Slate Guide) --------------------

function renderQuickStart() {
  const card = document.getElementById("quickstart-card");
  const hasSupplier = state.suppliers.length > 0;
  const hasItem = state.inventory.length > 0;
  const hasDelivered =
    state.reorders.some((r) => r.status === "Delivered") ||
    state.history.some((h) => h.action_type === "Restock Delivered");
  const allDone = hasSupplier && hasItem && hasDelivered;

  const shouldShow = !allDone && !isQuickStartDismissed();
  card.classList.toggle("hidden", !shouldShow);

  const sampleBtn = document.getElementById("load-sample-btn-dash");
  sampleBtn.classList.toggle("hidden", !isWorkspaceEmpty());

  const stepConfigs = [
    { id: "qs-step-supplier", done: hasSupplier, num: "1" },
    { id: "qs-step-item", done: hasItem, num: "2" },
    { id: "qs-step-reorder", done: hasDelivered, num: "3" },
  ];

  stepConfigs.forEach(({ id, done, num }) => {
    const el = document.getElementById(id);
    el.classList.toggle("done", done);
    const numEl = el.querySelector(".step-num");
    if (numEl) numEl.textContent = done ? "✓" : num;
  });
}

// -------------------- TAB 1: DASHBOARD (INVENTORY VALUE ONLY) --------------------

function renderDashboard() {
  let onHandTotal = 0;
  let atRiskTotal = 0;
  let atRiskCount = 0;
  let lowStockCount = 0;
  const catTotals = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));

  state.inventory.forEach((item) => {
    const value = (Number(item.current_stock) || 0) * (Number(item.unit_cost) || 0);
    onHandTotal += value;
    if (catTotals[item.category] !== undefined) catTotals[item.category] += value;

    if (getExpiryStatus(item.expiry_date).atRisk) {
      atRiskTotal += value;
      atRiskCount += 1;
    }

    if ((Number(item.current_stock) || 0) <= (Number(item.reorder_threshold) || 0)) {
      lowStockCount += 1;
    }
  });

  const activeReorders = state.reorders.filter((r) => r.status === "Pending" || r.status === "OTW to Shop");
  const reorderValue = activeReorders.reduce(
    (sum, r) => sum + Number(r.total_cost ?? (Number(r.quantity) * Number(r.unit_cost))),
    0
  );

  document.getElementById("kpi-onhand-value").textContent = formatPHP(onHandTotal);
  document.getElementById("kpi-atrisk-value").textContent = formatPHP(atRiskTotal);
  document.getElementById("kpi-atrisk-sub").textContent =
    atRiskCount === 1 ? "1 item expiring ≤7d or expired" : `${atRiskCount} items expiring ≤7d or expired`;
  document.getElementById("kpi-reorder-value").textContent = formatPHP(reorderValue);
  document.getElementById("kpi-reorder-sub").textContent =
    activeReorders.length === 1 ? "1 active restock order" : `${activeReorders.length} active restock orders`;
  document.getElementById("kpi-lowstock-count").textContent = lowStockCount;
  document.getElementById("kpi-lowstock-sub").textContent =
    lowStockCount === 0 ? "All tracked items above minimum" : "Needs reorder attention";

  renderCharts(catTotals, onHandTotal);
}

function renderCharts(catTotals, onHandTotal) {
  const pieCanvas = document.getElementById("category-pie-chart");
  const pieEmpty = document.getElementById("pie-chart-empty");
  const barCanvas = document.getElementById("spend-bar-chart");
  const barEmpty = document.getElementById("bar-chart-empty");

  if (state.charts.pie) {
    state.charts.pie.destroy();
    state.charts.pie = null;
  }
  if (state.charts.bar) {
    state.charts.bar.destroy();
    state.charts.bar = null;
  }

  // Pie / Doughnut chart
  const hasPieData = onHandTotal > 0;
  pieCanvas.classList.toggle("hidden", !hasPieData);
  pieEmpty.classList.toggle("hidden", hasPieData);

  if (hasPieData && window.Chart) {
    state.charts.pie = new Chart(pieCanvas, {
      type: "doughnut",
      data: {
        labels: CATEGORIES,
        datasets: [
          {
            data: CATEGORIES.map((c) => round2(catTotals[c])),
            backgroundColor: ["#7c5338", "#4f7759", "#c28a41", "#96887d"],
            borderWidth: 2,
            borderColor: "#ffffff",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "62%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: "#54463f",
              padding: 14,
              usePointStyle: true,
              pointStyle: "circle",
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.label}: ${formatPHP(ctx.raw)}`,
            },
          },
        },
      },
    });
  }

  // Bar chart: On-Hand Value vs. Last 4 Months Restock Spend
  const now = new Date();
  const monthBuckets = [];
  for (let i = 3; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("en-PH", { month: "short", year: "2-digit" });
    monthBuckets.push({ key, label, spend: 0 });
  }

  let hasRestockHistory = false;
  state.history.forEach((h) => {
    if (h.action_type !== "Restock Delivered") return;
    const d = new Date(h.created_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const bucket = monthBuckets.find((b) => b.key === key);
    const cost = Number(h.total_cost) || 0;
    if (bucket && cost > 0) {
      bucket.spend += cost;
      hasRestockHistory = true;
    }
  });

  const hasBarData = onHandTotal > 0 || hasRestockHistory;
  barCanvas.classList.toggle("hidden", !hasBarData);
  barEmpty.classList.toggle("hidden", hasBarData);

  if (hasBarData && window.Chart) {
    const barLabels = ["On-Hand Value", ...monthBuckets.map((b) => b.label)];
    const barValues = [round2(onHandTotal), ...monthBuckets.map((b) => round2(b.spend))];
    const barColors = ["#7c5338", "#c8b39f", "#c8b39f", "#c8b39f", "#a98262"];

    state.charts.bar = new Chart(barCanvas, {
      type: "bar",
      data: {
        labels: barLabels,
        datasets: [
          {
            label: "Amount (₱)",
            data: barValues,
            backgroundColor: barColors,
            borderRadius: 6,
            maxBarThickness: 48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => formatPHP(ctx.raw),
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: "#54463f" },
          },
          y: {
            beginAtZero: true,
            grid: { color: "#efe9e2" },
            ticks: {
              color: "#76685f",
              callback: (v) => "₱" + Number(v).toLocaleString("en-PH"),
            },
          },
        },
      },
    });
  }
}

// -------------------- TAB 2: INVENTORY --------------------

function getFilteredInventory() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.inventory.filter((item) => {
    if (state.activeCategory !== "All" && item.category !== state.activeCategory) return false;
    if (state.expiringOnly && !getExpiryStatus(item.expiry_date).atRisk) return false;
    if (q) {
      const sup = state.suppliers.find((s) => s.id === item.supplier_id);
      const hay = `${item.name} ${item.unit} ${item.category} ${sup?.name || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderInventory() {
  const container = document.getElementById("inventory-container");

  // True blank workspace state (Option B)
  if (state.inventory.length === 0) {
    const showSample = isWorkspaceEmpty();
    container.innerHTML = `
      <div class="empty-state-card">
        <div class="empty-state-icon" aria-hidden="true">📦</div>
        <h3>No inventory items yet</h3>
        <p>Start by adding your coffee beans, milk, teas, or packaging supplies to track stock levels, expiry dates, and total valuation in ₱.</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-open-action="add-item">+ Add First Item</button>
          ${
            showSample
              ? `<button type="button" class="btn btn-secondary" data-load-sample="true">Load Sample Cafe Data</button>`
              : ""
          }
        </div>
      </div>
    `;
    return;
  }

  const filtered = getFilteredInventory();
  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state-card">
        <div class="empty-state-icon" aria-hidden="true">🔍</div>
        <h3>No matching items</h3>
        <p>No inventory items match your current category, search query, or expiry filter.</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-outline" data-clear-inv-filters="true">Clear Filters</button>
        </div>
      </div>
    `;
    return;
  }

  const categoriesToRender = state.activeCategory === "All" ? CATEGORIES : [state.activeCategory];
  let html = "";

  categoriesToRender.forEach((cat) => {
    const items = filtered.filter((i) => i.category === cat);
    if (items.length === 0) return;

    const groupVal = items.reduce((s, i) => s + (Number(i.current_stock) || 0) * (Number(i.unit_cost) || 0), 0);

    html += `
      <div class="category-group">
        <div class="category-group-header">
          <h3>${escapeHtml(cat)} <span class="muted">(${items.length})</span></h3>
          <span class="badge badge-neutral num">${formatPHP(groupVal)}</span>
        </div>
        <div class="card table-card">
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Item Name</th>
                  <th class="num">Stock</th>
                  <th>Status</th>
                  <th class="num">Unit Cost</th>
                  <th class="num">Total Value</th>
                  <th>Expiry</th>
                  <th class="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${items.map((item) => renderInventoryRow(item)).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function renderInventoryRow(item) {
  const stockSt = getStockStatus(item);
  const expSt = getExpiryStatus(item.expiry_date);
  const totalVal = (Number(item.current_stock) || 0) * (Number(item.unit_cost) || 0);
  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  const hasStock = Number(item.current_stock) > 0;
  const spoilBtnClass = expSt.atRisk ? "btn btn-danger btn-xs" : "btn btn-outline btn-xs";
  const spoilLabel = expSt.atRisk ? "Discard" : "Spoilage";

  return `
    <tr class="clickable-row" data-item-detail="${item.id}">
      <td>
        <div class="item-name-cell">${escapeHtml(item.name)}</div>
        <div class="item-sub">${escapeHtml(sup?.name || "Unassigned supplier")}</div>
      </td>
      <td class="num">
        <strong>${formatQty(item.current_stock)}</strong> ${escapeHtml(item.unit)}
        <div class="item-sub">min ${formatQty(item.reorder_threshold)}</div>
      </td>
      <td><span class="badge ${stockSt.cls}">${stockSt.label}</span></td>
      <td class="num">${formatPHP(item.unit_cost)}</td>
      <td class="num"><strong>${formatPHP(totalVal)}</strong></td>
      <td>
        <span class="badge ${expSt.cls}">${expSt.label}</span>
        ${item.expiry_date ? `<div class="expiry-date-sub">${escapeHtml(item.expiry_date)}</div>` : ""}
      </td>
      <td class="actions-col" data-stop-row-click="true">
        <div class="row-actions">
          <button type="button" class="btn btn-outline btn-xs" data-adjust-item="${item.id}" title="Adjust physical stock count">± Adjust</button>
          <button type="button" class="${spoilBtnClass}" data-spoilage-item="${item.id}" ${hasStock ? "" : "disabled"} title="Log spoilage or expired discard">${spoilLabel}</button>
          <button type="button" class="btn btn-outline btn-xs" data-edit-item="${item.id}">Edit</button>
          <button type="button" class="btn btn-outline btn-xs" data-delete-item="${item.id}">Delete</button>
        </div>
      </td>
    </tr>
  `;
}

// Clickable Item Detail & Quick Send to Reorder Modal
function openItemDetailModal(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;
  state.selectedItemId = item.id;
  setInlineError("detail-reorder-error", "");

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  const expSt = getExpiryStatus(item.expiry_date);

  document.getElementById("detail-item-name").textContent = item.name;
  document.getElementById("detail-item-category").textContent = item.category;
  document.getElementById("detail-stock").textContent = `${formatQty(item.current_stock)} ${item.unit}`;
  document.getElementById("detail-unit-cost").textContent = formatPHP(item.unit_cost);
  document.getElementById("detail-total-value").textContent = formatPHP(
    (Number(item.current_stock) || 0) * (Number(item.unit_cost) || 0)
  );
  document.getElementById("detail-expiry").textContent = item.expiry_date
    ? `${expSt.label} (${item.expiry_date})`
    : "N/A";

  if (sup) {
    document.getElementById("detail-supplier-name").textContent = sup.name;
    document.getElementById("detail-supplier-contact").textContent =
      `Contact: ${sup.contact_person || "—"} • ${sup.phone || "—"} • ${sup.email || "—"}`;
    document.getElementById("detail-supplier-address").textContent = `Location: ${sup.address || "—"}`;
    document.getElementById("detail-supplier-lead").textContent =
      `Lead Time: ${sup.lead_time_days} day(s)${sup.pricing_notes ? " • " + sup.pricing_notes : ""}`;
  } else {
    document.getElementById("detail-supplier-name").textContent = "No supplier assigned";
    document.getElementById("detail-supplier-contact").textContent = "Assign one anytime using the Edit button.";
    document.getElementById("detail-supplier-address").textContent = "";
    document.getElementById("detail-supplier-lead").textContent = "";
  }

  const qtyInput = document.getElementById("detail-reorder-qty");
  qtyInput.value = item.recommended_reorder_qty || 10;
  document.getElementById("detail-reorder-unit").textContent = item.unit;
  updateDetailReorderCost(item.unit_cost);

  openModal("item-detail-modal");
}

function updateDetailReorderCost(unitCost) {
  const qty = Number(document.getElementById("detail-reorder-qty").value) || 0;
  document.getElementById("detail-reorder-total").textContent = formatPHP(qty * (Number(unitCost) || 0));
}

async function sendSelectedToReorder() {
  const item = state.inventory.find((i) => i.id === state.selectedItemId);
  if (!item) return;

  setInlineError("detail-reorder-error", "");
  const qty = round2(document.getElementById("detail-reorder-qty").value);
  if (!qty || qty <= 0) {
    setInlineError("detail-reorder-error", "Please enter a reorder quantity greater than 0.");
    return;
  }

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  const btn = document.getElementById("send-to-reorder-btn");
  btn.disabled = true;
  setLoading(true);

  try {
    const { error } = await state.sb.from("reorder_orders").insert({
      item_id: item.id,
      item_name: item.name,
      supplier_id: sup?.id || null,
      supplier_name: sup?.name || "Unassigned Supplier",
      quantity: qty,
      unit: item.unit,
      unit_cost: round2(item.unit_cost),
      status: "Pending",
    });
    if (error) throw error;

    closeModal("item-detail-modal");
    showToast(`Pending reorder created for ${item.name} (${formatQty(qty)} ${item.unit}).`);
    await loadAllData();
  } catch (err) {
    setInlineError("detail-reorder-error", `Could not create reorder: ${err.message}`);
  } finally {
    btn.disabled = false;
    setLoading(false);
  }
}

// Add / Edit / Delete Inventory Item
function openItemFormModal(itemId = null) {
  const form = document.getElementById("item-form");
  form.reset();
  setInlineError("item-form-error", "");

  const supSelect = document.getElementById("item-supplier");
  supSelect.innerHTML =
    `<option value="">— No Supplier Assigned —</option>` +
    state.suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");

  if (itemId) {
    const item = state.inventory.find((i) => i.id === itemId);
    if (!item) return;
    document.getElementById("item-form-title").textContent = "Edit Inventory Item";
    document.getElementById("item-id").value = item.id;
    document.getElementById("item-name").value = item.name;
    document.getElementById("item-category").value = item.category;
    document.getElementById("item-supplier").value = item.supplier_id || "";
    document.getElementById("item-stock").value = item.current_stock;
    document.getElementById("item-unit").value = item.unit;
    document.getElementById("item-threshold").value = item.reorder_threshold;
    document.getElementById("item-rec-qty").value = item.recommended_reorder_qty;
    document.getElementById("item-cost").value = item.unit_cost;
    document.getElementById("item-expiry").value = item.expiry_date || "";
    document.getElementById("item-save-btn").textContent = "Save Changes";
  } else {
    document.getElementById("item-form-title").textContent = "Add Inventory Item";
    document.getElementById("item-id").value = "";
    document.getElementById("item-save-btn").textContent = "Save Item";
    if (state.activeCategory !== "All") {
      document.getElementById("item-category").value = state.activeCategory;
    }
  }

  openModal("item-form-modal");
}

async function handleItemFormSubmit(e) {
  e.preventDefault();
  setInlineError("item-form-error", "");

  const id = document.getElementById("item-id").value;
  const name = document.getElementById("item-name").value.trim();
  const unit = document.getElementById("item-unit").value.trim();
  const currentStock = round2(document.getElementById("item-stock").value);
  const reorderThreshold = round2(document.getElementById("item-threshold").value);
  const recommendedReorderQty = round2(document.getElementById("item-rec-qty").value);
  const unitCost = round2(document.getElementById("item-cost").value);

  if (!name) return setInlineError("item-form-error", "Item name is required.");
  if (!unit) return setInlineError("item-form-error", "Unit is required (e.g., kg, L, packs).");
  if (currentStock < 0) return setInlineError("item-form-error", "Current stock cannot be negative.");
  if (reorderThreshold < 0) return setInlineError("item-form-error", "Low-stock threshold cannot be negative.");
  if (recommendedReorderQty <= 0) return setInlineError("item-form-error", "Recommended reorder qty must be greater than 0.");
  if (unitCost < 0) return setInlineError("item-form-error", "Unit cost cannot be negative.");

  const payload = {
    name,
    category: document.getElementById("item-category").value,
    supplier_id: document.getElementById("item-supplier").value || null,
    current_stock: currentStock,
    unit,
    reorder_threshold: reorderThreshold,
    recommended_reorder_qty: recommendedReorderQty,
    unit_cost: unitCost,
    expiry_date: document.getElementById("item-expiry").value || null,
  };

  const saveBtn = document.getElementById("item-save-btn");
  saveBtn.disabled = true;
  setLoading(true);

  try {
    const res = id
      ? await state.sb.from("inventory_items").update(payload).eq("id", id)
      : await state.sb.from("inventory_items").insert(payload);

    if (res.error) throw res.error;
    closeModal("item-form-modal");
    showToast(id ? `"${name}" updated.` : `"${name}" added to inventory.`);
    await loadAllData();
  } catch (err) {
    setInlineError("item-form-error", `Save failed: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
    setLoading(false);
  }
}

async function deleteInventoryItem(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item || !confirm(`Delete "${item.name}" from inventory?`)) return;

  setLoading(true);
  try {
    const { error } = await state.sb.from("inventory_items").delete().eq("id", itemId);
    if (error) throw error;
    showToast(`Deleted "${item.name}".`);
    await loadAllData();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// Spoilage / Discard Workflow
function openSpoilageModal(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;
  setInlineError("spoilage-error", "");

  if (Number(item.current_stock) <= 0) {
    showToast("This item has 0 stock left to discard.", true);
    return;
  }

  document.getElementById("spoilage-item-id").value = item.id;
  document.getElementById("spoilage-item-name").textContent = item.name;
  document.getElementById("spoilage-max-stock").textContent = `${formatQty(item.current_stock)} ${item.unit}`;
  const qtyInput = document.getElementById("spoilage-qty");
  qtyInput.max = item.current_stock;
  qtyInput.value = item.current_stock;
  document.getElementById("spoilage-notes").value = getExpiryStatus(item.expiry_date).expired
    ? "Expired batch discarded"
    : "Spoiled stock discarded";
  document.getElementById("spoilage-cost-preview").textContent = formatPHP(
    Number(item.current_stock) * Number(item.unit_cost)
  );

  openModal("spoilage-modal");
}

async function handleSpoilageSubmit(e) {
  e.preventDefault();
  setInlineError("spoilage-error", "");

  const itemId = document.getElementById("spoilage-item-id").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  const qty = round2(document.getElementById("spoilage-qty").value);
  const currentStock = Number(item.current_stock) || 0;
  const notes = document.getElementById("spoilage-notes").value.trim() || "Spoilage / Discard";

  if (!qty || qty <= 0 || qty > currentStock) {
    setInlineError("spoilage-error", `Discard quantity must be between 0.01 and ${formatQty(currentStock)} ${item.unit}.`);
    return;
  }

  const newStock = Math.max(0, round2(currentStock - qty));
  const spoilageCost = round2(qty * (Number(item.unit_cost) || 0));

  setLoading(true);
  try {
    const { error: updErr } = await state.sb
      .from("inventory_items")
      .update({ current_stock: newStock })
      .eq("id", item.id);
    if (updErr) throw updErr;

    const { error: hisErr } = await state.sb.from("inventory_history").insert({
      item_id: item.id,
      item_name: item.name,
      category: item.category,
      action_type: "Spoilage / Discard",
      quantity_change: -qty,
      unit: item.unit,
      unit_cost: round2(item.unit_cost),
      total_cost: spoilageCost,
      notes,
    });
    if (hisErr) throw hisErr;

    closeModal("spoilage-modal");
    showToast(`Discarded ${formatQty(qty)} ${item.unit} of ${item.name} (${formatPHP(spoilageCost)}).`);
    await loadAllData();
  } catch (err) {
    setInlineError("spoilage-error", `Spoilage log failed: ${err.message}`);
  } finally {
    setLoading(false);
  }
}

// Stock Adjustment Workflow
function openAdjustModal(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;
  setInlineError("adjust-error", "");

  document.getElementById("adjust-item-id").value = item.id;
  document.getElementById("adjust-item-name").textContent = item.name;
  document.getElementById("adjust-current-stock").textContent = `${formatQty(item.current_stock)} ${item.unit}`;
  document.getElementById("adjust-new-stock").value = item.current_stock;
  document.getElementById("adjust-notes").value = "";
  openModal("adjust-modal");
}

async function handleAdjustSubmit(e) {
  e.preventDefault();
  setInlineError("adjust-error", "");

  const itemId = document.getElementById("adjust-item-id").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  const newStock = round2(document.getElementById("adjust-new-stock").value);
  if (newStock < 0) {
    setInlineError("adjust-error", "Stock count cannot be negative.");
    return;
  }

  const delta = round2(newStock - (Number(item.current_stock) || 0));
  const notes = document.getElementById("adjust-notes").value.trim();
  if (!notes) {
    setInlineError("adjust-error", "Please enter a brief adjustment note.");
    return;
  }

  if (delta === 0) {
    closeModal("adjust-modal");
    showToast("No stock change to save.");
    return;
  }

  setLoading(true);
  try {
    const { error: updErr } = await state.sb
      .from("inventory_items")
      .update({ current_stock: newStock })
      .eq("id", item.id);
    if (updErr) throw updErr;

    const { error: hisErr } = await state.sb.from("inventory_history").insert({
      item_id: item.id,
      item_name: item.name,
      category: item.category,
      action_type: "Stock Adjustment",
      quantity_change: delta,
      unit: item.unit,
      unit_cost: round2(item.unit_cost),
      total_cost: round2(Math.abs(delta) * (Number(item.unit_cost) || 0)),
      notes,
    });
    if (hisErr) throw hisErr;

    closeModal("adjust-modal");
    showToast(`Adjusted ${item.name} (${delta > 0 ? "+" : ""}${formatQty(delta)} ${item.unit}).`);
    await loadAllData();
  } catch (err) {
    setInlineError("adjust-error", `Adjustment failed: ${err.message}`);
  } finally {
    setLoading(false);
  }
}

// -------------------- EXPORTS (.xlsx, .csv, Printable PDF) & CSV IMPORT --------------------

function buildExportRows() {
  return getFilteredInventory().map((item) => {
    const sup = state.suppliers.find((s) => s.id === item.supplier_id);
    const totalValue = (Number(item.current_stock) || 0) * (Number(item.unit_cost) || 0);
    return {
      Category: item.category,
      "Item Name": item.name,
      "Current Stock": round2(item.current_stock),
      Unit: item.unit,
      "Reorder Threshold": round2(item.reorder_threshold),
      Status: getStockStatus(item).label,
      "Unit Cost (PHP)": round2(item.unit_cost),
      "Total Value (PHP)": round2(totalValue),
      "Expiry Date": item.expiry_date || "N/A",
      "Expiry Status": getExpiryStatus(item.expiry_date).label,
      Supplier: sup?.name || "Unassigned",
    };
  });
}

function exportInventory(format) {
  const rows = buildExportRows();
  if (rows.length === 0) {
    showToast("No inventory rows available to export.", true);
    return;
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const scopeSlug =
    state.activeCategory === "All"
      ? "all"
      : state.activeCategory.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  if (format === "xlsx") {
    if (!window.XLSX) {
      showToast("SheetJS library failed to load. Check your internet connection.", true);
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory");
    XLSX.writeFile(wb, `CuppaCount-Inventory-${scopeSlug}-${dateStamp}.xlsx`);
    showToast("Excel (.xlsx) inventory exported.");
  } else if (format === "csv") {
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(","),
      ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
    ];
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `CuppaCount-Inventory-${scopeSlug}-${dateStamp}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV inventory exported.");
  } else if (format === "print") {
    const totalVal = rows.reduce((s, r) => s + r["Total Value (PHP)"], 0);
    const printEl = document.getElementById("print-report");
    printEl.innerHTML = `
      <div class="print-header">
        <h1>${escapeHtml(getCafeName())} — Inventory Valuation Report</h1>
        <p>Exported from CuppaCount • Scope: ${escapeHtml(state.activeCategory)} • Date: ${new Date().toLocaleString("en-PH")}</p>
      </div>
      <table class="print-table">
        <thead>
          <tr>
            <th>Category</th>
            <th>Item Name</th>
            <th class="num">Stock</th>
            <th>Status</th>
            <th class="num">Unit Cost</th>
            <th class="num">Total Value</th>
            <th>Expiry</th>
            <th>Supplier</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr>
              <td>${escapeHtml(r.Category)}</td>
              <td>${escapeHtml(r["Item Name"])}</td>
              <td class="num">${formatQty(r["Current Stock"])} ${escapeHtml(r.Unit)}</td>
              <td>${escapeHtml(r.Status)}</td>
              <td class="num">${formatPHP(r["Unit Cost (PHP)"])}</td>
              <td class="num">${formatPHP(r["Total Value (PHP)"])}</td>
              <td>${escapeHtml(r["Expiry Date"])} (${escapeHtml(r["Expiry Status"])})</td>
              <td>${escapeHtml(r.Supplier)}</td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
      <div class="print-total">Total On-Hand Inventory Value: ${formatPHP(totalVal)}</div>
    `;
    window.print();
  }
}

function downloadCsvTemplate() {
  const sample = [
    "name,category,current_stock,unit,reorder_threshold,recommended_reorder_qty,unit_cost,expiry_date",
    "House Espresso Blend,Coffee (Cafe),10,kg,4,8,650,2027-06-01",
    "12oz Hot Paper Cups,Shared / Packaging,15,packs,5,10,180,",
  ].join("\n");
  const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "CuppaCount-Import-Template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

async function runCsvImport() {
  const fileInput = document.getElementById("csv-file-input");
  const statusBox = document.getElementById("csv-import-status");
  const file = fileInput.files[0];

  if (!file) {
    statusBox.textContent = "Please choose a .csv file first.";
    statusBox.classList.remove("hidden");
    return;
  }

  if (!window.XLSX) {
    statusBox.textContent = "CSV parser library failed to load. Check your internet connection.";
    statusBox.classList.remove("hidden");
    return;
  }

  try {
    const text = await file.text();
    const wb = XLSX.read(text, { type: "string" });
    const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

    const records = rawRows
      .filter((r) => String(r.name || "").trim() !== "")
      .map((r) => {
        const rawExpiry = String(r.expiry_date || "").trim();
        const validExpiry = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) ? rawExpiry : null;
        return {
          name: String(r.name).trim(),
          category: CATEGORIES.includes(String(r.category).trim()) ? String(r.category).trim() : "Coffee (Cafe)",
          current_stock: Math.max(0, round2(r.current_stock || 0)),
          unit: String(r.unit || "pcs").trim(),
          reorder_threshold: Math.max(0, round2(r.reorder_threshold || 5)),
          recommended_reorder_qty: Math.max(0.01, round2(r.recommended_reorder_qty || 10)),
          unit_cost: Math.max(0, round2(r.unit_cost || 0)),
          expiry_date: validExpiry,
        };
      });

    if (records.length === 0) {
      throw new Error("No valid rows found. Make sure the CSV contains a 'name' column.");
    }

    setLoading(true);
    const { error } = await state.sb.from("inventory_items").insert(records);
    if (error) throw error;

    closeModal("csv-import-modal");
    fileInput.value = "";
    statusBox.classList.add("hidden");
    showToast(`Imported ${records.length} item(s) into Supabase.`);
    await loadAllData();
  } catch (err) {
    statusBox.textContent = `Import failed: ${err.message}`;
    statusBox.classList.remove("hidden");
  } finally {
    setLoading(false);
  }
}

// -------------------- TAB 3: REORDER PIPELINE --------------------

function openNewReorderModal() {
  setInlineError("new-reorder-error", "");

  if (state.inventory.length === 0) {
    showToast("Add an inventory item first before creating a reorder.", true);
    openItemFormModal();
    return;
  }

  const select = document.getElementById("new-reorder-item");
  select.innerHTML = state.inventory
    .map(
      (i) =>
        `<option value="${i.id}">${escapeHtml(i.name)} (${formatQty(i.current_stock)} ${escapeHtml(i.unit)} on hand)</option>`
    )
    .join("");

  syncNewReorderPreview();
  openModal("new-reorder-modal");
}

function syncNewReorderPreview() {
  const itemId = document.getElementById("new-reorder-item").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  document.getElementById("new-reorder-supplier-preview").value = sup?.name || "Unassigned Supplier";
  document.getElementById("new-reorder-unit-cost").value = formatPHP(item.unit_cost);
  document.getElementById("new-reorder-unit-label").textContent = item.unit;

  const qtyInput = document.getElementById("new-reorder-qty");
  qtyInput.value = item.recommended_reorder_qty || 10;
  updateNewReorderTotal();
}

function updateNewReorderTotal() {
  const itemId = document.getElementById("new-reorder-item").value;
  const item = state.inventory.find((i) => i.id === itemId);
  const qty = Number(document.getElementById("new-reorder-qty").value) || 0;
  const cost = Number(item?.unit_cost) || 0;
  document.getElementById("new-reorder-total").textContent = formatPHP(qty * cost);
}

async function handleNewReorderSubmit(e) {
  e.preventDefault();
  setInlineError("new-reorder-error", "");

  const itemId = document.getElementById("new-reorder-item").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) {
    setInlineError("new-reorder-error", "Please select a valid inventory item.");
    return;
  }

  const qty = round2(document.getElementById("new-reorder-qty").value);
  if (!qty || qty <= 0) {
    setInlineError("new-reorder-error", "Order quantity must be greater than 0.");
    return;
  }

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  const submitBtn = document.getElementById("new-reorder-submit-btn");
  submitBtn.disabled = true;
  setLoading(true);

  try {
    const { error } = await state.sb.from("reorder_orders").insert({
      item_id: item.id,
      item_name: item.name,
      supplier_id: sup?.id || null,
      supplier_name: sup?.name || "Unassigned Supplier",
      quantity: qty,
      unit: item.unit,
      unit_cost: round2(item.unit_cost),
      status: "Pending",
    });
    if (error) throw error;

    closeModal("new-reorder-modal");
    showToast(`Pending reorder created for ${item.name} (${formatQty(qty)} ${item.unit}).`);
    await loadAllData();
  } catch (err) {
    setInlineError("new-reorder-error", `Could not create reorder: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
    setLoading(false);
  }
}

function renderReorders() {
  const summaryEl = document.getElementById("reorder-summary");
  const listEl = document.getElementById("reorder-list");

  const pending = state.reorders.filter((r) => r.status === "Pending");
  const otw = state.reorders.filter((r) => r.status === "OTW to Shop");
  const delivered = state.reorders.filter((r) => r.status === "Delivered");

  summaryEl.innerHTML = `
    <div class="stat-card">
      <span class="stat-card-label">Pending (Clicked)</span>
      <strong class="stat-card-value">${pending.length}</strong>
    </div>
    <div class="stat-card">
      <span class="stat-card-label">OTW to Shop</span>
      <strong class="stat-card-value">${otw.length}</strong>
    </div>
    <div class="stat-card">
      <span class="stat-card-label">Delivered</span>
      <strong class="stat-card-value">${delivered.length}</strong>
    </div>
  `;

  if (state.reorders.length === 0) {
    const hasItems = state.inventory.length > 0;
    listEl.innerHTML = `
      <div class="empty-state-card">
        <div class="empty-state-icon" aria-hidden="true">🚚</div>
        <h3>No reorders yet</h3>
        <p>${
          hasItems
            ? "Create a restock order to track items from Pending to OTW to Delivered. Stock updates automatically on delivery."
            : "Add your first inventory item first, then create restock orders to track incoming deliveries."
        }</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-open-action="${hasItems ? "new-reorder" : "add-item"}">
            ${hasItems ? "+ New Reorder" : "+ Add First Item"}
          </button>
        </div>
      </div>
    `;
    return;
  }

  listEl.innerHTML = state.reorders
    .map((r) => {
      const badgeCls =
        r.status === "Delivered" ? "badge-green" : r.status === "OTW to Shop" ? "badge-blue" : "badge-amber";
      const total = Number(r.total_cost ?? (Number(r.quantity) * Number(r.unit_cost)));
      const orderedStr = new Date(r.ordered_at).toLocaleString("en-PH");

      let actionButtons = "";
      if (r.status === "Pending") {
        actionButtons = `
          <button type="button" class="btn btn-secondary btn-sm" data-reorder-otw="${r.id}">Mark OTW to Shop</button>
          <button type="button" class="btn btn-outline btn-sm" data-reorder-delete="${r.id}">Cancel</button>
        `;
      } else if (r.status === "OTW to Shop") {
        actionButtons = `
          <button type="button" class="btn btn-primary btn-sm" data-reorder-deliver="${r.id}">Mark Delivered (+Stock)</button>
        `;
      } else {
        actionButtons = `<span class="muted">Delivered ${
          r.delivered_at ? new Date(r.delivered_at).toLocaleDateString("en-PH") : ""
        }</span>`;
      }

      return `
        <article class="reorder-card">
          <div class="reorder-card-top">
            <div>
              <strong>${escapeHtml(r.item_name)}</strong>
              <div class="muted" style="font-size:0.8rem;">${escapeHtml(r.supplier_name || "Unassigned Supplier")}</div>
            </div>
            <span class="badge ${badgeCls}">${escapeHtml(r.status)}</span>
          </div>
          <div class="reorder-meta">
            <div class="reorder-meta-row">
              <span>Quantity</span>
              <strong>${formatQty(r.quantity)} ${escapeHtml(r.unit)}</strong>
            </div>
            <div class="reorder-meta-row">
              <span>Unit Cost</span>
              <strong>${formatPHP(r.unit_cost)}</strong>
            </div>
            <div class="reorder-meta-row">
              <span>Total Cost</span>
              <strong>${formatPHP(total)}</strong>
            </div>
            <div class="reorder-meta-row">
              <span>Ordered</span>
              <span>${orderedStr}</span>
            </div>
          </div>
          <div class="reorder-actions">${actionButtons}</div>
        </article>
      `;
    })
    .join("");
}

async function advanceReorderToOTW(orderId) {
  setLoading(true);
  try {
    const { error } = await state.sb
      .from("reorder_orders")
      .update({ status: "OTW to Shop" })
      .eq("id", orderId)
      .eq("status", "Pending");
    if (error) throw error;

    showToast("Order marked OTW to Shop. Stock remains unchanged until Delivered.");
    await loadAllData();
  } catch (err) {
    showToast(`Status update failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

async function markReorderDelivered(orderId) {
  const order = state.reorders.find((r) => r.id === orderId);
  if (!order || order.status === "Delivered") return;

  const previousStatus = order.status;
  setLoading(true);

  try {
    // 1. Transition order to Delivered (guarded so duplicate clicks cannot double-increment)
    const { data: updatedOrder, error: ordErr } = await state.sb
      .from("reorder_orders")
      .update({ status: "Delivered", delivered_at: new Date().toISOString() })
      .eq("id", order.id)
      .neq("status", "Delivered")
      .select()
      .single();

    if (ordErr) throw ordErr;
    if (!updatedOrder) throw new Error("This order was already marked Delivered.");

    // 2. Increment inventory_items.current_stock ONLY on Delivered
    let itemCategory = null;
    if (order.item_id) {
      const { data: itemRow, error: fetchErr } = await state.sb
        .from("inventory_items")
        .select("current_stock, category")
        .eq("id", order.item_id)
        .single();

      if (fetchErr) {
        await state.sb.from("reorder_orders").update({ status: previousStatus, delivered_at: null }).eq("id", order.id);
        throw fetchErr;
      }

      if (itemRow) {
        itemCategory = itemRow.category;
        const nextStock = round2((Number(itemRow.current_stock) || 0) + (Number(order.quantity) || 0));
        const { error: stockErr } = await state.sb
          .from("inventory_items")
          .update({ current_stock: nextStock })
          .eq("id", order.item_id);

        if (stockErr) {
          await state.sb.from("reorder_orders").update({ status: previousStatus, delivered_at: null }).eq("id", order.id);
          throw stockErr;
        }
      }
    }

    // 3. Log completed restock record into inventory_history
    const totalCost = round2((Number(order.quantity) || 0) * (Number(order.unit_cost) || 0));
    const { error: hisErr } = await state.sb.from("inventory_history").insert({
      item_id: order.item_id,
      item_name: order.item_name,
      category: itemCategory,
      action_type: "Restock Delivered",
      quantity_change: round2(order.quantity),
      unit: order.unit,
      unit_cost: round2(order.unit_cost),
      total_cost: totalCost,
      notes: `Delivered from ${order.supplier_name || "Supplier"}`,
    });
    if (hisErr) throw hisErr;

    showToast(`Delivered! +${formatQty(order.quantity)} ${order.unit} added to ${order.item_name} & logged to History.`);
    await loadAllData();
  } catch (err) {
    showToast(`Delivery update failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

async function deletePendingReorder(orderId) {
  if (!confirm("Cancel and remove this pending reorder?")) return;
  setLoading(true);
  try {
    const { error } = await state.sb.from("reorder_orders").delete().eq("id", orderId);
    if (error) throw error;
    showToast("Pending reorder cancelled.");
    await loadAllData();
  } catch (err) {
    showToast(`Cancel failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// -------------------- TAB 4: MONTHLY ACTIVITY HISTORY --------------------

function renderHistoryFilters() {
  const select = document.getElementById("history-month-filter");
  const prevValue = select.value;

  const monthSet = new Set();
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  monthSet.add(currentMonthKey);

  state.history.forEach((h) => {
    const d = new Date(h.created_at);
    if (!Number.isNaN(d.getTime())) {
      monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
  });

  const sortedMonths = Array.from(monthSet).sort().reverse();
  select.innerHTML =
    `<option value="All">All Months</option>` +
    sortedMonths
      .map((m) => {
        const [y, mo] = m.split("-");
        const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString("en-PH", {
          month: "long",
          year: "numeric",
        });
        return `<option value="${m}">${label}</option>`;
      })
      .join("");

  select.value =
    prevValue && Array.from(select.options).some((o) => o.value === prevValue)
      ? prevValue
      : currentMonthKey;
}

function renderHistory() {
  const monthVal = document.getElementById("history-month-filter").value;
  const actionVal = document.getElementById("history-action-filter").value;

  const filteredByMonth = state.history.filter((h) => {
    if (monthVal === "All") return true;
    const d = new Date(h.created_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return key === monthVal;
  });

  const restockInvestment = filteredByMonth
    .filter((h) => h.action_type === "Restock Delivered")
    .reduce((sum, h) => sum + (Number(h.total_cost) || 0), 0);

  const spoilageLoss = filteredByMonth
    .filter((h) => h.action_type === "Spoilage / Discard")
    .reduce((sum, h) => sum + (Number(h.total_cost) || 0), 0);

  const monthSelect = document.getElementById("history-month-filter");
  const monthLabel = monthSelect.options[monthSelect.selectedIndex]?.text || "This Month";
  document.getElementById("history-month-label").textContent = `Total Inventory Investment (${monthLabel})`;
  document.getElementById("history-total-investment").textContent = formatPHP(restockInvestment);
  document.getElementById("history-breakdown").textContent =
    `Restocks: ${formatPHP(restockInvestment)} • Spoilage Loss: ${formatPHP(spoilageLoss)}`;

  const rows = filteredByMonth.filter((h) => actionVal === "All" || h.action_type === actionVal);
  const tableCard = document.getElementById("history-table-card");
  const tbody = document.getElementById("history-tbody");
  const emptyEl = document.getElementById("history-empty");

  if (rows.length === 0) {
    tbody.innerHTML = "";
    tableCard.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    emptyEl.textContent =
      state.history.length === 0
        ? "No inventory activity recorded yet. Delivered reorders, stock adjustments, and spoilage logs will appear here."
        : "No activity records match the selected month and action filter.";
    return;
  }

  tableCard.classList.remove("hidden");
  emptyEl.classList.add("hidden");
  tbody.innerHTML = rows
    .map((h) => {
      const badgeCls =
        h.action_type === "Restock Delivered"
          ? "badge-green"
          : h.action_type === "Spoilage / Discard"
          ? "badge-red"
          : "badge-amber";
      const qtySign = Number(h.quantity_change) > 0 ? "+" : "";
      return `
        <tr>
          <td>${new Date(h.created_at).toLocaleString("en-PH")}</td>
          <td><strong>${escapeHtml(h.item_name)}</strong></td>
          <td><span class="badge ${badgeCls}">${escapeHtml(h.action_type)}</span></td>
          <td class="num"><strong>${qtySign}${formatQty(h.quantity_change)} ${escapeHtml(h.unit)}</strong></td>
          <td class="num">${formatPHP(h.unit_cost)}</td>
          <td class="num"><strong>${formatPHP(h.total_cost)}</strong></td>
          <td class="muted">${escapeHtml(h.notes || "—")}</td>
        </tr>
      `;
    })
    .join("");
}

// -------------------- TAB 5: SUPPLIERS DIRECTORY --------------------

function renderSuppliers() {
  const grid = document.getElementById("suppliers-grid");

  if (state.suppliers.length === 0) {
    const showSample = isWorkspaceEmpty();
    grid.innerHTML = `
      <div class="empty-state-card">
        <div class="empty-state-icon" aria-hidden="true">🤝</div>
        <h3>No suppliers yet</h3>
        <p>Add your coffee roasters, dairy vendors, tea traders, and packaging suppliers to link pricing and delivery lead times to inventory items.</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-open-action="add-supplier">+ Add First Supplier</button>
          ${
            showSample
              ? `<button type="button" class="btn btn-secondary" data-load-sample="true">Load Sample Cafe Data</button>`
              : ""
          }
        </div>
      </div>
    `;
    return;
  }

  grid.innerHTML = state.suppliers
    .map((s) => {
      const linked = state.inventory.filter((i) => i.supplier_id === s.id);
      return `
        <article class="supplier-card">
          <div class="supplier-card-header">
            <div>
              <h3>${escapeHtml(s.name)}</h3>
              <span class="badge badge-neutral">Lead time: ${s.lead_time_days} day(s)</span>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-xs" data-edit-supplier="${s.id}">Edit</button>
              <button type="button" class="btn btn-outline btn-xs" data-delete-supplier="${s.id}">Delete</button>
            </div>
          </div>

          <div class="supplier-meta">
            <div class="supplier-meta-line"><span>Contact:</span> <strong>${escapeHtml(s.contact_person || "—")}</strong></div>
            <div class="supplier-meta-line"><span>Phone:</span> <span>${escapeHtml(s.phone || "—")}</span></div>
            <div class="supplier-meta-line"><span>Email:</span> <span>${escapeHtml(s.email || "—")}</span></div>
            <div class="supplier-meta-line"><span>Address:</span> <span>${escapeHtml(s.address || "—")}</span></div>
          </div>

          ${
            s.pricing_notes
              ? `<div class="supplier-pricing">${escapeHtml(s.pricing_notes)}</div>`
              : ""
          }

          <div class="supplier-linked">
            <span class="detail-label">Linked Items (${linked.length})</span>
            <div class="supplier-linked-list">
              ${
                linked.length
                  ? linked.map((i) => `<span class="badge badge-neutral">${escapeHtml(i.name)}</span>`).join("")
                  : `<span class="muted">No items linked yet</span>`
              }
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function openSupplierFormModal(supplierId = null) {
  const form = document.getElementById("supplier-form");
  form.reset();
  setInlineError("supplier-form-error", "");

  if (supplierId) {
    const s = state.suppliers.find((x) => x.id === supplierId);
    if (!s) return;
    document.getElementById("supplier-form-title").textContent = "Edit Supplier";
    document.getElementById("supplier-id").value = s.id;
    document.getElementById("supplier-name").value = s.name;
    document.getElementById("supplier-contact").value = s.contact_person || "";
    document.getElementById("supplier-phone").value = s.phone || "";
    document.getElementById("supplier-email").value = s.email || "";
    document.getElementById("supplier-lead").value = s.lead_time_days ?? 2;
    document.getElementById("supplier-address").value = s.address || "";
    document.getElementById("supplier-pricing").value = s.pricing_notes || "";
    document.getElementById("supplier-save-btn").textContent = "Save Changes";
  } else {
    document.getElementById("supplier-form-title").textContent = "Add Supplier";
    document.getElementById("supplier-id").value = "";
    document.getElementById("supplier-lead").value = 2;
    document.getElementById("supplier-save-btn").textContent = "Save Supplier";
  }
  openModal("supplier-form-modal");
}

async function handleSupplierFormSubmit(e) {
  e.preventDefault();
  setInlineError("supplier-form-error", "");

  const id = document.getElementById("supplier-id").value;
  const name = document.getElementById("supplier-name").value.trim();
  const leadTime = Math.max(0, Math.round(Number(document.getElementById("supplier-lead").value) || 0));

  if (!name) return setInlineError("supplier-form-error", "Supplier business name is required.");

  const payload = {
    name,
    contact_person: document.getElementById("supplier-contact").value.trim() || null,
    phone: document.getElementById("supplier-phone").value.trim() || null,
    email: document.getElementById("supplier-email").value.trim() || null,
    lead_time_days: leadTime,
    address: document.getElementById("supplier-address").value.trim() || null,
    pricing_notes: document.getElementById("supplier-pricing").value.trim() || null,
  };

  const saveBtn = document.getElementById("supplier-save-btn");
  saveBtn.disabled = true;
  setLoading(true);

  try {
    const res = id
      ? await state.sb.from("suppliers").update(payload).eq("id", id)
      : await state.sb.from("suppliers").insert(payload);
    if (res.error) throw res.error;

    closeModal("supplier-form-modal");
    showToast(id ? `"${name}" updated.` : `"${name}" added to suppliers.`);
    await loadAllData();
  } catch (err) {
    setInlineError("supplier-form-error", `Supplier save failed: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
    setLoading(false);
  }
}

async function deleteSupplier(supplierId) {
  const s = state.suppliers.find((x) => x.id === supplierId);
  if (!s || !confirm(`Delete supplier "${s.name}"? Linked items will remain in inventory.`)) return;

  setLoading(true);
  try {
    const { error } = await state.sb.from("suppliers").delete().eq("id", supplierId);
    if (error) throw error;
    showToast(`Deleted supplier "${s.name}".`);
    await loadAllData();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// -------------------- FLOATING DRAGGABLE CALCULATOR --------------------

function initCalculator() {
  const widget = document.getElementById("calc-widget");
  const handle = document.getElementById("calc-drag-handle");
  const displayEl = document.getElementById("calc-display");
  const exprEl = document.getElementById("calc-expr");

  let current = "0";
  let previous = null;
  let operator = null;
  let resetNext = false;

  function renderCalc() {
    displayEl.textContent = current;
    const sym = { "+": "+", "-": "−", "*": "×", "/": "÷" }[operator] || "";
    exprEl.textContent = previous !== null && operator ? `${previous} ${sym}` : "";
  }

  function compute(a, b, op) {
    if (op === "+") return a + b;
    if (op === "-") return a - b;
    if (op === "*") return a * b;
    if (op === "/") return b === 0 ? NaN : a / b;
    return b;
  }

  function pressKey(k) {
    if (k === "C") {
      current = "0";
      previous = null;
      operator = null;
      resetNext = false;
    } else if (k === "BS") {
      if (resetNext || current === "Error") {
        current = "0";
        resetNext = false;
      } else {
        current = current.length > 1 ? current.slice(0, -1) : "0";
      }
    } else if (k === "%") {
      const val = parseFloat(current);
      if (!Number.isNaN(val)) current = String(Number((val / 100).toFixed(8)));
    } else if (["+", "-", "*", "/"].includes(k)) {
      const val = parseFloat(current);
      if (Number.isNaN(val)) return;
      if (previous !== null && operator && !resetNext) {
        const res = compute(previous, val, operator);
        previous = Number.isNaN(res) ? null : Number(res.toFixed(8));
        current = Number.isNaN(res) ? "Error" : String(previous);
      } else {
        previous = val;
      }
      operator = k;
      resetNext = true;
    } else if (k === "=") {
      if (previous !== null && operator) {
        const res = compute(previous, parseFloat(current), operator);
        current = Number.isNaN(res) ? "Error" : String(Number(res.toFixed(8)));
        previous = null;
        operator = null;
        resetNext = true;
      }
    } else if (k === ".") {
      if (resetNext || current === "Error") {
        current = "0.";
        resetNext = false;
      } else if (!current.includes(".")) {
        current += ".";
      }
    } else {
      if (resetNext || current === "0" || current === "Error") {
        current = k;
        resetNext = false;
      } else {
        current += k;
      }
    }
    renderCalc();
  }

  widget.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-calc]");
    if (btn) pressKey(btn.dataset.calc);
  });

  document.getElementById("calc-toggle-btn").addEventListener("click", () => {
    widget.classList.toggle("hidden");
  });
  document.getElementById("calc-close-btn").addEventListener("click", () => {
    widget.classList.add("hidden");
  });

  // Mouse & touch drag support
  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  function startDrag(clientX, clientY) {
    dragging = true;
    const rect = widget.getBoundingClientRect();
    offsetX = clientX - rect.left;
    offsetY = clientY - rect.top;
    widget.style.right = "auto";
    widget.style.bottom = "auto";
    widget.style.left = rect.left + "px";
    widget.style.top = rect.top + "px";
  }

  function moveDrag(clientX, clientY) {
    if (!dragging) return;
    const maxLeft = Math.max(0, window.innerWidth - widget.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - widget.offsetHeight);
    widget.style.left = Math.max(0, Math.min(maxLeft, clientX - offsetX)) + "px";
    widget.style.top = Math.max(0, Math.min(maxTop, clientY - offsetY)) + "px";
  }

  handle.addEventListener("mousedown", (e) => {
    if (e.target.closest("#calc-close-btn")) return;
    startDrag(e.clientX, e.clientY);
  });
  window.addEventListener("mousemove", (e) => moveDrag(e.clientX, e.clientY));
  window.addEventListener("mouseup", () => { dragging = false; });

  handle.addEventListener("touchstart", (e) => {
    if (e.target.closest("#calc-close-btn")) return;
    const t = e.touches[0];
    if (t) startDrag(t.clientX, t.clientY);
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (!dragging) return;
    const t = e.touches[0];
    if (t) moveDrag(t.clientX, t.clientY);
  }, { passive: true });
  window.addEventListener("touchend", () => { dragging = false; });
}

// -------------------- EVENT LISTENERS & BOOTSTRAP --------------------

function bindEvents() {
  // Auth mode tabs & form
  document.querySelectorAll(".auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode));
  });
  document.getElementById("auth-form").addEventListener("submit", handleAuthSubmit);

  // Logout
  document.getElementById("logout-btn").addEventListener("click", async () => {
    if (!state.sb) return;
    const { error } = await state.sb.auth.signOut();
    if (error) showToast(`Logout error: ${error.message}`, true);
  });

  // Welcome modal
  document.getElementById("welcome-continue-btn").addEventListener("click", dismissWelcomePopup);

  // Quick Start Checklist actions
  document.getElementById("load-sample-btn-dash").addEventListener("click", (e) => {
    loadSampleCafeData(e.currentTarget);
  });
  document.getElementById("dismiss-quickstart-btn").addEventListener("click", () => {
    setQuickStartDismissed();
    renderQuickStart();
  });

  // Main 5-tab navigation
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("refresh-data-btn").addEventListener("click", loadAllData);

  // Global delegated actions for Quick Start & Empty State cards
  document.addEventListener("click", (e) => {
    const sampleBtn = e.target.closest("[data-load-sample]");
    if (sampleBtn) {
      loadSampleCafeData(sampleBtn);
      return;
    }

    const qsBtn = e.target.closest("[data-qs-action], [data-open-action]");
    if (qsBtn) {
      const action = qsBtn.dataset.qsAction || qsBtn.dataset.openAction;
      if (action === "add-supplier") {
        switchTab("suppliers");
        openSupplierFormModal();
      } else if (action === "add-item") {
        switchTab("inventory");
        openItemFormModal();
      } else if (action === "new-reorder") {
        switchTab("reorder");
        openNewReorderModal();
      }
      return;
    }

    if (e.target.closest("[data-clear-inv-filters]")) {
      state.activeCategory = "All";
      state.searchQuery = "";
      state.expiringOnly = false;
      document.getElementById("inventory-search").value = "";
      document.getElementById("filter-expiring").checked = false;
      document.querySelectorAll(".cat-tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.category === "All");
      });
      renderInventory();
    }
  });

  // Inventory category sub-tabs & filters
  document.getElementById("category-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-tab");
    if (!btn) return;
    state.activeCategory = btn.dataset.category;
    document.querySelectorAll(".cat-tab").forEach((b) => b.classList.toggle("active", b === btn));
    renderInventory();
  });

  document.getElementById("inventory-search").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderInventory();
  });

  document.getElementById("filter-expiring").addEventListener("change", (e) => {
    state.expiringOnly = e.target.checked;
    renderInventory();
  });

  // Export dropdown menu
  const exportBtn = document.getElementById("export-menu-btn");
  const exportMenu = document.getElementById("export-menu");
  exportBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = exportMenu.classList.toggle("hidden");
    exportBtn.setAttribute("aria-expanded", String(!isHidden));
  });
  exportMenu.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-export]");
    if (!btn) return;
    exportMenu.classList.add("hidden");
    exportBtn.setAttribute("aria-expanded", "false");
    exportInventory(btn.dataset.export);
  });
  window.addEventListener("click", () => {
    exportMenu.classList.add("hidden");
    exportBtn.setAttribute("aria-expanded", "false");
  });

  // CSV Import
  document.getElementById("open-import-btn").addEventListener("click", () => {
    document.getElementById("csv-import-status").classList.add("hidden");
    document.getElementById("csv-file-input").value = "";
    openModal("csv-import-modal");
  });
  document.getElementById("download-csv-template-btn").addEventListener("click", downloadCsvTemplate);
  document.getElementById("run-csv-import-btn").addEventListener("click", runCsvImport);

  // Inventory CRUD, Spoilage & Adjust
  document.getElementById("add-item-btn").addEventListener("click", () => openItemFormModal());
  document.getElementById("item-form").addEventListener("submit", handleItemFormSubmit);
  document.getElementById("spoilage-form").addEventListener("submit", handleSpoilageSubmit);
  document.getElementById("adjust-form").addEventListener("submit", handleAdjustSubmit);

  document.getElementById("spoilage-qty").addEventListener("input", () => {
    const item = state.inventory.find((i) => i.id === document.getElementById("spoilage-item-id").value);
    if (!item) return;
    const qty = Number(document.getElementById("spoilage-qty").value) || 0;
    document.getElementById("spoilage-cost-preview").textContent = formatPHP(qty * (Number(item.unit_cost) || 0));
  });

  document.getElementById("detail-reorder-qty").addEventListener("input", () => {
    const item = state.inventory.find((i) => i.id === state.selectedItemId);
    if (item) updateDetailReorderCost(item.unit_cost);
  });
  document.getElementById("send-to-reorder-btn").addEventListener("click", sendSelectedToReorder);

  document.getElementById("inventory-container").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-item]");
    if (editBtn) return openItemFormModal(editBtn.dataset.editItem);

    const delBtn = e.target.closest("[data-delete-item]");
    if (delBtn) return deleteInventoryItem(delBtn.dataset.deleteItem);

    const spoilBtn = e.target.closest("[data-spoilage-item]");
    if (spoilBtn && !spoilBtn.disabled) return openSpoilageModal(spoilBtn.dataset.spoilageItem);

    const adjBtn = e.target.closest("[data-adjust-item]");
    if (adjBtn) return openAdjustModal(adjBtn.dataset.adjustItem);

    if (e.target.closest("[data-stop-row-click]")) return;
    const row = e.target.closest("[data-item-detail]");
    if (row) openItemDetailModal(row.dataset.itemDetail);
  });

  // Reorder Tab (+ New Reorder modal + pipeline status transitions)
  document.getElementById("new-reorder-btn").addEventListener("click", openNewReorderModal);
  document.getElementById("new-reorder-item").addEventListener("change", syncNewReorderPreview);
  document.getElementById("new-reorder-qty").addEventListener("input", updateNewReorderTotal);
  document.getElementById("new-reorder-form").addEventListener("submit", handleNewReorderSubmit);

  document.getElementById("reorder-list").addEventListener("click", (e) => {
    const otwBtn = e.target.closest("[data-reorder-otw]");
    if (otwBtn) return advanceReorderToOTW(otwBtn.dataset.reorderOtw);

    const delivBtn = e.target.closest("[data-reorder-deliver]");
    if (delivBtn) return markReorderDelivered(delivBtn.dataset.reorderDeliver);

    const cancelBtn = e.target.closest("[data-reorder-delete]");
    if (cancelBtn) return deletePendingReorder(cancelBtn.dataset.reorderDelete);
  });

  // History filters
  document.getElementById("history-month-filter").addEventListener("change", renderHistory);
  document.getElementById("history-action-filter").addEventListener("change", renderHistory);

  // Suppliers actions
  document.getElementById("add-supplier-btn").addEventListener("click", () => openSupplierFormModal());
  document.getElementById("supplier-form").addEventListener("submit", handleSupplierFormSubmit);
  document.getElementById("suppliers-grid").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-supplier]");
    if (editBtn) return openSupplierFormModal(editBtn.dataset.editSupplier);

    const delBtn = e.target.closest("[data-delete-supplier]");
    if (delBtn) return deleteSupplier(delBtn.dataset.deleteSupplier);
  });

  // Close modals via X / Cancel button, backdrop click, or Escape key
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target !== backdrop) return;
      if (backdrop.id === "welcome-modal") {
        dismissWelcomePopup();
      } else {
        backdrop.classList.add("hidden");
      }
    });
  });

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const openBackdrop = document.querySelector(".modal-backdrop:not(.hidden)");
    if (!openBackdrop) return;
    if (openBackdrop.id === "welcome-modal") {
      dismissWelcomePopup();
    } else {
      openBackdrop.classList.add("hidden");
    }
  });
}

async function bootstrap() {
  bindEvents();
  initCalculator();

  if (!initSupabase()) return;

  const { data } = await state.sb.auth.getSession();
  if (data?.session?.user) {
    await onSignedIn(data.session.user);
  }

  state.sb.auth.onAuthStateChange((_event, session) => {
    if (session?.user) {
      if (!state.user || state.user.id !== session.user.id) {
        onSignedIn(session.user);
      }
    } else if (state.user) {
      onSignedOut();
    }
  });
}

bootstrap();
