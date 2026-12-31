import {
  OFFICIAL_ITEMS,
  CALENDAR_HOUR_KEYS,
  PROBATION_ITEMS,
  ALLOWANCE_ITEMS,
  getTodayMonthKey,
  shiftMonthKey,
  formatMonthLabel,
  getStandardHoursForMonth,
  createSmartMonthRecord,
  normalizeCalendarDays,
  ensureMonthIntegrity,
  getDayData,
  hasWorkHours,
  calculateMonth,
  calculateGoal,
  summarizeCalendarMonth,
  calculateDailyTimeline,
  fmtNum,
  fmtVND,
  fmtCompactVND,
  shortName,
  escapeHtml,
  csvCell
} from './calculator.js';

import {
  FirebaseSyncService,
  buildDatabaseRulesJson,
  normalizeLoginIdentifier,
  formatAccountIdentifier,
  formatAuthError,
  detectEmbeddedWebView
} from './firebase-sync.js';

// ==========================================================================
// Inline SVG Icons (avoiding repeated full-DOM lucide rescans on updates)
// ==========================================================================
const SVG_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
const SVG_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

const TAB_META = {
  dashboard: { title: 'Bảng Tính Lương', mobileLabel: 'Bảng Lương' },
  calendar: { title: 'Bảng Chấm Công', mobileLabel: 'Chấm Công' },
  payslip: { title: 'Phiếu Lương Bản In', mobileLabel: 'Phiếu In' },
  analytics: { title: 'Phân Tích & Mục Tiêu', mobileLabel: 'Phân Tích' }
};

// ==========================================================================
// Application State
// ==========================================================================
let currentEmpId = localStorage.getItem('DOBEST_CURRENT_EMP') || 'DB0351';
let employeesList = {};
let state = { currentMonth: getTodayMonthKey(), monthsData: {} };
let unsavedMonths = new Set();

let currentTab = 'dashboard';
let hourFilterMode = 'all'; // 'all' | 'active'
let calendarMoneyMode = localStorage.getItem('DOBEST_CAL_MONEY_MODE') || 'daily'; // 'daily' | 'cumulative'
let isInitialLoad = true;
let dataReady = false;       // true once data for currentEmpId is loaded from Firebase
let isOfflineFallback = false;
let loadToken = 0;

// Auth, Role & Admin Management State
let authUser = null;
let authRole = 'signed_out'; // 'signed_out' | 'unapproved' | 'member' | 'admin'
let dbPrivacyStatus = 'unknown'; // 'private' | 'public' | 'unknown'
let linkedEmpId = null;
let pendingAccessRequest = null;
let pendingSignupProfile = null;
let authFormMode = 'login'; // 'login' | 'register'
let adminRequestsMap = {};
let adminLinksMap = {};
let adminUidsMap = {};
let currentAdminTab = 'requests';
let lastCreatedAccountSummary = '';
let authGeneration = 0;
let offlineFallbackTimer = null;

let selectedCalendarDay = null;
let modalMarkedOff = false;
let confirmCallback = null;
let confirmRequiredText = '';

let pieChartInstance = null;
let dailyChartInstance = null;
let trendChartInstance = null;
let syncService = null;

// ==========================================================================
// Helpers: DOM, Toast, Confirm, Theme, Avatar
// ==========================================================================
const $ = (id) => document.getElementById(id);

function renderAvatar(el, { photoURL, displayName, email }) {
  if (!el) return;
  const initial = ((displayName || email || 'U').trim()[0] || 'U').toUpperCase();
  el.textContent = initial;
  if (photoURL && typeof photoURL === 'string' && photoURL.startsWith('https://')) {
    const img = document.createElement('img');
    img.src = photoURL;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      el.textContent = initial;
    };
    el.textContent = '';
    el.appendChild(img);
  }
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  }
}

function showToast(message, tone = 'emerald') {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast tone-${tone}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, 2600);
}

function syncConfirmOkState() {
  const okBtn = $('btnConfirmOk');
  if (!okBtn) return;
  if (!confirmRequiredText) {
    okBtn.disabled = false;
    return;
  }
  const typed = ($('confirmTypedInput')?.value || '').trim().toUpperCase();
  okBtn.disabled = typed !== confirmRequiredText.toUpperCase();
}

function openConfirm({ title, message, okText = 'Tiếp tục', danger = false, requireTypedText = '', onConfirm }) {
  $('confirmTitle').textContent = title;
  $('confirmMessage').textContent = message;
  const okBtn = $('btnConfirmOk');
  okBtn.textContent = okText;
  okBtn.classList.toggle('btn-danger', !!danger);
  okBtn.classList.toggle('btn-primary', !danger);
  confirmCallback = onConfirm;
  confirmRequiredText = String(requireTypedText || '').trim();

  const typedWrap = $('confirmTypedWrap');
  const typedLabel = $('confirmTypedLabel');
  const typedInput = $('confirmTypedInput');
  if (confirmRequiredText && typedWrap && typedLabel && typedInput) {
    typedLabel.textContent = `Nhập chính xác mã "${confirmRequiredText}" để mở khóa nút xóa:`;
    typedInput.value = '';
    typedInput.placeholder = confirmRequiredText;
    typedWrap.classList.remove('hidden');
  } else if (typedWrap) {
    typedWrap.classList.add('hidden');
    if (typedInput) typedInput.value = '';
  }

  syncConfirmOkState();
  $('confirmModal').classList.remove('hidden');
  if (confirmRequiredText && typedInput) {
    setTimeout(() => typedInput.focus(), 60);
  }
}

function closeConfirm() {
  $('confirmModal').classList.add('hidden');
  confirmCallback = null;
  confirmRequiredText = '';
  const typedWrap = $('confirmTypedWrap');
  const typedInput = $('confirmTypedInput');
  if (typedWrap) typedWrap.classList.add('hidden');
  if (typedInput) typedInput.value = '';
  const okBtn = $('btnConfirmOk');
  if (okBtn) {
    okBtn.disabled = false;
    okBtn.classList.remove('btn-danger');
    okBtn.classList.add('btn-primary');
  }
}

function updateThemeUI() {
  const isDark = document.documentElement.classList.contains('dark');
  const iconHtml = isDark ? SVG_SUN : SVG_MOON;
  const labelText = isDark ? 'Chế độ Sáng' : 'Chế độ Tối';
  if ($('themeIconDesktop')) $('themeIconDesktop').innerHTML = iconHtml;
  if ($('themeIconMobile')) $('themeIconMobile').innerHTML = iconHtml;
  if ($('themeIconAuth')) $('themeIconAuth').innerHTML = iconHtml;
  if ($('themeLabelDesktop')) $('themeLabelDesktop').textContent = labelText;
  if ($('themeLabelAuth')) $('themeLabelAuth').textContent = labelText;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0f1623' : '#1d4ed8');
}

function toggleDarkMode() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('DOBEST_DARK', isDark ? '1' : '0');
  updateThemeUI();
  refreshChartTheme();
}

function updateSyncUI(status, text, lastSyncedAt) {
  const dotClass = `sync-dot is-${status}`;
  $('syncDotDesktop').className = dotClass;
  $('syncDotMobile').className = dotClass;
  $('syncTextDesktop').textContent = text || (status === 'success' ? 'Đã lưu mây' : 'Đang đồng bộ...');

  const mobileShort = {
    loading: 'Lưu...',
    success: 'Mây',
    offline: 'Offline',
    error: 'Lỗi'
  };
  $('syncTextMobile').textContent = mobileShort[status] || 'Mây';

  if (lastSyncedAt instanceof Date) {
    const hh = String(lastSyncedAt.getHours()).padStart(2, '0');
    const mm = String(lastSyncedAt.getMinutes()).padStart(2, '0');
    const privacyTag = dbPrivacyStatus === 'private' ? '🔒 Private · ' : '';
    $('syncTimeDesktop').textContent = `${privacyTag}Lúc ${hh}:${mm}`;
  } else if (status === 'offline') {
    $('syncTimeDesktop').textContent = 'Tự động lưu lại khi có mạng';
  } else if (status === 'loading') {
    $('syncTimeDesktop').textContent = 'Đang kết nối Firebase...';
  }
}

function updateStatusBanner() {
  const banner = $('statusBanner');
  const textEl = $('statusBannerText');
  const saveBtn = $('btnSaveNowBanner');

  if (isOfflineFallback) {
    banner.classList.remove('hidden');
    banner.classList.add('is-offline');
    textEl.textContent = 'Chưa kết nối được Firebase — đang hiển thị dữ liệu đệm trên máy. Dữ liệu sẽ tự đồng bộ khi có mạng.';
    saveBtn.classList.add('hidden');
    return;
  }

  if (dataReady && unsavedMonths.has(state.currentMonth)) {
    banner.classList.remove('hidden', 'is-offline');
    textEl.textContent = `${formatMonthLabel(state.currentMonth)} chưa có dữ liệu trên Firebase (đã giữ sẵn lương cơ bản & phụ cấp cố định). Chỉnh sửa bất kỳ ô nào để lưu.`;
    saveBtn.classList.remove('hidden');
    return;
  }

  banner.classList.add('hidden');
}

// ==========================================================================
// Build Dynamic Input Rows
// ==========================================================================
function renderHourRows(containerId, items, group) {
  const container = $(containerId);
  container.innerHTML = items.map(item => `
    <div class="hour-row" id="row-${item.key}" data-group="${group}" data-key="${item.key}">
      <div class="hour-label-cell">
        <span class="hour-title">${escapeHtml(item.label)}</span>
        <span class="mult-badge cat-${item.category}">${escapeHtml(item.badge)}</span>
      </div>
      <div class="hour-unit-cell">
        <span class="hour-unit-prefix">Đơn giá: </span><span id="unit-${item.key}">0</span>
      </div>
      <div class="hour-control-wrap">
        <input
          type="number"
          step="0.5"
          min="0"
          inputmode="decimal"
          id="input-${item.key}"
          data-hour-group="${group}"
          data-hour-key="${item.key}"
          aria-label="${escapeHtml(item.label)}"
          class="hour-input"
          value="0"
        />
        <div id="total-${item.key}" class="hour-total-cell">-</div>
      </div>
    </div>
  `).join('');
}

function buildInputTables() {
  renderHourRows('officialHoursBody', OFFICIAL_ITEMS, 'official');
  renderHourRows('probationHoursBody', PROBATION_ITEMS, 'probation');

  const allowBody = $('allowancesBody');
  allowBody.innerHTML = ALLOWANCE_ITEMS.map(item => `
    <div class="allowance-row">
      <div class="allowance-meta">
        <label class="allowance-label ${item.highlight ? 'is-highlight' : ''}" for="allow-${item.key}">
          ${escapeHtml(item.label)}
        </label>
        ${item.fixed ? '<span class="fixed-dot">Cố định</span>' : ''}
      </div>
      <input
        type="number"
        step="10000"
        inputmode="numeric"
        id="allow-${item.key}"
        data-allowance-key="${item.key}"
        class="allowance-input"
        value="0"
      />
    </div>
  `).join('');
}

// ==========================================================================
// Employee & Month Management
// ==========================================================================
function updateMemberEmpBadges() {
  const empName = employeesList[currentEmpId] || authUser?.displayName || currentEmpId;
  const label = `${currentEmpId} · ${shortName(empName)}`;
  if ($('memberEmpTextDesktop')) $('memberEmpTextDesktop').textContent = label;
  if ($('memberEmpTextMobile')) $('memberEmpTextMobile').textContent = label;
}

function updateDeleteEmpButtonVisibility() {
  const btn = $('btnDeleteCurrentEmp');
  if (!btn) return;
  const canDelete = authRole === 'admin' && Object.keys(employeesList).length > 1 && !!employeesList[currentEmpId];
  btn.classList.toggle('hidden', !canDelete);
}

function renderEmpDropdowns() {
  if (authRole === 'member') {
    updateMemberEmpBadges();
    updateDeleteEmpButtonVisibility();
    return;
  }
  const optsHtml = Object.keys(employeesList).map(id => {
    const label = `${id} - ${shortName(employeesList[id])}`;
    return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
  }).join('');

  $('empSelector').innerHTML = optsHtml;
  $('empSelector').value = currentEmpId;
  $('empSelectorMobile').innerHTML = optsHtml;
  $('empSelectorMobile').value = currentEmpId;
  updateDeleteEmpButtonVisibility();
}

function updateCurrentEmpOptionLabels() {
  if (authRole === 'member') {
    updateMemberEmpBadges();
    return;
  }
  const label = `${currentEmpId} - ${shortName(employeesList[currentEmpId])}`;
  [$('empSelector'), $('empSelectorMobile')].forEach(sel => {
    const opt = Array.from(sel.options).find(o => o.value === currentEmpId);
    if (opt) opt.textContent = label;
  });
}

function updateWorkspaceHeading() {
  const meta = TAB_META[currentTab] || TAB_META.dashboard;
  $('workspaceTitle').textContent = meta.title;
  const rec = state.monthsData[state.currentMonth];
  const empName = (rec && rec.empName) || employeesList[currentEmpId] || currentEmpId;
  $('workspaceSub').textContent = `${empName} (${currentEmpId}) · ${formatMonthLabel(state.currentMonth)}`;
}

function switchEmployee(id) {
  if (authRole !== 'admin') return;
  if (!id || id === currentEmpId) return;
  if (syncService) syncService.flushAll();
  currentEmpId = id;
  localStorage.setItem('DOBEST_CURRENT_EMP', currentEmpId);
  $('empSelector').value = currentEmpId;
  $('empSelectorMobile').value = currentEmpId;
  loadEmployeeData(currentEmpId);
}

function switchMonth(newMonth) {
  if (!newMonth || newMonth === state.currentMonth) return;
  if (!dataReady && !isOfflineFallback) {
    $('monthPicker').value = state.currentMonth;
    return;
  }
  if (syncService && dataReady) syncService.flushAll();

  state.currentMonth = newMonth;
  localStorage.setItem('DOBEST_CURRENT_MONTH', state.currentMonth);
  $('monthPicker').value = state.currentMonth;

  if (!state.monthsData[state.currentMonth]) {
    state.monthsData[state.currentMonth] = createSmartMonthRecord(
      state.monthsData,
      state.currentMonth,
      employeesList[currentEmpId] || authUser?.displayName || currentEmpId,
      currentEmpId
    );
    unsavedMonths.add(state.currentMonth);
  } else {
    ensureMonthIntegrity(state.monthsData[state.currentMonth], state.currentMonth);
  }

  loadMonthToUI();
  recalculateAndRender(false);
  updateStatusBanner();
}

async function loadEmployeeData(id) {
  updateSyncUI('loading', 'Đang tải dữ liệu...');
  dataReady = false;
  unsavedMonths.clear();
  const myToken = ++loadToken;
  const activeMonth = $('monthPicker').value || state.currentMonth || getTodayMonthKey();

  try {
    const cloudData = await syncService.loadEmployeeState(id);
    if (myToken !== loadToken) return;

    isOfflineFallback = false;
    const rawMonths = (cloudData && cloudData.monthsData) || {};
    state = { currentMonth: activeMonth, monthsData: rawMonths };

    if (!state.monthsData[state.currentMonth]) {
      state.monthsData[state.currentMonth] = createSmartMonthRecord(
        state.monthsData,
        state.currentMonth,
        employeesList[id],
        id
      );
      // Only mark unsaved if employee already has other saved months;
      // for a brand-new employee with zero months, keep ready to save on edit or save button
      unsavedMonths.add(state.currentMonth);
    } else {
      ensureMonthIntegrity(state.monthsData[state.currentMonth], state.currentMonth);
    }

    dataReady = true;
    updateSyncUI('success', 'Đã lưu mây', syncService.lastSyncedAt);
    loadMonthToUI();
    recalculateAndRender(false);
    updateStatusBanner();
  } catch {
    if (myToken !== loadToken) return;
    activateOfflineFallback();
  }
}

function activateOfflineFallback() {
  if (dataReady || (authRole !== 'admin' && authRole !== 'member')) return;
  isOfflineFallback = true;
  const cachedEmps = syncService ? syncService.getCachedEmployees() : null;

  if (authRole === 'member' && linkedEmpId) {
    currentEmpId = linkedEmpId;
    const fallbackName = (cachedEmps && cachedEmps[linkedEmpId]) || authUser?.displayName || linkedEmpId;
    employeesList = { [linkedEmpId]: fallbackName };
  } else {
    employeesList = (cachedEmps && Object.keys(cachedEmps).length > 0)
      ? cachedEmps
      : { [currentEmpId]: authUser?.displayName || 'Phạm Ngọc Hải 范玉海' };

    if (!employeesList[currentEmpId]) {
      currentEmpId = Object.keys(employeesList)[0];
    }
  }
  renderEmpDropdowns();

  const cachedState = syncService ? syncService.getCachedEmployeeState(currentEmpId) : null;
  const activeMonth = $('monthPicker').value || state.currentMonth || getTodayMonthKey();
  state = {
    currentMonth: activeMonth,
    monthsData: (cachedState && cachedState.monthsData) || {}
  };
  if (!state.monthsData[state.currentMonth]) {
    state.monthsData[state.currentMonth] = createSmartMonthRecord(
      state.monthsData,
      state.currentMonth,
      employeesList[currentEmpId],
      currentEmpId
    );
  } else {
    ensureMonthIntegrity(state.monthsData[state.currentMonth], state.currentMonth);
  }

  updateSyncUI('offline', 'Ngoại tuyến (Cache)');
  loadMonthToUI();
  recalculateAndRender(false);
  updateStatusBanner();
}

// ==========================================================================
// UI Binding: Load Month -> DOM & Save + Calculate
// ==========================================================================
function loadMonthToUI() {
  const rec = ensureMonthIntegrity(state.monthsData[state.currentMonth], state.currentMonth);
  const autoStd = getStandardHoursForMonth(state.currentMonth);

  $('monthPicker').value = state.currentMonth;
  $('monthDisplayLabel').textContent = formatMonthLabel(state.currentMonth);
  $('autoStdHint').textContent = autoStd;
  $('empName').value = rec.empName || '';
  $('empId').value = rec.empId || currentEmpId;
  $('baseSalary').value = rec.baseSalary ?? 6000000;
  $('standardHours').value = rec.standardHours;
  $('bhxhRate').value = rec.bhxhRate ?? 10.5;
  $('taxAmount').value = rec.taxAmount ?? 0;
  $('penaltyAmount').value = rec.penaltyAmount ?? 0;
  $('remainingLeave').value = rec.remainingLeave ?? 0;

  OFFICIAL_ITEMS.forEach(item => {
    const el = $(`input-${item.key}`);
    if (el) el.value = rec.officialHours[item.key] ?? 0;
  });
  PROBATION_ITEMS.forEach(item => {
    const el = $(`input-${item.key}`);
    if (el) el.value = rec.probationHours[item.key] ?? 0;
  });
  ALLOWANCE_ITEMS.forEach(item => {
    const el = $(`allow-${item.key}`);
    if (el) el.value = rec.allowances[item.key] ?? 0;
  });

  updateWorkspaceHeading();
  renderCalendar();
}

function applyHourFilter() {
  let visibleCount = 0;
  OFFICIAL_ITEMS.forEach(item => {
    const row = $(`row-${item.key}`);
    if (!row) return;
    const val = parseFloat($(`input-${item.key}`)?.value) || 0;
    const hide = hourFilterMode === 'active' && val <= 0;
    row.classList.toggle('is-filtered-out', hide);
    if (!hide) visibleCount++;
  });
  $('officialEmptyFilter').classList.toggle('hidden', visibleCount > 0);
}

function recalculateAndRender(triggerCloud = true) {
  const rec = state.monthsData[state.currentMonth];
  if (!rec) return;

  const newName = $('empName').value;
  if (newName !== rec.empName) {
    rec.empName = newName;
    employeesList[currentEmpId] = newName;
    updateCurrentEmpOptionLabels();
    if (triggerCloud && dataReady && syncService) {
      syncService.scheduleEmployeeNameSave(currentEmpId, newName);
    }
  }

  rec.baseSalary = Math.max(0, parseFloat($('baseSalary').value) || 0);
  rec.standardHours = parseFloat($('standardHours').value) || getStandardHoursForMonth(state.currentMonth);
  rec.bhxhRate = parseFloat($('bhxhRate').value) || 0;
  rec.taxAmount = parseFloat($('taxAmount').value) || 0;
  rec.penaltyAmount = parseFloat($('penaltyAmount').value) || 0;
  rec.remainingLeave = parseFloat($('remainingLeave').value) || 0;

  if (triggerCloud && dataReady && syncService) {
    unsavedMonths.delete(state.currentMonth);
    syncService.scheduleMonthSave(currentEmpId, state.currentMonth, rec, state.monthsData);
    updateStatusBanner();
  }

  const res = calculateMonth(rec, state.currentMonth);

  // Profile hints & hourly rate strip
  $('baseSalaryHint').textContent = fmtVND(rec.baseSalary);
  $('stdDaysHint').textContent = `${(res.stdHrs / 8).toFixed(res.stdHrs % 8 === 0 ? 0 : 1)} ngày chuẩn`;
  $('hourlyRate100').textContent = `${fmtNum(res.exactHourly)}\u00A0₫/h`;
  $('hourlyRate150').textContent = `${fmtNum(res.exactHourly * 1.5)}\u00A0₫/h`;
  $('hourlyRate200').textContent = `${fmtNum(res.exactHourly * 2.0)}\u00A0₫/h`;
  $('officialHoursSummary').textContent = `Tổng: ${res.officialTotalHours.toFixed(1)} giờ`;

  // Update Official & Probation rows
  res.officialBreakdown.forEach(b => {
    const u = $(`unit-${b.key}`);
    const t = $(`total-${b.key}`);
    const row = $(`row-${b.key}`);
    if (u) u.textContent = fmtNum(b.unitRounded);
    if (t) t.textContent = b.hrs > 0 ? fmtVND(b.lineRounded) : '-';
    if (row) row.classList.toggle('has-value', b.hrs > 0);
  });

  res.probationBreakdown.forEach(b => {
    const u = $(`unit-${b.key}`);
    const t = $(`total-${b.key}`);
    const row = $(`row-${b.key}`);
    if (u) u.textContent = fmtNum(b.unitRounded);
    if (t) t.textContent = b.hrs > 0 ? fmtVND(b.lineRounded) : '-';
    if (row) row.classList.toggle('has-value', b.hrs > 0);
  });

  applyHourFilter();

  // Badges & Subtotals
  $('officialSubtotalBadge').textContent = fmtVND(res.officialRounded);
  const probBadge = $('probationSubtotalBadge');
  probBadge.textContent = fmtVND(res.probationRounded);
  probBadge.className = res.probationRounded > 0 ? 'subtotal-pill tone-amber' : 'subtotal-pill tone-neutral';
  $('allowanceSubtotalBadge').textContent = fmtVND(res.allowanceSum);
  $('bhxhAmountDisplay').textContent = fmtVND(res.bhxhRounded);

  // Executive Summary Card
  $('sumWorkingSalary').textContent = fmtVND(res.workingSalaryRounded);
  $('sumAllowances').textContent = fmtVND(res.allowanceSum);
  $('sumGrossSalary').textContent = fmtVND(res.grossRounded);
  $('sumDeductions').textContent = '- ' + fmtVND(res.totalDeductions);
  $('sumNetSalary').textContent = fmtVND(res.netRounded);

  // Top KPI Strip
  $('kpi-net').textContent = fmtVND(res.netRounded);
  $('kpi-net-sub').textContent = `Khấu trừ: ${fmtVND(res.totalDeductions)}`;
  $('kpi-gross').textContent = fmtVND(res.grossRounded);
  $('kpi-gross-sub').textContent = `Giờ công: ${fmtVND(res.workingSalaryRounded)}`;
  $('kpi-ot-hours').textContent = `${res.otHours.toFixed(1)} h`;
  $('kpi-ot-money').textContent = `OT/CN/Lễ: ${fmtVND(res.otMoneyRounded)}`;
  $('kpi-allowance').textContent = fmtVND(res.allowanceSum);
  $('kpi-leave-remain').textContent = `Phép tồn: ${rec.remainingLeave.toFixed(2)} ngày`;

  const timeline = calculateDailyTimeline(rec, state.currentMonth);

  updateWorkspaceHeading();
  renderDailyMotivation(rec, res, timeline);
  renderCalendar(timeline);
  renderPrintablePayslip(rec, res);
  updateAnalytics(rec, res, timeline);
}

// ==========================================================================
// Printable Payslip (Preserves user's exact customized layout)
// ==========================================================================
function renderPrintablePayslip(rec, res) {
  $('ps-empName').textContent = rec.empName;
  $('ps-empId').textContent = rec.empId;
  $('ps-baseSalary').textContent = fmtNum(rec.baseSalary);
  $('ps-standardHours').textContent = rec.standardHours;

  const [yr, mo] = state.currentMonth.split('-');
  const lastDay = new Date(parseInt(yr, 10), parseInt(mo, 10), 0).getDate();
  $('ps-monthTitle').innerHTML = `PHIẾU LƯƠNG THÁNG ${parseInt(mo, 10)}<br/><span style="font-size:11px;font-weight:600;">(01/${mo}/${yr} - ${lastDay}/${mo}/${yr})</span>`;

  let html = `<tr class="ps-bg-section"><td>Thử việc</td><td class="ps-center">Giờ công</td><td class="ps-center">Số tiền</td><td class="ps-center">Thành Tiền</td></tr>`;
  res.probationBreakdown.forEach(item => {
    html += `<tr>
      <td>${escapeHtml(item.label)}</td>
      <td class="ps-right">${item.hrs > 0 ? item.hrs.toFixed(2) : '-'}</td>
      <td class="ps-right">${fmtNum(item.unitRounded)}</td>
      <td class="ps-right">${item.hrs > 0 ? fmtNum(item.lineRounded) : '-'}</td>
    </tr>`;
  });

  html += `<tr class="ps-bg-section"><td>Chính thức</td><td class="ps-center">Giờ công</td><td class="ps-center">Số tiền</td><td class="ps-center">Thành Tiền</td></tr>`;
  res.officialBreakdown.forEach(item => {
    html += `<tr>
      <td>${escapeHtml(item.label)}</td>
      <td class="ps-right">${item.hrs > 0 ? item.hrs.toFixed(2) : (item.key === 'personalPaidLeave' ? '0' : '-')}</td>
      <td class="ps-right">${fmtNum(item.unitRounded)}</td>
      <td class="ps-right" style="font-weight:600;">${item.hrs > 0 ? fmtNum(item.lineRounded) : '-'}</td>
    </tr>`;
  });

  html += `<tr class="ps-bg-section"><td>Các khoản phụ cấp</td><td></td><td></td><td class="ps-center">Thành Tiền</td></tr>`;
  ALLOWANCE_ITEMS.forEach(a => {
    const val = rec.allowances[a.key] || 0;
    html += `<tr>
      <td class="${a.highlight ? 'ps-bg-orange' : ''}">${escapeHtml(a.label)}</td>
      <td></td><td></td>
      <td class="ps-right">${val !== 0 ? fmtNum(val) : '-'}</td>
    </tr>`;
  });

  html += `
    <tr class="ps-bg-gross"><td class="ps-center">TỔNG LƯƠNG</td><td></td><td></td><td class="ps-right">${fmtNum(res.grossRounded)}</td></tr>
    <tr class="ps-bg-section"><td class="ps-center">Các khoản giảm trừ</td><td></td><td></td><td></td></tr>
    <tr><td>Bảo hiểm xã hội ${rec.bhxhRate}%</td><td></td><td></td><td class="ps-right">${res.bhxhRounded > 0 ? fmtNum(res.bhxhRounded) : '-'}</td></tr>
    <tr><td>Thuế TNCN</td><td></td><td></td><td class="ps-right">${rec.taxAmount > 0 ? fmtNum(rec.taxAmount) : '-'}</td></tr>
    <tr><td>Phạt</td><td></td><td></td><td class="ps-right">${rec.penaltyAmount > 0 ? fmtNum(rec.penaltyAmount) : '-'}</td></tr>
    <tr class="ps-bg-net"><td class="ps-center">THỰC LĨNH</td><td></td><td></td><td class="ps-right">${fmtNum(res.netRounded)}</td></tr>
    <tr><td class="ps-center ps-bold">Phép tồn</td><td></td><td></td><td class="ps-right ps-bold">${rec.remainingLeave.toFixed(2)}</td></tr>
    <tr><td colspan="4" class="ps-center ps-bold" style="font-style:italic;padding:6px;">Xin vui lòng bảo mật!</td></tr>
  `;
  $('ps-tableBody').innerHTML = html;
}

// ==========================================================================
// Daily Motivation & Cumulative Earnings Banner
// ==========================================================================
function renderDailyMotivation(rec, res, timeline, pulse = false) {
  const card = $('dailyMotivationCard');
  if (!card) return;
  const shouldShow = currentTab === 'dashboard' || currentTab === 'calendar';
  card.classList.toggle('hidden', !shouldShow);

  const dowNames = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const dateBadgeEl = $('motivationDateBadge');
  const streakEl = $('motivationStreakBadge');
  const headlineEl = $('motivationHeadline');
  const amountEl = $('motivationAmount');
  const subRowEl = $('motivationSubRow');

  if (timeline.streakDays >= 2) {
    streakEl.textContent = `🔥 Chuỗi ${timeline.streakDays} ngày công`;
    streakEl.classList.remove('hidden');
  } else {
    streakEl.classList.add('hidden');
  }

  if (timeline.isCurrentMonthNow && timeline.todayEntry) {
    const today = timeline.todayEntry;
    const dowLabel = dowNames[today.dow] || '';
    dateBadgeEl.textContent = `HÔM NAY · ${dowLabel.toUpperCase()}, ${today.day}/${timeline.mo}`;

    if (today.hasWork) {
      headlineEl.textContent = 'Hôm nay kiếm được';
      amountEl.textContent = `+${fmtVND(today.totalRounded)}`;
      amountEl.classList.remove('is-idle');

      const otPart = today.otHours > 0 ? ` · ${today.otHours.toFixed(1)}h OT (+${fmtCompactVND(today.otRounded)})` : '';
      subRowEl.innerHTML = `
        <span class="motivation-shift-note">${today.totalHours.toFixed(1)}h công${escapeHtml(otPart)}</span>
        <button type="button" class="quick-checkin-chip" data-quick-today="modal">✏️ Sửa / +OT</button>
      `;
    } else if (today.isOff) {
      headlineEl.textContent = 'Hôm nay';
      amountEl.textContent = 'Nghỉ ca';
      amountEl.classList.add('is-idle');
      subRowEl.innerHTML = `
        <span class="motivation-shift-note">Đã đánh dấu nghỉ trên lịch</span>
        <button type="button" class="quick-checkin-chip" data-quick-today="modal">Chấm lại</button>
      `;
    } else {
      headlineEl.textContent = 'Hôm nay chưa chấm công';
      amountEl.textContent = 'Chạm nhanh để cộng lương';
      amountEl.classList.add('is-idle');

      const dayPrev = fmtCompactVND(timeline.previewDayShiftRounded);
      const nightPrev = fmtCompactVND(timeline.previewNightShiftRounded);
      subRowEl.innerHTML = `
        <button type="button" class="quick-checkin-chip" data-quick-today="day">☀️ Ca Ngày <span class="chip-earn">+${escapeHtml(dayPrev)}</span></button>
        <button type="button" class="quick-checkin-chip is-night" data-quick-today="night">🌙 Ca Đêm <span class="chip-earn">+${escapeHtml(nightPrev)}</span></button>
        <button type="button" class="quick-checkin-chip" data-quick-today="modal">✏️ Chi tiết</button>
      `;
    }
  } else {
    dateBadgeEl.textContent = `LŨY KẾ CÔNG · THÁNG ${timeline.mo}/${timeline.yr}`;
    if (timeline.loggedWorkDays > 0) {
      headlineEl.textContent = 'Tiền công tích lũy trên lịch';
      amountEl.textContent = fmtVND(timeline.totalCalendarWorkRounded);
      amountEl.classList.remove('is-idle');
      const calBtn = currentTab !== 'calendar'
        ? `<button type="button" class="quick-checkin-chip" data-quick-today="calendar">📅 Xem chi tiết lịch</button>`
        : '';
      subRowEl.innerHTML = `
        <span class="motivation-shift-note">${timeline.loggedWorkDays} ngày công đã chấm</span>
        ${calBtn}
      `;
    } else {
      headlineEl.textContent = `Tiền công tháng ${timeline.mo}`;
      amountEl.textContent = fmtVND(res.workingSalaryRounded);
      amountEl.classList.toggle('is-idle', res.workingSalaryRounded <= 0);
      const calBtn = currentTab !== 'calendar'
        ? `<button type="button" class="quick-checkin-chip" data-quick-today="calendar">📅 Mở Chấm Công</button>`
        : '';
      subRowEl.innerHTML = `
        <span class="motivation-shift-note">Chấm công trên lịch để xem lũy kế từng ngày</span>
        ${calBtn}
      `;
    }
  }

  // Right Zone: Cumulative Progress & Motivating Stats
  const cumVal = timeline.loggedWorkDays > 0
    ? (timeline.isCurrentMonthNow ? timeline.cumulativeUpToTodayRounded : timeline.totalCalendarWorkRounded)
    : res.workingSalaryRounded;

  $('motivationCumLabel').textContent = timeline.isCurrentMonthNow ? 'Lũy kế tiền công đến hôm nay' : 'Tổng tiền công tích lũy';
  $('motivationCumAmount').textContent = fmtVND(cumVal);
  $('motivationPaceBar').style.width = `${timeline.workPacePct}%`;
  $('motivationPaceCaption').textContent = `${timeline.loggedWorkDays} / ${timeline.standardWorkDays} ngày chuẩn (${timeline.workPacePct}%)`;
  $('motivationNetHint').textContent = `Thực lĩnh: ${fmtVND(res.netRounded)}`;
  $('motivationAvgDay').textContent = timeline.loggedWorkDays > 0 ? fmtVND(timeline.avgPerWorkDayRounded) : 'Chưa có';
  $('motivationBestDay').textContent = timeline.bestDay
    ? `🏆 ${timeline.bestDay.day}/${timeline.mo} (+${fmtCompactVND(timeline.bestDay.totalRounded)})`
    : 'Chưa có';

  if (pulse) {
    card.classList.remove('is-pulse');
    void card.offsetWidth;
    card.classList.add('is-pulse');
  }
}

function quickCheckInToday(mode) {
  if (!dataReady && !isOfflineFallback) return;
  if (mode === 'calendar') {
    switchTab('calendar');
    return;
  }

  const now = new Date();
  const todayDate = now.getDate();
  if (mode === 'modal') {
    openDayModal(todayDate);
    return;
  }

  const rec = state.monthsData[state.currentMonth];
  if (!rec) return;
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);

  const dayRecord = { note: '' };
  CALENDAR_HOUR_KEYS.forEach(k => { dayRecord[k] = 0; });
  if (mode === 'day') {
    dayRecord.regDay = 8;
  } else if (mode === 'night') {
    dayRecord.regDay = 2;
    dayRecord.regNight = 6;
  } else {
    return;
  }

  rec.calendarDays[String(todayDate)] = dayRecord;
  syncCalendarToSalary(false);

  const timeline = calculateDailyTimeline(rec, state.currentMonth);
  const res = calculateMonth(rec, state.currentMonth);
  renderDailyMotivation(rec, res, timeline, true);

  const earned = timeline.todayEntry ? timeline.todayEntry.totalRounded : 0;
  const label = mode === 'day' ? '☀️ Ca Ngày' : '🌙 Ca Đêm';
  showToast(`Đã chấm ${label} hôm nay (+${fmtVND(earned)})!`, 'emerald');
}

// ==========================================================================
// Calendar View & Day Attendance Modal
// ==========================================================================
function renderCalendar(timelineOverride = null) {
  const grid = $('calendarGrid');
  const rec = state.monthsData[state.currentMonth];
  if (!rec || !grid) return;
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);

  const timeline = timelineOverride || calculateDailyTimeline(rec, state.currentMonth);
  const { yr, mo, daysInMonth, isCurrentMonthNow, todayDate, bestDay, loggedWorkDays } = timeline;
  const firstDay = new Date(yr, mo - 1, 1).getDay();

  // Sync money mode buttons
  $('calMoneyDailyBtn')?.classList.toggle('is-active', calendarMoneyMode === 'daily');
  $('calMoneyCumBtn')?.classList.toggle('is-active', calendarMoneyMode === 'cumulative');

  // Update month calendar stats
  const stats = summarizeCalendarMonth(rec);
  $('calStatDays').textContent = `${stats.loggedWorkDays} ngày`;
  $('calStatNights').textContent = `${stats.nightShiftDays} ca`;
  $('calStatTotalHrs').textContent = `${stats.totalHours.toFixed(1)} h`;
  $('calStatCumMoney').textContent = fmtVND(timeline.totalCalendarWorkRounded);
  $('navCalendarBadge').textContent = `${stats.loggedWorkDays} ngày`;

  let html = '';
  for (let i = 0; i < firstDay; i++) {
    html += `<div class="cal-empty" aria-hidden="true"></div>`;
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dayInfo = timeline.days[d - 1];
    const dow = dayInfo.dow;
    const dData = getDayData(rec, d);
    const isToday = isCurrentMonthNow && d === todayDate;
    const isBestDay = !!(bestDay && loggedWorkDays >= 2 && bestDay.day === d);

    let stateClass = '';
    let contentHtml = `<span class="cal-shift-text is-empty-txt">Chưa</span>`;
    let cellTitle = `Ngày ${d}/${mo}/${yr} — Chạm để chấm công`;

    if (dData && dayInfo.hasWork) {
      const isNight = (dData.regNight || 0) > 0 || (dData.sunNight || 0) > 0 || (dData.holNight || 0) > 0;
      const isSpecial = (dData.sunDay || 0) > 0 || (dData.sunNight || 0) > 0 || (dData.holDay || 0) > 0 || (dData.holNight || 0) > 0;
      stateClass = isNight ? 'is-night' : (isSpecial ? 'is-special' : 'is-day');

      const parts = [];
      if (dData.regDay > 0) parts.push(`${dData.regDay}h N`);
      if (dData.regNight > 0) parts.push(`${dData.regNight}h Đ`);
      if (dData.sunDay > 0) parts.push(`${dData.sunDay}h CN`);
      if (dData.sunNight > 0) parts.push(`${dData.sunNight}h ĐCN`);
      if (dData.holDay > 0 || dData.holNight > 0) parts.push('Lễ');
      if (dData.paidLeave > 0) parts.push('Phép');
      if (dData.paidHoliday > 0) parts.push('N.Lễ');
      if (dData.personalPaidLeave > 0) parts.push('V.Riêng');
      if (dData.leave70 > 0) parts.push('70%');

      const otTotal = (dData.otDay || 0) + (dData.otNight || 0) + (dData.sunOtDay || 0) + (dData.sunOtNight || 0);
      const primaryText = parts.join('+') || 'Có công';
      const otPill = otTotal > 0 ? `<span class="cal-ot-pill">+${otTotal}h OT</span>` : '';

      const moneyText = calendarMoneyMode === 'cumulative'
        ? fmtCompactVND(dayInfo.cumulativeRounded)
        : `+${fmtCompactVND(dayInfo.totalRounded)}`;
      const moneyHtml = dayInfo.totalRounded > 0
        ? `<span class="cal-money-line ${calendarMoneyMode === 'cumulative' ? 'is-cumulative' : ''}">${escapeHtml(moneyText)}</span>`
        : '';

      cellTitle = `Ngày ${d}/${mo}: +${fmtVND(dayInfo.totalRounded)} (${dayInfo.totalHours.toFixed(1)}h) · Lũy kế: ${fmtVND(dayInfo.cumulativeRounded)}${dData.note ? ' · ' + dData.note : ''}`;

      contentHtml = `
        <div class="cal-badges">
          <span class="cal-shift-text ${isNight ? 'is-night-txt' : ''}">${escapeHtml(primaryText)}</span>
          ${otPill}
          ${moneyHtml}
        </div>
      `;
    } else if (dData && dData.off) {
      stateClass = 'is-off';
      contentHtml = `<span class="cal-shift-text is-empty-txt">⛔ Nghỉ</span>`;
      cellTitle = `Ngày ${d}/${mo}: Nghỉ ca${dData.note ? ' · ' + dData.note : ''}`;
    } else if (calendarMoneyMode === 'cumulative' && dayInfo.cumulativeRounded > 0 && (!isCurrentMonthNow || d <= todayDate)) {
      contentHtml = `<span class="cal-money-line is-cumulative" style="opacity:0.6;">${escapeHtml(fmtCompactVND(dayInfo.cumulativeRounded))}</span>`;
    }

    const iconsHtml = (isBestDay || dData?.note)
      ? `<span class="cal-cell-icons">${isBestDay ? '<span class="cal-best-icon" title="Ngày thu nhập cao nhất tháng">🏆</span>' : ''}${dData?.note ? `<span class="cal-note-dot" title="${escapeHtml(dData.note)}"></span>` : ''}</span>`
      : '';

    html += `
      <button type="button" class="cal-cell ${stateClass} ${isToday ? 'is-today' : ''} ${isBestDay ? 'is-best-day' : ''}" data-cal-day="${d}" title="${escapeHtml(cellTitle)}" aria-label="Ngày ${d}/${mo}">
        <div class="cal-cell-top">
          <span class="cal-day-num ${dow === 0 ? 'is-sun' : ''}">${d}</span>
          ${iconsHtml}
        </div>
        ${contentHtml}
      </button>
    `;
  }

  grid.innerHTML = html;
}

function openDayModal(day) {
  if (!dataReady && !isOfflineFallback) return;
  selectedCalendarDay = day;
  const [yr, mo] = state.currentMonth.split('-').map(Number);
  const dow = new Date(yr, mo - 1, day).getDay();
  const existing = getDayData(state.monthsData[state.currentMonth], day) || {};
  modalMarkedOff = !!existing.off;

  const dowLabel = dow === 0 ? 'Chủ Nhật' : `Thứ ${dow + 1}`;
  $('modalDayTitle').textContent = `Ngày ${day}/${mo}/${yr} (${dowLabel})`;

  CALENDAR_HOUR_KEYS.forEach(k => {
    const el = $('m_' + k);
    if (el) el.value = existing[k] ?? 0;
  });
  $('m_note').value = existing.note || '';

  const extKeys = ['sunDay', 'sunNight', 'sunOtDay', 'sunOtNight', 'holDay', 'holNight', 'paidHoliday', 'paidLeave', 'personalPaidLeave', 'leave70'];
  const hasExt = extKeys.some(k => (existing[k] || 0) > 0);
  $('extendedHoursDetails').open = (dow === 0 || hasExt);

  updateModalTotal();
  $('dayEditorModal').classList.remove('hidden');
}

function closeDayModal() {
  $('dayEditorModal').classList.add('hidden');
  selectedCalendarDay = null;
}

function applyPreset(presetType) {
  CALENDAR_HOUR_KEYS.forEach(k => {
    const el = $('m_' + k);
    if (el) el.value = 0;
  });
  modalMarkedOff = (presetType === 'off');
  const ext = $('extendedHoursDetails');

  if (presetType === 'day') $('m_regDay').value = 8;
  else if (presetType === 'night') { $('m_regDay').value = 2; $('m_regNight').value = 6; }
  else if (presetType === 'sunday_day') { $('m_sunDay').value = 8; ext.open = true; }
  else if (presetType === 'sunday_night') { $('m_sunNight').value = 8; ext.open = true; }
  else if (presetType === 'holiday_paid') { $('m_paidHoliday').value = 8; ext.open = true; }
  else if (presetType === 'holiday_work') { $('m_holDay').value = 8; ext.open = true; }
  else if (presetType === 'leave_paid') { $('m_paidLeave').value = 8; ext.open = true; }

  updateModalTotal();
}

function addQuickOt(key, hoursToAdd) {
  const el = $('m_' + key);
  if (!el) return;
  const cur = parseFloat(el.value) || 0;
  el.value = cur + hoursToAdd;
  modalMarkedOff = false;
  updateModalTotal();
}

function updateModalTotal() {
  const rec = state.monthsData[state.currentMonth];
  const stdHrs = (rec && rec.standardHours > 0) ? rec.standardHours : getStandardHoursForMonth(state.currentMonth);
  const exactHourly = ((rec && rec.baseSalary) || 0) / stdHrs;

  let sumHrs = 0;
  let estMoney = 0;
  OFFICIAL_ITEMS.forEach(item => {
    const v = Math.max(0, parseFloat($(`m_${item.key}`)?.value) || 0);
    sumHrs += v;
    estMoney += v * exactHourly * item.mult;
  });
  if (sumHrs > 0) modalMarkedOff = false;
  $('modalTotalHoursBadge').textContent = `Tổng: ${sumHrs.toFixed(1)}h`;
  $('modalEstMoneyBadge').textContent = fmtVND(estMoney);
}

function saveDayAttendance() {
  if (!selectedCalendarDay || (!dataReady && !isOfflineFallback)) return;
  const dayNum = selectedCalendarDay;
  const dayRecord = { note: $('m_note').value.trim() };
  CALENDAR_HOUR_KEYS.forEach(k => {
    dayRecord[k] = Math.max(0, parseFloat($('m_' + k)?.value) || 0);
  });
  if (!hasWorkHours(dayRecord) && modalMarkedOff) {
    dayRecord.off = true;
  }

  const rec = state.monthsData[state.currentMonth];
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);
  rec.calendarDays[String(dayNum)] = dayRecord;
  closeDayModal();
  syncCalendarToSalary(false);
  showToast(`Đã lưu chấm công ngày ${dayNum}`, 'emerald');
}

function clearCurrentDay() {
  if (!selectedCalendarDay || (!dataReady && !isOfflineFallback)) return;
  const dayNum = selectedCalendarDay;
  const rec = state.monthsData[state.currentMonth];
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);
  const oldDay = rec.calendarDays[String(dayNum)];
  delete rec.calendarDays[String(dayNum)];

  closeDayModal();

  // If removing the last logged day, subtract only its own hours cleanly
  // so manually entered hours on non-calendar months are never wiped accidentally.
  const remainingDays = Object.values(rec.calendarDays).filter(d => d && typeof d === 'object');
  const hasRemaining = remainingDays.some(d => hasWorkHours(d) || d.off);

  if (!hasRemaining && oldDay && hasWorkHours(oldDay)) {
    CALENDAR_HOUR_KEYS.forEach(k => {
      const sub = parseFloat(oldDay[k]) || 0;
      if (sub > 0) {
        rec.officialHours[k] = Math.max(0, (rec.officialHours[k] || 0) - sub);
      }
    });
    loadMonthToUI();
    recalculateAndRender(true);
  } else {
    syncCalendarToSalary(false);
  }
  showToast(`Đã xóa chấm công ngày ${dayNum}`, 'amber');
}

function quickFillFullMonth(mode) {
  if (!dataReady && !isOfflineFallback) return;
  const rec = state.monthsData[state.currentMonth];
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);
  const hasData = Object.keys(rec.calendarDays).length > 0;

  const executeFill = () => {
    const [yr, mo] = state.currentMonth.split('-').map(Number);
    const daysInMonth = new Date(yr, mo, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) {
      const dow = new Date(yr, mo - 1, d).getDay();
      if (dow !== 0) {
        const day = { note: '' };
        CALENDAR_HOUR_KEYS.forEach(k => { day[k] = 0; });
        if (mode === 'day') day.regDay = 8;
        else if (mode === 'night') { day.regDay = 2; day.regNight = 6; }
        rec.calendarDays[String(d)] = day;
      }
    }
    syncCalendarToSalary(false);
    showToast(mode === 'day' ? 'Đã điền Ca Ngày cho cả tháng (trừ CN)' : 'Đã điền Ca Đêm cho cả tháng (trừ CN)', 'emerald');
  };

  if (hasData) {
    openConfirm({
      title: 'Ghi đè lịch chấm công?',
      message: `Lịch ${formatMonthLabel(state.currentMonth)} đã có dữ liệu. Điền nhanh sẽ ghi đè các ngày Thứ 2 – Thứ 7 (giữ nguyên Chủ Nhật). Bạn muốn tiếp tục?`,
      okText: 'Điền ngay',
      onConfirm: executeFill
    });
  } else {
    executeFill();
  }
}

// Sync calendar -> officialHours. If calendar is empty, preserve manually entered hours!
function syncCalendarToSalary(shouldSwitchTab = false) {
  if (!dataReady && !isOfflineFallback) return;
  const rec = state.monthsData[state.currentMonth];
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);
  const days = Object.values(rec.calendarDays).filter(d => d && typeof d === 'object');
  const hasAnyHours = days.some(hasWorkHours);

  if (days.length === 0 || (!hasAnyHours && !days.some(d => d.off))) {
    loadMonthToUI();
    recalculateAndRender(false);
    if (shouldSwitchTab) switchTab('dashboard');
    return;
  }

  OFFICIAL_ITEMS.forEach(i => { rec.officialHours[i.key] = 0; });
  days.forEach(d => {
    CALENDAR_HOUR_KEYS.forEach(k => {
      rec.officialHours[k] += (parseFloat(d[k]) || 0);
    });
  });

  loadMonthToUI();
  recalculateAndRender(true);
  if (shouldSwitchTab) switchTab('dashboard');
}

// ==========================================================================
// Analytics: Doughnut Chart + Multi-Month Trend Chart + Goal Planner
// ==========================================================================
function getChartThemeColors() {
  const isDark = document.documentElement.classList.contains('dark');
  return {
    text: isDark ? '#cbd5e1' : '#475569',
    grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)',
    surface: isDark ? '#171f2e' : '#ffffff'
  };
}

function updateAnalytics(rec, res, timelineOverride = null) {
  updateGoalPlanner(rec);
  const timeline = timelineOverride || calculateDailyTimeline(rec, state.currentMonth);

  const regularMoney = Math.max(0, res.workingSalaryRounded - res.otMoneyRounded);
  const otMoney = res.otMoneyRounded;
  const allowMoney = Math.max(0, res.allowanceSum);

  $('legendRegularVal').textContent = fmtVND(regularMoney);
  $('legendOtVal').textContent = fmtVND(otMoney);
  $('legendAllowVal').textContent = fmtVND(allowMoney);

  const hasPieData = (regularMoney + otMoney + allowMoney) > 0;
  $('pieEmptyState').classList.toggle('hidden', hasPieData);

  const hasDailyData = timeline.loggedWorkDays > 0 && timeline.totalCalendarWorkRounded > 0;
  $('dailyChartEmptyState')?.classList.toggle('hidden', hasDailyData);
  const dailyBadge = $('dailyChartSummaryBadge');
  if (dailyBadge) {
    dailyBadge.textContent = hasDailyData
      ? `Lũy kế: ${fmtVND(timeline.totalCalendarWorkRounded)}`
      : fmtVND(0);
  }

  if (typeof window.Chart !== 'undefined') {
    renderPieChart([regularMoney, otMoney, allowMoney], hasPieData);
    renderDailyCumulativeChart(timeline, hasDailyData);
    renderHistoryTrendChart();
  }
}

function renderDailyCumulativeChart(timeline, hasData) {
  const ctx = $('dailyCumulativeChart');
  if (!ctx) return;
  const colors = getChartThemeColors();

  const labels = timeline.days.map(d => `${d.day}`);
  const dailyVals = hasData ? timeline.days.map(d => d.totalRounded) : [];
  const cumVals = hasData ? timeline.days.map(d => d.cumulativeRounded) : [];
  const barColors = hasData
    ? timeline.days.map(d => (d.otRounded > 0 ? 'rgba(217, 119, 6, 0.78)' : 'rgba(37, 99, 235, 0.68)'))
    : [];

  if (dailyChartInstance) {
    dailyChartInstance.data.labels = labels;
    dailyChartInstance.data.datasets[0].data = cumVals;
    dailyChartInstance.data.datasets[1].data = dailyVals;
    dailyChartInstance.data.datasets[1].backgroundColor = barColors;
    dailyChartInstance.options.scales.x.ticks.color = colors.text;
    dailyChartInstance.options.scales.yCum.ticks.color = colors.text;
    dailyChartInstance.options.scales.yCum.grid.color = colors.grid;
    dailyChartInstance.options.plugins.legend.labels.color = colors.text;
    dailyChartInstance.$timelineRef = timeline;
    dailyChartInstance.update();
  } else {
    dailyChartInstance = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'line',
            label: 'Lũy kế tiền công',
            data: cumVals,
            yAxisID: 'yCum',
            borderColor: '#059669',
            backgroundColor: 'rgba(5, 150, 105, 0.14)',
            borderWidth: 2.5,
            fill: true,
            tension: 0.25,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: '#059669',
            order: 1
          },
          {
            type: 'bar',
            label: 'Tiền công trong ngày',
            data: dailyVals,
            yAxisID: 'yDay',
            backgroundColor: barColors,
            borderRadius: 4,
            maxBarThickness: 18,
            order: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: colors.text, boxWidth: 12, padding: 14, font: { family: 'Inter, system-ui, -apple-system, sans-serif', weight: '600' } }
          },
          tooltip: {
            callbacks: {
              title: (items) => {
                if (!items.length) return '';
                const tl = items[0].chart.$timelineRef || timeline;
                const d = tl.days[items[0].dataIndex];
                if (!d) return '';
                return `Ngày ${d.day}/${tl.mo}/${tl.yr}${d.hasWork ? ` (${d.totalHours.toFixed(1)}h${d.otHours > 0 ? ` · ${d.otHours.toFixed(1)}h OT` : ''})` : ''}`;
              },
              label: (item) => {
                if (item.datasetIndex === 0) return ` Lũy kế: ${fmtVND(item.raw)}`;
                return ` Trong ngày: +${fmtVND(item.raw)}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: colors.text,
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 16,
              font: { family: 'Inter, system-ui, -apple-system, sans-serif', size: 11 }
            }
          },
          yCum: {
            type: 'linear',
            position: 'left',
            beginAtZero: true,
            grid: { color: colors.grid },
            ticks: {
              color: colors.text,
              callback: (v) => fmtCompactVND(v)
            }
          },
          yDay: {
            type: 'linear',
            position: 'right',
            beginAtZero: true,
            display: false
          }
        }
      }
    });
    dailyChartInstance.$timelineRef = timeline;
  }
}

function renderPieChart(dataVals, hasData) {
  const ctx = $('incomePieChart');
  if (!ctx) return;
  const colors = getChartThemeColors();
  const safeVals = hasData ? dataVals : [0, 0, 0];

  if (pieChartInstance) {
    pieChartInstance.data.datasets[0].data = safeVals;
    pieChartInstance.data.datasets[0].borderColor = colors.surface;
    pieChartInstance.update();
  } else {
    pieChartInstance = new window.Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Lương Chuẩn', 'OT / CN / Lễ', 'Phụ Cấp'],
        datasets: [{
          data: safeVals,
          backgroundColor: ['#2563eb', '#d97706', '#059669'],
          borderColor: colors.surface,
          borderWidth: 3,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => ` ${item.label}: ${fmtVND(item.raw)}`
            }
          }
        }
      }
    });
  }
}

function renderHistoryTrendChart() {
  const ctx = $('historyTrendChart');
  const listEl = $('savedMonthsList');
  if (!ctx || !listEl) return;

  // Sort all real months (exclude empty unsaved placeholder unless it's the only one with values)
  const keys = Object.keys(state.monthsData || {})
    .filter(k => /^\d{4}-\d{2}$/.test(k))
    .filter(k => !unsavedMonths.has(k) || k === state.currentMonth)
    .sort();

  const recentKeys = keys.slice(-12);
  const rows = recentKeys.map(k => {
    const r = ensureMonthIntegrity(state.monthsData[k], k);
    const calc = calculateMonth(r, k);
    const [yr, mo] = k.split('-');
    return {
      monthKey: k,
      shortLabel: `T${parseInt(mo, 10)}/${yr.slice(2)}`,
      gross: calc.grossRounded,
      net: calc.netRounded
    };
  });

  const hasAny = rows.some(r => r.gross > 0 || r.net > 0);
  $('historyEmptyState').classList.toggle('hidden', hasAny);

  // Render clickable saved month pills
  listEl.innerHTML = rows.slice().reverse().map(r => `
    <button type="button" class="history-pill ${r.monthKey === state.currentMonth ? 'is-current' : ''}" data-jump-month="${escapeHtml(r.monthKey)}">
      <span>${escapeHtml(formatMonthLabel(r.monthKey))}</span>
      <span class="history-pill-net">${escapeHtml(fmtCompactVND(r.net))}</span>
    </button>
  `).join('');

  const colors = getChartThemeColors();
  const labels = rows.map(r => r.shortLabel);
  const grossData = rows.map(r => r.gross);
  const netData = rows.map(r => r.net);

  if (trendChartInstance) {
    trendChartInstance.data.labels = labels;
    trendChartInstance.data.datasets[0].data = grossData;
    trendChartInstance.data.datasets[1].data = netData;
    trendChartInstance.options.scales.x.ticks.color = colors.text;
    trendChartInstance.options.scales.y.ticks.color = colors.text;
    trendChartInstance.options.scales.y.grid.color = colors.grid;
    trendChartInstance.options.plugins.legend.labels.color = colors.text;
    trendChartInstance.update();
  } else {
    trendChartInstance = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Tổng Lương (GROSS)',
            data: grossData,
            backgroundColor: 'rgba(37, 99, 235, 0.28)',
            borderColor: '#2563eb',
            borderWidth: 1.5,
            borderRadius: 6,
            maxBarThickness: 36
          },
          {
            label: 'Thực Lĩnh (NET)',
            data: netData,
            backgroundColor: '#059669',
            borderRadius: 6,
            maxBarThickness: 36
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: colors.text, boxWidth: 12, padding: 14, font: { family: 'Inter, system-ui, -apple-system, sans-serif', weight: '600' } }
          },
          tooltip: {
            callbacks: {
              label: (item) => ` ${item.dataset.label}: ${fmtVND(item.raw)}`
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: colors.text, font: { family: 'Inter, system-ui, -apple-system, sans-serif', weight: '600' } }
          },
          y: {
            beginAtZero: true,
            grid: { color: colors.grid },
            ticks: {
              color: colors.text,
              callback: (v) => fmtCompactVND(v)
            }
          }
        }
      }
    });
  }
}

function refreshChartTheme() {
  const rec = state.monthsData[state.currentMonth];
  if (!rec) return;
  const res = calculateMonth(rec, state.currentMonth);
  updateAnalytics(rec, res);
}

function updateGoalPlanner(recOverride) {
  const rec = recOverride || state.monthsData[state.currentMonth];
  if (!rec) return;
  const targetVal = parseFloat($('targetNetInput').value) || 0;
  const g = calculateGoal(rec, state.currentMonth, targetVal);

  $('goalProgressPct').textContent = `${g.progressPct}%`;
  $('goalProgressBar').style.width = `${g.progressPct}%`;

  // Highlight active preset chip
  document.querySelectorAll('.goal-chip').forEach(btn => {
    btn.classList.toggle('is-active', Number(btn.dataset.goal) === targetVal);
  });

  const box = $('goalResultBox');
  if (g.status === 'no_base') {
    box.innerHTML = `<div class="text-muted">Vui lòng nhập Lương cơ bản để tính kế hoạch mục tiêu.</div>`;
  } else if (g.status === 'reached') {
    box.innerHTML = `<div class="font-bold text-emerald">🎉 Đã đạt mục tiêu! Vượt ${escapeHtml(fmtVND(g.surplus))}</div>`;
  } else {
    box.innerHTML = `
      <div class="font-bold">Còn thiếu <span class="text-rose tabular">${escapeHtml(fmtVND(g.diff))}</span> để đạt ${escapeHtml(fmtVND(targetVal))}</div>
      <ul class="goal-list">
        <li>Làm thêm <strong>${escapeHtml(g.neededOtHours)} giờ</strong> Tăng ca ngày (150%)</li>
        <li>Hoặc <strong>${escapeHtml(g.neededOtNightHours)} giờ</strong> Tăng ca đêm (200%)</li>
        <li>Hoặc <strong>${escapeHtml(g.neededSunDays)} ngày</strong> Chủ Nhật (200%)</li>
      </ul>
    `;
  }
}

// ==========================================================================
// Tab Navigation
// ==========================================================================
function switchTab(tabName) {
  currentTab = tabName;
  ['dashboard', 'calendar', 'payslip', 'analytics'].forEach(t => {
    $(`tab-${t}`).classList.toggle('hidden', t !== tabName);
    $(`nav-desktop-${t}`)?.classList.toggle('is-active', t === tabName);
    $(`nav-mobile-${t}`)?.classList.toggle('is-active', t === tabName);
  });

  const rec = state.monthsData[state.currentMonth];
  if (rec) {
    const res = calculateMonth(rec, state.currentMonth);
    const timeline = calculateDailyTimeline(rec, state.currentMonth);
    renderDailyMotivation(rec, res, timeline);
  } else {
    $('dailyMotivationCard')?.classList.toggle('hidden', tabName !== 'dashboard' && tabName !== 'calendar');
  }

  updateWorkspaceHeading();
  if (tabName === 'analytics') {
    setTimeout(() => {
      if (pieChartInstance) pieChartInstance.resize();
      if (dailyChartInstance) dailyChartInstance.resize();
      if (trendChartInstance) trendChartInstance.resize();
    }, 30);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==========================================================================
// Exports: CSV, Backup JSON, Copy Summary to Clipboard
// ==========================================================================
function exportCSV() {
  const rec = state.monthsData[state.currentMonth];
  if (!rec) return;
  const res = calculateMonth(rec, state.currentMonth);
  let csv = '\uFEFFKhoản mục,Số giờ,Đơn giá (VNĐ),Thành tiền (VNĐ)\n';
  csv += `${csvCell('Nhân viên: ' + rec.empName + ' (' + rec.empId + ') - Tháng ' + state.currentMonth)},,,\n`;
  res.probationBreakdown.forEach(b => {
    if (b.hrs > 0) csv += `${csvCell('Thử việc: ' + b.label)},${b.hrs},${b.unitRounded},${b.lineRounded}\n`;
  });
  res.officialBreakdown.forEach(b => {
    csv += `${csvCell(b.label)},${b.hrs},${b.unitRounded},${b.lineRounded}\n`;
  });
  ALLOWANCE_ITEMS.forEach(a => {
    csv += `${csvCell('Phụ cấp: ' + a.label)},,,${rec.allowances[a.key] || 0}\n`;
  });
  csv += `${csvCell('TỔNG LƯƠNG (GROSS)')},,,${res.grossRounded}\n`;
  csv += `${csvCell('Trừ BHXH (' + rec.bhxhRate + '%)')},,,-${res.bhxhRounded}\n`;
  csv += `${csvCell('Thuế TNCN')},,,-${rec.taxAmount || 0}\n`;
  csv += `${csvCell('Phạt/Khác')},,,-${rec.penaltyAmount || 0}\n`;
  csv += `${csvCell('THỰC LĨNH (NET)')},,,${res.netRounded}\n`;

  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `Phieu_Luong_${currentEmpId}_${state.currentMonth}.csv`
  );
  showToast('Đã xuất file CSV bảng lương', 'emerald');
}

function exportBackupJSON() {
  const payload = {
    exportedAt: new Date().toISOString(),
    appVersion: '7.1',
    empId: currentEmpId,
    empName: employeesList[currentEmpId] || '',
    salaryState: state
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' }),
    `Backup_Luong_${currentEmpId}_${state.currentMonth}.json`
  );
  showToast('Đã tải bản sao lưu dữ liệu JSON', 'emerald');
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyPayrollSummary() {
  const rec = state.monthsData[state.currentMonth];
  if (!rec) return;
  const res = calculateMonth(rec, state.currentMonth);
  const text = [
    `PHIẾU LƯƠNG ${formatMonthLabel(state.currentMonth).toUpperCase()}`,
    `Nhân sự: ${rec.empName} (${rec.empId})`,
    `Lương cơ bản: ${fmtVND(rec.baseSalary)} (${rec.standardHours}h chuẩn)`,
    `-----------------------------`,
    `• Lương giờ công: ${fmtVND(res.workingSalaryRounded)} (${(res.officialTotalHours + res.probationTotalHours).toFixed(1)}h | OT: ${res.otHours.toFixed(1)}h)`,
    `• Phụ cấp & thưởng: ${fmtVND(res.allowanceSum)}`,
    `• TỔNG LƯƠNG (GROSS): ${fmtVND(res.grossRounded)}`,
    `• Giảm trừ (BHXH/Thuế/Phạt): -${fmtVND(res.totalDeductions)}`,
    `-----------------------------`,
    `=> THỰC LĨNH (NET): ${fmtVND(res.netRounded)}`,
    `Phép tồn: ${rec.remainingLeave.toFixed(2)} ngày`
  ].join('\n');

  try {
    await navigator.clipboard.writeText(text);
    showToast('Đã sao chép tóm tắt lương — dán vào Zalo ngay!', 'emerald');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast('Đã sao chép tóm tắt lương', 'emerald');
  }
}

// ==========================================================================
// Add Employee Modal (Admin Only)
// ==========================================================================
function openAddEmployeeModal() {
  if (authRole !== 'admin') return;
  $('newEmpIdInput').value = '';
  $('newEmpNameInput').value = '';
  $('addEmpError').classList.add('hidden');
  $('addEmployeeModal').classList.remove('hidden');
  setTimeout(() => $('newEmpIdInput').focus(), 60);
}

function closeAddEmployeeModal() {
  $('addEmployeeModal').classList.add('hidden');
}

async function handleAddEmployeeSubmit(e) {
  e.preventDefault();
  if (authRole !== 'admin') return;
  const rawId = $('newEmpIdInput').value;
  const rawName = $('newEmpNameInput').value.trim();
  const errEl = $('addEmpError');

  const safeId = rawId.trim().toUpperCase().replace(/[.#$\/\[\]\s]/g, '');
  if (!safeId) {
    errEl.textContent = 'Vui lòng nhập Mã nhân viên hợp lệ.';
    errEl.classList.remove('hidden');
    return;
  }
  if (employeesList[safeId]) {
    errEl.textContent = `Mã nhân viên "${safeId}" đã tồn tại.`;
    errEl.classList.remove('hidden');
    return;
  }
  if (!rawName) {
    errEl.textContent = 'Vui lòng nhập Họ và Tên nhân viên.';
    errEl.classList.remove('hidden');
    return;
  }

  try {
    if (syncService) syncService.flushAll();
    employeesList[safeId] = rawName;
    if (syncService && !isOfflineFallback) {
      await syncService.addEmployee(safeId, rawName);
    }
    renderEmpDropdowns();
    closeAddEmployeeModal();
    showToast(`Đã thêm nhân sự ${safeId} - ${rawName}`, 'emerald');
    switchEmployee(safeId);
  } catch {
    errEl.textContent = 'Không thể lưu lên Firebase. Kiểm tra kết nối mạng hoặc quyền Quản trị.';
    errEl.classList.remove('hidden');
  }
}

// ==========================================================================
// Authentication, Role Isolation & Access Request Flow
// ==========================================================================
function clearOfflineFallbackTimer() {
  if (offlineFallbackTimer) {
    clearTimeout(offlineFallbackTimer);
    offlineFallbackTimer = null;
  }
}

function resetWorkspaceState() {
  clearOfflineFallbackTimer();
  employeesList = {};
  state = { currentMonth: localStorage.getItem('DOBEST_CURRENT_MONTH') || getTodayMonthKey(), monthsData: {} };
  unsavedMonths.clear();
  dataReady = false;
  isInitialLoad = true;
  isOfflineFallback = false;
  loadToken++;
  adminRequestsMap = {};
  adminLinksMap = {};
  adminUidsMap = {};
  closeDayModal();
  closeAddEmployeeModal();
  closeConfirm();
  closeAdminModal();
  closeChangePasswordModal();
}

function showAuthGate(mode) {
  $('appShell').classList.add('hidden');
  $('authGateScreen').classList.remove('hidden');
  $('authStateLoading').classList.toggle('hidden', mode !== 'loading');
  $('authStateLogin').classList.toggle('hidden', mode !== 'login');
  $('authStatePending').classList.toggle('hidden', mode !== 'pending');

  if (mode === 'login') {
    $('webviewWarning').classList.toggle('hidden', !detectEmbeddedWebView());
  }
}

function showAuthError(msg) {
  const box = $('authErrorBox');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.classList.add('hidden');
  } else {
    showAuthInfo('');
    box.textContent = msg;
    box.classList.remove('hidden');
  }
}

function showAuthInfo(msg) {
  const box = $('authInfoBox');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.classList.add('hidden');
  } else {
    box.textContent = msg;
    box.classList.remove('hidden');
  }
}

function setAuthFormMode(mode) {
  authFormMode = mode === 'register' ? 'register' : 'login';
  const isReg = authFormMode === 'register';

  $('authModeLoginBtn').classList.toggle('is-active', !isReg);
  $('authModeRegisterBtn').classList.toggle('is-active', isReg);
  $('authFormHeading').textContent = isReg ? 'Đăng ký tài khoản mới' : 'Đăng nhập tài khoản';
  $('authFormDesc').innerHTML = isReg
    ? 'Tạo tài khoản bằng <strong>Email</strong> hoặc <strong>Tên đăng nhập (VD: Mã NV)</strong>. Sau khi đăng ký, bạn gửi yêu cầu để Quản trị viên duyệt.'
    : 'Dùng <strong>Tài khoản &amp; Mật khẩu</strong> (nhân sự hoặc Admin) hoặc <strong>Google</strong> để vào bảng lương riêng tư.';
  $('authDisplayNameField').classList.toggle('hidden', !isReg);
  $('authConfirmPasswordField').classList.toggle('hidden', !isReg);
  $('btnForgotPassword').classList.toggle('hidden', isReg);
  $('btnPasswordSubmit').textContent = isReg ? 'Đăng ký tài khoản' : 'Đăng nhập';
  $('authPasswordInput').setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
  showAuthError('');
  showAuthInfo('');
}

function applyRoleUI() {
  const isAdmin = authRole === 'admin';
  const canChangePwd = !!(syncService && syncService.hasPasswordProvider());

  // Account card in desktop sidebar
  renderAvatar($('accountAvatarDesktop'), {
    photoURL: authUser?.photoURL,
    displayName: authUser?.displayName || shortName(employeesList[currentEmpId]),
    email: authUser?.email
  });
  $('accountNameDesktop').textContent = authUser?.displayName || shortName(employeesList[currentEmpId]) || 'Tài khoản';
  $('accountEmailDesktop').textContent = formatAccountIdentifier(authUser?.email || '');
  const roleBadge = $('accountRoleBadgeDesktop');
  roleBadge.textContent = isAdmin ? 'Admin' : 'NV';
  roleBadge.classList.toggle('is-admin', isAdmin);

  // Change password buttons (only for Email/Password accounts)
  $('btnOpenChangePwdDesktop').classList.toggle('hidden', !canChangePwd);
  $('btnOpenChangePwdMobile').classList.toggle('hidden', !canChangePwd);

  // Toggle admin vs member employee selectors
  $('adminEmpBoxDesktop').classList.toggle('hidden', !isAdmin);
  $('adminEmpWrapMobile').classList.toggle('hidden', !isAdmin);
  $('memberEmpBadgeDesktop').classList.toggle('hidden', isAdmin);
  $('memberEmpPillMobile').classList.toggle('hidden', isAdmin);

  // Admin navigation & mobile shield button
  $('adminNavSection').classList.toggle('hidden', !isAdmin);
  $('btnOpenAdminMobile').classList.toggle('hidden', !isAdmin);

  // Public database security alert banner (admin only)
  $('securityWarningBanner').classList.toggle('hidden', !(isAdmin && dbPrivacyStatus === 'public'));

  if (!isAdmin) {
    updateMemberEmpBadges();
  }
  updateDeleteEmpButtonVisibility();
}

function showMainWorkspace() {
  $('authGateScreen').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  applyRoleUI();
}

function renderPendingAccessScreen() {
  if (!authUser) return;
  const fallbackName = pendingSignupProfile?.name || authUser.displayName || 'Tài khoản';
  renderAvatar($('pendingUserAvatar'), {
    photoURL: authUser.photoURL,
    displayName: fallbackName,
    email: authUser.email
  });
  $('pendingUserName').textContent = fallbackName;
  $('pendingUserEmail').textContent = formatAccountIdentifier(authUser.email || '');

  const hasPending = !!(pendingAccessRequest && pendingAccessRequest.requestedEmpId);
  $('requestFormWrap').classList.toggle('hidden', hasPending);
  $('requestWaitingWrap').classList.toggle('hidden', !hasPending);
  $('reqFormError').classList.add('hidden');

  if (hasPending) {
    $('waitingEmpIdLabel').textContent = pendingAccessRequest.requestedEmpId;
    $('waitingEmpNameLabel').textContent = pendingAccessRequest.requestedName || fallbackName;
  } else {
    $('reqEmpIdInput').value = pendingSignupProfile?.suggestedEmpId || '';
    $('reqEmpNameInput').value = pendingSignupProfile?.name || authUser.displayName || '';
  }
}

async function handlePasswordAuthSubmit(e) {
  e.preventDefault();
  showAuthError('');
  showAuthInfo('');

  const rawId = $('authIdentifierInput').value;
  const password = $('authPasswordInput').value;
  const parsed = normalizeLoginIdentifier(rawId);
  if (!parsed.valid) {
    showAuthError(parsed.error);
    return;
  }

  const submitBtn = $('btnPasswordSubmit');
  const isReg = authFormMode === 'register';

  if (isReg) {
    const displayName = $('authDisplayNameInput').value.trim();
    const confirmPwd = $('authConfirmPasswordInput').value;
    if (!displayName) {
      showAuthError('Vui lòng nhập Họ và Tên của bạn.');
      return;
    }
    if (!password || password.length < 6) {
      showAuthError('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (password !== confirmPwd) {
      showAuthError('Mật khẩu nhập lại không khớp.');
      return;
    }
    pendingSignupProfile = {
      name: displayName,
      suggestedEmpId: parsed.isUsername ? parsed.displayIdentifier.toUpperCase() : ''
    };
  } else if (!password) {
    showAuthError('Vui lòng nhập mật khẩu.');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = isReg ? 'Đang đăng ký...' : 'Đang đăng nhập...';
  try {
    if (isReg) {
      await syncService.signUpWithPassword(rawId, password, pendingSignupProfile.name);
      showToast('Đăng ký thành công! Hãy gửi Mã NV để Quản trị viên duyệt.', 'emerald');
    } else {
      await syncService.signInWithPassword(rawId, password);
    }
    $('authPasswordInput').value = '';
    $('authConfirmPasswordInput').value = '';
  } catch (err) {
    pendingSignupProfile = null;
    showAuthError(formatAuthError(err));
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = authFormMode === 'register' ? 'Đăng ký tài khoản' : 'Đăng nhập';
  }
}

async function handleForgotPasswordClick() {
  showAuthError('');
  showAuthInfo('');
  const rawId = $('authIdentifierInput').value;
  if (!rawId.trim()) {
    showAuthError('Nhập địa chỉ Email của bạn vào ô "Email hoặc Tên đăng nhập" trước rồi bấm Quên mật khẩu.');
    $('authIdentifierInput').focus();
    return;
  }
  try {
    const sentEmail = await syncService.sendPasswordReset(rawId);
    showAuthInfo(`Đã gửi liên kết đặt lại mật khẩu tới ${sentEmail}. Kiểm tra Hộp thư đến hoặc thư mục Spam!`);
  } catch (err) {
    showAuthError(formatAuthError(err));
  }
}

async function handleGoogleSignInClick() {
  const btn = $('btnGoogleSignIn');
  const label = $('btnGoogleSignInLabel');
  showAuthError('');
  showAuthInfo('');
  btn.disabled = true;
  label.textContent = 'Đang mở đăng nhập Google...';
  try {
    await syncService.signInWithGoogle();
  } catch (err) {
    showAuthError(formatAuthError(err));
  } finally {
    btn.disabled = false;
    label.textContent = 'Đăng nhập bằng Google';
  }
}

function openChangePasswordModal() {
  if (!syncService || !syncService.hasPasswordProvider()) return;
  $('oldPasswordInput').value = '';
  $('newPasswordInput').value = '';
  $('confirmNewPasswordInput').value = '';
  $('changePwdError').classList.add('hidden');
  $('changePasswordModal').classList.remove('hidden');
  setTimeout(() => $('oldPasswordInput').focus(), 60);
}

function closeChangePasswordModal() {
  $('changePasswordModal')?.classList.add('hidden');
}

async function handleChangePasswordSubmit(e) {
  e.preventDefault();
  const oldPwd = $('oldPasswordInput').value;
  const newPwd = $('newPasswordInput').value;
  const confirmPwd = $('confirmNewPasswordInput').value;
  const errEl = $('changePwdError');
  errEl.classList.add('hidden');

  if (!oldPwd) {
    errEl.textContent = 'Vui lòng nhập mật khẩu hiện tại.';
    errEl.classList.remove('hidden');
    return;
  }
  if (!newPwd || newPwd.length < 6) {
    errEl.textContent = 'Mật khẩu mới cần tối thiểu 6 ký tự.';
    errEl.classList.remove('hidden');
    return;
  }
  if (newPwd !== confirmPwd) {
    errEl.textContent = 'Mật khẩu mới nhập lại không khớp.';
    errEl.classList.remove('hidden');
    return;
  }

  const btn = $('btnSaveNewPassword');
  btn.disabled = true;
  btn.textContent = 'Đang lưu...';
  try {
    await syncService.changeOwnPassword(oldPwd, newPwd);
    closeChangePasswordModal();
    showToast('Đã đổi mật khẩu thành công!', 'emerald');
  } catch (err) {
    errEl.textContent = formatAuthError(err);
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Lưu mật khẩu';
  }
}

async function handleSignOutClick() {
  try {
    pendingSignupProfile = null;
    await syncService.signOut();
    showToast('Đã đăng xuất an toàn', 'emerald');
  } catch {
    showToast('Không thể đăng xuất, vui lòng thử lại', 'rose');
  }
}

async function handleAccessRequestSubmit(e) {
  e.preventDefault();
  const rawId = $('reqEmpIdInput').value;
  const rawName = $('reqEmpNameInput').value.trim();
  const errEl = $('reqFormError');
  errEl.classList.add('hidden');

  const safeId = rawId.trim().toUpperCase().replace(/[.#$\/\[\]\s]/g, '');
  if (!safeId) {
    errEl.textContent = 'Vui lòng nhập Mã Nhân Viên hợp lệ (không chứa ký tự đặc biệt).';
    errEl.classList.remove('hidden');
    return;
  }
  if (!rawName) {
    errEl.textContent = 'Vui lòng nhập Họ và Tên của bạn.';
    errEl.classList.remove('hidden');
    return;
  }

  const submitBtn = $('btnSubmitAccessRequest');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang gửi yêu cầu...';
  try {
    pendingAccessRequest = await syncService.submitAccessRequest({
      requestedEmpId: safeId,
      requestedName: rawName
    });
    renderPendingAccessScreen();
    showToast('Đã gửi yêu cầu tới Quản trị viên', 'emerald');
  } catch (err) {
    errEl.textContent = err?.message || 'Không thể gửi yêu cầu. Vui lòng kiểm tra kết nối mạng.';
    errEl.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Gửi yêu cầu cho Quản trị viên';
  }
}

async function handleAuthUserChange(user) {
  const myGen = ++authGeneration;
  clearOfflineFallbackTimer();

  if (!user) {
    authUser = null;
    authRole = 'signed_out';
    linkedEmpId = null;
    pendingAccessRequest = null;
    if (syncService) syncService.detachAllListeners();
    resetWorkspaceState();
    showAuthError('');
    showAuthGate('login');
    return;
  }

  authUser = user;
  resetWorkspaceState();
  showAuthGate('loading');

  try {
    const access = await syncService.resolveUserAccess(user);
    if (myGen !== authGeneration) return;

    authRole = access.role;
    dbPrivacyStatus = access.dbPrivacy;
    linkedEmpId = access.linkedEmpId || null;
    pendingAccessRequest = access.pendingRequest || null;

    if (authRole === 'unapproved') {
      renderPendingAccessScreen();
      showAuthGate('pending');
      syncService.watchPendingApproval(() => {
        if (myGen !== authGeneration) return;
        showToast('Quản trị viên đã duyệt tài khoản của bạn!', 'emerald');
        handleAuthUserChange(authUser);
      });
      return;
    }

    if (authRole === 'admin') {
      const savedEmp = localStorage.getItem('DOBEST_CURRENT_EMP');
      currentEmpId = savedEmp || linkedEmpId || 'DB0351';
      showMainWorkspace();

      syncService.startAdminSession({
        onEmployeesChange: (list) => {
          if (myGen !== authGeneration) return;
          employeesList = list;
          let currentRemoved = false;
          if (!employeesList[currentEmpId]) {
            const nextId = (linkedEmpId && employeesList[linkedEmpId])
              ? linkedEmpId
              : Object.keys(employeesList)[0];
            if (nextId) {
              currentEmpId = nextId;
              localStorage.setItem('DOBEST_CURRENT_EMP', currentEmpId);
              currentRemoved = true;
            }
          }
          renderEmpDropdowns();
          if (!$('adminModal').classList.contains('hidden')) {
            renderPendingRequestsList();
            renderApprovedMembersList();
            renderAdminEmpProfilesList();
            renderAdminCreatePanel();
          }
          if (isInitialLoad || isOfflineFallback || currentRemoved) {
            isInitialLoad = false;
            loadEmployeeData(currentEmpId);
          }
        },
        onAccessRequestsChange: (map) => {
          if (myGen !== authGeneration) return;
          adminRequestsMap = map || {};
          updateAdminBadgesUI();
          if (!$('adminModal').classList.contains('hidden')) {
            renderPendingRequestsList();
          }
        },
        onAccountLinksChange: (map) => {
          if (myGen !== authGeneration) return;
          adminLinksMap = map || {};
          updateAdminBadgesUI();
          if (!$('adminModal').classList.contains('hidden')) {
            renderApprovedMembersList();
            renderAdminEmpProfilesList();
          }
        },
        onAdminsChange: (map) => {
          if (myGen !== authGeneration) return;
          adminUidsMap = map || {};
          if (!$('adminModal').classList.contains('hidden')) {
            renderApprovedMembersList();
          }
        }
      });

      offlineFallbackTimer = setTimeout(() => {
        if (myGen === authGeneration && isInitialLoad && !dataReady) {
          activateOfflineFallback();
        }
      }, 4500);
      return;
    }

    if (authRole === 'member' && linkedEmpId) {
      currentEmpId = linkedEmpId;
      showMainWorkspace();

      syncService.startMemberSession(linkedEmpId, {
        onEmployeesChange: (list) => {
          if (myGen !== authGeneration) return;
          employeesList = list;
          renderEmpDropdowns();
          if (isInitialLoad || isOfflineFallback) {
            isInitialLoad = false;
            loadEmployeeData(currentEmpId);
          }
        },
        onLinkChanged: (newLink) => {
          if (myGen !== authGeneration) return;
          showToast(`Hồ sơ đã được cập nhật sang mã ${newLink.empId}`, 'emerald');
          handleAuthUserChange(authUser);
        },
        onAccessRevoked: () => {
          if (myGen !== authGeneration) return;
          showToast('Quyền truy cập của bạn đã thay đổi.', 'amber');
          handleAuthUserChange(authUser);
        }
      });

      offlineFallbackTimer = setTimeout(() => {
        if (myGen === authGeneration && isInitialLoad && !dataReady) {
          activateOfflineFallback();
        }
      }, 4500);
    }
  } catch (err) {
    if (myGen !== authGeneration) return;
    showAuthGate('login');
    showAuthError(formatAuthError(err));
  }
}

// ==========================================================================
// Admin Member & Security Modal
// ==========================================================================
function updateAdminBadgesUI() {
  const reqCount = Object.keys(adminRequestsMap || {}).length;
  const memCount = Object.keys(adminLinksMap || {}).length;

  const desktopBadge = $('pendingReqBadgeDesktop');
  if (desktopBadge) {
    desktopBadge.textContent = String(reqCount);
    desktopBadge.classList.toggle('hidden', reqCount === 0);
  }
  const mobileDot = $('pendingReqDotMobile');
  if (mobileDot) {
    mobileDot.classList.toggle('hidden', reqCount === 0);
  }
  const tabReq = $('adminTabReqCount');
  if (tabReq) {
    tabReq.textContent = String(reqCount);
    tabReq.classList.toggle('has-pending', reqCount > 0);
  }
  const tabMem = $('adminTabMemCount');
  if (tabMem) {
    tabMem.textContent = String(memCount);
  }
}

function switchAdminTab(tabName) {
  currentAdminTab = tabName;
  ['requests', 'members', 'create', 'security'].forEach((t) => {
    const btn = $(`adminTabBtn${t.charAt(0).toUpperCase() + t.slice(1)}`);
    const panel = $(`adminPanel${t.charAt(0).toUpperCase() + t.slice(1)}`);
    if (btn) btn.classList.toggle('is-active', t === tabName);
    if (panel) panel.classList.toggle('hidden', t !== tabName);
  });

  if (tabName === 'requests') renderPendingRequestsList();
  else if (tabName === 'members') {
    renderApprovedMembersList();
    renderAdminEmpProfilesList();
  }
  else if (tabName === 'create') renderAdminCreatePanel();
  else if (tabName === 'security') updateSecurityPanelUI();
}

function openAdminModal(initialTab = null) {
  if (authRole !== 'admin') return;
  const hasPending = Object.keys(adminRequestsMap || {}).length > 0;
  const targetTab = initialTab || (dbPrivacyStatus === 'public' ? 'security' : (hasPending ? 'requests' : 'members'));
  updateAdminBadgesUI();
  switchAdminTab(targetTab);
  $('adminModal').classList.remove('hidden');
}

function closeAdminModal() {
  $('adminModal')?.classList.add('hidden');
}

function formatShortTime(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} lúc ${hh}:${mi}`;
  } catch {
    return '';
  }
}

function renderPendingRequestsList() {
  const container = $('pendingRequestsList');
  if (!container) return;

  const entries = Object.entries(adminRequestsMap || {}).sort(
    (a, b) => (b[1]?.requestedAt || 0) - (a[1]?.requestedAt || 0)
  );

  if (entries.length === 0) {
    container.innerHTML = `<div class="admin-empty">Không có yêu cầu nào đang chờ duyệt.</div>`;
    return;
  }

  const empIds = Object.keys(employeesList).sort();

  container.innerHTML = entries.map(([uid, req]) => {
    const reqId = req.requestedEmpId || '';
    const reqName = req.requestedName || req.displayName || '';
    const existsInDb = !!(reqId && employeesList[reqId]);
    const initial = ((reqName || req.email || 'U').trim()[0] || 'U').toUpperCase();
    const displayId = formatAccountIdentifier(req.email || uid);

    let optionsHtml = '';
    if (reqId && !existsInDb) {
      optionsHtml += `<option value="__NEW__:${escapeHtml(reqId)}" selected>+ Tạo mã mới: ${escapeHtml(reqId)} - ${escapeHtml(shortName(reqName))}</option>`;
    }
    empIds.forEach((id) => {
      const selected = existsInDb && id === reqId ? 'selected' : '';
      optionsHtml += `<option value="${escapeHtml(id)}" ${selected}>${escapeHtml(id)} - ${escapeHtml(shortName(employeesList[id]))}</option>`;
    });

    return `
      <div class="admin-item-card" data-req-uid="${escapeHtml(uid)}">
        <div class="admin-item-top">
          <div class="account-avatar">${escapeHtml(initial)}</div>
          <div class="admin-item-info">
            <div class="admin-item-name">
              <span>${escapeHtml(reqName)}</span>
              <span class="role-pill">Xin mã: ${escapeHtml(reqId)}</span>
            </div>
            <div class="admin-item-sub">${escapeHtml(displayId)}${req.requestedAt ? ' · ' + escapeHtml(formatShortTime(req.requestedAt)) : ''}</div>
          </div>
        </div>
        <div class="admin-item-controls">
          <select class="admin-emp-select" data-req-select="${escapeHtml(uid)}" aria-label="Chọn mã nhân sự để gắn">
            ${optionsHtml}
          </select>
          <button type="button" class="btn btn-sm btn-emerald" data-approve-uid="${escapeHtml(uid)}">Duyệt</button>
          <button type="button" class="btn btn-sm btn-danger-ghost" data-reject-uid="${escapeHtml(uid)}">Từ chối</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderApprovedMembersList() {
  const container = $('approvedMembersList');
  if (!container) return;

  const entries = Object.entries(adminLinksMap || {}).sort(
    (a, b) => (b[1]?.approvedAt || 0) - (a[1]?.approvedAt || 0)
  );

  if (entries.length === 0) {
    container.innerHTML = `<div class="admin-empty">Chưa có thành viên nào khác được duyệt. Bạn có thể duyệt ở tab <strong>Chờ duyệt</strong> hoặc tạo sẵn tài khoản ở tab <strong>+ Tạo TK</strong>.</div>`;
    return;
  }

  const empIds = Object.keys(employeesList).sort();

  container.innerHTML = entries.map(([uid, link]) => {
    const isSelf = authUser && uid === authUser.uid;
    const isTargetAdmin = adminUidsMap[uid] === true;
    const initial = ((link.displayName || link.email || 'U').trim()[0] || 'U').toUpperCase();
    const displayId = formatAccountIdentifier(link.email || uid);

    const optsHtml = empIds.map((id) => {
      const selected = id === link.empId ? 'selected' : '';
      return `<option value="${escapeHtml(id)}" ${selected}>${escapeHtml(id)} - ${escapeHtml(shortName(employeesList[id]))}</option>`;
    }).join('');
    const missingOpt = (link.empId && !employeesList[link.empId])
      ? `<option value="${escapeHtml(link.empId)}" selected>${escapeHtml(link.empId)} (chưa có tên)</option>`
      : '';

    return `
      <div class="admin-item-card" data-member-uid="${escapeHtml(uid)}">
        <div class="admin-item-top">
          <div class="account-avatar">${escapeHtml(initial)}</div>
          <div class="admin-item-info">
            <div class="admin-item-name">
              <span>${escapeHtml(link.displayName || displayId)}</span>
              ${isTargetAdmin ? '<span class="role-pill is-admin">Admin</span>' : '<span class="role-pill">NV</span>'}
              ${isSelf ? '<span class="text-xs text-muted">(Bạn)</span>' : ''}
            </div>
            <div class="admin-item-sub">${escapeHtml(displayId)}</div>
          </div>
        </div>
        <div class="admin-item-controls">
          <select class="admin-emp-select" data-member-emp-select="${escapeHtml(uid)}" aria-label="Đổi mã nhân sự liên kết">
            ${missingOpt}${optsHtml}
          </select>
          ${!isSelf ? `
            <button type="button" class="btn btn-sm btn-secondary" data-toggle-admin-uid="${escapeHtml(uid)}">
              ${isTargetAdmin ? 'Gỡ Admin' : 'Cấp Admin'}
            </button>
            <button type="button" class="btn btn-sm btn-danger-ghost" data-revoke-uid="${escapeHtml(uid)}">Thu hồi</button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function renderAdminEmpProfilesList() {
  const container = $('adminEmpProfilesList');
  const countEl = $('adminEmpProfileCount');
  if (!container) return;

  const empIds = Object.keys(employeesList || {}).sort();
  if (countEl) countEl.textContent = String(empIds.length);

  if (empIds.length === 0) {
    container.innerHTML = `<div class="admin-empty">Chưa có hồ sơ nhân sự nào trên hệ thống.</div>`;
    return;
  }

  const linkedCounts = {};
  Object.values(adminLinksMap || {}).forEach((link) => {
    if (link && link.empId) {
      linkedCounts[link.empId] = (linkedCounts[link.empId] || 0) + 1;
    }
  });

  const canDeleteAny = empIds.length > 1;

  container.innerHTML = empIds.map((id) => {
    const fullName = employeesList[id] || id;
    const linkedNum = linkedCounts[id] || 0;
    const isCurrent = id === currentEmpId;
    const linkDesc = linkedNum > 0
      ? `Đang liên kết ${linkedNum} tài khoản`
      : 'Chưa liên kết tài khoản (hồ sơ độc lập / test)';
    const deleteTitle = canDeleteAny
      ? `Xóa vĩnh viễn hồ sơ ${id}`
      : 'Không thể xóa hồ sơ nhân sự cuối cùng';

    return `
      <div class="admin-emp-row" data-emp-profile-id="${escapeHtml(id)}">
        <div class="admin-emp-row-meta">
          <div class="admin-emp-row-title">
            <span class="admin-emp-code">${escapeHtml(id)}</span>
            <span>${escapeHtml(fullName)}</span>
            ${isCurrent ? '<span class="role-pill">Đang xem</span>' : ''}
          </div>
          <div class="admin-emp-row-sub">${escapeHtml(linkDesc)}</div>
        </div>
        <div class="admin-emp-row-actions">
          <button
            type="button"
            class="btn btn-sm btn-danger-ghost"
            data-delete-emp-id="${escapeHtml(id)}"
            title="${escapeHtml(deleteTitle)}"
            ${canDeleteAny ? '' : 'disabled'}
          >Xóa hồ sơ</button>
        </div>
      </div>
    `;
  }).join('');
}

function generateReadablePassword(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  const buf = new Uint32Array(len);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(buf);
    for (let i = 0; i < len; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function syncAdminCreateEmpFields() {
  const sel = $('adminCreateEmpSelect');
  if (!sel) return;
  const isNew = sel.value === '__NEW__';
  $('adminCreateNewEmpWrap').classList.toggle('hidden', !isNew);

  if (!isNew && sel.value) {
    const idInput = $('adminCreateIdentifier');
    if (idInput && !idInput.value.trim()) {
      idInput.value = sel.value.toLowerCase();
    }
  }
}

function renderAdminCreatePanel() {
  const sel = $('adminCreateEmpSelect');
  if (!sel) return;
  const prevVal = sel.value;
  const empIds = Object.keys(employeesList).sort();

  let html = `<option value="__NEW__">+ Tạo hồ sơ nhân sự mới</option>`;
  empIds.forEach((id) => {
    html += `<option value="${escapeHtml(id)}">${escapeHtml(id)} - ${escapeHtml(shortName(employeesList[id]))}</option>`;
  });
  sel.innerHTML = html;

  if (prevVal && (prevVal === '__NEW__' || employeesList[prevVal])) {
    sel.value = prevVal;
  } else if (empIds.length > 0) {
    sel.value = empIds[0];
  } else {
    sel.value = '__NEW__';
  }

  $('adminCreateError').classList.add('hidden');
  syncAdminCreateEmpFields();
}

async function handleAdminCreateAccountSubmit(e) {
  e.preventDefault();
  if (authRole !== 'admin') return;

  const errEl = $('adminCreateError');
  const okEl = $('adminCreateSuccess');
  errEl.classList.add('hidden');
  okEl.classList.add('hidden');

  const selVal = $('adminCreateEmpSelect').value;
  const isNewEmp = selVal === '__NEW__';
  let empId = selVal;
  let fullName = '';

  if (isNewEmp) {
    empId = $('adminCreateNewEmpId').value.trim().toUpperCase().replace(/[.#$\/\[\]\s]/g, '');
    fullName = $('adminCreateNewEmpName').value.trim();
    if (!empId) {
      errEl.textContent = 'Vui lòng nhập Mã Nhân Viên mới hợp lệ.';
      errEl.classList.remove('hidden');
      return;
    }
    if (!fullName) {
      errEl.textContent = 'Vui lòng nhập Họ và Tên cho nhân sự mới.';
      errEl.classList.remove('hidden');
      return;
    }
  } else {
    fullName = employeesList[empId] || empId;
  }

  const rawIdentifier = $('adminCreateIdentifier').value.trim();
  const password = $('adminCreatePassword').value;
  const grantAdmin = $('adminCreateGrantAdmin').checked;

  const parsed = normalizeLoginIdentifier(rawIdentifier);
  if (!parsed.valid) {
    errEl.textContent = parsed.error;
    errEl.classList.remove('hidden');
    return;
  }
  if (!password || password.length < 6) {
    errEl.textContent = 'Mật khẩu cần tối thiểu 6 ký tự.';
    errEl.classList.remove('hidden');
    return;
  }

  const btn = $('btnAdminCreateSubmit');
  btn.disabled = true;
  btn.textContent = 'Đang tạo tài khoản...';
  try {
    const created = await syncService.adminCreateMemberAccount({
      identifier: rawIdentifier,
      password,
      empId,
      fullName,
      createEmployeeIfMissing: isNewEmp && !employeesList[empId],
      grantAdmin
    });

    const roleText = created.grantAdmin ? 'Quản trị viên (Admin)' : 'Nhân sự (chỉ xem hồ sơ cá nhân)';
    const loginUrl = window.location.origin + window.location.pathname;
    lastCreatedAccountSummary = [
      `THÔNG TIN ĐĂNG NHẬP BẢNG LƯƠNG`,
      `• Link truy cập: ${loginUrl}`,
      `• Nhân sự: ${created.fullName} (${created.empId})`,
      `• Tài khoản: ${created.displayIdentifier}`,
      `• Mật khẩu: ${password}`,
      `• Quyền: ${roleText}`,
      `(Sau khi đăng nhập, bạn có thể bấm biểu tượng Chìa khóa để tự đổi mật khẩu riêng.)`
    ].join('\n');

    $('adminCreateSuccessText').innerHTML =
      `<strong>✅ Đã tạo tài khoản thành công!</strong><br/>` +
      `Tài khoản: <code>${escapeHtml(created.displayIdentifier)}</code> · Mật khẩu: <code>${escapeHtml(password)}</code> · Mã NV: <strong>${escapeHtml(created.empId)}</strong>${created.grantAdmin ? ' · <strong>Admin</strong>' : ''}`;
    okEl.classList.remove('hidden');

    $('adminCreateIdentifier').value = '';
    $('adminCreatePassword').value = '';
    $('adminCreateNewEmpId').value = '';
    $('adminCreateNewEmpName').value = '';
    $('adminCreateGrantAdmin').checked = false;
    showToast(`Đã tạo tài khoản ${created.displayIdentifier} (${created.empId})`, 'emerald');
  } catch (err) {
    errEl.textContent = formatAuthError(err);
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Tạo tài khoản & Cấp quyền ngay';
  }
}

function updateSecurityPanelUI() {
  const statusBox = $('securityStatusBox');
  const titleEl = $('securityStatusTitle');
  const descEl = $('securityStatusDesc');

  statusBox.classList.remove('is-private', 'is-public', 'is-unknown');
  if (dbPrivacyStatus === 'private') {
    statusBox.classList.add('is-private');
    titleEl.textContent = '🟢 Firebase đã khóa Private an toàn';
    descEl.textContent = 'Người lạ không thể đọc hoặc sửa dữ liệu lương. Chỉ tài khoản đã duyệt mới vào được hồ sơ của mình.';
  } else if (dbPrivacyStatus === 'public') {
    statusBox.classList.add('is-public');
    titleEl.textContent = '🔴 Database hiện vẫn đang Public!';
    descEl.textContent = 'Sao chép đoạn Rules bên dưới và dán vào Firebase Console → Realtime Database → Rules → Publish ngay.';
  } else {
    statusBox.classList.add('is-unknown');
    titleEl.textContent = '⚪ Chưa xác định trạng thái Database';
    descEl.textContent = 'Bấm "Kiểm tra lại" khi có mạng để xác minh trạng thái khóa Private.';
  }

  $('securityAdminEmail').textContent = formatAccountIdentifier(authUser?.email || '') || 'Chưa đăng nhập';
  $('securityAdminUid').textContent = authUser?.uid || '—';
  const rulesEmail = (authUser?.email && !authUser.email.endsWith('@dobest.local'))
    ? authUser.email
    : 'thay_bang_email_admin@gmail.com';
  $('rulesCodePreview').value = buildDatabaseRulesJson(rulesEmail);
}

async function handleRecheckPrivacy() {
  const btn = $('btnRecheckPrivacy');
  btn.disabled = true;
  btn.textContent = 'Đang kiểm tra...';
  try {
    dbPrivacyStatus = await syncService.checkDatabasePrivacy();
    applyRoleUI();
    updateSecurityPanelUI();
    if (dbPrivacyStatus === 'private') {
      showToast('Xác nhận: Firebase đã khóa Private an toàn!', 'emerald');
    } else if (dbPrivacyStatus === 'public') {
      showToast('Database vẫn đang Public — hãy dán Rules và bấm Publish', 'amber');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Kiểm tra lại';
  }
}

async function handleApproveRequest(targetUid) {
  const req = adminRequestsMap[targetUid];
  if (!req) return;
  const selectEl = document.querySelector(`[data-req-select="${CSS.escape(targetUid)}"]`);
  const rawVal = selectEl ? selectEl.value : '';
  if (!rawVal) return;

  const isNew = rawVal.startsWith('__NEW__:');
  const empId = isNew ? rawVal.slice('__NEW__:'.length) : rawVal;

  try {
    await syncService.approveAccessRequest({
      targetUid,
      empId,
      empName: req.requestedName || req.displayName || empId,
      email: req.email,
      displayName: req.displayName || req.requestedName,
      createEmployeeIfMissing: isNew
    });
    showToast(`Đã duyệt ${formatAccountIdentifier(req.email) || req.requestedName} → Mã ${empId}`, 'emerald');
  } catch (err) {
    showToast(err?.message || 'Không thể duyệt yêu cầu. Kiểm tra Rules/mạng.', 'rose');
  }
}

async function handleRejectRequest(targetUid) {
  const req = adminRequestsMap[targetUid];
  if (!req) return;
  const label = formatAccountIdentifier(req.email) || req.requestedName;
  openConfirm({
    title: 'Từ chối yêu cầu truy cập?',
    message: `Từ chối tài khoản ${label} (xin mã ${req.requestedEmpId})?`,
    okText: 'Từ chối',
    onConfirm: async () => {
      try {
        await syncService.rejectAccessRequest(targetUid);
        showToast('Đã từ chối yêu cầu truy cập', 'amber');
      } catch {
        showToast('Không thể từ chối yêu cầu', 'rose');
      }
    }
  });
}

async function handleRevokeMember(targetUid) {
  const link = adminLinksMap[targetUid];
  if (!link) return;
  const label = formatAccountIdentifier(link.email) || link.displayName;
  openConfirm({
    title: 'Thu hồi quyền truy cập?',
    message: `Tài khoản ${label} (Mã ${link.empId}) sẽ lập tức mất quyền xem/sửa dữ liệu. Dữ liệu lương của mã ${link.empId} vẫn được giữ nguyên.`,
    okText: 'Thu hồi ngay',
    onConfirm: async () => {
      try {
        await syncService.revokeMemberAccess(targetUid);
        showToast(`Đã thu hồi quyền của ${label || link.empId}`, 'amber');
      } catch {
        showToast('Không thể thu hồi quyền', 'rose');
      }
    }
  });
}

async function handleToggleMemberAdmin(targetUid) {
  const link = adminLinksMap[targetUid];
  const isCurrentlyAdmin = adminUidsMap[targetUid] === true;
  const label = formatAccountIdentifier(link?.email) || targetUid;
  openConfirm({
    title: isCurrentlyAdmin ? 'Gỡ quyền Quản trị?' : 'Cấp quyền Quản trị (Admin)?',
    message: isCurrentlyAdmin
      ? `${label} sẽ trở lại quyền nhân sự thường (chỉ xem được mã ${link?.empId}).`
      : `${label} sẽ có toàn quyền xem/sửa tất cả nhân sự và duyệt thành viên mới.`,
    okText: isCurrentlyAdmin ? 'Gỡ Admin' : 'Cấp Admin',
    onConfirm: async () => {
      try {
        await syncService.setAdminRole(targetUid, !isCurrentlyAdmin);
        showToast(isCurrentlyAdmin ? 'Đã gỡ quyền Admin' : 'Đã cấp quyền Admin', 'emerald');
      } catch (err) {
        showToast(err?.message || 'Không thể cập nhật quyền Admin', 'rose');
      }
    }
  });
}

async function handleDeleteEmployeeProfile(empId) {
  if (authRole !== 'admin') return;
  if (!empId || !employeesList[empId]) return;

  const allIds = Object.keys(employeesList);
  if (allIds.length <= 1) {
    showToast('Không thể xóa hồ sơ nhân sự cuối cùng trên hệ thống.', 'amber');
    return;
  }

  const empName = employeesList[empId] || empId;
  const linkedEntries = Object.entries(adminLinksMap || {}).filter(
    ([, link]) => link && link.empId === empId
  );
  const linkedUids = linkedEntries.map(([uid]) => uid);
  const includesSelf = !!(authUser && linkedUids.includes(authUser.uid));

  const lines = [
    `Bạn sắp xóa VĨNH VIỄN hồ sơ "${empId} - ${empName}" khỏi hệ thống.`,
    'Toàn bộ bảng lương, lịch chấm công và phụ cấp của mã này trên Firebase sẽ bị xóa hoàn toàn và không thể khôi phục.'
  ];
  if (linkedUids.length > 0) {
    lines.push(
      `Đồng thời sẽ tự động gỡ liên kết của ${linkedUids.length} tài khoản đang gắn với mã này${includesSelf ? ' (quyền Admin của bạn vẫn được giữ nguyên)' : ''}.`
    );
  }

  openConfirm({
    title: 'Xóa vĩnh viễn hồ sơ nhân sự?',
    message: lines.join('\n\n'),
    okText: 'Xóa vĩnh viễn',
    danger: true,
    requireTypedText: empId,
    onConfirm: async () => {
      try {
        const wasCurrent = currentEmpId === empId;
        if (syncService && !isOfflineFallback) {
          await syncService.deleteEmployeeProfile(empId, linkedUids);
        }
        delete employeesList[empId];
        if (linkedEmpId === empId) {
          linkedEmpId = null;
        }
        if (wasCurrent && currentEmpId === empId) {
          const nextId = (linkedEmpId && employeesList[linkedEmpId])
            ? linkedEmpId
            : Object.keys(employeesList)[0];
          if (nextId) {
            currentEmpId = nextId;
            localStorage.setItem('DOBEST_CURRENT_EMP', currentEmpId);
            loadEmployeeData(currentEmpId);
          }
        }
        renderEmpDropdowns();
        if (!$('adminModal').classList.contains('hidden')) {
          renderPendingRequestsList();
          renderApprovedMembersList();
          renderAdminEmpProfilesList();
          renderAdminCreatePanel();
        }
        showToast(`Đã xóa vĩnh viễn hồ sơ ${empId} - ${shortName(empName)}`, 'emerald');
      } catch (err) {
        showToast(err?.message || 'Không thể xóa hồ sơ nhân sự. Kiểm tra kết nối mạng hoặc quyền Admin.', 'rose');
      }
    }
  });
}

// ==========================================================================
// Event Delegation & UX Enhancements
// ==========================================================================
function bindEvents() {
  // Auth Gate (Password Login/Register + Google + Sign Out)
  $('authModeLoginBtn').addEventListener('click', () => setAuthFormMode('login'));
  $('authModeRegisterBtn').addEventListener('click', () => setAuthFormMode('register'));
  $('passwordAuthForm').addEventListener('submit', handlePasswordAuthSubmit);
  $('btnForgotPassword').addEventListener('click', handleForgotPasswordClick);
  $('btnToggleLoginPwd').addEventListener('click', () => {
    const inp = $('authPasswordInput');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    $('btnToggleLoginPwd').textContent = isPwd ? '🙈' : '👁';
  });
  $('btnGoogleSignIn').addEventListener('click', handleGoogleSignInClick);
  $('btnPendingSignOut').addEventListener('click', handleSignOutClick);
  $('btnSignOutDesktop').addEventListener('click', handleSignOutClick);
  $('btnSignOutMobile').addEventListener('click', handleSignOutClick);

  // Change Password Modal
  $('btnOpenChangePwdDesktop').addEventListener('click', openChangePasswordModal);
  $('btnOpenChangePwdMobile').addEventListener('click', openChangePasswordModal);
  $('btnCloseChangePwd').addEventListener('click', closeChangePasswordModal);
  $('btnCancelChangePwd').addEventListener('click', closeChangePasswordModal);
  $('changePasswordModal').addEventListener('click', (e) => {
    if (e.target === $('changePasswordModal')) closeChangePasswordModal();
  });
  $('changePasswordForm').addEventListener('submit', handleChangePasswordSubmit);

  // Access Request Form (Pending Screen)
  $('accessRequestForm').addEventListener('submit', handleAccessRequestSubmit);
  $('btnEditAccessRequest').addEventListener('click', () => {
    $('reqEmpIdInput').value = pendingAccessRequest?.requestedEmpId || '';
    $('reqEmpNameInput').value = pendingAccessRequest?.requestedName || authUser?.displayName || '';
    $('requestWaitingWrap').classList.add('hidden');
    $('requestFormWrap').classList.remove('hidden');
    $('reqEmpIdInput').focus();
  });
  $('btnCancelAccessRequest').addEventListener('click', async () => {
    try {
      await syncService.cancelAccessRequest();
      pendingAccessRequest = null;
      renderPendingAccessScreen();
      showToast('Đã hủy yêu cầu truy cập', 'amber');
    } catch {
      showToast('Không thể hủy yêu cầu', 'rose');
    }
  });

  // Admin Modal controls
  $('btnOpenAdminDesktop').addEventListener('click', () => openAdminModal());
  $('btnOpenAdminMobile').addEventListener('click', () => openAdminModal());
  $('btnOpenSecurityTab').addEventListener('click', () => openAdminModal('security'));
  $('btnCloseAdminModal').addEventListener('click', closeAdminModal);
  $('adminModal').addEventListener('click', (e) => {
    if (e.target === $('adminModal')) closeAdminModal();
    const tabBtn = e.target.closest('[data-admin-tab]');
    if (tabBtn) switchAdminTab(tabBtn.dataset.adminTab);

    const approveBtn = e.target.closest('[data-approve-uid]');
    if (approveBtn) handleApproveRequest(approveBtn.dataset.approveUid);

    const rejectBtn = e.target.closest('[data-reject-uid]');
    if (rejectBtn) handleRejectRequest(rejectBtn.dataset.rejectUid);

    const revokeBtn = e.target.closest('[data-revoke-uid]');
    if (revokeBtn) handleRevokeMember(revokeBtn.dataset.revokeUid);

    const toggleAdminBtn = e.target.closest('[data-toggle-admin-uid]');
    if (toggleAdminBtn) handleToggleMemberAdmin(toggleAdminBtn.dataset.toggleAdminUid);

    const deleteEmpBtn = e.target.closest('[data-delete-emp-id]');
    if (deleteEmpBtn && !deleteEmpBtn.disabled) {
      handleDeleteEmployeeProfile(deleteEmpBtn.dataset.deleteEmpId);
    }
  });
  $('approvedMembersList').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-member-emp-select]');
    if (!sel) return;
    const targetUid = sel.dataset.memberEmpSelect;
    const newEmpId = sel.value;
    const existingLink = adminLinksMap[targetUid];
    if (!newEmpId || !existingLink || newEmpId === existingLink.empId) return;
    try {
      await syncService.updateMemberLink(targetUid, newEmpId, existingLink);
      showToast(`Đã đổi mã liên kết sang ${newEmpId}`, 'emerald');
    } catch {
      showToast('Không thể đổi mã liên kết', 'rose');
      renderApprovedMembersList();
    }
  });
  $('adminCreateEmpSelect').addEventListener('change', () => {
    const sel = $('adminCreateEmpSelect');
    const isNew = sel.value === '__NEW__';
    $('adminCreateNewEmpWrap').classList.toggle('hidden', !isNew);
    if (!isNew && sel.value) {
      $('adminCreateIdentifier').value = sel.value.toLowerCase();
    }
  });
  $('btnGenRandomPwd').addEventListener('click', () => {
    $('adminCreatePassword').value = generateReadablePassword(8);
  });
  $('adminCreateAccountForm').addEventListener('submit', handleAdminCreateAccountSubmit);
  $('btnCopyCreatedCreds').addEventListener('click', async () => {
    if (!lastCreatedAccountSummary) return;
    await copyTextToClipboard(lastCreatedAccountSummary);
    showToast('Đã sao chép thông tin tài khoản — dán gửi Zalo ngay!', 'emerald');
  });
  $('btnCopyRulesJson').addEventListener('click', async () => {
    const text = $('rulesCodePreview').value;
    await copyTextToClipboard(text);
    showToast('Đã sao chép Firebase Rules — dán vào Console và bấm Publish!', 'emerald');
  });
  $('btnRecheckPrivacy').addEventListener('click', handleRecheckPrivacy);

  // Navigation tabs (both desktop sidebar & mobile bottom nav)
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Employee selectors
  $('empSelector').addEventListener('change', (e) => switchEmployee(e.target.value));
  $('empSelectorMobile').addEventListener('change', (e) => switchEmployee(e.target.value));
  $('btnAddEmpDesktop').addEventListener('click', openAddEmployeeModal);
  $('btnAddEmpMobile').addEventListener('click', openAddEmployeeModal);

  // Month picker & steppers
  $('monthPicker').addEventListener('click', (e) => {
    if (typeof e.target.showPicker === 'function') {
      try { e.target.showPicker(); } catch { /* fallback to native click */ }
    }
  });
  $('monthPicker').addEventListener('change', (e) => {
    if (e.target.value) switchMonth(e.target.value);
    else e.target.value = state.currentMonth;
  });
  $('btnPrevMonth').addEventListener('click', () => switchMonth(shiftMonthKey(state.currentMonth, -1)));
  $('btnNextMonth').addEventListener('click', () => switchMonth(shiftMonthKey(state.currentMonth, 1)));
  $('btnTodayMonth').addEventListener('click', () => switchMonth(getTodayMonthKey()));

  // Theme & Export buttons
  $('btnThemeDesktop').addEventListener('click', toggleDarkMode);
  $('btnThemeMobile').addEventListener('click', toggleDarkMode);
  $('btnThemeAuth').addEventListener('click', toggleDarkMode);
  $('btnExportCsvDesktop').addEventListener('click', exportCSV);
  $('btnExportCsvMobile').addEventListener('click', exportCSV);
  $('btnBackupJsonDesktop').addEventListener('click', exportBackupJSON);
  $('btnBackupJsonAnalytics').addEventListener('click', exportBackupJSON);
  $('btnCopyZaloSummary').addEventListener('click', copyPayrollSummary);
  $('btnCopyPayslipText').addEventListener('click', copyPayrollSummary);
  $('btnGotoPayslip').addEventListener('click', () => switchTab('payslip'));
  $('btnPrintPayslip').addEventListener('click', () => window.print());

  // Force save new month banner button
  $('btnSaveNowBanner').addEventListener('click', () => {
    recalculateAndRender(true);
    showToast(`Đã lưu ${formatMonthLabel(state.currentMonth)} lên Firebase`, 'emerald');
  });

  // Auto standard hours button & Admin delete current profile button
  $('btnAutoStdHours').addEventListener('click', () => {
    const std = getStandardHoursForMonth(state.currentMonth);
    $('standardHours').value = std;
    recalculateAndRender(true);
    showToast(`Đã cập nhật giờ chuẩn tháng: ${std}h`, 'emerald');
  });
  $('btnDeleteCurrentEmp').addEventListener('click', () => {
    handleDeleteEmployeeProfile(currentEmpId);
  });

  // Profile & Deduction live inputs
  ['empName', 'baseSalary', 'standardHours', 'bhxhRate', 'taxAmount', 'penaltyAmount', 'remainingLeave'].forEach(id => {
    $(id).addEventListener('input', () => recalculateAndRender(true));
  });

  // Delegated hour inputs (official & probation)
  ['officialHoursBody', 'probationHoursBody'].forEach(containerId => {
    $(containerId).addEventListener('input', (e) => {
      const input = e.target.closest('input[data-hour-key]');
      if (!input) return;
      const rec = state.monthsData[state.currentMonth];
      if (!rec) return;
      const v = Math.max(0, parseFloat(input.value) || 0);
      if (input.dataset.hourGroup === 'official') rec.officialHours[input.dataset.hourKey] = v;
      else rec.probationHours[input.dataset.hourKey] = v;
      recalculateAndRender(true);
    });
  });

  // Delegated allowance inputs
  $('allowancesBody').addEventListener('input', (e) => {
    const input = e.target.closest('input[data-allowance-key]');
    if (!input) return;
    const rec = state.monthsData[state.currentMonth];
    if (!rec) return;
    rec.allowances[input.dataset.allowanceKey] = parseFloat(input.value) || 0;
    recalculateAndRender(true);
  });

  // Hours filter segmented toggle
  [$('filterAllBtn'), $('filterActiveBtn')].forEach(btn => {
    btn.addEventListener('click', () => {
      hourFilterMode = btn.dataset.filter;
      $('filterAllBtn').classList.toggle('is-active', hourFilterMode === 'all');
      $('filterActiveBtn').classList.toggle('is-active', hourFilterMode === 'active');
      applyHourFilter();
    });
  });

  // Daily Motivation card quick check-in actions
  $('dailyMotivationCard')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-today]');
    if (btn) quickCheckInToday(btn.dataset.quickToday);
  });

  // Calendar grid delegation & actions
  $('calendarGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-cal-day]');
    if (cell) openDayModal(Number(cell.dataset.calDay));
  });
  [$('calMoneyDailyBtn'), $('calMoneyCumBtn')].forEach(btn => {
    btn?.addEventListener('click', () => {
      calendarMoneyMode = btn.dataset.calMoney;
      localStorage.setItem('DOBEST_CAL_MONEY_MODE', calendarMoneyMode);
      renderCalendar();
    });
  });
  $('btnGotoCalendarFromChart')?.addEventListener('click', () => switchTab('calendar'));
  $('btnQuickFillDay').addEventListener('click', () => quickFillFullMonth('day'));
  $('btnQuickFillNight').addEventListener('click', () => quickFillFullMonth('night'));
  $('btnSyncViewSalary').addEventListener('click', () => syncCalendarToSalary(true));

  // Day modal controls
  $('dayEditorModal').addEventListener('click', (e) => {
    if (e.target === $('dayEditorModal')) closeDayModal();
    const presetBtn = e.target.closest('[data-preset]');
    if (presetBtn) applyPreset(presetBtn.dataset.preset);
    const otChip = e.target.closest('[data-quick-ot]');
    if (otChip) {
      const [key, hrs] = otChip.dataset.quickOt.split(':');
      addQuickOt(key, parseFloat(hrs));
    }
  });
  $('dayEditorModal').addEventListener('input', (e) => {
    if (e.target.classList.contains('modal-hour-input')) updateModalTotal();
  });
  $('dayEditorModal').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      saveDayAttendance();
    }
  });
  $('btnCloseDayModal').addEventListener('click', closeDayModal);
  $('btnCancelDay').addEventListener('click', closeDayModal);
  $('btnSaveDay').addEventListener('click', saveDayAttendance);
  $('btnClearDay').addEventListener('click', clearCurrentDay);

  // Add Employee modal
  $('addEmployeeModal').addEventListener('click', (e) => {
    if (e.target === $('addEmployeeModal')) closeAddEmployeeModal();
  });
  $('btnCloseAddEmp').addEventListener('click', closeAddEmployeeModal);
  $('btnCancelAddEmp').addEventListener('click', closeAddEmployeeModal);
  $('addEmployeeForm').addEventListener('submit', handleAddEmployeeSubmit);

  // Confirm modal
  $('confirmModal').addEventListener('click', (e) => {
    if (e.target === $('confirmModal')) closeConfirm();
  });
  $('btnCloseConfirm').addEventListener('click', closeConfirm);
  $('btnConfirmCancel').addEventListener('click', closeConfirm);
  $('confirmTypedInput').addEventListener('input', syncConfirmOkState);
  $('confirmTypedInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !$('btnConfirmOk').disabled) {
      e.preventDefault();
      $('btnConfirmOk').click();
    }
  });
  $('btnConfirmOk').addEventListener('click', () => {
    if ($('btnConfirmOk').disabled) return;
    const fn = confirmCallback;
    closeConfirm();
    if (typeof fn === 'function') fn();
  });

  // Goal planner inputs & quick chips
  $('targetNetInput').addEventListener('input', () => updateGoalPlanner());
  document.querySelectorAll('.goal-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      $('targetNetInput').value = btn.dataset.goal;
      updateGoalPlanner();
    });
  });

  // History month jump pills
  $('savedMonthsList').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-jump-month]');
    if (pill) {
      switchMonth(pill.dataset.jumpMonth);
      showToast(`Đã chuyển sang ${formatMonthLabel(pill.dataset.jumpMonth)}`, 'emerald');
    }
  });

  // Smart UX for all numeric inputs: auto-select on focus & prevent accidental scroll wheel changes
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('input[type="number"]')) {
      e.target.select();
    }
  });
  document.addEventListener('wheel', (e) => {
    if (document.activeElement && document.activeElement.matches('input[type="number"]')) {
      document.activeElement.blur();
    }
  }, { passive: true });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('confirmModal').classList.contains('hidden')) {
        closeConfirm();
        return;
      }
      closeDayModal();
      closeAddEmployeeModal();
      closeAdminModal();
      closeChangePasswordModal();
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (authRole === 'admin' || authRole === 'member')) {
      if (e.key === '1') { e.preventDefault(); switchTab('dashboard'); }
      else if (e.key === '2') { e.preventDefault(); switchTab('calendar'); }
      else if (e.key === '3') { e.preventDefault(); switchTab('payslip'); }
      else if (e.key === '4') { e.preventDefault(); switchTab('analytics'); }
    }
  });

  // Flush pending cloud writes when leaving or hiding page
  window.addEventListener('beforeunload', () => { if (syncService) syncService.flushAll(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && syncService) syncService.flushAll();
  });
}

// ==========================================================================
// Bootstrap Application
// ==========================================================================
function initApp() {
  if (typeof window.lucide !== 'undefined') {
    window.lucide.createIcons();
  }
  updateThemeUI();
  buildInputTables();
  bindEvents();

  const savedMonth = localStorage.getItem('DOBEST_CURRENT_MONTH') || getTodayMonthKey();
  state.currentMonth = savedMonth;
  $('monthPicker').value = state.currentMonth;
  $('monthDisplayLabel').textContent = formatMonthLabel(state.currentMonth);

  syncService = new FirebaseSyncService({
    onStatusChange: (status, text, lastSyncedAt) => updateSyncUI(status, text, lastSyncedAt)
  });

  showAuthGate('loading');

  const sdkReady = syncService.initSDK();
  if (!sdkReady) {
    showAuthGate('login');
    showAuthError('Không tải được Firebase SDK. Vui lòng kiểm tra kết nối mạng và tải lại trang.');
    return;
  }

  syncService.watchAuthState(
    (user) => handleAuthUserChange(user),
    (err) => {
      showAuthGate('login');
      showAuthError(formatAuthError(err));
    }
  );
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
