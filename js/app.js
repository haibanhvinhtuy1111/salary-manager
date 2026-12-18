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

import { FirebaseSyncService } from './firebase-sync.js';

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

let selectedCalendarDay = null;
let modalMarkedOff = false;
let confirmCallback = null;

let pieChartInstance = null;
let dailyChartInstance = null;
let trendChartInstance = null;
let syncService = null;

// ==========================================================================
// Helpers: DOM, Toast, Confirm, Theme
// ==========================================================================
const $ = (id) => document.getElementById(id);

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

function openConfirm({ title, message, okText = 'Tiếp tục', onConfirm }) {
  $('confirmTitle').textContent = title;
  $('confirmMessage').textContent = message;
  $('btnConfirmOk').textContent = okText;
  confirmCallback = onConfirm;
  $('confirmModal').classList.remove('hidden');
}

function closeConfirm() {
  $('confirmModal').classList.add('hidden');
  confirmCallback = null;
}

function updateThemeUI() {
  const isDark = document.documentElement.classList.contains('dark');
  $('themeIconDesktop').innerHTML = isDark ? SVG_SUN : SVG_MOON;
  $('themeIconMobile').innerHTML = isDark ? SVG_SUN : SVG_MOON;
  $('themeLabelDesktop').textContent = isDark ? 'Chế độ Sáng' : 'Chế độ Tối';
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
    $('syncTimeDesktop').textContent = `Đồng bộ lúc ${hh}:${mm}`;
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
function renderEmpDropdowns() {
  const optsHtml = Object.keys(employeesList).map(id => {
    const label = `${id} - ${shortName(employeesList[id])}`;
    return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
  }).join('');

  $('empSelector').innerHTML = optsHtml;
  $('empSelector').value = currentEmpId;
  $('empSelectorMobile').innerHTML = optsHtml;
  $('empSelectorMobile').value = currentEmpId;
}

function updateCurrentEmpOptionLabels() {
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
      employeesList[currentEmpId] || 'Phạm Ngọc Hải 范玉海',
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
  if (dataReady) return; // Already loaded live from cloud
  isOfflineFallback = true;
  const cachedEmps = syncService ? syncService.getCachedEmployees() : null;
  employeesList = (cachedEmps && Object.keys(cachedEmps).length > 0)
    ? cachedEmps
    : { [currentEmpId]: 'Phạm Ngọc Hải 范玉海' };

  if (!employeesList[currentEmpId]) {
    currentEmpId = Object.keys(employeesList)[0];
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
            labels: { color: colors.text, boxWidth: 12, padding: 14, font: { family: 'Be Vietnam Pro', weight: '600' } }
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
              font: { family: 'Be Vietnam Pro', size: 11 }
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
            labels: { color: colors.text, boxWidth: 12, padding: 14, font: { family: 'Be Vietnam Pro', weight: '600' } }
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
            ticks: { color: colors.text, font: { family: 'Be Vietnam Pro', weight: '600' } }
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
    appVersion: '7.0',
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
// Add Employee Modal
// ==========================================================================
function openAddEmployeeModal() {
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
    errEl.textContent = 'Không thể lưu lên Firebase. Kiểm tra kết nối mạng.';
    errEl.classList.remove('hidden');
  }
}

// ==========================================================================
// Event Delegation & UX Enhancements
// ==========================================================================
function bindEvents() {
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

  // Auto standard hours button
  $('btnAutoStdHours').addEventListener('click', () => {
    const std = getStandardHoursForMonth(state.currentMonth);
    $('standardHours').value = std;
    recalculateAndRender(true);
    showToast(`Đã cập nhật giờ chuẩn tháng: ${std}h`, 'emerald');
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
  $('btnConfirmOk').addEventListener('click', () => {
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
      closeDayModal();
      closeAddEmployeeModal();
      closeConfirm();
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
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
    onStatusChange: (status, text, lastSyncedAt) => updateSyncUI(status, text, lastSyncedAt),
    onEmployeesChange: (list) => {
      employeesList = list;
      if (!employeesList[currentEmpId]) {
        currentEmpId = Object.keys(employeesList)[0];
        localStorage.setItem('DOBEST_CURRENT_EMP', currentEmpId);
      }
      renderEmpDropdowns();
      if (isInitialLoad || isOfflineFallback) {
        isInitialLoad = false;
        loadEmployeeData(currentEmpId);
      }
    }
  });

  const started = syncService.init();
  if (!started) {
    activateOfflineFallback();
    return;
  }

  // Graceful offline fallback if Firebase does not respond within 4.5s
  setTimeout(() => {
    if (isInitialLoad && !dataReady) {
      activateOfflineFallback();
    }
  }, 4500);
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
