// Safe Firebase Realtime Database sync layer.
// Preserves the EXACT existing database paths and JSON schema:
//   - employees/{empId}: fullName
//   - users/{empId}/salaryState: { currentMonth, monthsData: { [YYYY-MM]: MonthRecord } }
//
// Safety improvements over V6.1:
// 1. Uses targeted month-level updates (`update({ currentMonth, ['monthsData/' + month]: rec })`)
//    instead of replacing the entire `salaryState` tree — prevents cross-month / multi-device overwrite.
// 2. Uses targeted employee updates (`employees/{empId}`) instead of overwriting all `employees`.
// 3. Captures exact (empId, monthKey, snapshot) per pending save so fast switching never cross-writes.
// 4. Monitors `.info/connected` and auto-retries pending writes on reconnect.
// 5. Keeps read-only localStorage backup cache for offline viewing without ever clobbering cloud data.

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCG3yTbJ9Yn2wE0dCFAl9RS0NfuarNkziU",
  authDomain: "dobest-salary.firebaseapp.com",
  databaseURL: "https://dobest-salary-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "dobest-salary",
  storageBucket: "dobest-salary.firebasestorage.app",
  messagingSenderId: "948662571594",
  appId: "1:948662571594:web:2e6f74cf3368f0dd718cb3"
};

const CACHE_PREFIX = 'DOBEST_SAFE_CACHE_V1_';

function deepCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function readLocalCache(key) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalCache(key, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

export class FirebaseSyncService {
  constructor({ onStatusChange, onEmployeesChange }) {
    this.onStatusChange = onStatusChange || (() => {});
    this.onEmployeesChange = onEmployeesChange || (() => {});
    this.db = null;
    this.connected = false;
    this.lastSyncedAt = null;

    // Pending debounced writes keyed by `${empId}::${monthKey}`
    this.pendingMonthSaves = new Map();
    // Pending debounced employee name writes keyed by empId
    this.pendingEmpSaves = new Map();
    this.retryQueue = [];
    this.activeEmpNameEdit = null;
  }

  init() {
    if (typeof window.firebase === 'undefined') {
      this.onStatusChange('offline', 'Không tải được Firebase SDK');
      return false;
    }
    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(FIREBASE_CONFIG);
    }
    this.db = window.firebase.database();

    // Monitor real-time Firebase connection status
    this.db.ref('.info/connected').on('value', (snap) => {
      const isConnected = !!snap.val();
      this.connected = isConnected;
      if (isConnected) {
        this._drainRetryQueue();
        if (this.pendingMonthSaves.size === 0 && this.pendingEmpSaves.size === 0) {
          this.onStatusChange('success', 'Đã đồng bộ mây', this.lastSyncedAt);
        }
      } else {
        this.onStatusChange('offline', 'Mất kết nối mạng');
      }
    });

    // Subscribe to employees list safely
    this.db.ref('employees').on('value', (snap) => {
      if (this.pendingEmpSaves.size > 0) return;
      let list;
      if (snap.exists()) {
        list = snap.val() || {};
      } else {
        list = { 'DB0351': 'Phạm Ngọc Hải 范玉海' };
        this.db.ref('employees').update(list).catch(() => {});
      }
      writeLocalCache('employees', list);
      this.onEmployeesChange(list, true);
    }, () => {
      this.onStatusChange('error', 'Lỗi đọc danh sách NS');
    });

    return true;
  }

  getCachedEmployees() {
    return readLocalCache('employees');
  }

  getCachedEmployeeState(empId) {
    return readLocalCache('user_' + empId);
  }

  async loadEmployeeState(empId) {
    if (!this.db) throw new Error('Firebase chưa khởi tạo');
    const snapshot = await this.db.ref(`users/${empId}/salaryState`).once('value');
    const val = snapshot.val();
    if (val) {
      writeLocalCache('user_' + empId, val);
    }
    this.lastSyncedAt = new Date();
    return val;
  }

  // Add a single employee using targeted path so existing employees are never touched
  async addEmployee(safeId, fullName) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    this.onStatusChange('loading', 'Đang thêm nhân sự...');
    await this.db.ref(`employees/${safeId}`).set(fullName);
    this.lastSyncedAt = new Date();
    this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
  }

  // Schedule debounced employee name update (targeted single key)
  scheduleEmployeeNameSave(empId, fullName, delayMs = 700) {
    if (!this.db || !empId) return;
    const prev = this.pendingEmpSaves.get(empId);
    if (prev && prev.timer) clearTimeout(prev.timer);

    const entry = {
      empId,
      fullName,
      timer: setTimeout(() => {
        this.pendingEmpSaves.delete(empId);
        this._writeEmployeeName(empId, fullName);
      }, delayMs)
    };
    this.pendingEmpSaves.set(empId, entry);
  }

  // Schedule targeted month-level save (NEVER overwrites other months!)
  scheduleMonthSave(empId, monthKey, monthRecord, fullMonthsCache, delayMs = 750) {
    if (!this.db || !empId || !monthKey || !monthRecord) return;
    const compositeKey = `${empId}::${monthKey}`;
    const prev = this.pendingMonthSaves.get(compositeKey);
    if (prev && prev.timer) clearTimeout(prev.timer);

    const snapshotPayload = deepCloneSafe(monthRecord);
    if (fullMonthsCache) {
      writeLocalCache('user_' + empId, { currentMonth: monthKey, monthsData: fullMonthsCache });
    }

    this.onStatusChange('loading', 'Đang lưu mây...');
    const entry = {
      empId,
      monthKey,
      payload: snapshotPayload,
      timer: setTimeout(() => {
        this.pendingMonthSaves.delete(compositeKey);
        this._writeMonth(empId, monthKey, snapshotPayload);
      }, delayMs)
    };
    this.pendingMonthSaves.set(compositeKey, entry);
  }

  // Immediately persist all pending debounced saves (e.g. before tab/month/emp switch or unload)
  flushAll() {
    for (const [key, entry] of this.pendingMonthSaves.entries()) {
      clearTimeout(entry.timer);
      this.pendingMonthSaves.delete(key);
      this._writeMonth(entry.empId, entry.monthKey, entry.payload);
    }
    for (const [empId, entry] of this.pendingEmpSaves.entries()) {
      clearTimeout(entry.timer);
      this.pendingEmpSaves.delete(empId);
      this._writeEmployeeName(empId, entry.fullName);
    }
  }

  hasPendingWrites() {
    return this.pendingMonthSaves.size > 0 || this.pendingEmpSaves.size > 0 || this.retryQueue.length > 0;
  }

  _writeEmployeeName(empId, fullName) {
    if (!this.db) return;
    this.db.ref(`employees/${empId}`).set(fullName)
      .then(() => {
        this.lastSyncedAt = new Date();
        if (this.pendingMonthSaves.size === 0) {
          this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
        }
      })
      .catch(() => {
        this.retryQueue.push({ type: 'empName', empId, fullName });
        this.onStatusChange('error', 'Chờ lưu lại khi có mạng');
      });
  }

  _writeMonth(empId, monthKey, payload) {
    if (!this.db) return;
    const updates = {
      currentMonth: monthKey,
      [`monthsData/${monthKey}`]: payload
    };
    this.db.ref(`users/${empId}/salaryState`).update(updates)
      .then(() => {
        this.lastSyncedAt = new Date();
        if (this.pendingMonthSaves.size === 0) {
          this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
        }
      })
      .catch(() => {
        this.retryQueue.push({ type: 'month', empId, monthKey, payload });
        this.onStatusChange('error', 'Lỗi lưu - sẽ thử lại');
      });
  }

  _drainRetryQueue() {
    if (this.retryQueue.length === 0) return;
    const items = this.retryQueue.splice(0, this.retryQueue.length);
    items.forEach(item => {
      if (item.type === 'month') {
        this._writeMonth(item.empId, item.monthKey, item.payload);
      } else if (item.type === 'empName') {
        this._writeEmployeeName(item.empId, item.fullName);
      }
    });
  }
}
