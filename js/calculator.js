// Pure calculation & data integrity module.
// All salary formulas and field keys are preserved 100% identically to V6.1
// to guarantee zero discrepancy and full compatibility with existing Firebase data.

export const OFFICIAL_ITEMS = [
  { key: 'regDay', label: 'Giờ hành chính ngày 8h-17h và 20h-22h: 100%', shortLabel: 'Hành chính ngày', badge: '100%', mult: 1.0, category: 'regular' },
  { key: 'regNight', label: 'Giờ hành chính ca đêm 22h-5h : 130%', shortLabel: 'Hành chính đêm', badge: '130%', mult: 1.3, category: 'night' },
  { key: 'otDay', label: 'Tăng ca ngày : 150%', shortLabel: 'Tăng ca ngày', badge: '150%', mult: 1.5, category: 'ot' },
  { key: 'otNight', label: 'Tăng ca đêm : 200%', shortLabel: 'Tăng ca đêm', badge: '200%', mult: 2.0, category: 'ot' },
  { key: 'sunDay', label: 'Giờ làm ngày chủ nhật 200%', shortLabel: 'Làm ngày CN', badge: '200%', mult: 2.0, category: 'sunday' },
  { key: 'sunOtDay', label: 'Tăng ca ngày CN: 200%', shortLabel: 'Tăng ca ngày CN', badge: '200%', mult: 2.0, category: 'sunday' },
  { key: 'sunNight', label: 'Giờ làm đêm chủ nhật 250%', shortLabel: 'Làm đêm CN', badge: '250%', mult: 2.5, category: 'sunday' },
  { key: 'sunOtNight', label: 'Tăng ca đêm CN: 270%', shortLabel: 'Tăng ca đêm CN', badge: '270%', mult: 2.7, category: 'sunday' },
  { key: 'holDay', label: 'Ngày lễ 300%', shortLabel: 'Làm ngày Lễ', badge: '300%', mult: 3.0, category: 'holiday' },
  { key: 'holNight', label: 'Đêm lễ 330%', shortLabel: 'Làm đêm Lễ', badge: '330%', mult: 3.3, category: 'holiday' },
  { key: 'leave70', label: 'Nghỉ hưởng 20% và 70%', shortLabel: 'Nghỉ hưởng 70%', badge: '70%', mult: 0.7, category: 'leave' },
  { key: 'paidHoliday', label: 'Ngày lễ hưởng lương', shortLabel: 'Lễ hưởng lương', badge: '100%', mult: 1.0, category: 'leave' },
  { key: 'paidLeave', label: 'Nghỉ phép có lương', shortLabel: 'Nghỉ phép năm', badge: '100%', mult: 1.0, category: 'leave' },
  { key: 'personalPaidLeave', label: 'Nghỉ việc riêng có lương', shortLabel: 'Việc riêng có lương', badge: '100%', mult: 1.0, category: 'leave' }
];

export const CALENDAR_HOUR_KEYS = OFFICIAL_ITEMS.map(i => i.key);

export const PROBATION_ITEMS = OFFICIAL_ITEMS.map(i => ({
  ...i,
  key: 'prob_' + i.key,
  badge: i.key === 'leave70' ? '20%' : `${Math.round(i.mult * 85)}%`,
  mult: i.key === 'leave70' ? 0.2 : i.mult * 0.85
}));

// Các khoản được tính là OT/CN/Lễ (dùng cho KPI và biểu đồ)
export const OT_KEYS = [
  'otDay', 'otNight', 'sunDay', 'sunOtDay', 'sunNight', 'sunOtNight', 'holDay', 'holNight'
];

export const ALLOWANCE_ITEMS = [
  { key: 'responsibility', label: 'Trách nhiệm', defaultVal: 0, fixed: true },
  { key: 'phone', label: 'Điện thoại', defaultVal: 400000, fixed: true },
  { key: 'kpi', label: 'Thưởng hiệu suất & KPI', defaultVal: 500000, fixed: true },
  { key: 'uniform', label: 'Đồng phục', defaultVal: 0, fixed: false },
  { key: 'living', label: 'Sinh hoạt', defaultVal: 0, fixed: false },
  { key: 'backpay', label: 'Bù lương tháng trước', defaultVal: 0, fixed: false },
  { key: 'gas', label: 'Xăng xe', defaultVal: 500000, fixed: true },
  { key: 'attendance', label: 'Chuyên cần', defaultVal: 600000, fixed: true },
  { key: 'housing', label: 'Nhà ở', defaultVal: 500000, fixed: true },
  { key: 'food', label: 'Tiền ăn', defaultVal: 0, fixed: false },
  { key: 'bonus', label: 'Thưởng + CP C. Tác', defaultVal: 0, highlight: true, fixed: false },
  { key: 'seniority', label: 'Thâm niên', defaultVal: 0, fixed: true }
];

export function getTodayMonthKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonthKey(monthStr, deltaMonths) {
  const [yr, mo] = (monthStr || getTodayMonthKey()).split('-').map(Number);
  const d = new Date(yr, (mo - 1) + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthStr) {
  const [yr, mo] = (monthStr || '').split('-').map(Number);
  if (!yr || !mo) return monthStr || '';
  return `Tháng ${mo}/${yr}`;
}

// Giờ chuẩn = (số ngày trong tháng - số Chủ nhật) * 8
export function getStandardHoursForMonth(monthStr) {
  const [yr, mo] = (monthStr || '').split('-').map(Number);
  if (!yr || !mo) return 208;
  const daysInMonth = new Date(yr, mo, 0).getDate();
  let workDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(yr, mo - 1, d).getDay() !== 0) workDays++;
  }
  return workDays * 8;
}

// Ưu tiên tháng gần nhất TRƯỚC tháng đích; nếu không có thì lấy tháng SỚM nhất sau đó
export function getLatestPreviousMonth(monthsData, targetMonth) {
  const allKeys = Object.keys(monthsData || {}).sort();
  const prevKeys = allKeys.filter(k => k < targetMonth);
  if (prevKeys.length > 0) return monthsData[prevKeys[prevKeys.length - 1]];
  const nextKeys = allKeys.filter(k => k > targetMonth);
  if (nextKeys.length > 0) return monthsData[nextKeys[0]];
  return null;
}

export function createSmartMonthRecord(monthsData, monthStr, name = 'Phạm Ngọc Hải 范玉海', id = 'DB0351') {
  const prev = getLatestPreviousMonth(monthsData, monthStr);
  const o = {};
  const p = {};
  const a = {};
  OFFICIAL_ITEMS.forEach(i => { o[i.key] = 0; });
  PROBATION_ITEMS.forEach(i => { p[i.key] = 0; });
  ALLOWANCE_ITEMS.forEach(i => {
    if (i.fixed && prev && prev.allowances && prev.allowances[i.key] !== undefined) {
      a[i.key] = prev.allowances[i.key];
    } else {
      a[i.key] = i.fixed ? i.defaultVal : 0;
    }
  });

  return {
    empName: (prev && prev.empName) || name,
    empId: id,
    baseSalary: (prev && prev.baseSalary) || 6000000,
    standardHours: getStandardHoursForMonth(monthStr),
    bhxhRate: (prev && prev.bhxhRate !== undefined) ? prev.bhxhRate : 10.5,
    taxAmount: 0,
    penaltyAmount: 0,
    remainingLeave: (prev && prev.remainingLeave !== undefined) ? prev.remainingLeave : 0,
    officialHours: o,
    probationHours: p,
    allowances: a,
    calendarDays: {}
  };
}

// Firebase RTDB often returns integer-keyed objects as sparse arrays.
// Normalize to a clean object preserving every valid day entry without losing data.
export function normalizeCalendarDays(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  if (Array.isArray(raw)) {
    raw.forEach((val, idx) => {
      if (idx > 0 && val && typeof val === 'object') {
        out[String(idx)] = val;
      }
    });
  } else {
    Object.keys(raw).forEach(k => {
      const val = raw[k];
      if (val && typeof val === 'object') {
        out[String(k)] = val;
      }
    });
  }
  return out;
}

export function ensureMonthIntegrity(rec, monthStr) {
  rec.officialHours = rec.officialHours || {};
  rec.probationHours = rec.probationHours || {};
  rec.allowances = rec.allowances || {};
  rec.calendarDays = normalizeCalendarDays(rec.calendarDays);
  if (rec.baseSalary === undefined) rec.baseSalary = 6000000;
  if (!rec.standardHours || rec.standardHours <= 0) rec.standardHours = getStandardHoursForMonth(monthStr);
  if (rec.bhxhRate === undefined) rec.bhxhRate = 10.5;
  if (rec.taxAmount === undefined) rec.taxAmount = 0;
  if (rec.penaltyAmount === undefined) rec.penaltyAmount = 0;
  if (rec.remainingLeave === undefined) rec.remainingLeave = 0;
  OFFICIAL_ITEMS.forEach(i => { if (rec.officialHours[i.key] === undefined) rec.officialHours[i.key] = 0; });
  PROBATION_ITEMS.forEach(i => { if (rec.probationHours[i.key] === undefined) rec.probationHours[i.key] = 0; });
  ALLOWANCE_ITEMS.forEach(i => { if (rec.allowances[i.key] === undefined) rec.allowances[i.key] = 0; });
  return rec;
}

export function getDayData(rec, d) {
  const cd = (rec && rec.calendarDays) || {};
  return cd[d] || cd[String(d)] || null;
}

export function hasWorkHours(d) {
  return !!d && CALENDAR_HOUR_KEYS.some(k => (parseFloat(d[k]) || 0) > 0);
}

// Core salary calculation engine — EXACT formula parity with V6.1
export function calculateMonth(rec, currentMonth) {
  const stdHrs = rec.standardHours > 0 ? rec.standardHours : getStandardHoursForMonth(currentMonth);
  const exactHourly = (rec.baseSalary || 0) / stdHrs;

  let officialExactSum = 0;
  let officialTotalHours = 0;
  let otHours = 0;
  let otMoneyExact = 0;

  const officialBreakdown = OFFICIAL_ITEMS.map(item => {
    const hrs = (rec.officialHours && rec.officialHours[item.key]) || 0;
    const unitPrice = exactHourly * item.mult;
    const lineExact = hrs * unitPrice;
    officialExactSum += lineExact;
    officialTotalHours += hrs;
    if (OT_KEYS.includes(item.key)) {
      otHours += hrs;
      otMoneyExact += lineExact;
    }
    return { ...item, hrs, unitRounded: Math.round(unitPrice), lineRounded: Math.round(lineExact) };
  });

  let probationExactSum = 0;
  let probationTotalHours = 0;
  const probationBreakdown = PROBATION_ITEMS.map(item => {
    const hrs = (rec.probationHours && rec.probationHours[item.key]) || 0;
    const unitPrice = exactHourly * item.mult;
    const lineExact = hrs * unitPrice;
    probationExactSum += lineExact;
    probationTotalHours += hrs;
    const baseKey = item.key.replace('prob_', '');
    if (OT_KEYS.includes(baseKey)) {
      otHours += hrs;
      otMoneyExact += lineExact;
    }
    return { ...item, hrs, unitRounded: Math.round(unitPrice), lineRounded: Math.round(lineExact) };
  });

  let allowanceSum = 0;
  ALLOWANCE_ITEMS.forEach(item => {
    allowanceSum += ((rec.allowances && rec.allowances[item.key]) || 0);
  });

  const workingSalaryRounded = Math.round(officialExactSum + probationExactSum);
  const grossRounded = Math.round(officialExactSum + probationExactSum + allowanceSum);
  const bhxhRounded = Math.round(((rec.baseSalary || 0) * (rec.bhxhRate || 0)) / 100);
  const totalDeductions = bhxhRounded + (rec.taxAmount || 0) + (rec.penaltyAmount || 0);
  const netRounded = grossRounded - totalDeductions;

  return {
    stdHrs,
    exactHourly,
    officialBreakdown,
    probationBreakdown,
    officialTotalHours,
    probationTotalHours,
    officialRounded: Math.round(officialExactSum),
    probationRounded: Math.round(probationExactSum),
    workingSalaryRounded,
    allowanceSum,
    grossRounded,
    bhxhRounded,
    totalDeductions,
    netRounded,
    otHours,
    otMoneyRounded: Math.round(otMoneyExact)
  };
}

export function calculateGoal(rec, currentMonth, targetNet) {
  const res = calculateMonth(rec, currentMonth);
  const target = parseFloat(targetNet) || 0;
  const diff = target - res.netRounded;
  const progressPct = target > 0 ? Math.min(100, Math.max(0, Math.round((res.netRounded / target) * 100))) : 0;

  if (res.exactHourly <= 0) {
    return { status: 'no_base', diff, progressPct, res };
  }
  if (diff <= 0) {
    return { status: 'reached', diff, surplus: Math.abs(diff), progressPct: 100, res };
  }
  return {
    status: 'short',
    diff,
    progressPct,
    neededOtHours: (diff / (res.exactHourly * 1.5)).toFixed(1),
    neededOtNightHours: (diff / (res.exactHourly * 2.0)).toFixed(1),
    neededSunDays: (diff / (res.exactHourly * 2.0 * 8)).toFixed(1),
    res
  };
}

export function summarizeCalendarMonth(rec) {
  const days = Object.values(normalizeCalendarDays(rec && rec.calendarDays));
  let loggedWorkDays = 0;
  let nightShiftDays = 0;
  let offDays = 0;
  let leaveDays = 0;
  let totalHours = 0;
  let otHours = 0;

  days.forEach(d => {
    if (hasWorkHours(d)) {
      loggedWorkDays++;
      if ((d.regNight || 0) > 0 || (d.sunNight || 0) > 0 || (d.holNight || 0) > 0) nightShiftDays++;
      if ((d.paidLeave || 0) > 0 || (d.paidHoliday || 0) > 0 || (d.personalPaidLeave || 0) > 0 || (d.leave70 || 0) > 0) leaveDays++;
      CALENDAR_HOUR_KEYS.forEach(k => {
        const v = parseFloat(d[k]) || 0;
        totalHours += v;
        if (OT_KEYS.includes(k)) otHours += v;
      });
    } else if (d && d.off) {
      offDays++;
    }
  });

  return { loggedWorkDays, nightShiftDays, offDays, leaveDays, totalHours, otHours };
}

// Compute exact earnings for a single calendar day using the exact OFFICIAL_ITEMS multipliers.
export function calculateDayEarnings(dayData, exactHourly) {
  if (!dayData || typeof dayData !== 'object' || !exactHourly || exactHourly <= 0) {
    return {
      totalExact: 0,
      totalRounded: 0,
      regularExact: 0,
      regularRounded: 0,
      otExact: 0,
      otRounded: 0,
      totalHours: 0,
      otHours: 0
    };
  }

  let totalExact = 0;
  let regularExact = 0;
  let otExact = 0;
  let totalHours = 0;
  let otHours = 0;

  OFFICIAL_ITEMS.forEach(item => {
    const hrs = Math.max(0, parseFloat(dayData[item.key]) || 0);
    if (hrs <= 0) return;
    const lineExact = hrs * exactHourly * item.mult;
    totalExact += lineExact;
    totalHours += hrs;
    if (OT_KEYS.includes(item.key)) {
      otExact += lineExact;
      otHours += hrs;
    } else {
      regularExact += lineExact;
    }
  });

  return {
    totalExact,
    totalRounded: Math.round(totalExact),
    regularExact,
    regularRounded: Math.round(regularExact),
    otExact,
    otRounded: Math.round(otExact),
    totalHours,
    otHours
  };
}

// Build full day-by-day earnings & cumulative timeline for a month (pure read-only from rec).
export function calculateDailyTimeline(rec, currentMonth, now = new Date()) {
  const [yr, mo] = (currentMonth || getTodayMonthKey(now)).split('-').map(Number);
  const daysInMonth = (yr && mo) ? new Date(yr, mo, 0).getDate() : 30;
  const stdHrs = (rec && rec.standardHours > 0) ? rec.standardHours : getStandardHoursForMonth(currentMonth);
  const baseSalary = (rec && rec.baseSalary) || 0;
  const exactHourly = stdHrs > 0 ? baseSalary / stdHrs : 0;

  const isCurrentMonthNow = now.getFullYear() === yr && (now.getMonth() + 1) === mo;
  const todayDate = isCurrentMonthNow ? now.getDate() : null;

  let runningWorkExact = 0;
  let loggedWorkDays = 0;
  let bestDay = null;
  let lastLoggedDay = null;
  let todayEntry = null;
  const days = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dow = new Date(yr, mo - 1, d).getDay();
    const dData = getDayData(rec, d);
    const hasWork = hasWorkHours(dData);
    const isOff = !hasWork && !!(dData && dData.off);
    const earn = hasWork ? calculateDayEarnings(dData, exactHourly) : calculateDayEarnings(null, 0);

    runningWorkExact += earn.totalExact;

    const entry = {
      day: d,
      dow,
      hasWork,
      isOff,
      totalExact: earn.totalExact,
      totalRounded: earn.totalRounded,
      regularRounded: earn.regularRounded,
      otRounded: earn.otRounded,
      totalHours: earn.totalHours,
      otHours: earn.otHours,
      cumulativeExact: runningWorkExact,
      cumulativeRounded: Math.round(runningWorkExact)
    };

    if (hasWork) {
      loggedWorkDays++;
      lastLoggedDay = entry;
      if (earn.totalExact > 0 && (!bestDay || earn.totalExact > bestDay.totalExact)) {
        bestDay = entry;
      }
    }

    if (d === todayDate) {
      todayEntry = entry;
    }

    days.push(entry);
  }

  // Calculate consecutive workday streak (unlogged Sundays do not break a standard 6-day streak)
  let streakDays = 0;
  const anchorDay = isCurrentMonthNow
    ? (todayEntry && todayEntry.hasWork ? todayDate : Math.max(0, todayDate - 1))
    : (lastLoggedDay ? lastLoggedDay.day : 0);

  for (let d = anchorDay; d >= 1; d--) {
    const item = days[d - 1];
    if (item.hasWork) {
      streakDays++;
    } else if (item.dow === 0 && !item.isOff) {
      continue;
    } else {
      break;
    }
  }

  const standardWorkDays = Math.max(1, Math.round(stdHrs / 8));
  const workPacePct = Math.min(100, Math.round((loggedWorkDays / standardWorkDays) * 100));
  const totalCalendarWorkRounded = Math.round(runningWorkExact);
  const cumulativeUpToTodayRounded = isCurrentMonthNow && todayDate
    ? days[todayDate - 1].cumulativeRounded
    : totalCalendarWorkRounded;

  return {
    yr,
    mo,
    daysInMonth,
    stdHrs,
    exactHourly,
    isCurrentMonthNow,
    todayDate,
    todayEntry,
    lastLoggedDay,
    bestDay,
    loggedWorkDays,
    standardWorkDays,
    workPacePct,
    streakDays,
    totalCalendarWorkExact: runningWorkExact,
    totalCalendarWorkRounded,
    cumulativeUpToTodayRounded,
    avgPerWorkDayRounded: loggedWorkDays > 0 ? Math.round(runningWorkExact / loggedWorkDays) : 0,
    previewDayShiftRounded: Math.round(8 * exactHourly * 1.0),
    previewNightShiftRounded: Math.round((2 * 1.0 + 6 * 1.3) * exactHourly),
    days
  };
}

export function fmtNum(n) {
  return Math.round(n || 0).toLocaleString('vi-VN');
}

export function fmtVND(n) {
  return fmtNum(n) + '\u00A0₫';
}

export function fmtCompactVND(n) {
  const abs = Math.abs(n || 0);
  const sign = (n || 0) < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const formatted = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${formatted}tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }
  return fmtNum(n);
}

export function shortName(full) {
  const parts = (full || '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : (parts[0] || '');
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function csvCell(s) {
  return `"${String(s).replace(/"/g, '""')}"`;
}
