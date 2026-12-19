// =========================================================================
// ANGEL JEWELLERY — ADMIN.JS
// Loaded exclusively by admin.html. Self-contained runtime engine.
// =========================================================================

let adminSessionAccessToken = null;
let isAdminAuthenticated = false;

function getCurrentAdminAccessToken() {
    return adminSessionAccessToken;
}

async function attemptAdminLogin(event) {
    if (event) event.preventDefault();

    const emailInput = document.getElementById('adminLoginEmail');
    const passwordInput = document.getElementById('adminLoginPassword');
    const errorMsg = document.getElementById('adminLoginError');
    const submitBtn = document.getElementById('adminLoginSubmitBtn');

    const email = emailInput ? emailInput.value.trim() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (errorMsg) errorMsg.style.display = 'none';

    if (!email || !password) {
        if (errorMsg) { errorMsg.textContent = 'Please enter both email and password.'; errorMsg.style.display = 'block'; }
        return;
    }

    if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = 'Signing in...'; }

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { 'apikey': sbKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error_description || data.msg || 'Invalid email or password.');
        }

        adminSessionAccessToken = data.access_token;
        isAdminAuthenticated = true;

        try {
            sessionStorage.setItem('angelAdminSession', JSON.stringify({
                access_token: data.access_token,
                refresh_token: data.refresh_token,
                expires_at: Date.now() + (data.expires_in * 1000)
            }));
        } catch (storageErr) {
            console.error('Could not persist admin session:', storageErr);
        }

        await revealAdminDashboardAfterLogin();

    } catch (err) {
        console.error('Admin login failed:', err);
        if (errorMsg) { errorMsg.textContent = err.message || 'Login failed. Please try again.'; errorMsg.style.display = 'block'; }
    } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = 'Sign In'; }
    }
}

function attemptRestoreAdminSession() {
    try {
        const stored = sessionStorage.getItem('angelAdminSession');
        if (!stored) return false;
        const session = JSON.parse(stored);
        if (!session.access_token || Date.now() >= session.expires_at) {
            sessionStorage.removeItem('angelAdminSession');
            return false;
        }
        adminSessionAccessToken = session.access_token;
        isAdminAuthenticated = true;
        return true;
    } catch (err) {
        return false;
    }
}

async function revealAdminDashboardAfterLogin() {
    const loginScreen = document.getElementById('adminLoginScreen');
    const dashboardShell = document.getElementById('adminDashboardShell');
    if (loginScreen) loginScreen.style.display = 'none';
    if (dashboardShell) dashboardShell.style.display = 'block';

    await loadProductDatabaseEngine();
    await loadLiveCouponDatabaseEngine();
    await loadFestivalRegistry();
    await loadSiteSettingsRegistry();
    await loadSpinWheelPrizeRegistry();
    await synchronizeLiveStorefrontInventory();
    if (typeof loadLiveCarouselDatabaseEngine === 'function') {
        await loadLiveCarouselDatabaseEngine();
    }

    await updateAdminDashboardKpiCards();

    if (typeof runAdminOnlyPageSetup === 'function') {
        runAdminOnlyPageSetup();
    }
}

async function updateAdminDashboardKpiCards() {
    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_ANON_KEY;

    if ((!adminOrdersCache || adminOrdersCache.length === 0) && sbUrl && sbKey) {
        try {
            const res = await fetch(`${sbUrl}/rest/v1/Orders?select=*&order=created_at.desc`, {
                method: 'GET',
                headers: {
                    'apikey': sbKey,
                    'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                    'Content-Type': 'application/json'
                }
            });
            if (res.ok) {
                const orders = await res.json();
                adminOrdersCache = orders.map(order => ({
                    id: order.id,
                    payment_id: order.payment_id,
                    customer_name: order.customer_name,
                    created_at: order.created_at,
                    status: order.status || 'Paid',
                    total_amount: order.total_amount
                }));
            }
        } catch (err) {
            console.error('Could not fetch orders for KPI metrics:', err);
        }
    }

    const todayStr = new Date().toDateString();
    const ordersTodayCount = (adminOrdersCache || []).filter(o => {
        return o.created_at && new Date(o.created_at).toDateString() === todayStr;
    }).length;

    const elOrdersToday = document.getElementById('dashKpiOrdersToday');
    if (elOrdersToday) elOrdersToday.innerText = ordersTodayCount;

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const monthRevenueSum = (adminOrdersCache || []).reduce((sum, o) => {
        if (!o.created_at) return sum;
        const d = new Date(o.created_at);
        const isThisMonth = d.getMonth() === currentMonth && d.getFullYear() === currentYear;
        const statusStr = String(o.status || '').toLowerCase();
        const isValidSale = statusStr !== 'cancelled' && statusStr !== 'refunded';

        if (isThisMonth && isValidSale) {
            const rawAmt = String(o.total_amount || '0').replace(/[^0-9.]/g, '');
            return sum + (parseFloat(rawAmt) || 0);
        }
        return sum;
    }, 0);

    const elRevenue = document.getElementById('dashKpiMonthRevenue');
    if (elRevenue) elRevenue.innerText = formatCurrency(monthRevenueSum);

    const flattenedRows = typeof getFlattenedInventoryRows === 'function' ? getFlattenedInventoryRows() : [];
    const lowOrOutStockCount = flattenedRows.filter(r => r.stock <= 2).length;

    const elTotalSkus = document.getElementById('dashKpiTotalSkus');
    const elLowStock = document.getElementById('dashKpiLowStockCount');

    if (elTotalSkus) elTotalSkus.innerText = flattenedRows.length;
    if (elLowStock) {
        if (lowOrOutStockCount > 0) {
            elLowStock.innerHTML = `<i class="fas fa-triangle-exclamation"></i> ${lowOrOutStockCount} low or out of stock`;
            elLowStock.style.color = '#d9383a';
        } else {
            elLowStock.innerHTML = `<i class="fas fa-check-circle"></i> Stock levels healthy`;
            elLowStock.style.color = '#2a7b6a';
        }
    }

    const elActivePromos = document.getElementById('dashKpiActivePromos');
    if (elActivePromos) elActivePromos.innerText = (couponRegistryCache || []).length;

    renderNeedsAttentionAlertStrip(flattenedRows);
}

function renderNeedsAttentionAlertStrip(allInventoryRows) {
    const strip = document.getElementById('adminNeedsAttentionStrip');
    const summaryEl = document.getElementById('adminNeedsAttentionSummary');
    const pillsContainer = document.getElementById('adminNeedsAttentionPillsContainer');
    const pendingBtn = document.getElementById('attentionPendingOrdersBadgeBtn');
    const lowStockBtn = document.getElementById('attentionLowStockBadgeBtn');
    if (!strip || !pillsContainer) return;

    const pendingOrders = (adminOrdersCache || []).filter(o => {
        const s = String(o.status || '').trim().toLowerCase();
        return s !== 'shipped' && s !== 'cancelled' && s !== 'refunded';
    });

    const criticalStockItems = (allInventoryRows || [])
        .filter(r => r.stock <= 2)
        .sort((a, b) => a.stock - b.stock);

    if (pendingOrders.length === 0 && criticalStockItems.length === 0) {
        strip.style.display = 'none';
        return;
    }

    strip.style.display = 'block';

    const parts = [];
    if (pendingOrders.length > 0) parts.push(`${pendingOrders.length} pending order${pendingOrders.length === 1 ? '' : 's'} awaiting dispatch`);
    if (criticalStockItems.length > 0) parts.push(`${criticalStockItems.length} item${criticalStockItems.length === 1 ? '' : 's'} out or low on stock`);
    if (summaryEl) summaryEl.innerText = parts.join(' • ');

    if (pendingBtn) {
        if (pendingOrders.length > 0) {
            pendingBtn.style.display = 'inline-flex';
            pendingBtn.innerHTML = `<i class="fas fa-truck" style="margin-right:5px;"></i> ${pendingOrders.length} Pending Order${pendingOrders.length === 1 ? '' : 's'}`;
        } else {
            pendingBtn.style.display = 'none';
        }
    }

    if (lowStockBtn) {
        if (criticalStockItems.length > 0) {
            lowStockBtn.style.display = 'inline-flex';
            lowStockBtn.innerHTML = `<i class="fas fa-triangle-exclamation" style="margin-right:5px;"></i> ${criticalStockItems.length} Low / Out of Stock`;
        } else {
            lowStockBtn.style.display = 'none';
        }
    }

    const escapeHtml = str => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const previewItems = criticalStockItems.slice(0, 8);
    pillsContainer.innerHTML = previewItems.map(item => {
        const isOut = item.stock <= 0;
        const badgeBg = isOut ? 'rgba(217, 56, 58, 0.08)' : 'rgba(204, 164, 59, 0.14)';
        const badgeColor = isOut ? '#d9383a' : '#8a6318';
        const stockLabel = isOut ? 'OUT OF STOCK' : `${item.stock} LEFT`;
        const colorSuffix = item.colorName && item.colorName !== 'Standard' ? ` (${item.colorName})` : '';
        return `
            <span onclick="openInventoryDashboardWithLowStock(event)" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px; background:${badgeBg}; color:${badgeColor}; padding:5px 10px; border-radius:6px; font-size:0.72rem; font-weight:600;">
                <strong>${escapeHtml(item.productTitle)}${escapeHtml(colorSuffix)}</strong>
                <span style="font-size:0.64rem; font-weight:800; padding:1px 6px; border-radius:4px; background:#ffffff;">${stockLabel}</span>
            </span>
        `;
    }).join('') + (criticalStockItems.length > 8 ? `<span onclick="openInventoryDashboardWithLowStock(event)" style="cursor:pointer; font-size:0.72rem; font-weight:700; color:var(--purple-primary); align-self:center; padding-left:4px;">+${criticalStockItems.length - 8} more →</span>` : '');
}

function openInventoryDashboardWithLowStock(event) {
    if (event) event.preventDefault();
    openInventoryDashboard(event);
    const stockFilterEl = document.getElementById('inventoryStockFilter');
    if (stockFilterEl) {
        stockFilterEl.value = 'low';
        renderInventoryTable();
    }
}

function adminLogout() {
    adminSessionAccessToken = null;
    isAdminAuthenticated = false;
    try { sessionStorage.removeItem('angelAdminSession'); } catch (e) { /* ignore */ }
    location.reload();
}

document.addEventListener('DOMContentLoaded', () => {
    if (attemptRestoreAdminSession()) {
        revealAdminDashboardAfterLogin();
    }
});

let productDatabase = [];
let MASTER_LIVE_INVENTORY_CACHE = {};
let carouselRegistryCache = [];
let couponRegistryCache = [];
let festivalRegistryCache = [];
let currentlyEditingFestivalId = null;
let siteSettingsRegistryCache = {};

function formatCurrency(amount) {
    return '₹' + (amount || 0).toLocaleString('en-IN');
}

async function loadProductDatabaseEngine() {
    try {
        const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
        const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
        const cleanFetchTargetUrl = `${sbUrl}/rest/v1/products?select=*,product_variants(*)&order=id.asc`;

        const databaseResponse = await fetch(cleanFetchTargetUrl, {
            method: 'GET',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${sbKey}`,
                'Content-Type': 'application/json'
            }
        });

        if (!databaseResponse.ok) throw new Error(`Supabase returned status code: ${databaseResponse.status}`);
        const databasePayload = await databaseResponse.json();

        productDatabase = databasePayload.map(item => {
            const parsedUniqueId = parseInt(item.id);
            const variations = item.product_variants || [];
            const defaultVariant = variations.length > 0 ? variations[0] : null;
            
            const verifiedPrice = defaultVariant ? parseFloat(defaultVariant.price) : (parseFloat(item.price) || 0);
            const verifiedOriginalPrice = defaultVariant && defaultVariant.original_price
                ? parseFloat(defaultVariant.original_price)
                : (item.original_price ? parseFloat(item.original_price) : null);
            const verifiedImage = defaultVariant ? (defaultVariant.image_url || defaultVariant.image) : (item.image || 'assets/placeholder.png');
            const liveStockLevel = defaultVariant ? parseInt(defaultVariant.stock) : (parseInt(item.stock) ?? 0);
            const updatedStatus = liveStockLevel <= 0 ? "sold" : String(item.status || 'available').trim().toLowerCase();

            MASTER_LIVE_INVENTORY_CACHE[parsedUniqueId] = {
                stock: liveStockLevel,
                status: updatedStatus,
                variants: variations
            };

            return {
                id: parsedUniqueId,
                title: item.title,
                price: verifiedPrice,
                original_price: verifiedOriginalPrice,
                category: item.category || 'Luxury Collection',
                image: verifiedImage,
                badge: updatedStatus === "sold" ? "Sold Out" : (item.badge || ''),
                description: item.description || '',
                style: item.style ? String(item.style).trim().toLowerCase() : '',
                created_at: item.created_at || null,
                gallery_media: item.gallery_media || [],
                product_variants: variations
            };
        });

    } catch (error) {
        console.error('Critical Supabase catalog extraction breakdown caught:', error);
    }
}

async function logStockHistoryEntry(variantId, productId, productTitle, colorName, changeType, previousStock, newStock, note = '') {
    try {
        const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
        const sbKey = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_ANON_KEY;
        if (!sbUrl || !sbKey) return;

        await fetch(`${sbUrl}/rest/v1/stock_history`, {
            method: 'POST',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${sbKey}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
                variant_id: variantId,
                product_id: productId,
                product_title: productTitle,
                color_name: colorName,
                change_type: changeType,
                previous_stock: previousStock,
                new_stock: newStock,
                change_amount: newStock - previousStock,
                note: note
            })
        });
    } catch (err) {
        console.error('Could not log stock history entry:', err);
    }
}

async function loadLiveCouponDatabaseEngine() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const targetUrl = `${sbUrl}/rest/v1/Coupons?select=*&order=code.asc`;

    try {
        const response = await fetch(targetUrl, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        couponRegistryCache = await response.json();
    } catch (err) {
        console.error("❌ Failed to synchronize active coupon registry layers:", err);
    }
}

// =========================================================================
// FESTIVAL SHOWCASE MODULE (admin side)
// Requires a `Festivals` table in Supabase — see SQL provided alongside
// this file. Reads use the anon key (same as everything else here); writes
// use the logged-in admin's session token, matching the Coupons pattern.
// =========================================================================

async function loadFestivalRegistry() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const targetUrl = `${sbUrl}/rest/v1/Festivals?select=*&order=start_date.asc`;

    try {
        const response = await fetch(targetUrl, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        festivalRegistryCache = await response.json();
    } catch (err) {
        console.error("❌ Failed to synchronize festival registry (has the Festivals table been created yet?):", err);
        festivalRegistryCache = [];
    }
}

function renderAdminFestivalConsoleGrid() {
    const container = document.getElementById('adminFestivalTableContainer');
    if (!container) return;

    if (festivalRegistryCache.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.8rem; color:#aaa; margin:20px 0;">No festivals configured yet.</p>`;
        return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);

    container.innerHTML = `
        <table style="width:100%; min-width: 480px; border-collapse:collapse; font-size:0.82rem; text-align:left;">
            <thead>
                <tr style="background:#f4f4f7; color:var(--text-muted); font-weight:700; border-bottom:1px solid #e8e8ef;">
                    <th style="padding:10px;">Festival</th>
                    <th style="padding:10px;">Dates</th>
                    <th style="padding:10px;">Items</th>
                    <th style="padding:10px;">Status</th>
                    <th style="padding:10px; text-align:center;">Action</th>
                </tr>
            </thead>
            <tbody>
                ${festivalRegistryCache.map(fest => {
                    const isLive = todayStr >= fest.start_date && todayStr <= fest.end_date;
                    const itemCount = Array.isArray(fest.featured_product_ids) ? fest.featured_product_ids.length : 0;
                    return `
                    <tr style="border-bottom:1px solid #f1f1f5;">
                        <td style="padding:10px; font-weight:700; color:var(--purple-primary);">
                            <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:${fest.theme_primary_color || '#7a1f2b'}; margin-right:6px; vertical-align:middle;"></span>
                            ${fest.name}
                        </td>
                        <td style="padding:10px; font-size:0.75rem; color:#666;">${fest.start_date} → ${fest.end_date}</td>
                        <td style="padding:10px;">${itemCount} piece${itemCount === 1 ? '' : 's'}</td>
                        <td style="padding:10px;">
                            ${isLive
                                ? `<span style="color:#04693a; font-weight:700; font-size:0.72rem;"><i class="fas fa-circle" style="font-size:0.5rem;"></i> LIVE NOW</span>`
                                : `<span style="color:#8a8da0; font-size:0.72rem;">Scheduled</span>`}
                        </td>
                        <td style="padding:10px; text-align:center; white-space:nowrap;">
                            <button onclick="startEditingFestival(${fest.id})" style="background:transparent; border:none; color:var(--purple-primary); cursor:pointer; font-size:0.9rem; margin-right:10px; display:inline-flex; align-items:center; justify-content:center; min-width:28px; min-height:28px;" title="Edit Festival">
                                <i class="far fa-edit"></i>
                            </button>
                            <button onclick="executeAdminFestivalPurgePipeline(event, ${fest.id}, '${String(fest.name).replace(/'/g, "\\'")}')" style="background:transparent; border:none; color:#ff4444; cursor:pointer; font-size:0.9rem; display:inline-flex; align-items:center; justify-content:center; min-width:28px; min-height:28px;" title="Delete Festival">
                                <i class="far fa-trash-alt"></i>
                            </button>
                        </td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>
    `;
}

function renderFestivalProductPickerList(preCheckedIds) {
    const listEl = document.getElementById('festivalProductPickerList');
    if (!listEl) return;

    const checkedSet = new Set((preCheckedIds || []).map(id => parseInt(id)));

    if (!productDatabase || productDatabase.length === 0) {
        listEl.innerHTML = `<p style="font-size:0.75rem; color:#aaa; padding:10px;">Loading products...</p>`;
        return;
    }

    // 1. Group products by category
    const categorizedMap = {};
    productDatabase.forEach(p => {
        const category = p.category || 'Other / Uncategorized';
        if (!categorizedMap[category]) categorizedMap[category] = [];
        categorizedMap[category].push(p);
    });

    const categoryKeys = Object.keys(categorizedMap).sort();

    // 2. Render Search Bar + Accordion Category Sections
    listEl.innerHTML = `
        <!-- Sticky Quick Filter Search -->
        <div style="position: sticky; top: 0; z-index: 10; background: #ffffff; padding: 6px; border-bottom: 1px solid #e8e8ef;">
            <input type="text" id="festivalPickerSearchInput" placeholder="Quick search piece name..." 
                   oninput="filterFestivalPickerItems(this.value)"
                   style="width: 100%; height: 32px; padding: 0 10px; font-size: 0.75rem; border: 1px solid #e8e8ef; border-radius: 4px; outline: none; box-sizing: border-box;">
        </div>

        <div id="festivalPickerCategoriesContainer" style="display: flex; flex-direction: column;">
            ${categoryKeys.map((catName, idx) => {
                const items = categorizedMap[catName].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
                const selectedCount = items.filter(p => checkedSet.has(p.id)).length;
                const isAllSelected = selectedCount === items.length && items.length > 0;
                const safeCatId = `cat-group-${idx}`;

                return `
                    <div class="festival-picker-cat-group" style="border-bottom: 1px solid #e8e8ef;">
                        <!-- Category Header Bar (Accordion Trigger) -->
                        <div style="background: #fafafa; padding: 8px 10px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; user-select: none;"
                             onclick="toggleFestivalPickerCategoryAccordion('${safeCatId}')">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <i class="fas fa-chevron-right" id="${safeCatId}-chevron" style="font-size: 0.65rem; color: #8a8da0; transition: transform 0.2s ease;"></i>
                                <span style="font-size: 0.75rem; font-weight: 700; color: var(--purple-primary); text-transform: uppercase;">${catName}</span>
                                <span style="font-size: 0.65rem; color: #8a8da0;">(${items.length})</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px;" onclick="event.stopPropagation();">
                                <label style="font-size: 0.65rem; font-weight: 600; color: var(--purple-primary); cursor: pointer; display: flex; align-items: center; gap: 4px;">
                                    <input type="checkbox" onchange="toggleSelectAllCategoryItems('${safeCatId}', this.checked)" ${isAllSelected ? 'checked' : ''} style="cursor: pointer;">
                                    Select All
                                </label>
                            </div>
                        </div>

                        <!-- Expandable Product Items Container -->
                        <div id="${safeCatId}" class="festival-picker-cat-body" style="display: none; flex-direction: column;">
                            ${items.map(p => {
                                const itemImage = p.image || 'assets/placeholder.png';
                                const itemTitle = (p.title || 'Untitled piece').replace(/</g, '&lt;');
                                const isChecked = checkedSet.has(p.id);

                                return `
                                    <label class="festival-picker-item-row" data-title="${itemTitle.toLowerCase()}" style="display: flex; align-items: center; gap: 10px; padding: 6px 12px; font-size: 0.78rem; cursor: pointer; border-bottom: 1px dashed #f4f4f7; transition: background 0.15s ease;"
                                           onmouseover="this.style.background='#fdfdfd'" onmouseout="this.style.background='transparent'">
                                        <input type="checkbox" class="festival-product-checkbox ${safeCatId}-checkbox" value="${p.id}" ${isChecked ? 'checked' : ''} style="cursor: pointer; flex-shrink: 0;">
                                        <img src="${itemImage}" alt="${itemTitle}" loading="lazy" decoding="async" onerror="this.src='assets/placeholder.png'" style="width: 32px; height: 32px; border-radius: 4px; object-fit: cover; border: 1px solid #e8e8ef; flex-shrink: 0;">
                                        <div style="display: flex; flex-direction: column; min-width: 0;">
                                            <span style="font-weight: 600; color: var(--purple-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${itemTitle}</span>
                                            <span style="font-size: 0.65rem; color: #8a8da0;">ID: #${p.id} · ₹${p.price || 0}</span>
                                        </div>
                                    </label>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

// Accordion Expand/Collapse Toggle
function toggleFestivalPickerCategoryAccordion(catId) {
    const bodyEl = document.getElementById(catId);
    const chevronEl = document.getElementById(`${catId}-chevron`);
    if (!bodyEl) return;

    const isHidden = bodyEl.style.display === 'none';
    bodyEl.style.display = isHidden ? 'flex' : 'none';
    if (chevronEl) chevronEl.style.transform = isHidden ? 'rotate(90deg)' : 'rotate(0deg)';
}

// Category-Level "Select All" Toggle
function toggleSelectAllCategoryItems(catId, isChecked) {
    document.querySelectorAll(`.${catId}-checkbox`).forEach(cb => {
        cb.checked = isChecked;
    });
}

// Live Search Filter Across All Categories
function filterFestivalPickerItems(query) {
    const cleanQuery = query.toLowerCase().trim();
    document.querySelectorAll('.festival-picker-cat-group').forEach(group => {
        let visibleCountInGroup = 0;
        const rows = group.querySelectorAll('.festival-picker-item-row');
        const bodyEl = group.querySelector('.festival-picker-cat-body');
        const chevronEl = group.querySelector('i.fa-chevron-right');

        rows.forEach(row => {
            const title = row.getAttribute('data-title') || '';
            const match = title.includes(cleanQuery);
            row.style.display = match ? 'flex' : 'none';
            if (match) visibleCountInGroup++;
        });

        // Automatically auto-expand matching categories when typing in search
        if (cleanQuery !== '') {
            group.style.display = visibleCountInGroup > 0 ? 'block' : 'none';
            if (bodyEl) bodyEl.style.display = visibleCountInGroup > 0 ? 'flex' : 'none';
            if (chevronEl) chevronEl.style.transform = visibleCountInGroup > 0 ? 'rotate(90deg)' : 'rotate(0deg)';
        } else {
            group.style.display = 'block';
            if (bodyEl) bodyEl.style.display = 'none';
            if (chevronEl) chevronEl.style.transform = 'rotate(0deg)';
        }
    });
}
function startEditingFestival(festivalId) {
    const fest = festivalRegistryCache.find(f => f.id === festivalId);
    if (!fest) return;

    currentlyEditingFestivalId = festivalId;

    document.getElementById('newFestivalNameInput').value = fest.name || '';
    document.getElementById('newFestivalTaglineInput').value = fest.tagline || '';
    document.getElementById('newFestivalStartDateInput').value = fest.start_date || '';
    document.getElementById('newFestivalEndDateInput').value = fest.end_date || '';
    document.getElementById('newFestivalPrimaryColorInput').value = fest.theme_primary_color || '#7a1f2b';
    document.getElementById('newFestivalSecondaryColorInput').value = fest.theme_secondary_color || '#cca43b';
    document.getElementById('newFestivalCouponInput').value = fest.coupon_code || '';

    renderFestivalProductPickerList(fest.featured_product_ids || []);

    const formHeading = document.getElementById('festivalFormHeading');
    const submitBtn = document.getElementById('festivalFormSubmitBtn');
    const cancelBtn = document.getElementById('festivalFormCancelEditBtn');
    if (formHeading) formHeading.innerText = `Editing "${fest.name}"`;
    if (submitBtn) submitBtn.innerText = 'Update Festival';
    if (cancelBtn) cancelBtn.style.display = 'inline-block';

    const formPanel = document.getElementById('adminFestivalCreatorForm');
    if (formPanel) formPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function cancelEditingFestival() {
    currentlyEditingFestivalId = null;
    document.getElementById('adminFestivalCreatorForm').reset();
    renderFestivalProductPickerList();

    const formHeading = document.getElementById('festivalFormHeading');
    const submitBtn = document.getElementById('festivalFormSubmitBtn');
    const cancelBtn = document.getElementById('festivalFormCancelEditBtn');
    if (formHeading) formHeading.innerText = 'Schedule New Festival';
    if (submitBtn) submitBtn.innerText = 'Schedule Festival';
    if (cancelBtn) cancelBtn.style.display = 'none';
}

async function handleAdminFestivalFormSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('festivalFormSubmitBtn');
    if (!submitBtn) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Saving...`;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    const selectedProductIds = Array.from(document.querySelectorAll('.festival-product-checkbox:checked'))
        .map(cb => parseInt(cb.value));

    const newFestivalPayload = {
        name: document.getElementById('newFestivalNameInput').value.trim(),
        tagline: document.getElementById('newFestivalTaglineInput').value.trim(),
        start_date: document.getElementById('newFestivalStartDateInput').value,
        end_date: document.getElementById('newFestivalEndDateInput').value,
        theme_primary_color: document.getElementById('newFestivalPrimaryColorInput').value,
        theme_secondary_color: document.getElementById('newFestivalSecondaryColorInput').value,
        coupon_code: document.getElementById('newFestivalCouponInput').value.trim().toUpperCase() || null,
        featured_product_ids: selectedProductIds
    };

    if (!newFestivalPayload.name || !newFestivalPayload.start_date || !newFestivalPayload.end_date) {
        alert("Please provide a name, start date, and end date.");
        submitBtn.disabled = false; submitBtn.innerText = originalText;
        return;
    }
    if (newFestivalPayload.end_date < newFestivalPayload.start_date) {
        alert("End date can't be before the start date.");
        submitBtn.disabled = false; submitBtn.innerText = originalText;
        return;
    }
    if (selectedProductIds.length === 0) {
        alert("Please select at least one product to feature.");
        submitBtn.disabled = false; submitBtn.innerText = originalText;
        return;
    }

    try {
        const isEditing = currentlyEditingFestivalId !== null;
        const requestUrl = isEditing
            ? `${sbUrl}/rest/v1/Festivals?id=eq.${currentlyEditingFestivalId}`
            : `${sbUrl}/rest/v1/Festivals`;

        const response = await fetch(requestUrl, {
            method: isEditing ? 'PATCH' : 'POST',
            headers: {
                'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json', 'Prefer': 'return=minimal'
            },
            body: JSON.stringify(newFestivalPayload)
        });

        if (!response.ok) throw new Error("Supabase rejected the festival entry — check the Festivals table exists.");

        alert(isEditing
            ? `✨ "${newFestivalPayload.name}" updated!`
            : `✨ "${newFestivalPayload.name}" festival saved! It will automatically appear on the site between ${newFestivalPayload.start_date} and ${newFestivalPayload.end_date}.`);

        cancelEditingFestival(); // resets the form back to create-mode either way

        await loadFestivalRegistry();
        renderAdminFestivalConsoleGrid();
        renderFestivalProductPickerList();

    } catch (err) {
        console.error(err);
        alert("Could not save festival. Make sure the Festivals table has been created in Supabase (see setup notes).");
    } finally {
        submitBtn.disabled = false; submitBtn.innerText = originalText;
    }
}

async function executeAdminFestivalPurgePipeline(event, festivalId, festivalName) {
    if (event) event.stopPropagation();
    const verify = confirm(`Delete the "${festivalName}" festival? This can't be undone.`);
    if (!verify) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/Festivals?id=eq.${festivalId}`, {
            method: 'DELETE',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error("Deletion failed.");

        if (currentlyEditingFestivalId === festivalId) cancelEditingFestival();

        await loadFestivalRegistry();
        renderAdminFestivalConsoleGrid();

    } catch (err) {
        console.error(err);
        alert("Unable to delete this festival entry.");
    }
}

function openAdminFestivalConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminFestivalConsoleOverlay');
    if (overlay) overlay.style.display = 'flex';
    cancelEditingFestival();
    renderAdminFestivalConsoleGrid();
}

function closeAdminFestivalConsoleOverlay() {
    const overlay = document.getElementById('adminFestivalConsoleOverlay');
    if (overlay) overlay.style.display = 'none';
    cancelEditingFestival();
}

// =========================================================================
// SITE FEATURE TOGGLES MODULE (admin side)
// Requires a `SiteSettings` key/value table in Supabase — see SQL notes
// provided alongside this file. Reads use the anon key; writes use the
// logged-in admin's session token, matching the Coupons/Festivals pattern.
//
// To add a new toggle later: just add one entry to SITE_FEATURE_TOGGLE_DEFS
// below — no other code changes needed on the admin side.
// =========================================================================

const SITE_FEATURE_TOGGLE_DEFS = [
    {
        key: 'maintenance_mode_enabled',
        label: 'Store Maintenance Mode',
        description: 'Puts the site in maintenance mode: displays an alert ribbon and locks checkout buttons.'
    },
    {
        key: 'complete_the_look_enabled',
        label: 'Complete the Look Suggestions',
        description: 'Shows complementary product suggestions (with a discount) in the cart drawer, before checkout.'
    },
    {
        key: 'spin_wheel_enabled',
        label: 'Spin-the-Wheel Welcome Popup',
        description: 'The first-time-visitor discount game that appears a few seconds after landing on the site.'
    },
    {
        key: 'social_proof_toast_enabled',
        label: 'Social-Proof Activity Toast',
        description: 'The small "so-and-so just purchased..." card that appears periodically bottom-left of the site.'
    }
];

async function loadSiteSettingsRegistry() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/SiteSettings?select=*`, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        const rows = await response.json();
        siteSettingsRegistryCache = {};
        (rows || []).forEach(row => { siteSettingsRegistryCache[row.key] = row.value; });
    } catch (err) {
        console.error("❌ Failed to load site settings (has the SiteSettings table been created yet?):", err);
        siteSettingsRegistryCache = {};
    }
}

function renderSiteFeatureToggles() {
    const container = document.getElementById('adminSiteFeatureTogglesContainer');
    if (!container) return;

    container.innerHTML = SITE_FEATURE_TOGGLE_DEFS.map(def => {
        let isEnabled;
        if (def.key === 'maintenance_mode_enabled') {
            isEnabled = siteSettingsRegistryCache[def.key] === 'true';
        } else {
            isEnabled = siteSettingsRegistryCache[def.key] !== 'false';
        }

        return `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:16px; padding:14px 0; border-bottom:1px solid #f1f1f5;">
                <div>
                    <p style="margin:0; font-size:0.88rem; font-weight:700; color:var(--purple-primary);">${def.label}</p>
                    <p style="margin:2px 0 0 0; font-size:0.74rem; color:#8a8da0;">${def.description}</p>
                </div>
                <label class="admin-toggle-switch">
                    <input type="checkbox" ${isEnabled ? 'checked' : ''} onchange="handleSiteFeatureToggleChange('${def.key}', this.checked, this)">
                    <span class="admin-toggle-slider"></span>
                </label>
            </div>`;
    }).join('');
}

async function handleSiteFeatureToggleChange(settingKey, isEnabled, checkboxEl) {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const newValue = isEnabled ? 'true' : 'false';

    try {
        const response = await fetch(`${sbUrl}/rest/v1/SiteSettings`, {
            method: 'POST',
            headers: {
                'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({ key: settingKey, value: newValue })
        });
        if (!response.ok) throw new Error("Supabase rejected the settings update — check the SiteSettings table exists.");

        siteSettingsRegistryCache[settingKey] = newValue;

    } catch (err) {
        console.error(err);
        alert("Could not save this setting. Make sure the SiteSettings table has been created in Supabase (see setup notes).");
        // Revert the visual toggle since the save failed
        if (checkboxEl) checkboxEl.checked = !isEnabled;
    }
}

function openAdminSiteFeaturesOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminSiteFeaturesOverlay');
    if (overlay) overlay.style.display = 'flex';
    renderSiteFeatureToggles();
}

function closeAdminSiteFeaturesOverlay() {
    const overlay = document.getElementById('adminSiteFeaturesOverlay');
    if (overlay) overlay.style.display = 'none';
}

// =========================================================================
// SPIN WHEEL PRIZES MODULE (admin side)
// Requires a `SpinWheelPrizes` table in Supabase — see SQL notes provided
// alongside this file. Reads use the anon key; writes use the logged-in
// admin's session token, matching the Coupons/Festivals pattern. Each
// prize's coupon_code MUST exist as a real coupon in the Coupons table.
// =========================================================================

let spinWheelPrizeRegistryCache = [];

async function loadSpinWheelPrizeRegistry() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/SpinWheelPrizes?select=*&order=id.asc`, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        spinWheelPrizeRegistryCache = await response.json();
    } catch (err) {
        console.error("❌ Failed to load spin wheel prizes (has the SpinWheelPrizes table been created yet?):", err);
        spinWheelPrizeRegistryCache = [];
    }
}

function renderAdminSpinWheelConsoleGrid() {
    const container = document.getElementById('adminSpinWheelTableContainer');
    if (!container) return;

    if (spinWheelPrizeRegistryCache.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.8rem; color:#aaa; margin:20px 0;">No prizes configured yet — the wheel will use built-in defaults until you add some.</p>`;
        return;
    }

    const totalWeight = spinWheelPrizeRegistryCache.reduce((sum, p) => sum + (parseFloat(p.weight) || 0), 0);

    container.innerHTML = `
        <table style="width:100%; min-width: 420px; border-collapse:collapse; font-size:0.82rem; text-align:left;">
            <thead>
                <tr style="background:#f4f4f7; color:var(--text-muted); font-weight:700; border-bottom:1px solid #e8e8ef;">
                    <th style="padding:10px;">Prize Label</th>
                    <th style="padding:10px;">Coupon Code</th>
                    <th style="padding:10px;">Odds</th>
                    <th style="padding:10px; text-align:center;">Action</th>
                </tr>
            </thead>
            <tbody>
                ${spinWheelPrizeRegistryCache.map(prize => {
                    const oddsPercent = totalWeight > 0 ? ((parseFloat(prize.weight) / totalWeight) * 100).toFixed(1) : '0';
                    return `
                    <tr style="border-bottom:1px solid #f1f1f5;">
                        <td style="padding:10px; font-weight:700; color:var(--purple-primary);">${prize.label}</td>
                        <td style="padding:10px; font-family:monospace; font-size:0.78rem;">${prize.coupon_code}</td>
                        <td style="padding:10px;">${oddsPercent}%</td>
                        <td style="padding:10px; text-align:center;">
                            <button onclick="executeAdminSpinWheelPurgePipeline(event, ${prize.id}, '${String(prize.label).replace(/'/g, "\\'")}')" style="background:transparent; border:none; color:#ff4444; cursor:pointer; font-size:0.9rem; display:inline-flex; align-items:center; justify-content:center; min-width:28px; min-height:28px;" title="Delete Prize">
                                <i class="far fa-trash-alt"></i>
                            </button>
                        </td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>
        <p style="font-size:0.68rem; color:#aaa; margin-top:10px;">Odds are calculated automatically from each prize's weight relative to the others.</p>
    `;
}

async function handleAdminSpinWheelFormSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('spinWheelFormSubmitBtn');
    if (!submitBtn) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerText = 'Saving...';

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    const newPrizePayload = {
        label: document.getElementById('newPrizeLabelInput').value.trim(),
        coupon_code: document.getElementById('newPrizeCouponInput').value.trim().toUpperCase(),
        weight: parseFloat(document.getElementById('newPrizeWeightInput').value) || 1
    };

    if (!newPrizePayload.label || !newPrizePayload.coupon_code) {
        alert("Please provide both a prize label and a coupon code.");
        submitBtn.disabled = false; submitBtn.innerText = originalText;
        return;
    }

    // Warn (don't block) if the coupon code doesn't exist yet in the Coupons registry
    const couponExists = couponRegistryCache.some(c => c.code.toUpperCase() === newPrizePayload.coupon_code);
    if (!couponExists) {
        const proceed = confirm(`"${newPrizePayload.coupon_code}" doesn't exist yet in your Promo Codes. If you save this prize without creating that coupon too, it'll look real to customers but fail at checkout. Save anyway?`);
        if (!proceed) {
            submitBtn.disabled = false; submitBtn.innerText = originalText;
            return;
        }
    }

    try {
        const response = await fetch(`${sbUrl}/rest/v1/SpinWheelPrizes`, {
            method: 'POST',
            headers: {
                'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json', 'Prefer': 'return=minimal'
            },
            body: JSON.stringify(newPrizePayload)
        });
        if (!response.ok) throw new Error("Supabase rejected the prize entry — check the SpinWheelPrizes table exists.");

        document.getElementById('adminSpinWheelCreatorForm').reset();
        await loadSpinWheelPrizeRegistry();
        renderAdminSpinWheelConsoleGrid();

    } catch (err) {
        console.error(err);
        alert("Could not save this prize. Make sure the SpinWheelPrizes table has been created in Supabase (see setup notes).");
    } finally {
        submitBtn.disabled = false; submitBtn.innerText = originalText;
    }
}

async function executeAdminSpinWheelPurgePipeline(event, prizeId, prizeLabel) {
    if (event) event.stopPropagation();
    const verify = confirm(`Delete the "${prizeLabel}" prize from the wheel?`);
    if (!verify) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/SpinWheelPrizes?id=eq.${prizeId}`, {
            method: 'DELETE',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error("Deletion failed.");
        await loadSpinWheelPrizeRegistry();
        renderAdminSpinWheelConsoleGrid();
    } catch (err) {
        console.error(err);
        alert("Unable to delete this prize.");
    }
}

function openAdminSpinWheelConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminSpinWheelConsoleOverlay');
    if (overlay) overlay.style.display = 'flex';
    renderAdminSpinWheelConsoleGrid();
}

function closeAdminSpinWheelConsoleOverlay() {
    const overlay = document.getElementById('adminSpinWheelConsoleOverlay');
    if (overlay) overlay.style.display = 'none';
}

// =========================================================================
// MASTER STORE CONFIGURATION MODULE (Payment Gateway, WhatsApp/Phone,
// Branding & Shipping Rules) — stored in Supabase SiteSettings table so
// admins can update any setting live without redeploying code.
// =========================================================================

function ensureFullStoreConfigFieldsInjected() {
    const form = document.getElementById('storeShippingSettingsForm') || document.querySelector('#storeSettingsOverlay form');
    if (!form || document.getElementById('storeConfigExtendedFieldsGroup')) return;

    const cfg = (typeof ANGEL_STORE_CONFIG !== 'undefined') ? ANGEL_STORE_CONFIG : {};
    const wrapper = document.createElement('div');
    wrapper.id = 'storeConfigExtendedFieldsGroup';
    wrapper.style.cssText = 'display: flex; flex-direction: column; gap: 14px; margin-top: 14px; padding-top: 16px; border-top: 1px dashed #e8e8ef;';
    wrapper.innerHTML = `
        <div style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #cca43b;">
            <i class="fas fa-credit-card"></i> Payment Gateway (Razorpay)
        </div>
        <div>
            <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Razorpay Key ID (Test or Live)</label>
            <input type="text" id="storeRazorpayKeyIdInput" placeholder="${cfg?.PAYMENT_GATEWAY?.RAZORPAY_KEY_ID || 'rzp_live_...'}" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-family:monospace; font-size:0.85rem; box-sizing:border-box;">
            <small style="display:block; margin-top:4px; font-size:0.68rem; color:#8a8da0;">Public Key ID only (never enter your Razorpay Secret Key here).</small>
        </div>
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap: 10px;">
            <div>
                <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Merchant Name</label>
                <input type="text" id="storeMerchantNameInput" placeholder="${cfg?.PAYMENT_GATEWAY?.MERCHANT_NAME || 'Angel Jewellery'}" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
            </div>
            <div>
                <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Currency & Theme Color</label>
                <div style="display:flex; gap:6px;">
                    <input type="text" id="storeCurrencyCodeInput" maxlength="5" placeholder="${cfg?.PAYMENT_GATEWAY?.CURRENCY_CODE || 'INR'}" style="width:65px; height:40px; padding:0 8px; border:1px solid #e8e8ef; border-radius:4px; font-family:monospace; font-size:0.82rem; text-transform:uppercase; box-sizing:border-box;">
                    <input type="text" id="storeThemeHexColorInput" placeholder="${cfg?.PAYMENT_GATEWAY?.THEME_HEX_COLOR || '#202c55'}" style="flex:1; height:40px; padding:0 10px; border:1px solid #e8e8ef; border-radius:4px; font-family:monospace; font-size:0.82rem; box-sizing:border-box;">
                </div>
            </div>
        </div>

        <div style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #cca43b; margin-top: 6px;">
            <i class="fab fa-whatsapp"></i> Concierge & Support Contact
        </div>
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap: 10px;">
            <div>
                <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">WhatsApp Number (with 91)</label>
                <input type="text" id="storeWhatsappPhoneRawInput" placeholder="${cfg?.CONCIERGE_CHANNELS?.WHATSAPP_PHONE_RAW || '919160133199'}" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-family:monospace; font-size:0.85rem; box-sizing:border-box;">
            </div>
            <div>
                <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Display Phone Text</label>
                <input type="text" id="storePhoneDisplayInput" placeholder="+91 9160 133 199" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
            </div>
        </div>
        <div>
            <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Instagram Profile URL</label>
            <input type="url" id="storeInstagramUrlInput" placeholder="https://www.instagram.com/angeljewelleryofficial" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
        </div>

        <div style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #cca43b; margin-top: 6px;">
            <i class="fas fa-truck-fast"></i> PIN-Code Shipping Tiers &amp; Bundle Offer
        </div>
        <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
            <div>
                <label style="display:block; font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:4px;">Local (&le;200km ₹)</label>
                <input type="number" id="storeShipTierLocalInput" min="0" placeholder="50" style="width:100%; height:38px; padding:0 10px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
            </div>
            <div>
                <label style="display:block; font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:4px;">Regional (201-500 ₹)</label>
                <input type="number" id="storeShipTierRegionalInput" min="0" placeholder="100" style="width:100%; height:38px; padding:0 10px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
            </div>
            <div>
                <label style="display:block; font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:4px;">National (&gt;500km ₹)</label>
                <input type="number" id="storeShipTierNationalInput" min="0" placeholder="150" style="width:100%; height:38px; padding:0 10px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
            </div>
        </div>
        <div>
            <label style="display:block; font-size:0.72rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); margin-bottom:5px;">Complete the Look Bundle Discount (%)</label>
            <input type="number" id="storeCompleteTheLookPctInput" min="0" max="90" placeholder="10" style="width:100%; height:40px; padding:0 12px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.85rem; box-sizing:border-box;">
        </div>
    `;

    const submitBtn = document.getElementById('shippingSettingsSubmitBtn') || form.querySelector('button[type="submit"]');
    if (submitBtn) {
        form.insertBefore(wrapper, submitBtn);
        submitBtn.innerText = 'Save All Store Settings';
    } else {
        form.appendChild(wrapper);
    }
}

function renderStoreShippingSettingsForm() {
    ensureFullStoreConfigFieldsInjected();
    const cfg = (typeof ANGEL_STORE_CONFIG !== 'undefined') ? ANGEL_STORE_CONFIG : {};

    const thresholdInput = document.getElementById('storeShippingThresholdInput');
    const feeInput = document.getElementById('storeShippingFeeInput');
    if (thresholdInput) thresholdInput.value = siteSettingsRegistryCache.free_shipping_threshold ?? (cfg?.LOGISTICS?.FREE_SHIPPING_THRESHOLD || '');
    if (feeInput) feeInput.value = siteSettingsRegistryCache.shipping_fee ?? (cfg?.LOGISTICS?.FLAT_SHIPPING_FEE || '');

    const rzpInput = document.getElementById('storeRazorpayKeyIdInput');
    const merchantInput = document.getElementById('storeMerchantNameInput');
    const currencyInput = document.getElementById('storeCurrencyCodeInput');
    const themeInput = document.getElementById('storeThemeHexColorInput');
    const waPhoneInput = document.getElementById('storeWhatsappPhoneRawInput');
    const phoneDisplayInput = document.getElementById('storePhoneDisplayInput');

    if (rzpInput) rzpInput.value = siteSettingsRegistryCache.razorpay_key_id || cfg?.PAYMENT_GATEWAY?.RAZORPAY_KEY_ID || '';
    if (merchantInput) merchantInput.value = siteSettingsRegistryCache.merchant_name || cfg?.PAYMENT_GATEWAY?.MERCHANT_NAME || 'Angel Jewellery';
    if (currencyInput) currencyInput.value = siteSettingsRegistryCache.currency_code || cfg?.PAYMENT_GATEWAY?.CURRENCY_CODE || 'INR';
    if (themeInput) themeInput.value = siteSettingsRegistryCache.theme_hex_color || cfg?.PAYMENT_GATEWAY?.THEME_HEX_COLOR || '#202c55';
    if (waPhoneInput) waPhoneInput.value = siteSettingsRegistryCache.whatsapp_phone_raw || cfg?.CONCIERGE_CHANNELS?.WHATSAPP_PHONE_RAW || '919160133199';
    if (phoneDisplayInput) phoneDisplayInput.value = siteSettingsRegistryCache.store_phone_display || '+91 9160 133 199';

    const instaInput = document.getElementById('storeInstagramUrlInput');
    const localTierInput = document.getElementById('storeShipTierLocalInput');
    const regionalTierInput = document.getElementById('storeShipTierRegionalInput');
    const nationalTierInput = document.getElementById('storeShipTierNationalInput');
    const ctlPctInput = document.getElementById('storeCompleteTheLookPctInput');

    if (instaInput) instaInput.value = siteSettingsRegistryCache.instagram_url || 'https://www.instagram.com/angeljewelleryofficial?igsh=djNuZzlwMGY5NzBl';
    if (localTierInput) localTierInput.value = siteSettingsRegistryCache.shipping_tier_local_fee ?? '50';
    if (regionalTierInput) regionalTierInput.value = siteSettingsRegistryCache.shipping_tier_regional_fee ?? '100';
    if (nationalTierInput) nationalTierInput.value = siteSettingsRegistryCache.shipping_tier_national_fee ?? '150';
    if (ctlPctInput) ctlPctInput.value = siteSettingsRegistryCache.complete_the_look_discount_percent ?? '10';
}

async function handleStoreShippingSettingsSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('shippingSettingsSubmitBtn');
    if (!submitBtn) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerText = 'Saving...';

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    const thresholdVal = document.getElementById('storeShippingThresholdInput')?.value.trim() || '';
    const feeVal = document.getElementById('storeShippingFeeInput')?.value.trim() || '';
    const rzpKeyVal = document.getElementById('storeRazorpayKeyIdInput')?.value.trim() || '';
    const merchantVal = document.getElementById('storeMerchantNameInput')?.value.trim() || '';
    const currencyVal = (document.getElementById('storeCurrencyCodeInput')?.value.trim() || 'INR').toUpperCase();
    const themeVal = document.getElementById('storeThemeHexColorInput')?.value.trim() || '#202c55';
    const waPhoneVal = (document.getElementById('storeWhatsappPhoneRawInput')?.value.trim() || '').replace(/[^0-9]/g, '');
    const phoneDisplayVal = document.getElementById('storePhoneDisplayInput')?.value.trim() || '';
    const waLinkUriVal = waPhoneVal ? `https://wa.me/${waPhoneVal}` : '';
    const instaUrlVal = document.getElementById('storeInstagramUrlInput')?.value.trim() || '';
    const localTierVal = document.getElementById('storeShipTierLocalInput')?.value.trim() || '50';
    const regionalTierVal = document.getElementById('storeShipTierRegionalInput')?.value.trim() || '100';
    const nationalTierVal = document.getElementById('storeShipTierNationalInput')?.value.trim() || '150';
    const ctlPctVal = document.getElementById('storeCompleteTheLookPctInput')?.value.trim() || '10';

    try {
        const updates = [
            { key: 'free_shipping_threshold', value: thresholdVal },
            { key: 'shipping_fee', value: feeVal },
            { key: 'razorpay_key_id', value: rzpKeyVal },
            { key: 'merchant_name', value: merchantVal },
            { key: 'currency_code', value: currencyVal },
            { key: 'theme_hex_color', value: themeVal },
            { key: 'whatsapp_phone_raw', value: waPhoneVal },
            { key: 'whatsapp_link_uri', value: waLinkUriVal },
            { key: 'store_phone_display', value: phoneDisplayVal },
            { key: 'instagram_url', value: instaUrlVal },
            { key: 'shipping_tier_local_fee', value: localTierVal },
            { key: 'shipping_tier_regional_fee', value: regionalTierVal },
            { key: 'shipping_tier_national_fee', value: nationalTierVal },
            { key: 'complete_the_look_discount_percent', value: ctlPctVal }
        ];

        const response = await fetch(`${sbUrl}/rest/v1/SiteSettings`, {
            method: 'POST',
            headers: {
                'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(updates)
        });
        if (!response.ok) throw new Error("Supabase rejected the settings update.");

        updates.forEach(u => { siteSettingsRegistryCache[u.key] = u.value; });
        alert("✨ All store settings saved! Changes are live on the storefront immediately.");

    } catch (err) {
        console.error(err);
        alert("Could not save store settings. Make sure the SiteSettings table exists in Supabase.");
    } finally {
        submitBtn.disabled = false; submitBtn.innerText = originalText;
    }
}

function openStoreSettingsOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('storeSettingsOverlay');
    if (overlay) overlay.style.display = 'flex';
    renderStoreShippingSettingsForm();
}

function closeStoreSettingsOverlay() {
    const overlay = document.getElementById('storeSettingsOverlay');
    if (overlay) overlay.style.display = 'none';
}

async function synchronizeLiveStorefrontInventory() {
    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_ANON_KEY;
    if (!sbUrl || !sbKey) return;

    try {
        const queryUrl = `${sbUrl}/rest/v1/products?select=id,status,original_price,product_variants(id,sku,color_name,color_hex,original_price,price,stock,image_url,status)`;
        const response = await fetch(queryUrl, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' }
        });

        if (!response.ok) throw new Error(`Supabase returned status code: ${response.status}`);
        const productsWithVariants = await response.json();
        
        productsWithVariants.forEach(product => {
            const cleanProductId = parseInt(product.id);
            if (!isNaN(cleanProductId)) {
                const variants = product.product_variants || [];
                const defaultVariant = variants.length > 0 ? variants[0] : null;
                const liveStockLevel = defaultVariant ? (parseInt(defaultVariant.stock) || 0) : 0;

                MASTER_LIVE_INVENTORY_CACHE[cleanProductId] = {
                    status: String(product.status || '').trim().toLowerCase(),
                    stock: liveStockLevel,
                    variants: variants
                };
                
                const localMatch = productDatabase.find(p => p.id === cleanProductId);
                if (localMatch) {
                    localMatch.product_variants = variants;
                }
            }
        });
        
        if (!productDatabase || productDatabase.length === 0) {
            await loadProductDatabaseEngine();
        }
    } catch (error) {
        console.error("❌ Inventory download sync failed:", error);
    }
}

let adminOrdersCache = [];       
let currentAdminActiveTab = "pending";
let adminConsoleSearchQueryString = "";

function setProductVariantMode(hasVariants) {
    const yesBtn = document.getElementById('variantModeToggleYes');
    const noBtn = document.getElementById('variantModeToggleNo');
    const variantWrapper = document.getElementById('variantSectionWrapper');
    const priceStockWrapper = document.getElementById('singleItemPriceStockWrapper');
    const mainGalleryWrapper = document.getElementById('mainMediaGalleryWrapper'); // Main gallery wrapper
    const priceInput = document.getElementById('formProductPrice');
    const stockInput = document.getElementById('formProductStock');
    
    if (!yesBtn || !noBtn || !variantWrapper || !priceStockWrapper) return;

    if (hasVariants) {
        yesBtn.classList.add('active');
        noBtn.classList.remove('active');
        variantWrapper.style.display = 'block';
        priceStockWrapper.style.display = 'none';
        
        // HIDE main image gallery when variants are active
        if (mainGalleryWrapper) mainGalleryWrapper.style.display = 'none';
        
        if (priceInput) priceInput.required = false;
        if (stockInput) stockInput.required = false;
    } else {
        noBtn.classList.add('active');
        yesBtn.classList.remove('active');
        variantWrapper.style.display = 'none';
        priceStockWrapper.style.display = 'grid';
        
        // SHOW main image gallery for single items
        if (mainGalleryWrapper) mainGalleryWrapper.style.display = 'block';
        
        if (priceInput) priceInput.required = true;
        if (stockInput) stockInput.required = true;
    }
}

function openAdminFormModalForCreation(event) {
    ensureMangalasutraOptionInCategorySelect();
    ensureWaistBeltOptionInCategorySelect();
    if (event) event.preventDefault(); 
    
    const formNode = document.getElementById('masterJewelryAdminForm');
    if (formNode) formNode.reset();

    const actionId = document.getElementById('formActionProductId');
    if (actionId) actionId.value = "";

    const productIdInput = document.getElementById('formProductId');
    if (productIdInput) productIdInput.disabled = false;
    
    ['formMediaUrl1', 'formMediaUrl2', 'formMediaUrl3'].forEach(slotId => {
        const hiddenEl = document.getElementById(slotId);
        if (hiddenEl) {
            hiddenEl.value = "";
            hiddenEl.dataset.mediaType = "";
        }
    });
    
    const variantRowsContainer = document.getElementById('adminFormDynamicVariantsContainer');
    if (variantRowsContainer) variantRowsContainer.innerHTML = ""; 

    setProductVariantMode(false);

    const titleEl = document.getElementById('adminFormModalTitle');
    if (titleEl) titleEl.innerHTML = `<i class="fas fa-plus-circle" style="color:#ff1493;"></i> Add New Item`;

    const btnEl = document.getElementById('formSubmitActionBtn');
    if (btnEl) btnEl.innerText = "Add New Item";

    const modal = document.getElementById('adminPieceVaultModal');
    if (modal) {
        modal.style.setProperty('display', 'flex', 'important');
        document.body.style.overflow = 'hidden';
    }
}

function closeAdminFormVaultModal() {
    const modal = document.getElementById('adminPieceVaultModal');
    if (modal) {
        modal.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function openAdminFormModalForEditing(event, id) {
    ensureMangalasutraOptionInCategorySelect();
    ensureWaistBeltOptionInCategorySelect();
    if (event) event.stopPropagation();
    
    const product = productDatabase.find(p => p.id === parseInt(id));
    if (!product) return;

    const formNode = document.getElementById('masterJewelryAdminForm');
    if (formNode) formNode.reset();

    document.getElementById('formActionProductId').value = product.id;
    document.getElementById('formProductId').value = product.id;
    document.getElementById('formProductId').disabled = true;
    document.getElementById('formProductTitle').value = product.title || '';
    document.getElementById('formProductCategory').value = product.category || 'Necklaces';
    document.getElementById('formProductPrice').value = product.price || 0;
    const origPriceEl = document.getElementById('formProductOriginalPrice');
    if (origPriceEl) origPriceEl.value = product.original_price || '';
    
    const liveCacheData = MASTER_LIVE_INVENTORY_CACHE[product.id];
    const trueCurrentStock = liveCacheData ? liveCacheData.stock : (parseInt(product.stock) || 0);
    document.getElementById('formProductStock').value = trueCurrentStock;
    document.getElementById('formProductBadge').value = product.badge === "Sold Out" ? "" : (product.badge || '');
    document.getElementById('formProductStyle').value = product.style ? String(product.style).trim().toLowerCase() : "";
    document.getElementById('formProductDesc').value = product.description || '';

    // Preserve existing parent/default media URLs across all 3 slots
    const existingVariants = product.product_variants || [];
    const defaultVariant = existingVariants.length > 0 ? existingVariants[0] : null;
    let existingGallery = (Array.isArray(product.gallery_media) && product.gallery_media.length > 0)
        ? product.gallery_media
        : (defaultVariant && Array.isArray(defaultVariant.gallery_media) ? defaultVariant.gallery_media : []);

    if (existingGallery.length === 0 && product.image && product.image !== 'assets/placeholder.png') {
        existingGallery = [{ type: 'image', url: product.image }];
    }

    [0, 1, 2].forEach(idx => {
        const hiddenUrlEl = document.getElementById(`formMediaUrl${idx + 1}`);
        const item = existingGallery[idx];
        if (hiddenUrlEl) {
            hiddenUrlEl.value = item ? (item.url || '') : '';
            hiddenUrlEl.dataset.mediaType = item ? (item.type || 'image') : 'image';
        }
    });

    if (existingGallery[2] && existingGallery[2].type === 'video') {
        const vidRadio = document.querySelector('input[name="slot3Type"][value="video"]');
        if (vidRadio) vidRadio.checked = true;
    } else {
        const imgRadio = document.querySelector('input[name="slot3Type"][value="image"]');
        if (imgRadio) imgRadio.checked = true;
    }

    document.getElementById('adminFormModalTitle').innerHTML = `<i class="fas fa-edit" style="color:#ffd700;"></i> Edit Product #${product.id}`;
    document.getElementById('formSubmitActionBtn').innerText = "Update";
    
    const modal = document.getElementById('adminPieceVaultModal');
    if (modal) {
        modal.style.setProperty('display', 'flex', 'important');
        document.body.style.overflow = 'hidden';
    }

    let hasRealVariants = false;
    if (existingVariants.length > 1) {
        hasRealVariants = true;
    } else if (existingVariants.length === 1) {
        const onlyColorName = String(existingVariants[0].color_name || '').toLowerCase().trim();
        hasRealVariants = onlyColorName !== '' && onlyColorName !== 'standard' && onlyColorName !== 'default';
    }

    const variantRowsContainer = document.getElementById('adminFormDynamicVariantsContainer');
    if (variantRowsContainer) variantRowsContainer.innerHTML = "";

    if (hasRealVariants && variantRowsContainer) {
        existingVariants.forEach(variant => {
            appendNewVariantRowToAdminForm(variant);
        });
    }

    setProductVariantMode(hasRealVariants);
}

let inventorySelectedVariantIds = new Set();

function openInventoryDashboard(event) {
    if (event) event.preventDefault();
    const modal = document.getElementById('inventoryDashboardModal');
    if (modal) {
        modal.style.setProperty('display', 'flex', 'important');
        document.body.style.overflow = 'hidden';
    }
    populateInventoryCategoryFilterOptions();
    renderInventoryTable();
}

function closeInventoryDashboard() {
    const modal = document.getElementById('inventoryDashboardModal');
    if (modal) {
        modal.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function getFlattenedInventoryRows() {
    const rows = [];
    (productDatabase || []).forEach(product => {
        const variants = product.product_variants || [];
        variants.forEach(variant => {
            const liveCacheEntry = MASTER_LIVE_INVENTORY_CACHE[product.id];
            const liveVariantMatch = liveCacheEntry?.variants?.find(v => v.id === variant.id);
            const resolvedStock = liveVariantMatch ? parseInt(liveVariantMatch.stock) : parseInt(variant.stock);
            const liveOrig = liveVariantMatch && liveVariantMatch.original_price !== undefined ? liveVariantMatch.original_price : variant.original_price;
            const liveSell = liveVariantMatch && liveVariantMatch.price !== undefined ? liveVariantMatch.price : variant.price;
            rows.push({
                variantId: variant.id,
                productId: product.id,
                productTitle: product.title || 'Untitled',
                colorName: variant.color_name || 'Standard',
                sku: variant.sku || '',
                category: product.category || '',
                originalPrice: liveOrig || '',
                price: liveSell,
                stock: Number.isFinite(resolvedStock) ? resolvedStock : 0,
                image: variant.image_url || product.image
            });
        });
    });
    return rows;
}

function populateInventoryCategoryFilterOptions() {
    const select = document.getElementById('inventoryCategoryFilter');
    if (!select) return;
    const currentValue = select.value;
    const categories = [...new Set((productDatabase || []).map(p => p.category).filter(Boolean))].sort();
    select.innerHTML = `<option value="">All Categories</option>` + categories.map(c => `<option value="${c}">${c}</option>`).join('');
    select.value = currentValue;
}

function renderInventorySummaryCards(allRows) {
    const container = document.getElementById('inventorySummaryCards');
    if (!container) return;

    const totalSkus = allRows.length;
    const totalUnits = allRows.reduce((sum, r) => sum + r.stock, 0);
    const outOfStockCount = allRows.filter(r => r.stock <= 0).length;
    const lowStockCount = allRows.filter(r => r.stock > 0 && r.stock <= 2).length;

    container.innerHTML = `
        <div class="inventory-summary-card">
            <span class="inventory-summary-value">${totalSkus}</span>
            <span class="inventory-summary-label">Total SKUs</span>
        </div>
        <div class="inventory-summary-card">
            <span class="inventory-summary-value">${totalUnits}</span>
            <span class="inventory-summary-label">Units In Stock</span>
        </div>
        <div class="inventory-summary-card inventory-summary-card--warning">
            <span class="inventory-summary-value">${lowStockCount}</span>
            <span class="inventory-summary-label">Low Stock</span>
        </div>
        <div class="inventory-summary-card inventory-summary-card--danger">
            <span class="inventory-summary-value">${outOfStockCount}</span>
            <span class="inventory-summary-label">Out of Stock</span>
        </div>
    `;
}

function renderInventoryTable() {
    const tbody = document.getElementById('inventoryTableBody');
    if (!tbody) return;

    const allRows = getFlattenedInventoryRows();
    renderInventorySummaryCards(allRows);

    let rows = allRows;
    const searchTerm = (document.getElementById('inventorySearchInput')?.value || '').toLowerCase().trim();
    const categoryFilter = document.getElementById('inventoryCategoryFilter')?.value || '';
    const stockFilter = document.getElementById('inventoryStockFilter')?.value || '';

    if (searchTerm) {
        rows = rows.filter(r => r.productTitle.toLowerCase().includes(searchTerm) || (r.sku || '').toLowerCase().includes(searchTerm));
    }
    if (categoryFilter) rows = rows.filter(r => r.category === categoryFilter);
    if (stockFilter === 'out') rows = rows.filter(r => r.stock <= 0);
    else if (stockFilter === 'low') rows = rows.filter(r => r.stock > 0 && r.stock <= 2);
    else if (stockFilter === 'healthy') rows = rows.filter(r => r.stock > 2);

    rows = rows.slice().sort((a, b) => a.stock - b.stock);

    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:30px; color:#8a8da0;">No matching items.</td></tr>`;
        return;
    }

    tbody.innerHTML = rows.map(r => {
        const statusInfo = r.stock <= 0
            ? { label: 'Out of Stock', className: 'inventory-status-out' }
            : (r.stock <= 2 ? { label: 'Low Stock', className: 'inventory-status-low' } : { label: 'In Stock', className: 'inventory-status-healthy' });

        const safeLabel = `${r.productTitle} - ${r.colorName}`.replace(/'/g, "\\'");
        const safeProductTitle = (r.productTitle || 'Item').replace(/'/g, "\\'");

        return `
            <tr data-variant-id="${r.variantId}">
                <td class="inventory-td-checkbox"><input type="checkbox" class="inventory-row-checkbox" value="${r.variantId}" ${inventorySelectedVariantIds.has(r.variantId) ? 'checked' : ''} onchange="toggleInventoryRowSelection(${r.variantId}, this.checked)"></td>
                <td class="inventory-td-item">
                    <img src="${r.image || 'assets/placeholder.png'}" loading="lazy" decoding="async" onerror="this.src='assets/placeholder.png'">
                    <span>${r.productTitle}</span>
                </td>
                <td data-label="Color">${r.colorName}</td>
                <td class="inventory-td-sku" data-label="SKU">${r.sku || '—'}</td>
                <td data-label="Category">${r.category || '—'}</td>
                <td data-label="Actual MRP"><input type="number" class="inventory-price-input" value="${r.originalPrice}" placeholder="—" min="0" step="any" onchange="handleInventoryPriceInlineEdit(${r.variantId}, ${r.productId}, 'original_price', this)"></td>
                <td data-label="Sale Price"><input type="number" class="inventory-price-input" value="${parseFloat(r.price) || 0}" min="0" step="any" onchange="handleInventoryPriceInlineEdit(${r.variantId}, ${r.productId}, 'price', this)"></td>
                <td data-label="Stock"><input type="number" class="inventory-stock-input" value="${r.stock}" min="0" onchange="handleInventoryStockInlineEdit(${r.variantId}, ${r.productId}, this)"></td>
                <td data-label="Status"><span class="inventory-status-pill ${statusInfo.className}">${statusInfo.label}</span></td>
                <td data-label="Actions" style="text-align:center;">
                    <div class="inventory-actions-group">
                        <button type="button" class="inventory-edit-btn" onclick="openAdminFormModalForEditing(event, ${r.productId})" title="Edit Product Details"><i class="fas fa-pen"></i></button>
                        <button type="button" class="inventory-history-btn" onclick="openStockHistoryModal(${r.variantId}, '${safeLabel}')" title="View Stock History"><i class="fas fa-clock-rotate-left"></i></button>
                        <button type="button" class="inventory-delete-btn" onclick="executeAdminItemDeletionPipeline(event, ${r.productId}, '${safeProductTitle}')" title="Delete Product"><i class="fas fa-trash-alt"></i></button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    updateInventoryBulkActionsBarVisibility();
}

function toggleInventoryRowSelection(variantId, isChecked) {
    if (isChecked) inventorySelectedVariantIds.add(variantId);
    else inventorySelectedVariantIds.delete(variantId);
    updateInventoryBulkActionsBarVisibility();
}

function toggleSelectAllInventoryRows(checkbox) {
    document.querySelectorAll('.inventory-row-checkbox').forEach(cb => {
        cb.checked = checkbox.checked;
        const variantId = parseInt(cb.value);
        if (checkbox.checked) inventorySelectedVariantIds.add(variantId);
        else inventorySelectedVariantIds.delete(variantId);
    });
    updateInventoryBulkActionsBarVisibility();
}

function clearInventorySelection() {
    inventorySelectedVariantIds.clear();
    renderInventoryTable();
}

function updateInventoryBulkActionsBarVisibility() {
    const bar = document.getElementById('inventoryBulkActionsBar');
    const countLabel = document.getElementById('inventoryBulkSelectedCount');
    if (!bar) return;
    if (inventorySelectedVariantIds.size > 0) {
        bar.style.display = 'flex';
        if (countLabel) countLabel.innerText = `${inventorySelectedVariantIds.size} selected`;
    } else {
        bar.style.display = 'none';
    }
}

async function handleInventoryStockInlineEdit(variantId, productId, inputEl) {
    const newStock = parseInt(inputEl.value);
    if (!Number.isFinite(newStock) || newStock < 0) {
        alert('Please enter a valid stock number.');
        return;
    }

    const rowData = getFlattenedInventoryRows().find(r => r.variantId === variantId);
    const previousStock = rowData ? rowData.stock : null;

    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/product_variants?id=eq.${variantId}`, {
            method: 'PATCH',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ stock: newStock, status: newStock <= 0 ? 'sold' : 'active' })
        });
        if (!response.ok) throw new Error(`Update failed: ${response.status}`);

        if (previousStock !== null && previousStock !== newStock && rowData) {
            await logStockHistoryEntry(variantId, productId, rowData.productTitle, rowData.colorName, 'manual_edit', previousStock, newStock);
        }

        await synchronizeLiveStorefrontInventory();
        renderInventoryTable();
        await updateAdminDashboardKpiCards();
    } catch (err) {
        console.error('Stock update failed:', err);
        alert('Could not update stock. Please check your connection and try again.');
    }
}

async function handleInventoryPriceInlineEdit(variantId, productId, fieldName, inputEl) {
    const rawVal = inputEl.value.trim();
    let numericVal = null;

    if (fieldName === 'price') {
        numericVal = parseFloat(rawVal);
        if (!Number.isFinite(numericVal) || numericVal < 0) {
            alert('Please enter a valid selling price.');
            return;
        }
    } else {
        // original_price (MRP) can be cleared to null or set to a positive number
        if (rawVal !== '') {
            numericVal = parseFloat(rawVal);
            if (!Number.isFinite(numericVal) || numericVal < 0) {
                alert('Please enter a valid MRP or leave blank.');
                return;
            }
        }
    }

    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const authHeaders = {
        'apikey': sbKey,
        'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
        'Content-Type': 'application/json'
    };

    inputEl.disabled = true;
    try {
        const res = await fetch(`${sbUrl}/rest/v1/product_variants?id=eq.${variantId}`, {
            method: 'PATCH',
            headers: authHeaders,
            body: JSON.stringify({ [fieldName]: numericVal })
        });
        if (!res.ok) throw new Error(`Price update failed: ${res.status}`);

        // If this is the primary/first variant of the product, keep parent products.original_price synced too
        if (fieldName === 'original_price') {
            const prod = (productDatabase || []).find(p => p.id === productId);
            const firstVar = prod?.product_variants?.[0];
            if (firstVar && firstVar.id === variantId) {
                await fetch(`${sbUrl}/rest/v1/products?id=eq.${productId}`, {
                    method: 'PATCH',
                    headers: authHeaders,
                    body: JSON.stringify({ original_price: numericVal })
                });
            }
        }

        // Flash subtle green confirmation border on the input
        inputEl.style.borderColor = '#2a7b6a';
        inputEl.style.backgroundColor = 'rgba(42, 123, 106, 0.06)';
        setTimeout(() => {
            inputEl.style.borderColor = '';
            inputEl.style.backgroundColor = '';
        }, 1200);

        await loadProductDatabaseEngine();
        await synchronizeLiveStorefrontInventory();
    } catch (err) {
        console.error('Inline price update failed:', err);
        alert('Could not update price. Please check your connection and try again.');
    } finally {
        inputEl.disabled = false;
    }
}

async function applyBulkRestock() {
    const valueInput = document.getElementById('inventoryBulkStockValue');
    const newStock = parseInt(valueInput?.value);
    if (!Number.isFinite(newStock) || newStock < 0) {
        alert('Enter a valid stock number to apply to the selected items.');
        return;
    }
    if (inventorySelectedVariantIds.size === 0) return;
    if (!confirm(`Set stock to ${newStock} for ${inventorySelectedVariantIds.size} selected item(s)?`)) return;

    const rows = getFlattenedInventoryRows();
    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    for (const variantId of inventorySelectedVariantIds) {
        const rowData = rows.find(r => r.variantId === variantId);
        if (!rowData) continue;
        try {
            await fetch(`${sbUrl}/rest/v1/product_variants?id=eq.${variantId}`, {
                method: 'PATCH',
                headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ stock: newStock, status: newStock <= 0 ? 'sold' : 'active' })
            });
            if (rowData.stock !== newStock) {
                await logStockHistoryEntry(variantId, rowData.productId, rowData.productTitle, rowData.colorName, 'bulk_update', rowData.stock, newStock);
            }
        } catch (err) {
            console.error(`Bulk restock failed for variant ${variantId}:`, err);
        }
    }

    if (valueInput) valueInput.value = '';
    inventorySelectedVariantIds.clear();
    await synchronizeLiveStorefrontInventory();
    renderInventoryTable();
}

async function applyBulkSoldOut() {
    if (inventorySelectedVariantIds.size === 0) return;
    if (!confirm(`Mark ${inventorySelectedVariantIds.size} selected item(s) as sold out (stock set to 0)?`)) return;

    const rows = getFlattenedInventoryRows();
    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    for (const variantId of inventorySelectedVariantIds) {
        const rowData = rows.find(r => r.variantId === variantId);
        if (!rowData) continue;
        try {
            await fetch(`${sbUrl}/rest/v1/product_variants?id=eq.${variantId}`, {
                method: 'PATCH',
                headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ stock: 0, status: 'sold' })
            });
            if (rowData.stock !== 0) {
                await logStockHistoryEntry(variantId, rowData.productId, rowData.productTitle, rowData.colorName, 'bulk_update', rowData.stock, 0);
            }
        } catch (err) {
            console.error(`Bulk sold-out failed for variant ${variantId}:`, err);
        }
    }

    inventorySelectedVariantIds.clear();
    await synchronizeLiveStorefrontInventory();
    renderInventoryTable();
}

function exportInventoryToCsv() {
    const rows = getFlattenedInventoryRows();
    const header = ['Product', 'Color', 'SKU', 'Category', 'Price', 'Stock', 'Status'];
    const csvLines = [header.join(',')];

    rows.forEach(r => {
        const status = r.stock <= 0 ? 'Out of Stock' : (r.stock <= 2 ? 'Low Stock' : 'In Stock');
        const escapedTitle = `"${(r.productTitle || '').replace(/"/g, '""')}"`;
        csvLines.push([escapedTitle, r.colorName, r.sku, r.category, r.price || 0, r.stock, status].join(','));
    });

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `angel-jewellery-inventory-${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

async function openStockHistoryModal(variantId, labelText) {
    const modal = document.getElementById('stockHistoryModal');
    const titleEl = document.getElementById('stockHistoryModalTitle');
    const listEl = document.getElementById('stockHistoryList');
    if (!modal || !listEl) return;

    if (titleEl) titleEl.innerText = `Stock History — ${labelText}`;
    listEl.innerHTML = `<p style="text-align:center; padding:20px; color:#8a8da0;">Loading...</p>`;
    
    modal.style.setProperty('display', 'flex', 'important');
    document.body.style.overflow = 'hidden';

    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const url = `${sbUrl}/rest/v1/stock_history?variant_id=eq.${variantId}&select=*&order=created_at.desc&limit=50`;
        const response = await fetch(url, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}` }
        });
        if (!response.ok) throw new Error(`History fetch failed: ${response.status}`);

        const historyRows = await response.json();
        if (!historyRows || historyRows.length === 0) {
            listEl.innerHTML = `<p style="text-align:center; padding:20px; color:#8a8da0;">No history recorded yet for this item.</p>`;
            return;
        }

        const typeLabels = {
            sale: { label: 'Sale', icon: 'fa-cart-shopping', color: '#04693a' },
            manual_edit: { label: 'Manual Edit', icon: 'fa-pen', color: '#202c55' },
            bulk_update: { label: 'Bulk Update', icon: 'fa-layer-group', color: '#cca43b' },
            restock: { label: 'Restock', icon: 'fa-box', color: '#04693a' }
        };

        listEl.innerHTML = historyRows.map(entry => {
            const typeInfo = typeLabels[entry.change_type] || { label: entry.change_type, icon: 'fa-circle', color: '#8a8da0' };
            const changeSign = entry.change_amount > 0 ? '+' : '';
            const dateStr = new Date(entry.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
            return `
                <div class="stock-history-entry">
                    <div class="stock-history-entry-icon" style="color:${typeInfo.color};"><i class="fas ${typeInfo.icon}"></i></div>
                    <div class="stock-history-entry-body">
                        <span class="stock-history-entry-type">${typeInfo.label}</span>
                        <span class="stock-history-entry-change">${entry.previous_stock} → ${entry.new_stock} (${changeSign}${entry.change_amount})</span>
                        <span class="stock-history-entry-date">${dateStr}</span>
                    </div>
                </div>
            `;
        }).join('');
    } catch (err) {
        console.error('Could not load stock history:', err);
        listEl.innerHTML = `<p style="text-align:center; padding:20px; color:#d9383a;">Could not load history — make sure the stock_history table has been created in Supabase.</p>`;
    }
}

function closeStockHistoryModal() {
    const modal = document.getElementById('stockHistoryModal');
    if (modal) {
        modal.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function renderAdminPromoConsoleGrid() {
    const container = document.getElementById('adminPromoCodeTableContainer');
    if (!container) return;

    if (couponRegistryCache.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.8rem; color:#aaa; margin:20px 0;">No coupon parameters minted yet.</p>`;
        return;
    }

    container.innerHTML = `
        <table style="width:100%; min-width: 480px; border-collapse:collapse; font-size:0.82rem; text-align:left;">
            <thead>
                <tr style="background:#f4f4f7; color:var(--text-muted); font-weight:700; border-bottom:1px solid #e8e8ef;">
                    <th style="padding:10px;">Code</th>
                    <th style="padding:10px;">Type</th>
                    <th style="padding:10px;">Discount Value</th>
                    <th style="padding:10px;">Min. Order</th>
                    <th style="padding:10px; text-align:center;">Action</th>
                </tr>
            </thead>
            <tbody>
                ${couponRegistryCache.map(promo => `
                    <tr style="border-bottom:1px solid #f1f1f5;">
                        <td style="padding:10px; font-weight:700; color:var(--purple-primary); font-family:monospace;">${promo.code}</td>
                        <td style="padding:10px; text-transform:uppercase; font-size:0.75rem;">${promo.type}</td>
                        <td style="padding:10px; font-weight:600;">${promo.type === 'percentage' ? `${promo.value}%` : `₹${promo.value}`}</td>
                        <td style="padding:10px; font-size:0.78rem; color:${promo.min_order_amount ? '#4a4a5a' : '#aaa'};">${promo.min_order_amount ? `₹${promo.min_order_amount}+` : 'Any amount'}</td>
                        <td style="padding:10px; text-align:center;">
                            <button onclick="executeAdminCouponPurgePipeline(event, ${promo.id}, '${promo.code}')" style="background:transparent; border:none; color:#ff4444; cursor:pointer; font-size:0.9rem; display:inline-flex; align-items:center; justify-content:center; min-width:28px; min-height:28px;" title="Delete Coupon">
                                <i class="far fa-trash-alt"></i>
                            </button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

async function handleAdminPromoFormSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('promoFormSubmitBtn');
    if (!submitBtn) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Minting...`;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    const minOrderRaw = document.getElementById('newPromoMinOrderInput').value.trim();

    const newPromoPayload = {
        code: document.getElementById('newPromoCodeInput').value.toUpperCase().trim(),
        type: document.getElementById('newPromoTypeSelect').value,
        value: parseFloat(document.getElementById('newPromoValueInput').value) || 0,
        min_order_amount: minOrderRaw === '' ? null : parseFloat(minOrderRaw)
    };

    if (!newPromoPayload.code || newPromoPayload.value <= 0) {
        alert("Please provide valid properties before executing synchronization.");
        submitBtn.disabled = false; submitBtn.innerText = originalText;
        return;
    }

    try {
        const response = await fetch(`${sbUrl}/rest/v1/Coupons`, {
            method: 'POST',
            headers: {
                'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json', 'Prefer': 'return=minimal'
            },
            body: JSON.stringify(newPromoPayload)
        });

        if (!response.ok) throw new Error("Supabase duplicate entry or structure mismatch constraint broken.");

        alert(`✨ Successfully Generated Coupon Code: ${newPromoPayload.code}`);
        document.getElementById('adminPromoCreatorForm').reset();
        
        await loadLiveCouponDatabaseEngine(); 
        renderAdminPromoConsoleGrid();        
        
    } catch (err) {
        console.error(err);
        alert("Pipeline Sync Interrupted: Verify code name uniqueness or structural field formats.");
    } finally {
        submitBtn.disabled = false; submitBtn.innerText = originalText;
    }
}

async function executeAdminCouponPurgePipeline(event, couponId, couponCode) {
    if (event) event.stopPropagation();
    const verify = confirm(`Are you completely sure you want to permanently delete promotional key "${couponCode}"?`);
    if (!verify) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/Coupons?id=eq.${couponId}`, {
            method: 'DELETE',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error("Deletion execution tracking drop.");

        await loadLiveCouponDatabaseEngine();
        renderAdminPromoConsoleGrid();
        
    } catch (err) {
        console.error(err);
        alert("Unable to delete entry row from cloud workspace layer.");
    }
}

function openAdminPromoConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminPromoConsoleOverlay');
    if (overlay) {
        overlay.style.setProperty('display', 'flex', 'important');
        document.body.style.overflow = 'hidden';
        renderAdminPromoConsoleGrid();
    }
}

function closeAdminPromoConsoleOverlay() {
    const overlay = document.getElementById('adminPromoConsoleOverlay');
    if (overlay) {
        overlay.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function openAdminMasterConsole(event) {
    if (event) event.preventDefault();

    const adminOverlay = document.getElementById('adminMasterConsoleOverlay');
    const statusMsg = document.getElementById('adminConsoleStatus');
    const ordersContainer = document.getElementById('adminMasterOrdersContainer');
    
    if (!adminOverlay || !statusMsg || !ordersContainer) {
        console.error("Master Order Desk overlay elements missing in DOM.");
        return;
    }
    
    ordersContainer.innerHTML = ""; 
    adminOverlay.style.setProperty('display', 'flex', 'important');
    document.body.style.overflow = 'hidden';
    
    statusMsg.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: left; padding: 10px 0; gap: 10px;">
            <i class="fas fa-spinner fa-spin" style="font-size: 1.2rem; color: var(--pink-accent);"></i>
            <span style="font-size: 0.85rem; font-weight: 600; letter-spacing: 0.5px; color: var(--purple-primary);">
                Synchronizing Live Supabase Order Matrix...
            </span>
        </div>
    `;

    const sbUrl = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG?.DATABASE?.SUPABASE_ANON_KEY;
    const token = getCurrentAdminAccessToken() || sbKey;
    const targetFetchUrl = `${sbUrl}/rest/v1/Orders?select=*&order=created_at.desc`;

    fetch(targetFetchUrl, {
        method: "GET",
        headers: {
            "apikey": sbKey,
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json"
        }
    })
    .then(response => {
        if (!response.ok) throw new Error(`Supabase returned connection status code: ${response.status}`);
        return response.json();
    })
    .then(supabaseOrdersArray => {
        adminOrdersCache = (supabaseOrdersArray || []).map(order => ({
            "id": order.id,
            "payment_id": order.payment_id,
            "Payment ID": order.payment_id,
            "Date": order.created_at ? new Date(order.created_at).toLocaleString('en-IN') : 'N/A',
            "created_at": order.created_at,
            "customer_name": order.customer_name,
            "Client Name": order.customer_name,
            "phone": order.phone,
            "Phone": order.phone,
            "address": order.address,
            "Address": order.address,
            "order_items": order.order_items,
            "Order Items": order.order_items,
            "order_images": order.order_images,
            "Order Images": order.order_images,
            "status": order.status || 'Paid',
            "Status": order.status || 'Paid',
            "total_amount": order.total_amount,
            "Total Amount": order.total_amount,
            "Total Paid": order.total_amount,
            "Courier": order.courier || 'Standard Logistics',
            "courier": order.courier || 'Standard Logistics',
            "Tracking Number": order.tracking_number || 'N/A',
            "tracking_number": order.tracking_number || 'N/A',
            "cancel_reason": order.cancel_reason || '',
            "refund_phonepe": order.refund_phonepe || ''
        }));
        
        statusMsg.innerHTML = "";
        renderSegregatedAdminOrders();
    })
    .catch(err => {
        console.error("Admin dashboard runtime drop:", err);
        statusMsg.innerText = "Unable to load orders from Supabase. Check console logs for details.";
    });
}

function closeAdminMasterConsole() {
    const adminOverlay = document.getElementById('adminMasterConsoleOverlay');
    if (adminOverlay) {
        adminOverlay.style.setProperty('display', 'none', 'important');
    }
    document.body.style.overflow = '';
}

let currentAdminLayoutViewMode = "cards"; 

function toggleAdminConsoleLayoutMode(targetViewMode) {
    if (currentAdminLayoutViewMode === targetViewMode) return;
    currentAdminLayoutViewMode = targetViewMode;

    const cardsBtn = document.getElementById('adminViewModeCardsBtn');
    const tableBtn = document.getElementById('adminViewModeTableBtn');

    if (!cardsBtn || !tableBtn) return;

    if (targetViewMode === 'cards') {
        cardsBtn.classList.add('is-active');
        tableBtn.classList.remove('is-active');
    } else {
        tableBtn.classList.add('is-active');
        cardsBtn.classList.remove('is-active');
    }

    renderSegregatedAdminOrders();
}

function renderTabularSpreadsheetAdminOrders(datasetArray) {
    const ordersContainer = document.getElementById('adminMasterOrdersContainer');
    if (!ordersContainer) return;

    ordersContainer.innerHTML = `
        <div class="order-table-scroller">
            <table class="order-desk-table">
                <thead>
                    <tr>
                        <th class="col-ref">Reference ID</th>
                        <th>Client Details</th>
                        <th>Items</th>
                        <th class="col-amount">Total</th>
                        <th class="col-status">Status</th>
                        <th class="col-tracking">Tracking</th>
                        <th class="col-actions">Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${datasetArray.map(order => {
                        const ordPaymentId = order.payment_id || 'N/A';
                        const ordClientName = order.customer_name || 'Anonymous';
                        const ordPhone = String(order.phone || '').replace(/[^0-9]/g, '');
                        const ordTotalAmount = order.total_amount ? (typeof order.total_amount === 'number' ? formatCurrency(order.total_amount) : order.total_amount) : '₹0';
                        const ordDate = order['Date'] || order.Date || 'N/A';
                        
                        const isShipped = String(order.status).toLowerCase() === 'shipped';
                        const statusPillClass = isShipped ? 'order-status-pill--shipped' : 'order-status-pill--placed';

                        const itemsSummary = (order.order_items || '').split(',').map(i => i.trim()).join(' | ');

                        const whatsappUpdateLink = buildOrderWhatsAppLink(order);

                        const inlineShipActionHTML = !isShipped 
                            ? `<button class="table-action-mini-pill table-action-mini-pill--primary" onclick="revealCourierAllocationPanel('${ordPaymentId}')"><i class="fas fa-shipping-fast"></i> Ship</button>`
                            : `<span class="order-handed-off-label"><i class="fas fa-check-circle"></i> Handed Off</span>`;

                        const partnerCompany = order.Courier || order.courier || 'Standard Logistics';
                        const trackingWaybillNo = order['Tracking Number'] || order.tracking_number || 'N/A';
                        const tableTrackingCellHTML = isShipped 
                            ? `<div class="order-tracking-courier">${partnerCompany}</div>
                               <div class="order-tracking-waybill">${trackingWaybillNo}</div>`
                            : `<span class="order-tracking-empty">Not Shipped Yet</span>`;

                        const safeName = ordClientName.replace(/'/g, "\\'");
                        const safePhone = String(order.phone).replace(/'/g, "\\'");
                        const safeAddress = String(order.address).replace(/'/g, "\\'").replace(/\n/g, " ");

                        return `
                            <tr id="order-row-${ordPaymentId}">
                                <td class="order-td-ref">
                                    #${ordPaymentId.slice(0, 12)}...
                                    <span class="order-td-ref-date">${ordDate}</span>
                                </td>
                                <td class="order-td-client">
                                    <div class="order-td-client-name">${ordClientName}</div>
                                    <div class="order-td-client-address" title="${order.address}">${order.address}</div>
                                </td>
                                <td class="order-td-items" title="${itemsSummary}">${itemsSummary}</td>
                                <td class="order-td-amount">${ordTotalAmount}</td>
                                <td><span class="order-status-pill ${statusPillClass}">${isShipped ? 'Shipped' : 'Placed'}</span></td>
                                <td>${tableTrackingCellHTML}</td>
                                <td class="order-td-actions">
                                    <div class="order-td-actions-row">
                                        <button class="table-action-mini-pill" onclick="copyShippingLabelToClipboard('${safeName}', '${safePhone}', '${safeAddress}', this)" title="Copy Tag"><i class="far fa-copy"></i></button>
                                        <button type="button" class="table-action-mini-pill" onclick="openAdminPackingSlipModal('${ordPaymentId}')" title="Print Packing Slip"><i class="fas fa-print"></i></button>
                                        <a href="${whatsappUpdateLink}" target="_blank" class="table-action-mini-pill table-action-mini-pill--chat"><i class="fab fa-whatsapp"></i> ${isShipped ? 'Tracking' : 'Ping'}</a>
                                        <div id="shipped-action-slot-${ordPaymentId}" style="display:contents;">${inlineShipActionHTML}</div>
                                    </div>

                                    <div id="courier-panel-${ordPaymentId}" class="courier-allocation-panel order-table-courier-panel">
                                        <p>Logistics Partner</p>
                                        <div class="order-table-courier-options">
                                            <label><input type="radio" name="table-courier-${ordPaymentId}" value="DTDC" checked> DTDC</label>
                                            <label><input type="radio" name="table-courier-${ordPaymentId}" value="Delhivery"> Delhivery</label>
                                            <label><input type="radio" name="table-courier-${ordPaymentId}" value="Blue Dart"> Blue Dart</label>
                                        </div>
                                        <div class="order-table-courier-input-row">
                                            <input type="text" id="tracking-input-${ordPaymentId}" placeholder="Waybill No">
                                            <button onclick="updateShippingStatus('${ordPaymentId}', this)">OK</button>
                                            <button onclick="hideCourierAllocationPanel('${ordPaymentId}')">✕</button>
                                        </div>
                                    </div>
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;
}

function switchAdminConsoleTab(targetTabKey) {
    currentAdminActiveTab = targetTabKey;
    
    const pendingBtn = document.getElementById('adminTabPendingBtn');
    const shippedBtn = document.getElementById('adminTabShippedBtn');
    const cancelledBtn = document.getElementById('adminTabCancelledBtn');
    
    [pendingBtn, shippedBtn, cancelledBtn].forEach(btn => {
        if (btn) btn.classList.remove('is-active');
    });

    if (targetTabKey === 'pending' && pendingBtn) pendingBtn.classList.add('is-active');
    if (targetTabKey === 'shipped' && shippedBtn) shippedBtn.classList.add('is-active');
    if (targetTabKey === 'cancelled' && cancelledBtn) cancelledBtn.classList.add('is-active');
    
    renderSegregatedAdminOrders();
}

function handleAdminConsoleSearch(queryValue) {
    adminConsoleSearchQueryString = queryValue.trim().toLowerCase();
    renderSegregatedAdminOrders();
}

function renderSegregatedAdminOrders() {
    const statusMsg = document.getElementById('adminConsoleStatus');
    const ordersContainer = document.getElementById('adminMasterOrdersContainer');
    const pendingCountSpan = document.getElementById('adminPendingCount');
    const shippedCountSpan = document.getElementById('adminShippedCount');
    const cancelledCountSpan = document.getElementById('adminCancelledCount');
    
    const pendingValueHeading = document.getElementById('analyticsPendingValue');
    const shippedValueHeading = document.getElementById('analyticsShippedValue');
    const combinedValueHeading = document.getElementById('analyticsCombinedValue');

    if (!ordersContainer || !adminOrdersCache) return;

    ordersContainer.innerHTML = "";

    let accumulatedPendingSum = 0;
    let accumulatedShippedSum = 0;

    adminOrdersCache.forEach(order => {
        const rawTotalPaidString = String(order.total_amount || '0');
        const numericValue = parseFloat(rawTotalPaidString.replace(/[^0-9.]/g, '')) || 0;
        const statusStr = String(order.status || '').trim().toLowerCase();
        
        if (statusStr === 'shipped') {
            accumulatedShippedSum += numericValue;
        } else if (statusStr !== 'cancelled' && statusStr !== 'refunded') {
            accumulatedPendingSum += numericValue;
        }
    });

    const combinedTotalSum = accumulatedPendingSum + accumulatedShippedSum;

    if (pendingValueHeading) pendingValueHeading.innerText = formatCurrency(accumulatedPendingSum);
    if (shippedValueHeading) shippedValueHeading.innerText = formatCurrency(accumulatedShippedSum);
    if (combinedValueHeading) combinedValueHeading.innerText = formatCurrency(combinedTotalSum);

    const ordersTodayHeading = document.getElementById('analyticsOrdersToday');
    const ordersThisWeekHeading = document.getElementById('analyticsOrdersThisWeek');
    const ordersThisMonthHeading = document.getElementById('analyticsOrdersThisMonth');

    if (ordersTodayHeading || ordersThisWeekHeading || ordersThisMonthHeading) {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

        const dayOfWeek = now.getDay();
        const daysSinceMonday = (dayOfWeek === 0) ? 6 : dayOfWeek - 1;
        const startOfWeek = new Date(startOfToday);
        startOfWeek.setDate(startOfWeek.getDate() - daysSinceMonday);

        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

        let ordersToday = 0, ordersThisWeek = 0, ordersThisMonth = 0;
        adminOrdersCache.forEach(order => {
            if (!order.created_at) return;
            const orderDate = new Date(order.created_at);
            if (isNaN(orderDate.getTime())) return;
            if (orderDate >= startOfToday) ordersToday++;
            if (orderDate >= startOfWeek) ordersThisWeek++;
            if (orderDate >= startOfMonth) ordersThisMonth++;
        });

        if (ordersTodayHeading) ordersTodayHeading.innerText = ordersToday;
        if (ordersThisWeekHeading) ordersThisWeekHeading.innerText = ordersThisWeek;
        if (ordersThisMonthHeading) ordersThisMonthHeading.innerText = ordersThisMonth;
    }

    const pendingOrdersList = adminOrdersCache.filter(order => {
        const s = String(order.status || '').trim().toLowerCase();
        return s !== 'shipped' && s !== 'cancelled' && s !== 'refunded';
    });
    const shippedOrdersList = adminOrdersCache.filter(order => String(order.status || '').trim().toLowerCase() === 'shipped');
    const cancelledOrdersList = adminOrdersCache.filter(order => {
        const s = String(order.status || '').trim().toLowerCase();
        return s === 'cancelled' || s === 'refunded';
    });

    if (pendingCountSpan) pendingCountSpan.innerText = pendingOrdersList.length;
    if (shippedCountSpan) shippedCountSpan.innerText = shippedOrdersList.length;
    if (cancelledCountSpan) cancelledCountSpan.innerText = cancelledOrdersList.length;

    let targetDisplayDataset = pendingOrdersList;
    if (currentAdminActiveTab === 'shipped') targetDisplayDataset = shippedOrdersList;
    if (currentAdminActiveTab === 'cancelled') targetDisplayDataset = cancelledOrdersList;

    if (adminConsoleSearchQueryString) {
        targetDisplayDataset = targetDisplayDataset.filter(order => {
            const clientName = String(order.customer_name || '').toLowerCase();
            const phoneNum = String(order.phone || '').toLowerCase();
            const paymentId = String(order.payment_id || '').toLowerCase();
            return clientName.includes(adminConsoleSearchQueryString) || phoneNum.includes(adminConsoleSearchQueryString) || paymentId.includes(adminConsoleSearchQueryString);
        });
    }

    if (statusMsg) {
        statusMsg.innerHTML = `Viewing <span style="color:var(--pink-accent); font-weight:700; text-transform:uppercase;">${currentAdminActiveTab}</span> matrix. Total rows matched: <strong>${targetDisplayDataset.length}</strong>`;
    }

    if (targetDisplayDataset.length === 0) {
        ordersContainer.innerHTML = `
            <div style="text-align:center; padding:40px; color:var(--text-muted); font-size:0.9rem; background:#f9f9fb; border-radius:6px; border:1px dashed var(--border-subtle, #e8e8ef)">
                No orders match your active filter settings.
            </div>`;
        return;
    }

    const chronologicallyReversedStack = [...targetDisplayDataset].reverse();

    if (currentAdminLayoutViewMode === "table" && typeof renderTabularSpreadsheetAdminOrders === 'function') {
        renderTabularSpreadsheetAdminOrders(chronologicallyReversedStack);
    } else {
        ordersContainer.innerHTML = chronologicallyReversedStack.map(order => {
            const ordStatus = String(order.status || 'Paid').trim();
            const ordPaymentId = order.payment_id || 'N/A';
            const ordClientName = order.customer_name || 'Anonymous';
            const ordPhone = String(order.phone || '').replace(/[^0-9]/g, '');
            const ordAddress = order.address || '';
            const ordDate = order.Date || 'N/A';
            const ordTotalAmount = typeof order.total_amount === 'number' ? formatCurrency(order.total_amount) : order.total_amount;

            const isShipped = ordStatus.toLowerCase() === 'shipped';
            const isCancelled = ordStatus.toLowerCase() === 'cancelled';
            const isRefunded = ordStatus.toLowerCase() === 'refunded';

            const safeName = ordClientName.replace(/'/g, "\\'");
            const safePhone = ordPhone.trim();
            const safeAddress = ordAddress.replace(/'/g, "\\'").replace(/\n/g, " ");

            let badgeStyle = "background: rgba(32, 44, 85, 0.08); color: var(--purple-primary);";
            let cardAccentClass = "order-card--pending";
            if (isShipped) { badgeStyle = "background: rgba(255, 20, 147, 0.1); color: var(--pink-accent);"; cardAccentClass = "order-card--shipped"; }
            if (isCancelled) { badgeStyle = "background: rgba(217, 56, 58, 0.1); color: #d9383a;"; cardAccentClass = "order-card--cancelled"; }
            if (isRefunded) { badgeStyle = "background: rgba(42, 123, 106, 0.1); color: #2a7b6a;"; cardAccentClass = "order-card--refunded"; }

            const whatsappUpdateLink = buildOrderWhatsAppLink(order);
            const chatLabel = isShipped ? 'Send Tracking' : 'Chat';

            const chatButtonHTML = `
                <a href="${whatsappUpdateLink}" target="_blank" class="order-action-btn order-action-btn--chat" title="${isShipped ? 'Send Courier & Tracking on WhatsApp' : 'WhatsApp Client'}">
                    <i class="fab fa-whatsapp"></i> ${chatLabel}
                </a>
            `;

            let contextButtonsHTML = chatButtonHTML;

            if (!isShipped && !isCancelled && !isRefunded) {
                contextButtonsHTML = `
                    <button onclick="revealCourierAllocationPanel('${ordPaymentId}')" class="order-action-btn order-action-btn--primary">
                        <i class="fas fa-shipping-fast"></i> Ship
                    </button>
                    ${chatButtonHTML}
                `;
            } else if (isCancelled) {
                contextButtonsHTML = `
                    <button onclick="executeAdminOrderRefundPipeline(event, ${order.id})" class="order-action-btn order-action-btn--refund">
                        <i class="fas fa-hand-holding-usd"></i> Processed Refund
                    </button>
                    <button onclick="executeAdminReverseCancellationPipeline(event, ${order.id})" class="order-action-btn order-action-btn--outline">
                        <i class="fas fa-undo-alt"></i> Move Back
                    </button>
                    ${chatButtonHTML}
                `;
            } else if (isRefunded) {
                contextButtonsHTML = `
                    <button onclick="executeAdminReverseCancellationPipeline(event, ${order.id})" class="order-action-btn order-action-btn--outline">
                        <i class="fas fa-undo-alt"></i> Move Back
                    </button>
                    ${chatButtonHTML}
                `;
            }

            let cancelDetailsBlockHTML = "";
            if (isCancelled || isRefunded) {
                cancelDetailsBlockHTML = `
                    <div class="order-card-cancel-details">
                        <div><strong class="order-cancel-label">Cancellation Reason:</strong> ${order.cancel_reason || 'Not Specified'}</div>
                        <div><strong class="order-refund-label">PhonePe Refund Number:</strong> <span>+91 ${order.refund_phonepe || 'N/A'}</span></div>
                    </div>
                `;
            }

            const itemNamesArray = (order.order_items || '').split(',').map(str => str.trim());
            const itemImagesArray = (order.order_images || '').split(',').map(str => str.trim());

            const inventoryRowsHTML = itemNamesArray.map((itemString, index) => {
                if (!itemString) return '';
                let parsedTitle = itemString;
                let parsedQuantity = "1";
                const qtyMatch = itemString.match(/\(x(\d+)\)/);
                if (qtyMatch) {
                    parsedTitle = itemString.replace(qtyMatch[0], '').trim();
                    parsedQuantity = qtyMatch[1];
                }
                const matchedImgUrl = itemImagesArray[index] || 'assets/placeholder.png';

                return `
                    <tr>
                        <td class="order-item-thumb-cell">
                            <img src="${matchedImgUrl}" loading="lazy" decoding="async" onerror="this.src='assets/placeholder.png'">
                        </td>
                        <td class="order-item-title-cell">${parsedTitle}</td>
                        <td class="order-item-qty-cell">×${parsedQuantity}</td>
                    </tr>
                `;
            }).join('');

            return `
            <div class="order-card ${cardAccentClass}">
                
                <div class="order-card-header">
                    <div class="order-card-header-left">
                        <span class="order-card-txn-id">Txn ID: <strong>${ordPaymentId}</strong></span>
                        <h4>${ordClientName}</h4>
                    </div>
                    <div class="order-card-header-right">
                        <div class="order-card-date-amount">
                            <span class="order-card-date">${ordDate}</span>
                            <span class="order-card-amount">${ordTotalAmount}</span>
                        </div>
                        <span id="badge-status-${ordPaymentId}" class="order-card-status-badge" style="${badgeStyle}">
                            ${order.status || 'Paid'}
                        </span>
                    </div>
                </div>

                <div class="order-card-items">
                    <table>
                        <tbody>
                            ${inventoryRowsHTML}
                        </tbody>
                    </table>
                </div>

                <div class="order-card-footer">
                    <div class="order-card-footer-top">
                        <div class="order-card-address">
                            <i class="fas fa-map-marker-alt"></i>
                            <span><strong>Ship To:</strong> ${ordAddress}</span>
                        </div>
                        
                        <div class="order-card-actions">
                            <button onclick="copyShippingLabelToClipboard('${safeName}', '${safePhone}', '${safeAddress}', this)" class="order-action-btn order-action-btn--ghost" title="Copy Address Tag">
                                <i class="far fa-copy"></i> Label
                            </button>
                            <button type="button" onclick="openAdminPackingSlipModal('${ordPaymentId}')" class="order-action-btn order-action-btn--ghost" title="Print Packing Slip">
                                <i class="fas fa-print"></i> Slip
                            </button>
                            
                            <a href="tel:${ordPhone}" class="order-action-btn order-action-btn--outline" title="Call Client">
                                <i class="fas fa-phone-alt"></i> Call
                            </a>
                            
                            ${contextButtonsHTML}
                        </div>
                    </div>

                    ${cancelDetailsBlockHTML}

                    <div id="courier-panel-${ordPaymentId}" class="courier-allocation-panel order-card-courier-panel">
                        <p>Assign Logistics Partner &amp; Waybill</p>
                        <div class="order-card-courier-options">
                            <label><input type="radio" name="courier-${ordPaymentId}" value="DTDC" checked> DTDC</label>
                            <label><input type="radio" name="courier-${ordPaymentId}" value="Delhivery"> Delhivery</label>
                            <label><input type="radio" name="courier-${ordPaymentId}" value="Blue Dart"> Blue Dart</label>
                        </div>
                        <div class="order-card-courier-input-row">
                            <input type="text" id="tracking-input-${ordPaymentId}" placeholder="Tracking Number">
                            <button onclick="updateShippingStatus('${ordPaymentId}', this)" class="order-courier-confirm-btn">Confirm</button>
                            <button onclick="hideCourierAllocationPanel('${ordPaymentId}')" class="order-courier-cancel-btn">Cancel</button>
                        </div>
                    </div>

                </div>

            </div>
            `;
        }).join('');
    }
}

function revealCourierAllocationPanel(paymentId) {
    document.querySelectorAll('.courier-allocation-panel').forEach(pane => pane.style.display = 'none');
    document.querySelectorAll('.admin-master-data-table tr').forEach(row => row.classList.remove('active-shipping-row'));

    const panel = document.getElementById(`courier-panel-${paymentId}`);
    if (panel) panel.style.display = 'block';

    const activeRow = document.getElementById(`order-row-${paymentId}`);
    if (activeRow) activeRow.classList.add('active-shipping-row');
}

function hideCourierAllocationPanel(paymentId) {
    const panel = document.getElementById(`courier-panel-${paymentId}`);
    if (panel) panel.style.display = 'none';

    const activeRow = document.getElementById(`order-row-${paymentId}`);
    if (activeRow) activeRow.classList.remove('active-shipping-row');
}

async function updateShippingStatus(paymentId, btn) {
    const panel = document.getElementById(`courier-panel-${paymentId}`);
    const trackingInput = document.getElementById(`tracking-input-${paymentId}`);
    const courierRadio = document.querySelector(`input[name="courier-${paymentId}"]:checked`) || document.querySelector(`input[name="table-courier-${paymentId}"]:checked`);
    
    if (!trackingInput || !trackingInput.value.trim()) {
        alert("Please enter a valid Waybill / Tracking Number.");
        return;
    }
    
    const selectedCourier = courierRadio ? courierRadio.value : "Standard Logistics";
    const trackingNumber = trackingInput.value.trim();
    
    const originalBtnText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i>`;
    
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const updateUrl = `${sbUrl}/rest/v1/Orders?payment_id=eq.${paymentId}`;
    
    try {
        const response = await fetch(updateUrl, {
            method: 'PATCH',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
                status: 'shipped',
                courier: selectedCourier,
                tracking_number: trackingNumber
            })
        });
        
        if (!response.ok) throw new Error("Database failed to update shipment routing records.");
        
        if (panel) panel.style.display = 'none';
        
        if (typeof openAdminMasterConsole === 'function') {
            await openAdminMasterConsole(); 
        }
        
    } catch (err) {
        console.error("Fulfillment sync error:", err);
        alert("Failed to sync shipment updates to the database.");
        btn.disabled = false;
        btn.innerHTML = originalBtnText;
    }
}

function extractProductStorageImageUrls(product) {
    const urls = new Set();
    if (!product) return urls;

    const addIfValid = (u) => {
        if (typeof u === 'string' && u.trim() && u.trim() !== 'assets/placeholder.png') {
            urls.add(u.trim());
        }
    };

    addIfValid(product.image);
    if (Array.isArray(product.gallery_media)) {
        product.gallery_media.forEach(m => addIfValid(m && m.url));
    }
    if (Array.isArray(product.product_variants)) {
        product.product_variants.forEach(v => {
            addIfValid(v.image_url);
            addIfValid(v.image);
            if (Array.isArray(v.gallery_media)) {
                v.gallery_media.forEach(m => addIfValid(m && m.url));
            }
        });
    }
    return urls;
}

function collectOtherReferencedImageUrls(deletedProductId) {
    const usedUrls = new Set();
    (productDatabase || []).forEach(p => {
        if (!p || parseInt(p.id) === parseInt(deletedProductId)) return;
        extractProductStorageImageUrls(p).forEach(u => usedUrls.add(u));
    });
    (carouselRegistryCache || []).forEach(slide => {
        if (slide && typeof slide.image_url === 'string' && slide.image_url.trim()) {
            usedUrls.add(slide.image_url.trim());
        }
    });
    return usedUrls;
}

async function cleanupUnusedProductStorageImages(sbUrl, sbKey, authToken, candidateUrls, stillUsedUrls) {
    const publicPrefix = `${sbUrl}/storage/v1/object/public/product-images/`;
    const objectPathsToDelete = [];

    candidateUrls.forEach(url => {
        if (stillUsedUrls.has(url)) return;
        if (!url.startsWith(publicPrefix)) return;
        const rawPath = decodeURIComponent(url.slice(publicPrefix.length).split('?')[0]);
        if (rawPath) objectPathsToDelete.push(rawPath);
    });

    for (const objectPath of objectPathsToDelete) {
        try {
            const encodedPath = objectPath.split('/').map(seg => encodeURIComponent(seg)).join('/');
            const delRes = await fetch(`${sbUrl}/storage/v1/object/product-images/${encodedPath}`, {
                method: 'DELETE',
                headers: {
                    'apikey': sbKey,
                    'Authorization': `Bearer ${authToken}`
                }
            });
            if (!delRes.ok) {
                console.warn(`⚠️ Storage cleanup skipped for "${objectPath}" (status ${delRes.status}).`);
            }
        } catch (storageErr) {
            console.warn(`⚠️ Storage cleanup error for "${objectPath}":`, storageErr);
        }
    }
}

async function executeAdminItemDeletionPipeline(event, productId, productTitle) {
    if (event) event.stopPropagation();
    
    const userFinalConfirmation = confirm(`⚠️ PERMANENT DELETE: Are you sure you want to permanently delete "${productTitle}" (ID: #${productId}), its variants, and any unused product images from Supabase?\n\nThis action cannot be undone.`);
    if (!userFinalConfirmation) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const authToken = getCurrentAdminAccessToken();
    const authHeaders = {
        'apikey': sbKey,
        'Authorization': `Bearer ${authToken}`,
        'Content-Type': 'application/json'
    };

    const targetProduct = (productDatabase || []).find(p => parseInt(p.id) === parseInt(productId));
    const candidateImageUrls = extractProductStorageImageUrls(targetProduct);
    const stillUsedImageUrls = collectOtherReferencedImageUrls(productId);

    try {
        // Delete child variants first to avoid foreign-key constraint errors if cascade isn't enabled
        await fetch(`${sbUrl}/rest/v1/product_variants?product_id=eq.${productId}`, {
            method: 'DELETE',
            headers: authHeaders
        });

        const networkResponse = await fetch(`${sbUrl}/rest/v1/products?id=eq.${productId}`, {
            method: 'DELETE',
            headers: authHeaders
        });

        if (!networkResponse.ok) throw new Error(`Supabase returned status code: ${networkResponse.status}`);

        // Clean up product-images bucket objects no longer referenced by other items/banners
        await cleanupUnusedProductStorageImages(sbUrl, sbKey, authToken, candidateImageUrls, stillUsedImageUrls);
        
        alert(`✨ Permanently Deleted! "${productTitle}" and unused storage files have been removed.`);
        if (MASTER_LIVE_INVENTORY_CACHE[productId]) delete MASTER_LIVE_INVENTORY_CACHE[productId];
        await loadProductDatabaseEngine();
        if (typeof renderInventoryTable === 'function') renderInventoryTable();
        if (typeof updateAdminDashboardKpiCards === 'function') await updateAdminDashboardKpiCards();

    } catch (error) {
        console.error("Critical Supabase row write/purge error:", error);
        alert("Pipeline Synchronization Interrupted: Could not wipe item from Supabase.");
    }
}

function exportCurrentAdminOrdersToCSV() {
    if (!adminOrdersCache || adminOrdersCache.length === 0) {
        alert("No transaction rows available to export.");
        return;
    }
    
    const csvHeaders = ["Payment Reference ID", "Client Name", "Phone No", "Delivery Address", "Items Purchased", "Total Bill Amt", "Status", "Date Matrix"];
    const csvRows = [csvHeaders.join(",")];
    
    adminOrdersCache.forEach(order => {
        const itemsCleaned = `"${(order.order_items || '').replace(/"/g, '""')}"`;
        const addressCleaned = `"${(order.address || '').replace(/"/g, '""').replace(/\n/g, ' ')}"`;
        
        const rowData = [
            order.payment_id || 'N/A',
            `"${(order.customer_name || 'Anonymous').replace(/"/g, '""')}"`,
            order.phone || 'N/A',
            addressCleaned,
            itemsCleaned,
            order.total_amount || 0,
            order.status || 'Paid',
            `"${order.Date || 'N/A'}"`
        ];
        csvRows.push(rowData.join(","));
    });
    
    const csvContent = "data:text/csv;charset=utf-8," + csvRows.join("\n");
    const encodedUri = encodeURI(csvContent);
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", encodedUri);
    downloadAnchor.setAttribute("download", `Angel_Jewellery_Orders_Ledger_${new Date().toLocaleDateString('en-IN')}.csv`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    document.body.removeChild(downloadAnchor);
}

async function executeAdminOrderRefundPipeline(event, databaseRowId) {
    if (event) event.preventDefault();

    const doubleCheck = confirm("Mark Refund Completed?\nThis updates status metrics into your final tracking profiles.");
    if (!doubleCheck) return;

    const actionBtn = event.currentTarget;
    actionBtn.disabled = true;
    actionBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Processing...`;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const patchTargetUrl = `${sbUrl}/rest/v1/Orders?id=eq.${databaseRowId}`;

    try {
        const response = await fetch(patchTargetUrl, {
            method: 'PATCH',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({ status: 'Refunded' })
        });

        if (!response.ok) throw new Error(`Database rejected status transition: ${response.status}`);
        
        alert("✨ Transaction row marked as Refunded.");
        if (typeof openAdminMasterConsole === 'function') await openAdminMasterConsole();

    } catch (err) {
        console.error("Fulfillment adjustment error:", err);
        alert("Sync interrupted: Unable to modify server rows.");
        actionBtn.disabled = false;
        actionBtn.innerHTML = `<i class="fas fa-hand-holding-usd"></i> Processed Refund`;
    }
}

async function executeAdminReverseCancellationPipeline(event, databaseRowId) {
    if (event) event.preventDefault();

    const doubleCheck = confirm("⚠️ Reverse Cancellation Confirmation:\nAre you sure you want to move this order back to active status?");
    if (!doubleCheck) return;

    const reverseBtn = event.currentTarget;
    reverseBtn.disabled = true;
    reverseBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Reversing...`;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const patchTargetUrl = `${sbUrl}/rest/v1/Orders?id=eq.${databaseRowId}`;

    try {
        const response = await fetch(patchTargetUrl, {
            method: 'PATCH',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
                status: 'Paid',
                cancel_reason: null,
                refund_phonepe: null
            })
        });

        if (!response.ok) throw new Error(`Database operation update rejected: ${response.status}`);
        
        alert("✨ Order restored to active queue.");
        if (typeof openAdminMasterConsole === 'function') await openAdminMasterConsole();

    } catch (err) {
        console.error("Reversal failure:", err);
        alert("Sync Error: Unable to update server rows.");
        reverseBtn.disabled = false;
        reverseBtn.innerHTML = `<i class="fas fa-undo-alt"></i> Move Back to Ordered`;
    }
}

function convertImageFileToWebP(fileObject) {
    return new Promise((resolve, reject) => {
        if (fileObject.type === 'image/webp') return resolve(fileObject);

        const imageFileReader = new FileReader();
        imageFileReader.readAsDataURL(fileObject);
        
        imageFileReader.onload = (event) => {
            const tempImgNode = new Image();
            tempImgNode.src = event.target.result;
            
            tempImgNode.onload = () => {
                const offScreenCanvas = document.createElement('canvas');
                const canvasContext = offScreenCanvas.getContext('2d');
                
                const MAX_LIMIT = 1920; 
                let targetWidth = tempImgNode.width;
                let targetHeight = tempImgNode.height;

                if (targetWidth > MAX_LIMIT || targetHeight > MAX_LIMIT) {
                    if (targetWidth > targetHeight) {
                        targetHeight = Math.round((targetHeight * MAX_LIMIT) / targetWidth);
                        targetWidth = MAX_LIMIT;
                    } else {
                        targetWidth = Math.round((targetWidth * MAX_LIMIT) / targetHeight);
                        targetHeight = MAX_LIMIT;
                    }
                }
                
                offScreenCanvas.width = targetWidth;
                offScreenCanvas.height = targetHeight;
                canvasContext.imageSmoothingEnabled = true;
                canvasContext.imageSmoothingQuality = 'high';
                canvasContext.drawImage(tempImgNode, 0, 0, targetWidth, targetHeight);
                
                offScreenCanvas.toBlob((webpBlobBinary) => {
                    if (!webpBlobBinary) return reject(new Error("Compression failed."));
                    const cleanFileName = fileObject.name.substring(0, fileObject.name.lastIndexOf('.')) || 'product_asset';
                    const compressedFile = new File([webpBlobBinary], `${cleanFileName}.webp`, { type: 'image/webp', lastModified: Date.now() });
                    resolve(compressedFile);
                }, 'image/webp', 0.90); 
            };
            tempImgNode.onerror = (err) => reject(err);
        };
        imageFileReader.onerror = (err) => reject(err);
    });
}

async function uploadProductImageToSupabaseStorage(fileObject) {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    
    let processedFileAsset = fileObject;
    try {
        processedFileAsset = await convertImageFileToWebP(fileObject);
    } catch (compressionError) {
        console.warn("⚠️ Compression fallback:", compressionError);
    }

    const safeBaseName = processedFileAsset.name.replace(/[^a-zA-Z0-9.]/g, '_');
    const uniqueFileSignature = `${Date.now()}_${safeBaseName}`;
    const encodedSignature = encodeURIComponent(uniqueFileSignature);
    const storageTargetBucketUrl = `${sbUrl}/storage/v1/object/product-images/${encodedSignature}`;

    const uploadResponse = await fetch(storageTargetBucketUrl, {
        method: 'POST',
        headers: {
            'apikey': sbKey,
            'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
            'Content-Type': processedFileAsset.type,
            'x-upsert': 'true'
        },
        body: processedFileAsset
    });

    if (!uploadResponse.ok) {
        const errorText = await uploadResponse.text();
        throw new Error(`Storage upload rejected: ${uploadResponse.status} - ${errorText}`);
    }

    return `${sbUrl}/storage/v1/object/public/product-images/${encodedSignature}`;
}

async function loadLiveCarouselDatabaseEngine() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const targetUrl = `${sbUrl}/rest/v1/Carousel?select=*&order=display_order.asc`;

    try {
        const response = await fetch(targetUrl, {
            method: 'GET',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        carouselRegistryCache = await response.json();
    } catch (err) {
        console.error("❌ Failed to load carousel registry:", err);
    }
}

async function handleAdminCarouselFormSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('carouselFormSubmitBtn');
    if (!submitBtn) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Processing...`;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const filePicker = document.getElementById('newCarouselFilePicker');
        if (!filePicker || filePicker.files.length === 0) {
            alert("Please select a campaign banner photo file asset.");
            submitBtn.disabled = false; 
            submitBtn.innerText = originalText;
            return;
        }

        const chosenFile = filePicker.files[0];
        const finalWebpUrl = await uploadProductImageToSupabaseStorage(chosenFile);

        const newSlidePayload = {
            title: document.getElementById('newCarouselTitleInput').value.trim(),
            display_order: parseInt(document.getElementById('newCarouselOrderInput').value) || 1,
            image_url: finalWebpUrl
        };

        const response = await fetch(`${sbUrl}/rest/v1/Carousel`, {
            method: 'POST',
            headers: { 
                'apikey': sbKey, 
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 
                'Content-Type': 'application/json', 
                'Prefer': 'return=minimal' 
            },
            body: JSON.stringify(newSlidePayload)
        });

        if (!response.ok) throw new Error("Supabase rejected payload object.");

        alert(`✨ Campaign slide posted as WebP: ${newSlidePayload.title}`);
        document.getElementById('adminCarouselCreatorForm').reset();
        await loadLiveCarouselDatabaseEngine(); 
        renderAdminCarouselConsoleGrid();       
        
    } catch (err) {
        console.error(err);
        alert("Pipeline Sync Interrupted: Verify network links.");
    } finally {
        submitBtn.disabled = false; 
        submitBtn.innerText = originalText;
    }
}

function renderAdminCarouselConsoleGrid() {
    const container = document.getElementById('adminCarouselListTableContainer');
    if (!container) return;

    if (carouselRegistryCache.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.8rem; color:#aaa; margin:20px 0;">No carousel slides created yet.</p>`;
        return;
    }

    container.innerHTML = `
        <table style="width:100%; min-width: 380px; border-collapse:collapse; font-size:0.82rem; text-align:left;">
            <thead>
                <tr style="background:#f4f4f7; color:#777; font-weight:700; border-bottom:1px solid #e8e8ef;">
                    <th style="padding:10px; width:60px;">Preview</th>
                    <th style="padding:10px;">Campaign Title</th>
                    <th style="padding:10px; width:60px; text-align:center;">Seq</th>
                    <th style="padding:10px; text-align:center; width:60px;">Action</th>
                </tr>
            </thead>
            <tbody>
                ${carouselRegistryCache.map(slide => `
                    <tr style="border-bottom:1px solid #f1f1f5;">
                        <td style="padding:10px; text-align:center; vertical-align:middle;">
                            <img src="${slide.image_url}" style="width:40px; height:25px; object-fit:cover; border-radius:2px; border:1px solid #e8e8ef;">
                        </td>
                        <td style="padding:10px; font-weight:600; color:#202c55; max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${slide.title}</td>
                        <td style="padding:10px; text-align:center; font-weight:700; color:#ff1493;">${slide.display_order}</td>
                        <td style="padding:10px; text-align:center; vertical-align:middle;">
                            <button onclick="executeAdminCarouselPurgePipeline(event, ${slide.id}, '${slide.title}')" style="background:transparent; border:none; color:#ff4444; cursor:pointer; font-size:0.9rem; display:inline-flex; align-items:center; justify-content:center; min-width:28px; min-height:28px;" title="Delete Campaign Slide">
                                <i class="far fa-trash-alt"></i>
                            </button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

async function executeAdminCarouselPurgePipeline(event, slideId, slideTitle) {
    if (event) event.stopPropagation();
    const verify = confirm(`Are you absolutely sure you want to delete campaign banner: "${slideTitle}"?`);
    if (!verify) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/Carousel?id=eq.${slideId}`, {
            method: 'DELETE',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}`, 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error("Deletion failed.");

        await loadLiveCarouselDatabaseEngine();
        renderAdminCarouselConsoleGrid();
    } catch (err) {
        console.error(err);
        alert("Unable to delete slide entry.");
    }
}

function openAdminCarouselConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminCarouselConsoleOverlay');
    if (overlay) {
        overlay.style.setProperty('display', 'flex', 'important');
        document.body.style.overflow = 'hidden';
        renderAdminCarouselConsoleGrid();
    }
}

function closeAdminCarouselConsoleOverlay() {
    const overlay = document.getElementById('adminCarouselConsoleOverlay');
    if (overlay) {
        overlay.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function appendNewVariantRowToAdminForm(existingData = null) {
    const container = document.getElementById('adminFormDynamicVariantsContainer');
    if (!container) return;

    const uniqueRowId = 'var-row-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const rowDiv = document.createElement('div');
    rowDiv.id = uniqueRowId;
    rowDiv.className = "admin-variant-input-row admin-variant-card";
    rowDiv.style.cssText = "background:#fafafa; border:1px solid #e8e8ef; border-radius:8px; padding:14px; margin-bottom:12px;";

    const NEW_VARIANT_DEFAULT_COLOR_PALETTE = ['#D4AF37', '#B76E79', '#C0C0C0', '#8C7853', '#9B111E', '#0F52BA', '#046307', '#F0EAD6'];
    const existingRowCount = container.children.length;

    const colorName = existingData ? (existingData.color_name || '') : '';
    const colorHex = existingData 
        ? (existingData.color_hex || '#202c55') 
        : NEW_VARIANT_DEFAULT_COLOR_PALETTE[existingRowCount % NEW_VARIANT_DEFAULT_COLOR_PALETTE.length];
    const sku = existingData ? (existingData.sku || '') : '';
    const origPrice = existingData && existingData.original_price ? existingData.original_price : '';
    const price = existingData ? (existingData.price || '') : '';
    const stock = existingData ? (existingData.stock || '0') : '0';
    const variantDatabaseId = existingData ? (existingData.id || '') : ''; 
    let existingVarGallery = (existingData && Array.isArray(existingData.gallery_media) && existingData.gallery_media.length > 0)
        ? existingData.gallery_media
        : [];
    if (existingVarGallery.length === 0 && existingData && existingData.image_url && existingData.image_url !== 'assets/placeholder.png') {
        existingVarGallery = [{ type: 'image', url: existingData.image_url }];
    }
    const vUrl1 = existingVarGallery[0]?.url || '';
    const vType1 = existingVarGallery[0]?.type || 'image';
    const vUrl2 = existingVarGallery[1]?.url || '';
    const vType2 = existingVarGallery[1]?.type || 'image';
    const vUrl3 = existingVarGallery[2]?.url || '';
    const vType3 = existingVarGallery[2]?.type || 'image';

    rowDiv.innerHTML = `
        <input type="hidden" class="v-db-id" value="${variantDatabaseId}">
        <input type="hidden" class="v-url1" value="${vUrl1}" data-media-type="${vType1}">
        <input type="hidden" class="v-url2" value="${vUrl2}" data-media-type="${vType2}">
        <input type="hidden" class="v-url3" value="${vUrl3}" data-media-type="${vType3}">
        <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px;">
            <input type="color" class="v-hex" value="${colorHex}" style="width:28px; height:28px; border:none; border-radius:50%; cursor:pointer;">
            <span style="font-size:0.75rem; font-weight:700; color:var(--purple-primary); text-transform:uppercase;">Color Variant Option</span>
            <button type="button" onclick="document.getElementById('${uniqueRowId}').remove()" style="margin-left:auto; background:transparent; border:none; color:#d9383a; font-size:0.72rem; font-weight:700; cursor:pointer;">
                <i class="fas fa-trash-alt"></i> Remove
            </button>
        </div>
        
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 12px;">
            <div>
                <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:4px;">Color Name</label>
                <input type="text" class="v-name" value="${colorName}" placeholder="e.g. Ruby Red" required style="width:100%; padding:8px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.8rem; outline:none;">
            </div>
            <div>
                <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:4px;">SKU</label>
                <input type="text" class="v-sku" value="${sku}" placeholder="SKU-001" required style="width:100%; padding:8px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.8rem; outline:none;">
            </div>
            <div>
                <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:4px;">Actual Price / MRP (₹)</label>
                <input type="number" class="v-orig-price" value="${origPrice}" placeholder="e.g. 5500" style="width:100%; padding:8px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.8rem; outline:none;">
            </div>
            <div>
                <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:4px;">Sale / Selling Price (₹)</label>
                <input type="number" class="v-price" value="${price}" placeholder="e.g. 4500" required style="width:100%; padding:8px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.8rem; outline:none;">
            </div>
            <div style="grid-column: 1 / -1;">
                <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:4px;">Stock Qty</label>
                <input type="number" class="v-stock" value="${stock}" placeholder="5" required style="width:100%; padding:8px; border:1px solid #e8e8ef; border-radius:4px; font-size:0.8rem; outline:none;">
            </div>
        </div>

        <!-- VARIANT MULTI-MEDIA FILE UPLOAD SLOTS -->
        <div style="background:#ffffff; border:1px dashed #cca43b; border-radius:6px; padding:10px; margin-top:8px;">
            <label style="font-size:0.65rem; font-weight:700; text-transform:uppercase; color:var(--purple-primary); display:block; margin-bottom:8px;">
                <i class="fas fa-images"></i> Variant Media Gallery
            </label>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
                <div>
                    <span style="font-size:0.58rem; font-weight:700; color:#555; display:block; margin-bottom:2px;">Cover Img</span>
                    <input type="file" class="v-slot1" accept="image/*" style="font-size:0.68rem; width:100%;">
                </div>
                <div>
                    <span style="font-size:0.58rem; font-weight:700; color:#555; display:block; margin-bottom:2px;">Angle Img</span>
                    <input type="file" class="v-slot2" accept="image/*" style="font-size:0.68rem; width:100%;">
                </div>
                <div>
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                        <span style="font-size:0.58rem; font-weight:700; color:#ff1493;">Highlight</span>
                        <div style="display:flex; gap:4px;">
                            <label style="font-size:0.55rem; font-weight:700;"><input type="radio" name="v_slot3Type_${uniqueRowId}" value="image" ${vType3 !== 'video' ? 'checked' : ''}> Img</label>
                            <label style="font-size:0.55rem; font-weight:700;"><input type="radio" name="v_slot3Type_${uniqueRowId}" value="video" ${vType3 === 'video' ? 'checked' : ''}> Vid</label>
                        </div>
                    </div>
                    <input type="file" class="v-slot3" accept="image/*,video/mp4,video/mov,video/webm" style="font-size:0.68rem; width:100%;">
                </div>
            </div>
        </div>
    `;

    container.appendChild(rowDiv);
}

function refreshVariantImagePreview(inputEl) {
    const preview = inputEl.closest('.admin-variant-card')?.querySelector('.variant-image-preview');
    if (!preview) return;
    const url = inputEl.value.trim();
    if (!url) { preview.innerHTML = `<i class="fas fa-image"></i>`; return; }
    const img = document.createElement('img');
    img.src = url;
    img.onerror = () => { preview.innerHTML = `<i class="fas fa-image"></i>`; };
    preview.innerHTML = '';
    preview.appendChild(img);
}

function runAdminOnlyPageSetup() {
    const adminFormNode = document.getElementById('masterJewelryAdminForm');
    if (adminFormNode) {
        adminFormNode.addEventListener("submit", async (e) => {
            e.preventDefault();
            
            const submitBtn = document.getElementById('formSubmitActionBtn');
            const originalButtonText = submitBtn.innerText;
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<i class="fas fa-circle-notch fa-spin"></i> Processing...`;

            const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
            const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
            
            // 1. Process Main/Parent Top-Level Media Slots
            const galleryMediaPayload = [];

            const slot1El = document.getElementById('formMediaSlot1');
            const slot2El = document.getElementById('formMediaSlot2');
            const slot3El = document.getElementById('formMediaSlot3');
            const isSlot3Video = document.querySelector('input[name="slot3Type"]:checked')?.value === 'video';

            const [res1, res2, slot3Res] = await Promise.all([
                uploadMediaSlotToSupabase(slot1El, 'image'),
                uploadMediaSlotToSupabase(slot2El, 'image'),
                uploadMediaSlotToSupabase(slot3El, isSlot3Video ? 'video' : 'image')
            ]);

            const existingUrl1 = document.getElementById('formMediaUrl1')?.value?.trim();
            const existingUrl2 = document.getElementById('formMediaUrl2')?.value?.trim();
            const existingUrl3 = document.getElementById('formMediaUrl3')?.value?.trim();

            if (res1) galleryMediaPayload.push(res1);
            else if (existingUrl1) galleryMediaPayload.push({ type: 'image', url: existingUrl1 });

            if (res2) galleryMediaPayload.push(res2);
            else if (existingUrl2) galleryMediaPayload.push({ type: 'image', url: existingUrl2 });

            if (slot3Res) galleryMediaPayload.push(slot3Res);
            else if (existingUrl3) galleryMediaPayload.push({ type: isSlot3Video ? 'video' : 'image', url: existingUrl3 });

            const customHeaders = {
                'apikey': sbKey,
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=representation'
            };

            try {
                const editingTargetRowId = document.getElementById('formActionProductId').value;
                const isEditOperationMode = editingTargetRowId !== "";
                const assignedProductId = isEditOperationMode ? parseInt(editingTargetRowId) : parseInt(document.getElementById('formProductId').value);

                const variantRows = document.querySelectorAll('.admin-variant-input-row');
                const rawSingleOrigPrice = document.getElementById('formProductOriginalPrice')?.value?.trim();
                let baseOriginalPrice = rawSingleOrigPrice ? (parseFloat(rawSingleOrigPrice) || null) : null;
                let baseCatalogPrice = parseFloat(document.getElementById('formProductPrice').value) || 0;
                let baseCatalogStock = parseInt(document.getElementById('formProductStock').value) || 0;

                if (variantRows.length > 0) {
                    const firstVarOrigRaw = variantRows[0].querySelector('.v-orig-price')?.value?.trim();
                    baseOriginalPrice = firstVarOrigRaw ? (parseFloat(firstVarOrigRaw) || null) : null;
                    baseCatalogPrice = parseFloat(variantRows[0].querySelector('.v-price').value) || baseCatalogPrice;
                    baseCatalogStock = parseInt(variantRows[0].querySelector('.v-stock').value) || baseCatalogStock;
                }

                const computedStatusFlag = baseCatalogStock <= 0 ? "sold" : "available";

                const parentProductPayload = {
                    id: assignedProductId,
                    title: document.getElementById('formProductTitle').value.trim(),
                    category: document.getElementById('formProductCategory').value,
                    original_price: baseOriginalPrice,
                    badge: baseCatalogStock <= 0 ? "Sold Out" : document.getElementById('formProductBadge').value.trim(),
                    status: computedStatusFlag,
                    description: document.getElementById('formProductDesc').value.trim(),
                    style: document.getElementById('formProductStyle').value,
                    gallery_media: galleryMediaPayload
                };

                let parentRequestUrl = `${sbUrl}/rest/v1/products`;
                let parentMethod = 'POST';

                if (isEditOperationMode) {
                    parentRequestUrl += `?id=eq.${editingTargetRowId}`;
                    parentMethod = 'PATCH';
                }

                const parentResponse = await fetch(parentRequestUrl, {
                    method: parentMethod,
                    headers: customHeaders,
                    body: JSON.stringify(parentProductPayload)
                });

                if (!parentResponse.ok) throw new Error("Supabase master product registration rejected.");

                if (isEditOperationMode) {
                    await fetch(`${sbUrl}/rest/v1/product_variants?product_id=eq.${assignedProductId}`, {
                        method: 'DELETE',
                        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${getCurrentAdminAccessToken()}` }
                    });
                }

                // 2. Process Variant Batch Payload Array
                const variationsBatchPayloadArray = [];

                if (variantRows.length > 0) {
                    for (const row of variantRows) {
                        const vSlot1 = row.querySelector('.v-slot1');
                        const vSlot2 = row.querySelector('.v-slot2');
                        const vSlot3 = row.querySelector('.v-slot3');
                        
                        // Extract row-specific radio choice for Slot 3
                        const vSlot3Radio = row.querySelector('input[type="radio"]:checked');
                        const isVSlot3Video = vSlot3Radio ? vSlot3Radio.value === 'video' : false;

                        // Upload variant-level media files
                        const [vRes1, vRes2, vRes3] = await Promise.all([
                            uploadMediaSlotToSupabase(vSlot1, 'image'),
                            uploadMediaSlotToSupabase(vSlot2, 'image'),
                            uploadMediaSlotToSupabase(vSlot3, isVSlot3Video ? 'video' : 'image')
                        ]);

                        const existingVUrl1 = row.querySelector('.v-url1')?.value?.trim();
                        const existingVUrl2 = row.querySelector('.v-url2')?.value?.trim();
                        const existingVUrl3 = row.querySelector('.v-url3')?.value?.trim();

                        const variantGallery = [];
                        if (vRes1) variantGallery.push(vRes1);
                        else if (existingVUrl1) variantGallery.push({ type: 'image', url: existingVUrl1 });

                        if (vRes2) variantGallery.push(vRes2);
                        else if (existingVUrl2) variantGallery.push({ type: 'image', url: existingVUrl2 });

                        if (vRes3) variantGallery.push(vRes3);
                        else if (existingVUrl3) variantGallery.push({ type: isVSlot3Video ? 'video' : 'image', url: existingVUrl3 });

                        // Fallback to top-level gallery if no variant media was uploaded
                        const finalVariantGallery = variantGallery.length > 0 ? variantGallery : galleryMediaPayload;
                        const coverImgUrl = finalVariantGallery.find(m => m.type === 'image')?.url || 'assets/placeholder.png';

                        const vOrigRaw = row.querySelector('.v-orig-price')?.value?.trim();
                        const vOrigPrice = vOrigRaw ? (parseFloat(vOrigRaw) || null) : null;

                        variationsBatchPayloadArray.push({
                            product_id: assignedProductId,
                            color_name: row.querySelector('.v-name').value.trim(),
                            color_hex: row.querySelector('.v-hex').value,
                            sku: row.querySelector('.v-sku').value.trim().toUpperCase(),
                            original_price: vOrigPrice,
                            price: parseFloat(row.querySelector('.v-price').value) || 0,
                            stock: parseInt(row.querySelector('.v-stock').value) || 0,
                            image_url: coverImgUrl,
                            gallery_media: finalVariantGallery,
                            status: parseInt(row.querySelector('.v-stock').value) <= 0 ? 'sold' : 'active'
                        });
                    }
                } else {
                    // Single Product (No Variants)
                    const coverImgUrl = galleryMediaPayload.find(m => m.type === 'image')?.url || 'assets/placeholder.png';

                    variationsBatchPayloadArray.push({
                        product_id: assignedProductId,
                        color_name: 'Standard',
                        color_hex: '#202c55',
                        sku: `SKU-${assignedProductId}-STD`,
                        original_price: baseOriginalPrice,
                        price: baseCatalogPrice,
                        stock: baseCatalogStock,
                        image_url: coverImgUrl,
                        gallery_media: galleryMediaPayload,
                        status: baseCatalogStock <= 0 ? 'sold' : 'active'
                    });
                }

                const variantResponse = await fetch(`${sbUrl}/rest/v1/product_variants`, {
                    method: 'POST',
                    headers: {
                        'apikey': sbKey,
                        'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(variationsBatchPayloadArray)
                });

                if (!variantResponse.ok) throw new Error("Variant rows population execution failed.");

                alert(`✨ Database sync complete for item #${assignedProductId}`);
                closeAdminFormVaultModal();
                await loadProductDatabaseEngine();
                if (typeof renderInventoryTable === 'function') renderInventoryTable();
                if (typeof updateAdminDashboardKpiCards === 'function') await updateAdminDashboardKpiCards();

            } catch (error) {
                console.error("Write error:", error);
                alert("Database transaction was interrupted.");
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerText = originalButtonText;
            }
        });
    }

    loadLiveCarouselDatabaseEngine();
}

async function uploadMediaSlotToSupabase(fileInputEl, forcedType = 'image') {
    if (!fileInputEl || fileInputEl.files.length === 0) return null;

    const file = fileInputEl.files[0];
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    let processableFile = file;
    const isVideo = forcedType === 'video' || file.type.startsWith('video/');

    // Convert image to WebP; skip conversion if it's a video file
    if (!isVideo && file.type.startsWith('image/')) {
        try {
            processableFile = await convertImageFileToWebP(file);
        } catch (err) {
            console.warn("WebP compression fallback triggered:", err);
        }
    }

    const safeName = processableFile.name.replace(/[^a-zA-Z0-9.]/g, '_');
    const signature = `${Date.now()}_${safeName}`;
    const encodedSignature = encodeURIComponent(signature);
    const bucketEndpoint = `${sbUrl}/storage/v1/object/product-images/${encodedSignature}`;

    const response = await fetch(bucketEndpoint, {
        method: 'POST',
        headers: {
            'apikey': sbKey,
            'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
            'Content-Type': processableFile.type,
            'x-upsert': 'true'
        },
        body: processableFile
    });

    if (!response.ok) {
        throw new Error(`Media storage upload failed: ${response.status}`);
    }

    const publicUrl = `${sbUrl}/storage/v1/object/public/product-images/${encodedSignature}`;
    return {
        type: isVideo ? 'video' : 'image',
        url: publicUrl
    };
}

function renderQuickViewGallery(product) {
    const mainFrame = document.getElementById('qvMainMediaFrame');
    const thumbTrack = document.getElementById('qvThumbnailTrack');
    if (!mainFrame || !thumbTrack) return;

    // Use current variant or parent gallery media
    const activeVariant = window.activeVariantSelection;
    let mediaList = (activeVariant && activeVariant.gallery_media && activeVariant.gallery_media.length > 0)
        ? activeVariant.gallery_media
        : (product.gallery_media || []);

    // Fallback: If no gallery array exists, construct one from single image
    if (mediaList.length === 0) {
        mediaList = [{ type: 'image', url: (activeVariant ? activeVariant.image_url : product.image) || 'assets/placeholder.png' }];
    }

    thumbTrack.innerHTML = '';

    // Function to swap main preview box content
    const switchMainView = (mediaItem) => {
        if (mediaItem.type === 'video') {
            mainFrame.innerHTML = `
                <video src="${mediaItem.url}" autoplay loop muted playsinline controls style="width: 100%; height: 100%; object-fit: cover;"></video>
            `;
        } else {
            mainFrame.innerHTML = `
                <img id="qvImage" src="${mediaItem.url}" style="width: 100%; height: 100%; object-fit: cover;">
            `;
        }
    };

    // Render initial cover image/video
    switchMainView(mediaList[0]);

    // Build thumbnails
    mediaList.forEach((item, idx) => {
        const thumb = document.createElement('div');
        thumb.style.cssText = `width: 50px; height: 50px; min-width: 50px; border-radius: 4px; overflow: hidden; border: 2px solid ${idx === 0 ? '#202c55' : '#e8e8ef'}; cursor: pointer; position: relative;`;

        if (item.type === 'video') {
            thumb.innerHTML = `
                <video src="${item.url}#t=0.5" preload="metadata" style="width:100%; height:100%; object-fit:cover;"></video>
                <i class="fas fa-play" style="position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); color:#fff; font-size:0.65rem; background:rgba(0,0,0,0.5); padding:4px; border-radius:50%;"></i>
            `;
        } else {
            thumb.innerHTML = `<img src="${item.url}" style="width:100%; height:100%; object-fit:cover;">`;
        }

        thumb.onclick = () => {
            Array.from(thumbTrack.children).forEach(t => t.style.borderColor = '#e8e8ef');
            thumb.style.borderColor = '#202c55';
            switchMainView(item);
        };

        thumbTrack.appendChild(thumb);
    });
}

// =========================================================================
// ANNOUNCEMENT RIBBON MARQUEE MODULE (admin side)
// Stored as a JSON array under SiteSettings['announcement_ribbon_items']
// =========================================================================

const DEFAULT_ANNOUNCEMENT_RIBBON_ITEMS = [
    "Exquisite Artisan Collection",
    "Complimentary Gift On Orders Over ₹1,000",
    "Free Shipping Pan-India Over ₹1,000",
    "Use Code ANGEL10 For 10% Off Your First Order",
    "Bespoke Concierge WhatsApp Support"
];

function getAnnouncementRibbonItemsList() {
    const raw = siteSettingsRegistryCache.announcement_ribbon_items;
    if (!raw) return [...DEFAULT_ANNOUNCEMENT_RIBBON_ITEMS];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [...DEFAULT_ANNOUNCEMENT_RIBBON_ITEMS];
    } catch (e) {
        return [...DEFAULT_ANNOUNCEMENT_RIBBON_ITEMS];
    }
}

async function saveAnnouncementRibbonItemsList(itemsArray) {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const serialized = JSON.stringify(itemsArray);

    const response = await fetch(`${sbUrl}/rest/v1/SiteSettings`, {
        method: 'POST',
        headers: {
            'apikey': sbKey,
            'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
            'Content-Type': 'application/json',
            'Prefer': 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify({ key: 'announcement_ribbon_items', value: serialized })
    });

    if (!response.ok) throw new Error("Supabase rejected the ribbon update.");
    siteSettingsRegistryCache.announcement_ribbon_items = serialized;
}

function renderAdminRibbonList() {
    const container = document.getElementById('adminRibbonListContainer');
    if (!container) return;

    const items = getAnnouncementRibbonItemsList();
    if (items.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.8rem; color:#aaa; margin:20px 0;">No ribbon messages active. Add one on the right to display the ribbon.</p>`;
        return;
    }

    const escapeHtml = str => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    container.innerHTML = items.map((text, idx) => `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; background:#ffffff; border:1px solid #e8e8ef; border-radius:6px; padding:10px 12px; margin-bottom:8px;">
            <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
                <span style="color:#cca43b; font-size:0.75rem; flex-shrink:0;">✦</span>
                <span style="font-size:0.8rem; font-weight:600; color:var(--purple-primary); word-break:break-word;">${escapeHtml(text)}</span>
            </div>
            <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
                <button type="button" onclick="moveAnnouncementRibbonItem(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} style="background:transparent; border:1px solid #e8e8ef; border-radius:4px; width:26px; height:26px; color:#6e6d7a; cursor:${idx === 0 ? 'not-allowed' : 'pointer'}; opacity:${idx === 0 ? '0.35' : '1'};" title="Move Up">
                    <i class="fas fa-arrow-up" style="font-size:0.65rem;"></i>
                </button>
                <button type="button" onclick="moveAnnouncementRibbonItem(${idx}, 1)" ${idx === items.length - 1 ? 'disabled' : ''} style="background:transparent; border:1px solid #e8e8ef; border-radius:4px; width:26px; height:26px; color:#6e6d7a; cursor:${idx === items.length - 1 ? 'not-allowed' : 'pointer'}; opacity:${idx === items.length - 1 ? '0.35' : '1'};" title="Move Down">
                    <i class="fas fa-arrow-down" style="font-size:0.65rem;"></i>
                </button>
                <button type="button" onclick="editAnnouncementRibbonItem(${idx})" style="background:transparent; border:1px solid #e8e8ef; border-radius:4px; width:26px; height:26px; color:var(--purple-primary); cursor:pointer;" title="Edit Text">
                    <i class="fas fa-pen" style="font-size:0.65rem;"></i>
                </button>
                <button type="button" onclick="deleteAnnouncementRibbonItem(${idx})" style="background:transparent; border:1px solid #f0c9cb; border-radius:4px; width:26px; height:26px; color:#d9383a; cursor:pointer;" title="Delete">
                    <i class="fas fa-trash-alt" style="font-size:0.65rem;"></i>
                </button>
            </div>
        </div>
    `).join('');
}

async function handleAdminRibbonAddSubmit(event) {
    event.preventDefault();
    const inputEl = document.getElementById('newRibbonTextInput');
    const submitBtn = document.getElementById('ribbonFormSubmitBtn');
    const text = inputEl ? inputEl.value.trim() : '';
    if (!text) return;

    const originalText = submitBtn.innerText;
    submitBtn.disabled = true;
    submitBtn.innerText = 'Saving...';

    try {
        const items = getAnnouncementRibbonItemsList();
        items.push(text);
        await saveAnnouncementRibbonItemsList(items);
        inputEl.value = '';
        renderAdminRibbonList();
    } catch (err) {
        console.error(err);
        alert("Could not save ribbon message. Make sure the SiteSettings table exists in Supabase.");
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerText = originalText;
    }
}

async function editAnnouncementRibbonItem(index) {
    const items = getAnnouncementRibbonItemsList();
    if (index < 0 || index >= items.length) return;
    const updated = prompt("Edit announcement text:", items[index]);
    if (updated === null) return;
    const trimmed = updated.trim();
    if (!trimmed) return;

    try {
        items[index] = trimmed;
        await saveAnnouncementRibbonItemsList(items);
        renderAdminRibbonList();
    } catch (err) {
        console.error(err);
        alert("Could not update ribbon message.");
    }
}

async function moveAnnouncementRibbonItem(index, direction) {
    const items = getAnnouncementRibbonItemsList();
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= items.length) return;

    const temp = items[index];
    items[index] = items[targetIdx];
    items[targetIdx] = temp;

    try {
        await saveAnnouncementRibbonItemsList(items);
        renderAdminRibbonList();
    } catch (err) {
        console.error(err);
        alert("Could not reorder ribbon messages.");
    }
}

async function deleteAnnouncementRibbonItem(index) {
    const items = getAnnouncementRibbonItemsList();
    if (index < 0 || index >= items.length) return;
    if (!confirm(`Remove "${items[index]}" from the announcement ribbon?`)) return;

    items.splice(index, 1);
    try {
        await saveAnnouncementRibbonItemsList(items);
        renderAdminRibbonList();
    } catch (err) {
        console.error(err);
        alert("Could not delete ribbon message.");
    }
}

function openAdminRibbonConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminRibbonConsoleOverlay');
    if (overlay) overlay.style.display = 'flex';
    renderAdminRibbonList();
}

function closeAdminRibbonConsoleOverlay() {
    const overlay = document.getElementById('adminRibbonConsoleOverlay');
    if (overlay) overlay.style.display = 'none';
}


// =========================================================================
// CUSTOMER REVIEWS MODERATION MODULE (admin side)
// Reads & deletes directly from Supabase Feedback table
// =========================================================================

let adminReviewsRegistryCache = [];

async function loadAdminReviewsRegistry() {
    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;
    const targetUrl = `${sbUrl}/rest/v1/Feedback?select=*&order=created_at.desc`;

    try {
        const response = await fetch(targetUrl, {
            method: 'GET',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${sbKey}`,
                'Content-Type': 'application/json'
            }
        });
        if (!response.ok) throw new Error(`Supabase returned code: ${response.status}`);
        adminReviewsRegistryCache = await response.json();
    } catch (err) {
        console.error("❌ Failed to load customer reviews:", err);
        adminReviewsRegistryCache = [];
    }
}

function renderAdminReviewsGrid() {
    const container = document.getElementById('adminReviewsTableContainer');
    if (!container) return;

    const searchQuery = (document.getElementById('adminReviewsSearchInput')?.value || '').trim().toLowerCase();
    const ratingFilter = document.getElementById('adminReviewsRatingFilter')?.value || 'all';

    let filtered = adminReviewsRegistryCache.filter(rev => {
        const ratingNum = parseInt(rev.rating) || 5;
        if (ratingFilter === 'low' && ratingNum > 2) return false;
        if (ratingFilter === '3' && ratingNum !== 3) return false;
        if (ratingFilter === 'high' && ratingNum < 4) return false;

        if (searchQuery) {
            const matchedProd = (productDatabase || []).find(p => p.id === parseInt(rev.product_id));
            const prodTitle = matchedProd ? matchedProd.title : '';
            const haystack = `${rev.name || ''} ${rev.review || ''} ${prodTitle}`.toLowerCase();
            if (!haystack.includes(searchQuery)) return false;
        }
        return true;
    });

    if (filtered.length === 0) {
        container.innerHTML = `<p style="text-align:center; font-size:0.82rem; color:#8a8da0; padding:30px 16px; margin:0;">No customer reviews match the current filter.</p>`;
        return;
    }

    const escapeHtml = str => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    container.innerHTML = `
        <table style="width:100%; min-width: 620px; border-collapse:collapse; font-size:0.82rem; text-align:left; background:#ffffff;">
            <thead>
                <tr style="background:#f4f4f7; color:var(--text-muted); font-weight:700; border-bottom:1px solid #e8e8ef; font-size:0.7rem; text-transform:uppercase;">
                    <th style="padding:11px 12px;">Reviewer</th>
                    <th style="padding:11px 12px;">Product</th>
                    <th style="padding:11px 12px; width:100px;">Rating</th>
                    <th style="padding:11px 12px;">Review</th>
                    <th style="padding:11px 12px; width:95px;">Date</th>
                    <th style="padding:11px 12px; text-align:center; width:70px;">Delete</th>
                </tr>
            </thead>
            <tbody>
                ${filtered.map(rev => {
                    const ratingNum = Math.max(1, Math.min(5, parseInt(rev.rating) || 5));
                    const starsStr = '★'.repeat(ratingNum) + '☆'.repeat(5 - ratingNum);
                    const starColor = ratingNum <= 2 ? '#d9383a' : '#cca43b';
                    const matchedProd = (productDatabase || []).find(p => p.id === parseInt(rev.product_id));
                    const prodLabel = matchedProd ? matchedProd.title : (rev.product_id ? `Product #${rev.product_id}` : 'General');
                    const dateLabel = rev.created_at ? new Date(rev.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
                    const safeName = String(rev.name || 'Anonymous').replace(/'/g, "\'");

                    return `
                    <tr style="border-bottom:1px solid #f1f1f5; vertical-align:top;">
                        <td style="padding:11px 12px; font-weight:700; color:var(--purple-primary); white-space:nowrap;">${escapeHtml(rev.name || 'Anonymous')}</td>
                        <td style="padding:11px 12px; font-size:0.76rem; color:#4a4a5a; max-width:150px;">${escapeHtml(prodLabel)}</td>
                        <td style="padding:11px 12px; color:${starColor}; font-size:0.85rem; letter-spacing:1px; white-space:nowrap;">${starsStr}</td>
                        <td style="padding:11px 12px; font-size:0.78rem; color:#333; line-height:1.45; max-width:260px; word-break:break-word;">"${escapeHtml(rev.review || '')}"</td>
                        <td style="padding:11px 12px; font-size:0.72rem; color:#8a8da0; white-space:nowrap;">${dateLabel}</td>
                        <td style="padding:11px 12px; text-align:center;">
                            <button type="button" onclick="executeAdminReviewDeletePipeline(event, ${rev.id}, '${safeName}')" style="background:transparent; border:1px solid #f0c9cb; border-radius:6px; width:30px; height:30px; color:#d9383a; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;" title="Delete Review">
                                <i class="far fa-trash-alt"></i>
                            </button>
                        </td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>
    `;
}

async function executeAdminReviewDeletePipeline(event, reviewId, reviewerName) {
    if (event) event.stopPropagation();
    if (!confirm(`Permanently delete the review by "${reviewerName}"? This cannot be undone.`)) return;

    const sbUrl = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_URL;
    const sbKey = ANGEL_STORE_CONFIG.DATABASE.SUPABASE_ANON_KEY;

    try {
        const response = await fetch(`${sbUrl}/rest/v1/Feedback?id=eq.${reviewId}`, {
            method: 'DELETE',
            headers: {
                'apikey': sbKey,
                'Authorization': `Bearer ${getCurrentAdminAccessToken()}`,
                'Content-Type': 'application/json'
            }
        });
        if (!response.ok) throw new Error(`Supabase rejected delete: ${response.status}`);

        adminReviewsRegistryCache = adminReviewsRegistryCache.filter(r => r.id !== reviewId);
        renderAdminReviewsGrid();
    } catch (err) {
        console.error("Failed to delete review:", err);
        alert("Unable to delete this review from Supabase. Please verify your admin session.");
    }
}

async function openAdminReviewsConsoleOverlay(event) {
    if (event) event.preventDefault();
    const overlay = document.getElementById('adminReviewsConsoleOverlay');
    const container = document.getElementById('adminReviewsTableContainer');
    if (overlay) overlay.style.display = 'flex';
    if (container) {
        container.innerHTML = `<p style="text-align:center; font-size:0.82rem; color:#8a8da0; padding:24px; margin:0;"><i class="fas fa-spinner fa-spin"></i> Loading customer reviews...</p>`;
    }
    await loadAdminReviewsRegistry();
    renderAdminReviewsGrid();
}

function closeAdminReviewsConsoleOverlay() {
    const overlay = document.getElementById('adminReviewsConsoleOverlay');
    if (overlay) overlay.style.display = 'none';
}


function buildCourierTrackingUrl(courierName, waybillNo) {
    const c = String(courierName || '').trim().toLowerCase();
    const wb = encodeURIComponent(String(waybillNo || '').trim());
    if (!wb || wb === 'N%2FA') return '';
    if (c.includes('dtdc')) return `https://www.dtdc.in/tracking/tracking_results.asp?Ttype=awb_no&strAWBNo=${wb}&submit=Track`;
    if (c.includes('delhivery')) return `https://www.delhivery.com/track/package/${wb}`;
    if (c.includes('blue dart') || c.includes('bluedart')) return `https://www.bluedart.com/tracking/${wb}`;
    return '';
}

function buildOrderWhatsAppLink(order) {
    const ordPhone = String(order.phone || '').replace(/[^0-9]/g, '');
    const ordClientName = order.customer_name || 'Customer';
    const ordPaymentId = order.payment_id || 'N/A';
    const isShipped = String(order.status || '').trim().toLowerCase() === 'shipped';

    if (isShipped) {
        const courier = order.Courier || order.courier || 'Courier Partner';
        const waybill = order['Tracking Number'] || order.tracking_number || 'N/A';
        const trackUrl = buildCourierTrackingUrl(courier, waybill);
        let msg = `Hello ${ordClientName} ✨

Good news! Your *Angel Jewellery* order (Ref: *${ordPaymentId}*) has been shipped.

`;
        msg += `🚚 *Courier Partner:* ${courier}
`;
        msg += `📦 *Tracking / Waybill No:* \`${waybill}\`
`;
        if (trackUrl) {
            msg += `🔗 *Track Live:* ${trackUrl}
`;
        }
        msg += `
Thank you for shopping with Angel Jewellery!`;
        return `https://wa.me/${ordPhone}?text=${encodeURIComponent(msg)}`;
    }

    const clientMessage = `Hello ${ordClientName},

Your Angel Jewellery order (Ref: ${ordPaymentId}) status update! ✨`;
    return `https://wa.me/${ordPhone}?text=${encodeURIComponent(clientMessage)}`;
}

function openAdminPackingSlipModal(paymentId) {
    const order = (adminOrdersCache || []).find(o => String(o.payment_id) === String(paymentId));
    const modal = document.getElementById('adminPackingSlipModal');
    const bodyEl = document.getElementById('adminPackingSlipBody');
    if (!order || !modal || !bodyEl) return;

    const escapeHtml = str => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const itemNames = String(order.order_items || '').split(',').map(s => s.trim()).filter(Boolean);
    const itemImgs = String(order.order_images || '').split(',').map(s => s.trim());
    const ordTotal = typeof order.total_amount === 'number' ? formatCurrency(order.total_amount) : (order.total_amount || '₹0');

    const rowsHtml = itemNames.map((itemStr, idx) => {
        let title = itemStr;
        let qty = '1';
        const m = itemStr.match(/\(x(\d+)\)/);
        if (m) {
            title = itemStr.replace(m[0], '').trim();
            qty = m[1];
        }
        const imgSrc = itemImgs[idx] || 'assets/placeholder.png';
        return `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px dashed #e8e8ef;">
                <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                    <img src="${escapeHtml(imgSrc)}" onerror="this.src='assets/placeholder.png'" style="width:36px; height:36px; object-fit:cover; border-radius:4px; border:1px solid #e8e8ef; flex-shrink:0;">
                    <span style="font-size:0.8rem; font-weight:600; color:#111116;">${escapeHtml(title)}</span>
                </div>
                <span style="font-size:0.78rem; font-weight:700; color:#202c55; white-space:nowrap;">×${escapeHtml(qty)}</span>
            </div>
        `;
    }).join('');

    bodyEl.innerHTML = `
        <div style="border:2px solid #202c55; border-radius:8px; padding:18px; background:#ffffff;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; border-bottom:1px solid #e8e8ef; padding-bottom:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:1.05rem; font-weight:800; color:#202c55; letter-spacing:1px;">ANGEL JEWELLERY</div>
                    <div style="font-size:0.66rem; font-weight:700; color:#8a8da0; text-transform:uppercase; letter-spacing:0.6px;">Dispatch & Packing Slip • Hyderabad</div>
                </div>
                <div style="text-align:right; font-size:0.72rem; color:#4a4a5a;">
                    <div><strong>Ref:</strong> #${escapeHtml(order.payment_id || 'N/A')}</div>
                    <div>${escapeHtml(order.Date || '')}</div>
                </div>
            </div>

            <div style="background:#fafafa; border:1px solid #e8e8ef; border-radius:6px; padding:12px; margin-bottom:14px;">
                <div style="font-size:0.64rem; font-weight:700; text-transform:uppercase; color:#8a8da0; margin-bottom:4px;">Deliver To</div>
                <div style="font-size:0.95rem; font-weight:700; color:#111116;">${escapeHtml(order.customer_name || 'Customer')}</div>
                <div style="font-size:0.8rem; font-weight:600; color:#202c55; margin:2px 0 6px;">📞 +91 ${escapeHtml(String(order.phone || '').replace(/^91/, ''))}</div>
                <div style="font-size:0.8rem; color:#333; line-height:1.45;">${escapeHtml(order.address || '')}</div>
            </div>

            <div style="margin-bottom:14px;">
                <div style="font-size:0.64rem; font-weight:700; text-transform:uppercase; color:#8a8da0; margin-bottom:4px;">Items to Pack</div>
                ${rowsHtml}
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding-top:10px; border-top:1px solid #e8e8ef; font-size:0.85rem; font-weight:700; color:#202c55;">
                <span>Order Total (${escapeHtml(order.status || 'Paid')})</span>
                <span>${escapeHtml(ordTotal)}</span>
            </div>
        </div>
    `;

    modal.style.setProperty('display', 'flex', 'important');
    document.body.style.overflow = 'hidden';
}

function closeAdminPackingSlipModal() {
    const modal = document.getElementById('adminPackingSlipModal');
    if (modal) {
        modal.style.setProperty('display', 'none', 'important');
        document.body.style.overflow = '';
    }
}

function printAdminPackingSlip() {
    const slipHtml = document.getElementById('adminPackingSlipBody')?.innerHTML;
    if (!slipHtml) return;
    const printWin = window.open('', '_blank', 'width=520,height=680');
    if (!printWin) {
        alert("Please allow pop-ups in your browser to print the packing slip.");
        return;
    }
    printWin.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Packing Slip — Angel Jewellery</title>
            <style>
                body { font-family: 'Montserrat', Arial, sans-serif; margin: 20px; color: #111116; }
                @media print { body { margin: 0; } }
            </style>
        </head>
        <body>${slipHtml}<script>window.onload=function(){window.print();}<\/script></body>
        </html>
    `);
    printWin.document.close();
}

function ensureWaistBeltOptionInCategorySelect() {
    const sel = document.getElementById('formProductCategory');
    if (!sel) return;
    const exists = Array.from(sel.options).some(opt => opt.value.trim().toLowerCase() === 'waist belt');
    if (!exists) {
        const opt = document.createElement('option');
        opt.value = 'Waist Belt';
        opt.textContent = 'Waist Belt';
        sel.appendChild(opt);
    }
}
function ensureMangalasutraOptionInCategorySelect() {
    const sel = document.getElementById('formProductCategory');
    if (!sel) return;
    const exists = Array.from(sel.options).some(opt => opt.value.trim().toLowerCase() === 'mangalasutra');
    if (!exists) {
        const opt = document.createElement('option');
        opt.value = 'Mangalasutra';
        opt.textContent = 'Mangalasutra';
        sel.appendChild(opt);
    }
}