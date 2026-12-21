// ============================================================================
// CuppaCount — Cafe Inventory & Supplier Tracker (Supabase + Vanilla JS)
// ============================================================================

const SUPABASE_URL = "https://xuldrkdpcntfzlqomqic.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_YsqjdjcUuS8mxcAgPbiRVw_64svxRhI";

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

// -------------------- Formatting & Status Helpers --------------------

function formatPHP(val) {
  const num = Number(val) || 0;
  return "₱" + num.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getStockStatus(item) {
  const stock = Number(item.current_stock);
  const threshold = Number(item.reorder_threshold);
  if (stock <= 0) return { label: "Sold Out", cls: "badge-red" };
  if (stock <= threshold) return { label: "Low Stock", cls: "badge-amber" };
  return { label: "Available", cls: "badge-green" };
}

function getExpiryStatus(expiryDate) {
  if (!expiryDate) return { label: "N/A", cls: "badge-neutral", atRisk: false, expired: false };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(expiryDate + "T00:00:00");
  const diffDays = Math.ceil((exp - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return { label: "Expired", cls: "badge-red", atRisk: true, expired: true, diffDays };
  if (diffDays <= 7) return { label: `Expiring (${diffDays}d)`, cls: "badge-amber", atRisk: true, expired: false, diffDays };
  return { label: "Good", cls: "badge-green", atRisk: false, expired: false, diffDays };
}

function showToast(msg, isError = false) {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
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

function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function getUserDisplayName() {
  return state.user?.user_metadata?.full_name || state.user?.email?.split("@")[0] || "Cafe Owner";
}

function getCafeName() {
  return state.user?.user_metadata?.cafe_name || "CuppaCount Cafe";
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

  state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return true;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const errBox = document.getElementById("auth-error");
  const submitBtn = document.getElementById("auth-submit-btn");
  errBox.classList.add("hidden");

  if (!state.sb) {
    errBox.textContent = "Please paste your Supabase URL and Publishable/Anon Key in app.js first.";
    errBox.classList.remove("hidden");
    return;
  }

  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const fullName = document.getElementById("auth-fullname").value.trim();
  const cafeName = document.getElementById("auth-cafename").value.trim();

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
        throw new Error(
          "Account created, but Email Confirmation is still ON in Supabase. Turn OFF 'Confirm email' in Authentication > Providers > Email, then log in."
        );
      }
    } else {
      state.showWelcomeNext = true;
      const { error } = await state.sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    state.showWelcomeNext = false;
    errBox.textContent = err.message || "Authentication failed.";
    errBox.classList.remove("hidden");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = state.authMode === "login" ? "Log In" : "Create Account";
  }
}

function showWelcomePopup() {
  const modal = document.getElementById("welcome-modal");
  document.getElementById("welcome-title").textContent = `Welcome to CuppaCount, ${getUserDisplayName()}!`;
  document.getElementById("welcome-subtitle").textContent = `${getCafeName()} inventory workspace is live and synced.`;
  modal.classList.remove("hidden");

  let seconds = 5;
  const cdEl = document.getElementById("welcome-countdown");
  cdEl.textContent = seconds;

  clearInterval(state.welcomeTimer);
  state.welcomeTimer = setInterval(() => {
    seconds -= 1;
    cdEl.textContent = seconds;
    if (seconds <= 0) {
      dismissWelcomePopup();
    }
  }, 1000);
}

function dismissWelcomePopup() {
  clearInterval(state.welcomeTimer);
  closeModal("welcome-modal");
}

async function onSignedIn(user) {
  state.user = user;
  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-view").classList.remove("hidden");
  document.getElementById("header-user-name").textContent = getUserDisplayName();
  document.getElementById("header-cafe-name").textContent = getCafeName();

  if (state.showWelcomeNext) {
    state.showWelcomeNext = false;
    showWelcomePopup();
  }

  await loadAllData();
}

function onSignedOut() {
  state.user = null;
  dismissWelcomePopup();
  document.getElementById("app-view").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
  document.getElementById("auth-form").reset();
}

// -------------------- Data Fetching --------------------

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
    showGlobalError(`Supabase Query Error: ${err.message}. Check that Step 1 SQL ran cleanly and RLS policies exist.`);
  } finally {
    setLoading(false);
  }
}

function renderAll() {
  updateNavBadge();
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

// -------------------- TAB 1: DASHBOARD --------------------

function renderDashboard() {
  let onHandTotal = 0;
  let atRiskTotal = 0;
  let atRiskCount = 0;
  let lowStockCount = 0;
  const catTotals = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));

  state.inventory.forEach((item) => {
    const value = Number(item.current_stock) * Number(item.unit_cost);
    onHandTotal += value;
    if (catTotals[item.category] !== undefined) catTotals[item.category] += value;

    const exp = getExpiryStatus(item.expiry_date);
    if (exp.atRisk) {
      atRiskTotal += value;
      atRiskCount += 1;
    }

    if (Number(item.current_stock) <= Number(item.reorder_threshold)) {
      lowStockCount += 1;
    }
  });

  const activeReorders = state.reorders.filter((r) => r.status === "Pending" || r.status === "OTW to Shop");
  const reorderValue = activeReorders.reduce((sum, r) => sum + Number(r.total_cost || r.quantity * r.unit_cost), 0);

  document.getElementById("kpi-onhand-value").textContent = formatPHP(onHandTotal);
  document.getElementById("kpi-atrisk-value").textContent = formatPHP(atRiskTotal);
  document.getElementById("kpi-atrisk-sub").textContent = `${atRiskCount} item(s) expiring ≤7d or expired`;
  document.getElementById("kpi-reorder-value").textContent = formatPHP(reorderValue);
  document.getElementById("kpi-reorder-sub").textContent = `${activeReorders.length} active Pending/OTW order(s)`;
  document.getElementById("kpi-lowstock-count").textContent = lowStockCount;

  renderCharts(catTotals, onHandTotal);
}

function renderCharts(catTotals, onHandTotal) {
  const pieCtx = document.getElementById("category-pie-chart");
  const barCtx = document.getElementById("spend-bar-chart");

  if (state.charts.pie) state.charts.pie.destroy();
  if (state.charts.bar) state.charts.bar.destroy();

  state.charts.pie = new Chart(pieCtx, {
    type: "doughnut",
    data: {
      labels: CATEGORIES,
      datasets: [
        {
          data: CATEGORIES.map((c) => Number(catTotals[c].toFixed(2))),
          backgroundColor: ["#5c3720", "#4d7c5c", "#c67d3b", "#8d7b6d"],
          borderWidth: 2,
          borderColor: "#ffffff",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom" },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.label}: ${formatPHP(ctx.raw)}`,
          },
        },
      },
    },
  });

  // Aggregate last 4 months of Restock Delivered spend
  const now = new Date();
  const monthBuckets = [];
  for (let i = 3; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("en-PH", { month: "short", year: "2-digit" });
    monthBuckets.push({ key, label, spend: 0 });
  }

  state.history.forEach((h) => {
    if (h.action_type !== "Restock Delivered") return;
    const d = new Date(h.created_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const bucket = monthBuckets.find((b) => b.key === key);
    if (bucket) bucket.spend += Number(h.total_cost) || 0;
  });

  const barLabels = ["Current On-Hand Value", ...monthBuckets.map((b) => `${b.label} Restock`)];
  const barValues = [Number(onHandTotal.toFixed(2)), ...monthBuckets.map((b) => Number(b.spend.toFixed(2)))];
  const barColors = ["#3b2314", "#b5652d", "#b5652d", "#b5652d", "#d48447"];

  state.charts.bar = new Chart(barCtx, {
    type: "bar",
    data: {
      labels: barLabels,
      datasets: [
        {
          label: "Value / Spend (₱)",
          data: barValues,
          backgroundColor: barColors,
          borderRadius: 6,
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
        y: {
          beginAtZero: true,
          ticks: {
            callback: (v) => "₱" + Number(v).toLocaleString("en-PH"),
          },
        },
      },
    },
  });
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
  const filtered = getFilteredInventory();

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No inventory items match your filter. Click <strong>+ Add Item</strong> to add one.</div>`;
    return;
  }

  const categoriesToRender = state.activeCategory === "All" ? CATEGORIES : [state.activeCategory];
  let html = "";

  categoriesToRender.forEach((cat) => {
    const items = filtered.filter((i) => i.category === cat);
    if (items.length === 0) return;

    const groupVal = items.reduce((s, i) => s + Number(i.current_stock) * Number(i.unit_cost), 0);

    html += `
      <div class="category-group">
        <div class="category-group-header">
          <h3>${escapeHtml(cat)} <span class="muted">(${items.length} items)</span></h3>
          <span class="badge badge-neutral">Subtotal: ${formatPHP(groupVal)}</span>
        </div>
        <div class="card table-card">
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Item Name</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th>Unit Cost</th>
                  <th>Total Value</th>
                  <th>Expiry</th>
                  <th>Actions</th>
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
  const totalVal = Number(item.current_stock) * Number(item.unit_cost);
  const sup = state.suppliers.find((s) => s.id === item.supplier_id);

  return `
    <tr class="clickable-row" data-item-detail="${item.id}">
      <td>
        <strong>${escapeHtml(item.name)}</strong>
        <div class="muted" style="font-size:0.78rem;">${escapeHtml(sup?.name || "Unassigned supplier")}</div>
      </td>
      <td><strong>${item.current_stock}</strong> ${escapeHtml(item.unit)} <span class="muted">(min ${item.reorder_threshold})</span></td>
      <td><span class="badge ${stockSt.cls}">${stockSt.label}</span></td>
      <td>${formatPHP(item.unit_cost)}</td>
      <td><strong>${formatPHP(totalVal)}</strong></td>
      <td>
        <span class="badge ${expSt.cls}">${expSt.label}</span>
        ${item.expiry_date ? `<div class="muted" style="font-size:0.75rem;">${item.expiry_date}</div>` : ""}
      </td>
      <td class="row-actions" data-stop-row-click="true">
        <button type="button" class="btn btn-outline btn-xs" data-adjust-item="${item.id}" title="Adjust Stock">± Adjust</button>
        ${
          expSt.expired || expSt.atRisk
            ? `<button type="button" class="btn btn-danger btn-xs" data-spoilage-item="${item.id}">🗑 Discard</button>`
            : `<button type="button" class="btn btn-outline btn-xs" data-spoilage-item="${item.id}" title="Log Spoilage">Spoilage</button>`
        }
        <button type="button" class="btn btn-outline btn-xs" data-edit-item="${item.id}">Edit</button>
        <button type="button" class="btn btn-outline btn-xs" data-delete-item="${item.id}">Delete</button>
      </td>
    </tr>
  `;
}

// Clickable Item Detail Modal + Quick Reorder
function openItemDetailModal(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;
  state.selectedItemId = item.id;

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  const expSt = getExpiryStatus(item.expiry_date);

  document.getElementById("detail-item-name").textContent = item.name;
  document.getElementById("detail-item-category").textContent = item.category;
  document.getElementById("detail-stock").textContent = `${item.current_stock} ${item.unit}`;
  document.getElementById("detail-unit-cost").textContent = formatPHP(item.unit_cost);
  document.getElementById("detail-total-value").textContent = formatPHP(item.current_stock * item.unit_cost);
  document.getElementById("detail-expiry").textContent = item.expiry_date
    ? `${expSt.label} (${item.expiry_date})`
    : "N/A";

  if (sup) {
    document.getElementById("detail-supplier-name").textContent = sup.name;
    document.getElementById("detail-supplier-contact").textContent = `Contact: ${sup.contact_person || "—"} • ${sup.phone || "—"} • ${sup.email || "—"}`;
    document.getElementById("detail-supplier-address").textContent = `Location: ${sup.address || "—"}`;
    document.getElementById("detail-supplier-lead").textContent = `Lead Time: ${sup.lead_time_days} day(s) • ${sup.pricing_notes || ""}`;
  } else {
    document.getElementById("detail-supplier-name").textContent = "No supplier assigned";
    document.getElementById("detail-supplier-contact").textContent = "Assign a supplier via the Edit button.";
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
  document.getElementById("detail-reorder-total").textContent = formatPHP(qty * Number(unitCost));
}

async function sendSelectedToReorder() {
  const item = state.inventory.find((i) => i.id === state.selectedItemId);
  if (!item) return;

  const qty = Number(document.getElementById("detail-reorder-qty").value);
  if (!qty || qty <= 0) {
    showToast("Enter a valid reorder quantity.", true);
    return;
  }

  const sup = state.suppliers.find((s) => s.id === item.supplier_id);
  setLoading(true);
  try {
    const { error } = await state.sb.from("reorder_orders").insert({
      item_id: item.id,
      item_name: item.name,
      supplier_id: sup?.id || null,
      supplier_name: sup?.name || "Unassigned Supplier",
      quantity: qty,
      unit: item.unit,
      unit_cost: Number(item.unit_cost),
      status: "Pending",
    });
    if (error) throw error;

    closeModal("item-detail-modal");
    showToast(`Reorder created for ${item.name} (${qty} ${item.unit}).`);
    await loadAllData();
  } catch (err) {
    showToast(`Failed to create reorder: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// Add / Edit / Delete Inventory Item
function openItemFormModal(itemId = null) {
  const form = document.getElementById("item-form");
  form.reset();

  const supSelect = document.getElementById("item-supplier");
  supSelect.innerHTML =
    `<option value="">— No Supplier —</option>` +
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
  } else {
    document.getElementById("item-form-title").textContent = "Add Inventory Item";
    document.getElementById("item-id").value = "";
    if (state.activeCategory !== "All") {
      document.getElementById("item-category").value = state.activeCategory;
    }
  }
  openModal("item-form-modal");
}

async function handleItemFormSubmit(e) {
  e.preventDefault();
  const id = document.getElementById("item-id").value;
  const payload = {
    name: document.getElementById("item-name").value.trim(),
    category: document.getElementById("item-category").value,
    supplier_id: document.getElementById("item-supplier").value || null,
    current_stock: Number(document.getElementById("item-stock").value),
    unit: document.getElementById("item-unit").value.trim(),
    reorder_threshold: Number(document.getElementById("item-threshold").value),
    recommended_reorder_qty: Number(document.getElementById("item-rec-qty").value),
    unit_cost: Number(document.getElementById("item-cost").value),
    expiry_date: document.getElementById("item-expiry").value || null,
  };

  setLoading(true);
  try {
    const res = id
      ? await state.sb.from("inventory_items").update(payload).eq("id", id)
      : await state.sb.from("inventory_items").insert(payload);

    if (res.error) throw res.error;
    closeModal("item-form-modal");
    showToast(id ? "Inventory item updated." : "Inventory item added.");
    await loadAllData();
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  } finally {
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
  if (Number(item.current_stock) <= 0) {
    showToast("This item has 0 stock left to discard.", true);
    return;
  }

  document.getElementById("spoilage-item-id").value = item.id;
  document.getElementById("spoilage-item-name").textContent = item.name;
  document.getElementById("spoilage-max-stock").textContent = `${item.current_stock} ${item.unit}`;
  const qtyInput = document.getElementById("spoilage-qty");
  qtyInput.max = item.current_stock;
  qtyInput.value = item.current_stock;
  document.getElementById("spoilage-notes").value = getExpiryStatus(item.expiry_date).expired
    ? "Expired batch discarded"
    : "Spoiled stock discarded";
  document.getElementById("spoilage-cost-preview").textContent = formatPHP(item.current_stock * item.unit_cost);

  openModal("spoilage-modal");
}

async function handleSpoilageSubmit(e) {
  e.preventDefault();
  const itemId = document.getElementById("spoilage-item-id").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  const qty = Number(document.getElementById("spoilage-qty").value);
  const notes = document.getElementById("spoilage-notes").value.trim() || "Spoilage / Discard";
  if (!qty || qty <= 0 || qty > Number(item.current_stock)) {
    showToast("Discard quantity must be between 0 and current stock.", true);
    return;
  }

  const newStock = Math.max(0, Number(item.current_stock) - qty);
  const spoilageCost = qty * Number(item.unit_cost);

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
      unit_cost: Number(item.unit_cost),
      total_cost: spoilageCost,
      notes,
    });
    if (hisErr) throw hisErr;

    closeModal("spoilage-modal");
    showToast(`Logged spoilage of ${qty} ${item.unit} (${formatPHP(spoilageCost)}).`);
    await loadAllData();
  } catch (err) {
    showToast(`Spoilage log failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// Stock Adjustment Workflow
function openAdjustModal(itemId) {
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  document.getElementById("adjust-item-id").value = item.id;
  document.getElementById("adjust-item-name").textContent = item.name;
  document.getElementById("adjust-current-stock").textContent = `${item.current_stock} ${item.unit}`;
  document.getElementById("adjust-new-stock").value = item.current_stock;
  document.getElementById("adjust-notes").value = "";
  openModal("adjust-modal");
}

async function handleAdjustSubmit(e) {
  e.preventDefault();
  const itemId = document.getElementById("adjust-item-id").value;
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return;

  const newStock = Number(document.getElementById("adjust-new-stock").value);
  const delta = newStock - Number(item.current_stock);
  const notes = document.getElementById("adjust-notes").value.trim();

  if (delta === 0) {
    closeModal("adjust-modal");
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
      unit_cost: Number(item.unit_cost),
      total_cost: Math.abs(delta) * Number(item.unit_cost),
      notes,
    });
    if (hisErr) throw hisErr;

    closeModal("adjust-modal");
    showToast(`Stock adjusted for ${item.name} (${delta > 0 ? "+" : ""}${delta} ${item.unit}).`);
    await loadAllData();
  } catch (err) {
    showToast(`Adjustment failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

// -------------------- EXPORT (XLSX, CSV, PRINT/PDF) & CSV IMPORT --------------------

function buildExportRows() {
  return getFilteredInventory().map((item) => {
    const sup = state.suppliers.find((s) => s.id === item.supplier_id);
    const totalValue = Number(item.current_stock) * Number(item.unit_cost);
    return {
      Category: item.category,
      "Item Name": item.name,
      "Current Stock": Number(item.current_stock),
      Unit: item.unit,
      "Reorder Threshold": Number(item.reorder_threshold),
      Status: getStockStatus(item).label,
      "Unit Cost (PHP)": Number(item.unit_cost),
      "Total Value (PHP)": Number(totalValue.toFixed(2)),
      "Expiry Date": item.expiry_date || "N/A",
      "Expiry Status": getExpiryStatus(item.expiry_date).label,
      Supplier: sup?.name || "Unassigned",
    };
  });
}

function exportInventory(format) {
  const rows = buildExportRows();
  if (rows.length === 0) {
    showToast("No inventory rows to export.", true);
    return;
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const scopeSlug = state.activeCategory === "All" ? "all" : state.activeCategory.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  if (format === "xlsx") {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory");
    XLSX.writeFile(wb, `CuppaCount-Inventory-${scopeSlug}-${dateStamp}.xlsx`);
    showToast("Excel (.xlsx) inventory exported.");
  } else if (format === "csv") {
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => `"${String(r[h]).replace(/"/g, '""')}"`).join(",")),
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
        <p>Generated via CuppaCount • Scope: ${escapeHtml(state.activeCategory)} • Date: ${new Date().toLocaleString("en-PH")}</p>
      </div>
      <table class="print-table">
        <thead>
          <tr>
            <th>Category</th>
            <th>Item Name</th>
            <th>Stock</th>
            <th>Status</th>
            <th>Unit Cost</th>
            <th>Total Value</th>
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
              <td>${r["Current Stock"]} ${escapeHtml(r.Unit)}</td>
              <td>${escapeHtml(r.Status)}</td>
              <td>${formatPHP(r["Unit Cost (PHP)"])}</td>
              <td>${formatPHP(r["Total Value (PHP)"])}</td>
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
    statusBox.textContent = "Please choose a CSV file first.";
    statusBox.classList.remove("hidden");
    return;
  }

  try {
    const text = await file.text();
    const wb = XLSX.read(text, { type: "string" });
    const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

    if (rawRows.length === 0) throw new Error("CSV file has no data rows.");

    const records = rawRows
      .filter((r) => String(r.name || "").trim() !== "")
      .map((r) => ({
        name: String(r.name).trim(),
        category: CATEGORIES.includes(String(r.category).trim()) ? String(r.category).trim() : "Coffee (Cafe)",
        current_stock: Math.max(0, Number(r.current_stock) || 0),
        unit: String(r.unit || "pcs").trim(),
        reorder_threshold: Math.max(0, Number(r.reorder_threshold) || 5),
        recommended_reorder_qty: Math.max(1, Number(r.recommended_reorder_qty) || 10),
        unit_cost: Math.max(0, Number(r.unit_cost) || 0),
        expiry_date: String(r.expiry_date || "").trim() || null,
      }));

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

function renderReorders() {
  const summaryEl = document.getElementById("reorder-summary");
  const listEl = document.getElementById("reorder-list");

  const pending = state.reorders.filter((r) => r.status === "Pending");
  const otw = state.reorders.filter((r) => r.status === "OTW to Shop");
  const delivered = state.reorders.filter((r) => r.status === "Delivered");

  summaryEl.innerHTML = `
    <div class="kpi-card kpi-amber"><span class="kpi-label">Pending (Clicked)</span><strong class="kpi-value">${pending.length}</strong></div>
    <div class="kpi-card kpi-primary"><span class="kpi-label">OTW to Shop</span><strong class="kpi-value">${otw.length}</strong></div>
    <div class="kpi-card kpi-neutral"><span class="kpi-label">Delivered</span><strong class="kpi-value">${delivered.length}</strong></div>
  `;

  if (state.reorders.length === 0) {
    listEl.innerHTML = `<div class="empty-state">No restock orders yet. Click any item in the <strong>Inventory</strong> tab to send a reorder.</div>`;
    return;
  }

  listEl.innerHTML = state.reorders
    .map((r) => {
      const badgeCls =
        r.status === "Delivered" ? "badge-green" : r.status === "OTW to Shop" ? "badge-blue" : "badge-amber";
      const total = Number(r.total_cost || r.quantity * r.unit_cost);
      const orderedStr = new Date(r.ordered_at).toLocaleString("en-PH");

      let actionButtons = "";
      if (r.status === "Pending") {
        actionButtons = `
          <button type="button" class="btn btn-accent btn-sm" data-reorder-otw="${r.id}">🚚 Mark OTW to Shop</button>
          <button type="button" class="btn btn-outline btn-sm" data-reorder-delete="${r.id}">Cancel</button>
        `;
      } else if (r.status === "OTW to Shop") {
        actionButtons = `
          <button type="button" class="btn btn-primary btn-sm" data-reorder-deliver="${r.id}">✅ Mark Delivered (+Stock)</button>
        `;
      } else {
        actionButtons = `<span class="muted">Delivered ${r.delivered_at ? new Date(r.delivered_at).toLocaleDateString("en-PH") : ""}</span>`;
      }

      return `
        <div class="reorder-card">
          <div class="reorder-card-top">
            <div>
              <strong>${escapeHtml(r.item_name)}</strong>
              <div class="muted" style="font-size:0.8rem;">${escapeHtml(r.supplier_name || "Unassigned")}</div>
            </div>
            <span class="badge ${badgeCls}">${escapeHtml(r.status)}</span>
          </div>
          <div class="reorder-meta">
            <div>Quantity: <strong>${r.quantity} ${escapeHtml(r.unit)}</strong> @ ${formatPHP(r.unit_cost)}</div>
            <div>Total Cost: <strong>${formatPHP(total)}</strong></div>
            <div>Ordered: ${orderedStr}</div>
          </div>
          <div class="reorder-actions">${actionButtons}</div>
        </div>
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

    showToast("Order marked as OTW to Shop. Stock unchanged until Delivered.");
    await loadAllData();
  } catch (err) {
    showToast(`Update failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

async function markReorderDelivered(orderId) {
  const order = state.reorders.find((r) => r.id === orderId);
  if (!order || order.status === "Delivered") return;

  setLoading(true);
  try {
    // 1. Mark order Delivered first (guarded by status check to prevent duplicate increments)
    const { data: updatedOrder, error: ordErr } = await state.sb
      .from("reorder_orders")
      .update({ status: "Delivered", delivered_at: new Date().toISOString() })
      .eq("id", order.id)
      .neq("status", "Delivered")
      .select()
      .single();

    if (ordErr) throw ordErr;
    if (!updatedOrder) throw new Error("Order was already delivered.");

    // 2. Increment inventory_items.current_stock
    let itemCategory = null;
    if (order.item_id) {
      const { data: itemRow, error: fetchErr } = await state.sb
        .from("inventory_items")
        .select("current_stock, category")
        .eq("id", order.item_id)
        .single();

      if (!fetchErr && itemRow) {
        itemCategory = itemRow.category;
        const nextStock = Number(itemRow.current_stock) + Number(order.quantity);
        const { error: stockErr } = await state.sb
          .from("inventory_items")
          .update({ current_stock: nextStock })
          .eq("id", order.item_id);
        if (stockErr) throw stockErr;
      }
    }

    // 3. Log completed restock in inventory_history
    const totalCost = Number(order.quantity) * Number(order.unit_cost);
    const { error: hisErr } = await state.sb.from("inventory_history").insert({
      item_id: order.item_id,
      item_name: order.item_name,
      category: itemCategory,
      action_type: "Restock Delivered",
      quantity_change: Number(order.quantity),
      unit: order.unit,
      unit_cost: Number(order.unit_cost),
      total_cost: totalCost,
      notes: `Delivered from ${order.supplier_name || "Supplier"}`,
    });
    if (hisErr) throw hisErr;

    showToast(`Delivered! +${order.quantity} ${order.unit} added to ${order.item_name} & logged in History.`);
    await loadAllData();
  } catch (err) {
    showToast(`Delivery failed: ${err.message}`, true);
  } finally {
    setLoading(false);
  }
}

async function deletePendingReorder(orderId) {
  if (!confirm("Cancel and delete this pending reorder?")) return;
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

// -------------------- TAB 4: HISTORY --------------------

function renderHistoryFilters() {
  const select = document.getElementById("history-month-filter");
  const prevValue = select.value;

  const monthSet = new Set();
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  monthSet.add(currentMonthKey);

  state.history.forEach((h) => {
    const d = new Date(h.created_at);
    monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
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

  select.value = prevValue && Array.from(select.options).some((o) => o.value === prevValue) ? prevValue : currentMonthKey;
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
    .reduce((sum, h) => sum + Number(h.total_cost || 0), 0);

  const spoilageLoss = filteredByMonth
    .filter((h) => h.action_type === "Spoilage / Discard")
    .reduce((sum, h) => sum + Number(h.total_cost || 0), 0);

  const monthSelect = document.getElementById("history-month-filter");
  const monthLabel = monthSelect.options[monthSelect.selectedIndex]?.text || "This Month";
  document.getElementById("history-month-label").textContent = `Total Inventory Investment (${monthLabel})`;
  document.getElementById("history-total-investment").textContent = formatPHP(restockInvestment);
  document.getElementById("history-breakdown").textContent = `Restocks: ${formatPHP(restockInvestment)} • Spoilage Loss: ${formatPHP(spoilageLoss)}`;

  const rows = filteredByMonth.filter((h) => actionVal === "All" || h.action_type === actionVal);
  const tbody = document.getElementById("history-tbody");
  const emptyEl = document.getElementById("history-empty");

  if (rows.length === 0) {
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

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
          <td><strong>${qtySign}${h.quantity_change} ${escapeHtml(h.unit)}</strong></td>
          <td>${formatPHP(h.unit_cost)}</td>
          <td><strong>${formatPHP(h.total_cost)}</strong></td>
          <td class="muted">${escapeHtml(h.notes || "—")}</td>
        </tr>
      `;
    })
    .join("");
}

// -------------------- TAB 5: SUPPLIERS --------------------

function renderSuppliers() {
  const grid = document.getElementById("suppliers-grid");
  if (state.suppliers.length === 0) {
    grid.innerHTML = `<div class="empty-state">No suppliers yet. Click <strong>+ Add Supplier</strong> to create one.</div>`;
    return;
  }

  grid.innerHTML = state.suppliers
    .map((s) => {
      const linked = state.inventory.filter((i) => i.supplier_id === s.id);
      return `
        <div class="supplier-card">
          <div class="reorder-card-top">
            <div>
              <h3>${escapeHtml(s.name)}</h3>
              <span class="badge badge-neutral">Lead time: ${s.lead_time_days} day(s)</span>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-xs" data-edit-supplier="${s.id}">Edit</button>
              <button type="button" class="btn btn-outline btn-xs" data-delete-supplier="${s.id}">Delete</button>
            </div>
          </div>
          <div class="reorder-meta">
            <div>👤 ${escapeHtml(s.contact_person || "—")} • 📞 ${escapeHtml(s.phone || "—")}</div>
            <div>✉️ ${escapeHtml(s.email || "—")}</div>
            <div>📍 ${escapeHtml(s.address || "—")}</div>
            <div>💵 ${escapeHtml(s.pricing_notes || "No pricing notes")}</div>
          </div>
          <div>
            <span class="detail-label">Linked Inventory Items (${linked.length})</span>
            <div class="supplier-linked-list">
              ${
                linked.length
                  ? linked.map((i) => `<span class="badge badge-neutral">${escapeHtml(i.name)}</span>`).join("")
                  : `<span class="muted">No items linked yet</span>`
              }
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

function openSupplierFormModal(supplierId = null) {
  const form = document.getElementById("supplier-form");
  form.reset();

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
  } else {
    document.getElementById("supplier-form-title").textContent = "Add Supplier";
    document.getElementById("supplier-id").value = "";
  }
  openModal("supplier-form-modal");
}

async function handleSupplierFormSubmit(e) {
  e.preventDefault();
  const id = document.getElementById("supplier-id").value;
  const payload = {
    name: document.getElementById("supplier-name").value.trim(),
    contact_person: document.getElementById("supplier-contact").value.trim() || null,
    phone: document.getElementById("supplier-phone").value.trim() || null,
    email: document.getElementById("supplier-email").value.trim() || null,
    lead_time_days: Number(document.getElementById("supplier-lead").value) || 0,
    address: document.getElementById("supplier-address").value.trim() || null,
    pricing_notes: document.getElementById("supplier-pricing").value.trim() || null,
  };

  setLoading(true);
  try {
    const res = id
      ? await state.sb.from("suppliers").update(payload).eq("id", id)
      : await state.sb.from("suppliers").insert(payload);
    if (res.error) throw res.error;

    closeModal("supplier-form-modal");
    showToast(id ? "Supplier updated." : "Supplier added.");
    await loadAllData();
  } catch (err) {
    showToast(`Supplier save failed: ${err.message}`, true);
  } finally {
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
      if (resetNext) return;
      current = current.length > 1 ? current.slice(0, -1) : "0";
    } else if (k === "%") {
      const val = parseFloat(current);
      if (!isNaN(val)) current = String(Number((val / 100).toFixed(8)));
    } else if (["+", "-", "*", "/"].includes(k)) {
      const val = parseFloat(current);
      if (previous !== null && operator && !resetNext) {
        const res = compute(previous, val, operator);
        previous = isNaN(res) ? null : Number(res.toFixed(8));
        current = isNaN(res) ? "Error" : String(previous);
      } else {
        previous = val;
      }
      operator = k;
      resetNext = true;
    } else if (k === "=") {
      if (previous !== null && operator) {
        const res = compute(previous, parseFloat(current), operator);
        current = isNaN(res) ? "Error" : String(Number(res.toFixed(8)));
        previous = null;
        operator = null;
        resetNext = true;
      }
    } else if (k === ".") {
      if (resetNext) {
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

  // Dragging support
  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener("mousedown", (e) => {
    dragging = true;
    const rect = widget.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    widget.style.right = "auto";
    widget.style.bottom = "auto";
    widget.style.left = rect.left + "px";
    widget.style.top = rect.top + "px";
  });

  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    widget.style.left = Math.max(0, Math.min(window.innerWidth - widget.offsetWidth, e.clientX - offsetX)) + "px";
    widget.style.top = Math.max(0, Math.min(window.innerHeight - widget.offsetHeight, e.clientY - offsetY)) + "px";
  });

  window.addEventListener("mouseup", () => {
    dragging = false;
  });
}

// -------------------- EVENT LISTENERS & BOOTSTRAP --------------------

function bindEvents() {
  // Auth mode tabs
  document.querySelectorAll(".auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.authMode = btn.dataset.authMode;
      document.querySelectorAll(".auth-tab").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("signup-fields").classList.toggle("hidden", state.authMode !== "signup");
      document.getElementById("auth-submit-btn").textContent = state.authMode === "login" ? "Log In" : "Create Account";
      document.getElementById("auth-error").classList.add("hidden");
    });
  });

  document.getElementById("auth-form").addEventListener("submit", handleAuthSubmit);

  // Logout
  document.getElementById("logout-btn").addEventListener("click", async () => {
    if (state.sb) await state.sb.auth.signOut();
  });

  // Welcome modal
  document.getElementById("welcome-continue-btn").addEventListener("click", dismissWelcomePopup);

  // Main 5-tab navigation
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      document.getElementById(`tab-${state.activeTab}`).classList.add("active");
    });
  });

  document.getElementById("refresh-data-btn").addEventListener("click", loadAllData);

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

  // Export dropdown
  const exportMenu = document.getElementById("export-menu");
  document.getElementById("export-menu-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    exportMenu.classList.toggle("hidden");
  });
  exportMenu.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-export]");
    if (!btn) return;
    exportMenu.classList.add("hidden");
    exportInventory(btn.dataset.export);
  });
  window.addEventListener("click", () => exportMenu.classList.add("hidden"));

  // CSV Import
  document.getElementById("open-import-btn").addEventListener("click", () => openModal("csv-import-modal"));
  document.getElementById("download-csv-template-btn").addEventListener("click", downloadCsvTemplate);
  document.getElementById("run-csv-import-btn").addEventListener("click", runCsvImport);

  // Inventory actions (delegated)
  document.getElementById("add-item-btn").addEventListener("click", () => openItemFormModal());
  document.getElementById("item-form").addEventListener("submit", handleItemFormSubmit);
  document.getElementById("spoilage-form").addEventListener("submit", handleSpoilageSubmit);
  document.getElementById("adjust-form").addEventListener("submit", handleAdjustSubmit);

  document.getElementById("spoilage-qty").addEventListener("input", () => {
    const item = state.inventory.find((i) => i.id === document.getElementById("spoilage-item-id").value);
    if (!item) return;
    const qty = Number(document.getElementById("spoilage-qty").value) || 0;
    document.getElementById("spoilage-cost-preview").textContent = formatPHP(qty * Number(item.unit_cost));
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
    if (spoilBtn) return openSpoilageModal(spoilBtn.dataset.spoilageItem);

    const adjBtn = e.target.closest("[data-adjust-item]");
    if (adjBtn) return openAdjustModal(adjBtn.dataset.adjustItem);

    if (e.target.closest("[data-stop-row-click]")) return;
    const row = e.target.closest("[data-item-detail]");
    if (row) openItemDetailModal(row.dataset.itemDetail);
  });

  // Reorder pipeline actions (delegated)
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

  // Close modal buttons
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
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
    } else {
      onSignedOut();
    }
  });
}

bootstrap();
