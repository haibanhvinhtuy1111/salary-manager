// Safe Firebase Auth + Multi-User Realtime Database sync layer.
// Preserves the EXACT existing database paths and JSON schema:
//   - employees/{empId}: fullName
//   - users/{empId}/salaryState: { currentMonth, monthsData: { [YYYY-MM]: MonthRecord } }
//
// Security & Multi-User additions (V7.1):
//   - admins/{uid}: true
//   - accountLinks/{uid}: { empId, email, displayName, approvedAt, approvedBy }
//   - accessRequests/{uid}: { uid, email, displayName, photoURL, requestedEmpId, requestedName, requestedAt }
//
// Safety guarantees:
// 1. Targeted month-level updates (`update({ currentMonth, ['monthsData/' + month]: rec })`).
// 2. Targeted employee name updates (`employees/{empId}`), skipping empty writes.
// 3. Captures exact (empId, monthKey, snapshot) per pending save so fast switching never cross-writes.
// 4. Monitors `.info/connected` and auto-retries pending writes on reconnect.
// 5. User-scoped localStorage cache cleared on sign-out so shared devices never leak salary data.

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCG3yTbJ9Yn2wE0dCFAl9RS0NfuarNkziU",
  authDomain: "dobest-salary.firebaseapp.com",
  databaseURL: "https://dobest-salary-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "dobest-salary",
  storageBucket: "dobest-salary.firebasestorage.app",
  messagingSenderId: "948662571594",
  appId: "1:948662571594:web:2e6f74cf3368f0dd718cb3"
};

const LEGACY_CACHE_PREFIX = 'DOBEST_SAFE_CACHE_V1_';
const CACHE_PREFIX = 'DOBEST_SAFE_CACHE_V2_';

function deepCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function readLocalCache(uid, key) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${uid}_${key}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalCache(uid, key, data) {
  if (!uid) return;
  try {
    localStorage.setItem(`${CACHE_PREFIX}${uid}_${key}`, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

export function clearAllSensitiveLocalCaches() {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith(CACHE_PREFIX) ||
          k.startsWith(LEGACY_CACHE_PREFIX) ||
          k === 'DOBEST_CURRENT_EMP')
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

export function buildDatabaseRulesJson(adminEmail) {
  const normalizedEmail = (adminEmail || 'THAY_BANG_EMAIL_ADMIN@gmail.com')
    .trim()
    .toLowerCase()
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");

  const isAdminExpr =
    `auth != null && (` +
    `root.child('admins').child(auth.uid).val() === true || ` +
    `(auth.token.email_verified === true && auth.token.email === '${normalizedEmail}')` +
    `)`;

  const rulesObj = {
    rules: {
      '.read': false,
      '.write': false,

      admins: {
        '.read': isAdminExpr,
        '.write': isAdminExpr,
        $uid: {
          '.read': 'auth != null && auth.uid === $uid',
          '.validate': 'newData.isBoolean()'
        }
      },

      accountLinks: {
        '.read': isAdminExpr,
        '.write': isAdminExpr,
        $uid: {
          '.read': 'auth != null && auth.uid === $uid',
          '.validate': "newData.hasChildren(['empId'])",
          empId: {
            '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 40'
          },
          email: {
            '.validate': 'newData.isString() && newData.val().length <= 160'
          },
          displayName: {
            '.validate': 'newData.isString() && newData.val().length <= 120'
          },
          approvedAt: {
            '.validate': 'newData.isNumber()'
          },
          approvedBy: {
            '.validate': 'newData.isString() && newData.val().length <= 160'
          },
          $other: {
            '.validate': false
          }
        }
      },

      accessRequests: {
        '.read': isAdminExpr,
        '.write': isAdminExpr,
        $uid: {
          '.read': 'auth != null && auth.uid === $uid',
          '.write': 'auth != null && auth.uid === $uid',
          '.validate': "newData.hasChildren(['uid', 'email', 'requestedEmpId', 'requestedName', 'requestedAt'])",
          uid: {
            '.validate': 'newData.isString() && newData.val() === auth.uid'
          },
          email: {
            '.validate': 'newData.isString() && auth.token.email != null && newData.val() === auth.token.email && newData.val().length <= 160'
          },
          displayName: {
            '.validate': 'newData.isString() && newData.val().length <= 120'
          },
          photoURL: {
            '.validate': 'newData.isString() && newData.val().length <= 500'
          },
          requestedEmpId: {
            '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 40'
          },
          requestedName: {
            '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 120'
          },
          requestedAt: {
            '.validate': 'newData.isNumber()'
          },
          $other: {
            '.validate': false
          }
        }
      },

      employees: {
        '.read': isAdminExpr,
        '.write': isAdminExpr,
        $empId: {
          '.read': "auth != null && root.child('accountLinks').child(auth.uid).child('empId').val() === $empId",
          '.write': "auth != null && root.child('accountLinks').child(auth.uid).child('empId').val() === $empId && newData.exists()",
          '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 120'
        }
      },

      users: {
        '.read': isAdminExpr,
        '.write': isAdminExpr,
        $empId: {
          '.read': "auth != null && root.child('accountLinks').child(auth.uid).child('empId').val() === $empId",
          '.write': "auth != null && root.child('accountLinks').child(auth.uid).child('empId').val() === $empId && newData.exists()",
          salaryState: {
            currentMonth: {
              '.validate': 'newData.isString() && newData.val().matches(/^\\d{4}-\\d{2}$/)'
            },
            monthsData: {
              $monthKey: {
                '.validate': "$monthKey.matches(/^\\d{4}-\\d{2}$/) && newData.child('baseSalary').isNumber()"
              }
            }
          }
        }
      }
    }
  };

  return JSON.stringify(rulesObj, null, 2);
}

export const INTERNAL_AUTH_DOMAIN = 'dobest.local';

export function normalizeLoginIdentifier(rawInput) {
  const cleaned = String(rawInput || '').trim().toLowerCase();
  if (!cleaned) {
    return { valid: false, error: 'Vui lòng nhập Email hoặc Tên đăng nhập.' };
  }

  if (cleaned.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      return { valid: false, error: 'Địa chỉ Email không hợp lệ.' };
    }
    const isInternal = cleaned.endsWith(`@${INTERNAL_AUTH_DOMAIN}`);
    return {
      valid: true,
      email: cleaned,
      isUsername: isInternal,
      displayIdentifier: isInternal ? cleaned.slice(0, -(`@${INTERNAL_AUTH_DOMAIN}`.length)) : cleaned
    };
  }

  if (!/^[a-z0-9._-]{3,32}$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Tên đăng nhập dài 3–32 ký tự, chỉ gồm chữ không dấu, số và ký tự . _ - (không có khoảng trắng).'
    };
  }

  return {
    valid: true,
    email: `${cleaned}@${INTERNAL_AUTH_DOMAIN}`,
    isUsername: true,
    displayIdentifier: cleaned
  };
}

export function formatAccountIdentifier(email) {
  const s = String(email || '').trim();
  const suffix = `@${INTERNAL_AUTH_DOMAIN}`;
  if (s.toLowerCase().endsWith(suffix)) {
    return `${s.slice(0, -suffix.length)} (TK nội bộ)`;
  }
  return s;
}

export function formatAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Chưa bật phương thức đăng nhập này trên Firebase Console. Vào Authentication → Sign-in method → bật cả "Email/Password" và "Google".';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = window.location.hostname || 'tên miền hiện tại';
    return `Tên miền "${host}" chưa được cấp phép. Vào Firebase Console → Authentication → Settings → Authorized domains và thêm "${host}".`;
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Sai tài khoản hoặc mật khẩu. Vui lòng kiểm tra lại.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Tài khoản / Email này đã tồn tại. Hãy chuyển sang tab Đăng nhập hoặc chọn tên khác.';
  }
  if (code === 'auth/weak-password') {
    return 'Mật khẩu quá yếu — cần tối thiểu 6 ký tự.';
  }
  if (code === 'auth/invalid-email') {
    return 'Email hoặc tên đăng nhập không hợp lệ.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Bạn đã thử sai quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'Vì lý do bảo mật, vui lòng đăng xuất và đăng nhập lại trước khi đổi mật khẩu.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Bạn đã đóng cửa sổ đăng nhập Google. Bấm lại để tiếp tục.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Trình duyệt đã chặn cửa sổ đăng nhập. Vui lòng cho phép popup hoặc đăng nhập bằng Tài khoản & Mật khẩu.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Không có kết nối mạng. Vui lòng kiểm tra Wi-Fi/4G và thử lại.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Email này đã được đăng ký với phương thức đăng nhập khác.';
  }
  return err?.message || 'Đăng nhập thất bại. Vui lòng thử lại.';
}

export function isPermissionDeniedError(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return code.includes('PERMISSION_DENIED') || msg.includes('permission_denied') || msg.includes('permission denied');
}

export function detectEmbeddedWebView() {
  const ua = navigator.userAgent || '';
  return /Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger/i.test(ua);
}

export class FirebaseSyncService {
  constructor({ onStatusChange }) {
    this.onStatusChange = onStatusChange || (() => {});
    this.db = null;
    this.auth = null;
    this.currentUser = null;
    this.connected = false;
    this.lastSyncedAt = null;

    // Pending debounced writes keyed by `${empId}::${monthKey}`
    this.pendingMonthSaves = new Map();
    // Pending debounced employee name writes keyed by empId
    this.pendingEmpSaves = new Map();
    this.retryQueue = [];

    // Track active RTDB listeners for clean teardown on logout / role change
    this._activeListeners = [];
    this._authUnsub = null;
  }

  get currentUid() {
    return this.currentUser ? this.currentUser.uid : null;
  }

  initSDK() {
    if (typeof window.firebase === 'undefined' || typeof window.firebase.auth !== 'function') {
      this.onStatusChange('offline', 'Không tải được Firebase SDK');
      return false;
    }
    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(FIREBASE_CONFIG);
    }
    this.auth = window.firebase.auth();
    this.db = window.firebase.database();
    return true;
  }

  watchAuthState(onAuthUserChange, onRedirectError) {
    if (!this.auth) return false;

    this.auth.getRedirectResult().catch((err) => {
      if (onRedirectError) onRedirectError(err);
    });

    if (this._authUnsub) {
      this._authUnsub();
      this._authUnsub = null;
    }

    this._authUnsub = this.auth.onAuthStateChanged((user) => {
      this.currentUser = user || null;
      if (onAuthUserChange) onAuthUserChange(this.currentUser);
    });
    return true;
  }

  async signInWithGoogle() {
    if (!this.auth) throw new Error('Firebase Auth chưa khởi tạo');
    const provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      const result = await this.auth.signInWithPopup(provider);
      return result.user;
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await this.auth.signInWithRedirect(provider);
        return null;
      }
      throw err;
    }
  }

  async signInWithPassword(rawIdentifier, password) {
    if (!this.auth) throw new Error('Firebase Auth chưa khởi tạo');
    const parsed = normalizeLoginIdentifier(rawIdentifier);
    if (!parsed.valid) throw new Error(parsed.error);
    if (!password) throw new Error('Vui lòng nhập mật khẩu.');
    const result = await this.auth.signInWithEmailAndPassword(parsed.email, password);
    return result.user;
  }

  async signUpWithPassword(rawIdentifier, password, displayName) {
    if (!this.auth) throw new Error('Firebase Auth chưa khởi tạo');
    const parsed = normalizeLoginIdentifier(rawIdentifier);
    if (!parsed.valid) throw new Error(parsed.error);
    if (!password || password.length < 6) {
      throw new Error('Mật khẩu cần tối thiểu 6 ký tự.');
    }
    const result = await this.auth.createUserWithEmailAndPassword(parsed.email, password);
    const cleanName = String(displayName || '').trim().slice(0, 120);
    if (cleanName && result.user && typeof result.user.updateProfile === 'function') {
      await result.user.updateProfile({ displayName: cleanName }).catch(() => {});
    }
    return result.user;
  }

  async sendPasswordReset(rawIdentifier) {
    if (!this.auth) throw new Error('Firebase Auth chưa khởi tạo');
    const parsed = normalizeLoginIdentifier(rawIdentifier);
    if (!parsed.valid) throw new Error(parsed.error);
    if (parsed.isUsername) {
      throw new Error('Tài khoản nội bộ (không dùng Email thật) không thể nhận thư đặt lại mật khẩu. Vui lòng liên hệ Quản trị viên để cấp lại.');
    }
    await this.auth.sendPasswordResetEmail(parsed.email);
    return parsed.email;
  }

  hasPasswordProvider() {
    if (!this.currentUser || !Array.isArray(this.currentUser.providerData)) return false;
    return this.currentUser.providerData.some((p) => p && p.providerId === 'password');
  }

  async changeOwnPassword(currentPassword, newPassword) {
    if (!this.auth || !this.auth.currentUser) throw new Error('Bạn chưa đăng nhập');
    if (!currentPassword) throw new Error('Vui lòng nhập mật khẩu hiện tại.');
    if (!newPassword || newPassword.length < 6) {
      throw new Error('Mật khẩu mới cần tối thiểu 6 ký tự.');
    }
    const user = this.auth.currentUser;
    const cred = window.firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
    await user.reauthenticateWithCredential(cred);
    await user.updatePassword(newPassword);
  }

  async signOut() {
    this.flushAll();
    this.clearPendingQueues();
    this.detachAllListeners();
    clearAllSensitiveLocalCaches();
    this.currentUser = null;
    if (this.auth) {
      await this.auth.signOut();
    }
  }

  clearPendingQueues() {
    for (const entry of this.pendingMonthSaves.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingMonthSaves.clear();
    for (const entry of this.pendingEmpSaves.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingEmpSaves.clear();
    this.retryQueue = [];
  }

  _subscribe(ref, eventType, callback, cancelCallback) {
    ref.on(eventType, callback, cancelCallback);
    this._activeListeners.push({ ref, eventType, callback });
  }

  detachAllListeners() {
    this._activeListeners.forEach(({ ref, eventType, callback }) => {
      try {
        ref.off(eventType, callback);
      } catch {
        // Ignore teardown errors
      }
    });
    this._activeListeners = [];
  }

  // Probe unauthenticated REST read to detect if RTDB rules are still public vs locked private.
  async checkDatabasePrivacy(timeoutMs = 4500) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const url = `${FIREBASE_CONFIG.databaseURL}/employees.json?shallow=true`;
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      });
      if (res.status === 401 || res.status === 403) return 'private';
      if (res.ok) return 'public';
      return 'unknown';
    } catch {
      return 'unknown';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Resolve the signed-in user's role strictly according to Firebase RTDB rules.
  async resolveUserAccess(user) {
    if (!this.db || !user) {
      return { role: 'signed_out', dbPrivacy: 'unknown' };
    }

    const dbPrivacy = await this.checkDatabasePrivacy();

    // If the database rules are STILL public (user hasn't pasted the new rules yet),
    // keep the app usable as setup mode without auto-writing /admins, and surface a warning banner.
    if (dbPrivacy === 'public') {
      return {
        role: 'admin',
        isPublicSetupMode: true,
        dbPrivacy: 'public',
        linkedEmpId: null,
        pendingRequest: null
      };
    }

    // Database is private (or probe uncertain) -> verify Admin access first.
    try {
      const adminsSnap = await this.db.ref('admins').once('value');
      const adminsVal = adminsSnap.val() || {};

      // Persist bootstrap admin UID cleanly once rules confirm admin write permission.
      if (adminsVal[user.uid] !== true) {
        this.db.ref(`admins/${user.uid}`).set(true).catch(() => {});
      }

      let linkedEmpId = null;
      try {
        const selfLinkSnap = await this.db.ref(`accountLinks/${user.uid}`).once('value');
        linkedEmpId = selfLinkSnap.val()?.empId || null;
      } catch {
        // Optional
      }

      writeLocalCache(user.uid, 'meta', { role: 'admin', linkedEmpId });
      return {
        role: 'admin',
        isPublicSetupMode: false,
        dbPrivacy: dbPrivacy === 'unknown' ? 'private' : dbPrivacy,
        linkedEmpId,
        pendingRequest: null
      };
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        // Network/offline error -> check cached role for offline viewing
        const cachedMeta = readLocalCache(user.uid, 'meta');
        if (cachedMeta && (cachedMeta.role === 'admin' || cachedMeta.role === 'member')) {
          return {
            role: cachedMeta.role,
            isPublicSetupMode: false,
            dbPrivacy: 'unknown',
            linkedEmpId: cachedMeta.linkedEmpId || null,
            offlineCached: true,
            pendingRequest: null
          };
        }
        throw err;
      }
    }

    // Not an Admin -> check if Admin has linked this UID to an employee profile.
    const linkSnap = await this.db.ref(`accountLinks/${user.uid}`).once('value');
    const linkVal = linkSnap.val();
    if (linkVal && linkVal.empId) {
      writeLocalCache(user.uid, 'meta', { role: 'member', linkedEmpId: linkVal.empId });
      return {
        role: 'member',
        isPublicSetupMode: false,
        dbPrivacy: 'private',
        linkedEmpId: linkVal.empId,
        linkData: linkVal,
        pendingRequest: null
      };
    }

    // Not approved yet -> check if user already submitted an access request.
    let pendingRequest = null;
    try {
      const reqSnap = await this.db.ref(`accessRequests/${user.uid}`).once('value');
      pendingRequest = reqSnap.val() || null;
    } catch {
      pendingRequest = null;
    }

    return {
      role: 'unapproved',
      isPublicSetupMode: false,
      dbPrivacy: 'private',
      linkedEmpId: null,
      pendingRequest
    };
  }

  _startConnectionMonitor() {
    this._subscribe(this.db.ref('.info/connected'), 'value', (snap) => {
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
  }

  startAdminSession({ onEmployeesChange, onAccessRequestsChange, onAccountLinksChange, onAdminsChange }) {
    this.detachAllListeners();
    if (!this.db) return;

    this._startConnectionMonitor();

    // 1. Subscribe to full employees list
    this._subscribe(
      this.db.ref('employees'),
      'value',
      (snap) => {
        if (this.pendingEmpSaves.size > 0) return;
        let list;
        if (snap.exists()) {
          list = snap.val() || {};
        } else {
          list = { DB0351: 'Phạm Ngọc Hải 范玉海' };
          this.db.ref('employees').update(list).catch(() => {});
        }
        writeLocalCache(this.currentUid, 'employees', list);
        if (onEmployeesChange) onEmployeesChange(list, true);
      },
      () => {
        this.onStatusChange('error', 'Lỗi đọc danh sách NS');
      }
    );

    // 2. Subscribe to pending access requests
    this._subscribe(
      this.db.ref('accessRequests'),
      'value',
      (snap) => {
        if (onAccessRequestsChange) onAccessRequestsChange(snap.val() || {});
      },
      () => {}
    );

    // 3. Subscribe to approved member links
    this._subscribe(
      this.db.ref('accountLinks'),
      'value',
      (snap) => {
        if (onAccountLinksChange) onAccountLinksChange(snap.val() || {});
      },
      () => {}
    );

    // 4. Subscribe to admins list
    this._subscribe(
      this.db.ref('admins'),
      'value',
      (snap) => {
        if (onAdminsChange) onAdminsChange(snap.val() || {});
      },
      () => {}
    );
  }

  startMemberSession(empId, { onEmployeesChange, onLinkChanged, onAccessRevoked }) {
    this.detachAllListeners();
    if (!this.db || !this.currentUid || !empId) return;

    this._startConnectionMonitor();

    // 1. Subscribe ONLY to this member's own employee name node (strictly enforced by RTDB Rules)
    this._subscribe(
      this.db.ref(`employees/${empId}`),
      'value',
      (snap) => {
        if (this.pendingEmpSaves.size > 0) return;
        const name = snap.exists() ? snap.val() : (this.currentUser?.displayName || empId);
        const list = { [empId]: name };
        writeLocalCache(this.currentUid, 'employees', list);
        if (onEmployeesChange) onEmployeesChange(list, true);
      },
      () => {
        this.onStatusChange('error', 'Không có quyền đọc hồ sơ');
      }
    );

    // 2. Watch own accountLink for real-time revocation or empId reassignment
    this._subscribe(
      this.db.ref(`accountLinks/${this.currentUid}`),
      'value',
      (snap) => {
        const val = snap.val();
        if (!val || !val.empId) {
          if (onAccessRevoked) onAccessRevoked();
        } else if (val.empId !== empId) {
          writeLocalCache(this.currentUid, 'meta', { role: 'member', linkedEmpId: val.empId });
          if (onLinkChanged) onLinkChanged(val);
        }
      },
      () => {}
    );
  }

  watchPendingApproval(onApproved) {
    this.detachAllListeners();
    if (!this.db || !this.currentUid) return;

    this._subscribe(
      this.db.ref(`accountLinks/${this.currentUid}`),
      'value',
      (snap) => {
        const val = snap.val();
        if (val && val.empId && onApproved) {
          onApproved(val);
        }
      },
      () => {}
    );
  }

  // ---- Access Request & Admin Management Writes ----

  async submitAccessRequest({ requestedEmpId, requestedName }) {
    if (!this.db || !this.currentUser) throw new Error('Bạn chưa đăng nhập');
    const uid = this.currentUser.uid;
    const payload = {
      uid,
      email: this.currentUser.email || '',
      displayName: (this.currentUser.displayName || requestedName || '').slice(0, 120),
      photoURL: (this.currentUser.photoURL || '').slice(0, 500),
      requestedEmpId: requestedEmpId.slice(0, 40),
      requestedName: requestedName.slice(0, 120),
      requestedAt: Date.now()
    };
    await this.db.ref(`accessRequests/${uid}`).set(payload);
    return payload;
  }

  async cancelAccessRequest() {
    if (!this.db || !this.currentUser) return;
    await this.db.ref(`accessRequests/${this.currentUser.uid}`).remove();
  }

  async approveAccessRequest({ targetUid, empId, empName, email, displayName, createEmployeeIfMissing }) {
    if (!this.db || !this.currentUser) throw new Error('Chưa kết nối Firebase');
    if (createEmployeeIfMissing) {
      await this.db.ref(`employees/${empId}`).set((empName || empId).slice(0, 120));
    }
    const linkPayload = {
      empId: empId.slice(0, 40),
      email: (email || '').slice(0, 160),
      displayName: (displayName || empName || '').slice(0, 120),
      approvedAt: Date.now(),
      approvedBy: (this.currentUser.email || this.currentUser.uid).slice(0, 160)
    };
    await this.db.ref(`accountLinks/${targetUid}`).set(linkPayload);
    await this.db.ref(`accessRequests/${targetUid}`).remove();
    return linkPayload;
  }

  async rejectAccessRequest(targetUid) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    await this.db.ref(`accessRequests/${targetUid}`).remove();
  }

  async updateMemberLink(targetUid, newEmpId, existingLink) {
    if (!this.db || !this.currentUser) throw new Error('Chưa kết nối Firebase');
    const updated = {
      empId: newEmpId.slice(0, 40),
      email: (existingLink?.email || '').slice(0, 160),
      displayName: (existingLink?.displayName || '').slice(0, 120),
      approvedAt: existingLink?.approvedAt || Date.now(),
      approvedBy: (this.currentUser.email || this.currentUser.uid).slice(0, 160)
    };
    await this.db.ref(`accountLinks/${targetUid}`).set(updated);
    return updated;
  }

  async revokeMemberAccess(targetUid) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    await this.db.ref(`accountLinks/${targetUid}`).remove();
    if (targetUid !== this.currentUid) {
      await this.db.ref(`admins/${targetUid}`).remove().catch(() => {});
    }
  }

  async setAdminRole(targetUid, makeAdmin) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    if (!makeAdmin && targetUid === this.currentUid) {
      throw new Error('Không thể tự gỡ quyền Quản trị của chính mình.');
    }
    if (makeAdmin) {
      await this.db.ref(`admins/${targetUid}`).set(true);
    } else {
      await this.db.ref(`admins/${targetUid}`).remove();
    }
  }

  // Create a Firebase Auth Email/Password account for a member or co-admin using a
  // temporary secondary Firebase App instance so the Admin's own session stays signed in.
  async adminCreateMemberAccount({
    identifier,
    password,
    empId,
    fullName,
    createEmployeeIfMissing,
    grantAdmin
  }) {
    if (!this.db || !this.currentUser) throw new Error('Chưa kết nối Firebase');
    const parsed = normalizeLoginIdentifier(identifier);
    if (!parsed.valid) throw new Error(parsed.error);
    if (!password || password.length < 6) {
      throw new Error('Mật khẩu cần tối thiểu 6 ký tự.');
    }
    const cleanEmpId = String(empId || '').trim().toUpperCase().replace(/[.#$\/\[\]\s]/g, '').slice(0, 40);
    if (!cleanEmpId) throw new Error('Mã Nhân Viên không hợp lệ.');
    const cleanName = String(fullName || cleanEmpId).trim().slice(0, 120);

    const secondaryName = `AdminCreator_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const secondaryApp = window.firebase.initializeApp(FIREBASE_CONFIG, secondaryName);
    let newUid = null;
    try {
      const secAuth = secondaryApp.auth();
      const cred = await secAuth.createUserWithEmailAndPassword(parsed.email, password);
      newUid = cred.user.uid;
      if (cleanName && typeof cred.user.updateProfile === 'function') {
        await cred.user.updateProfile({ displayName: cleanName }).catch(() => {});
      }
      await secAuth.signOut().catch(() => {});
    } finally {
      await secondaryApp.delete().catch(() => {});
    }

    if (!newUid) {
      throw new Error('Không lấy được UID sau khi tạo tài khoản.');
    }

    if (createEmployeeIfMissing) {
      await this.db.ref(`employees/${cleanEmpId}`).set(cleanName);
    }

    const linkPayload = {
      empId: cleanEmpId,
      email: parsed.email.slice(0, 160),
      displayName: cleanName,
      approvedAt: Date.now(),
      approvedBy: (this.currentUser.email || this.currentUser.uid).slice(0, 160)
    };
    await this.db.ref(`accountLinks/${newUid}`).set(linkPayload);

    if (grantAdmin) {
      await this.db.ref(`admins/${newUid}`).set(true);
    }

    return {
      uid: newUid,
      email: parsed.email,
      displayIdentifier: parsed.displayIdentifier,
      isUsername: parsed.isUsername,
      empId: cleanEmpId,
      fullName: cleanName,
      grantAdmin: !!grantAdmin
    };
  }

  // ---- Existing Cache & Salary Sync Operations (Preserved 100%) ----

  getCachedEmployees() {
    return readLocalCache(this.currentUid, 'employees');
  }

  getCachedEmployeeState(empId) {
    return readLocalCache(this.currentUid, 'user_' + empId);
  }

  async loadEmployeeState(empId) {
    if (!this.db) throw new Error('Firebase chưa khởi tạo');
    const snapshot = await this.db.ref(`users/${empId}/salaryState`).once('value');
    const val = snapshot.val();
    if (val) {
      writeLocalCache(this.currentUid, 'user_' + empId, val);
    }
    this.lastSyncedAt = new Date();
    return val;
  }

  // Add a single employee using targeted path so existing employees are never touched
  async addEmployee(safeId, fullName) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    this.onStatusChange('loading', 'Đang thêm nhân sự...');
    await this.db.ref(`employees/${safeId}`).set(fullName.trim().slice(0, 120));
    this.lastSyncedAt = new Date();
    this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
  }

  // Cancel any pending debounced saves/retries for a deleted employee so no zombie write recreates it
  cancelPendingWritesForEmp(empId) {
    if (!empId) return;
    for (const [key, entry] of this.pendingMonthSaves.entries()) {
      if (entry.empId === empId) {
        clearTimeout(entry.timer);
        this.pendingMonthSaves.delete(key);
      }
    }
    const pendingName = this.pendingEmpSaves.get(empId);
    if (pendingName) {
      clearTimeout(pendingName.timer);
      this.pendingEmpSaves.delete(empId);
    }
    this.retryQueue = this.retryQueue.filter((item) => item.empId !== empId);
  }

  // Permanently delete an employee profile (employees/{empId} + users/{empId}) and unlink any attached accounts.
  // Admin-only (enforced server-side by Firebase RTDB Rules).
  async deleteEmployeeProfile(empId, linkedUidsToUnlink = []) {
    if (!this.db) throw new Error('Chưa kết nối Firebase');
    if (!empId) throw new Error('Mã nhân sự không hợp lệ');

    this.cancelPendingWritesForEmp(empId);
    this.onStatusChange('loading', `Đang xóa hồ sơ ${empId}...`);

    await Promise.all([
      this.db.ref(`employees/${empId}`).remove(),
      this.db.ref(`users/${empId}`).remove(),
      ...linkedUidsToUnlink.map((uid) => this.db.ref(`accountLinks/${uid}`).remove().catch(() => {}))
    ]);

    try {
      if (this.currentUid) {
        localStorage.removeItem(`${CACHE_PREFIX}${this.currentUid}_user_${empId}`);
      }
    } catch {
      // Ignore storage errors
    }

    this.lastSyncedAt = new Date();
    this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
  }

  // Schedule debounced employee name update (targeted single key)
  scheduleEmployeeNameSave(empId, fullName, delayMs = 700) {
    if (!this.db || !empId) return;
    const trimmed = String(fullName || '').trim();
    if (!trimmed) return;

    const prev = this.pendingEmpSaves.get(empId);
    if (prev && prev.timer) clearTimeout(prev.timer);

    const safeName = trimmed.slice(0, 120);
    const entry = {
      empId,
      fullName: safeName,
      timer: setTimeout(() => {
        this.pendingEmpSaves.delete(empId);
        this._writeEmployeeName(empId, safeName);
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
      writeLocalCache(this.currentUid, 'user_' + empId, { currentMonth: monthKey, monthsData: fullMonthsCache });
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
      this._writeEmployeeName(entry.empId, entry.fullName);
    }
  }

  hasPendingWrites() {
    return this.pendingMonthSaves.size > 0 || this.pendingEmpSaves.size > 0 || this.retryQueue.length > 0;
  }

  _writeEmployeeName(empId, fullName) {
    if (!this.db || !fullName) return;
    this.db.ref(`employees/${empId}`).set(fullName)
      .then(() => {
        this.lastSyncedAt = new Date();
        if (this.pendingMonthSaves.size === 0) {
          this.onStatusChange('success', 'Đã lưu mây', this.lastSyncedAt);
        }
      })
      .catch((err) => {
        if (isPermissionDeniedError(err)) {
          this.onStatusChange('error', 'Không có quyền sửa tên');
          return;
        }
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
      .catch((err) => {
        if (isPermissionDeniedError(err)) {
          this.onStatusChange('error', 'Bị từ chối quyền ghi');
          return;
        }
        this.retryQueue.push({ type: 'month', empId, monthKey, payload });
        this.onStatusChange('error', 'Lỗi lưu - sẽ thử lại');
      });
  }

  _drainRetryQueue() {
    if (this.retryQueue.length === 0) return;
    const items = this.retryQueue.splice(0, this.retryQueue.length);
    items.forEach((item) => {
      if (item.type === 'month') {
        this._writeMonth(item.empId, item.monthKey, item.payload);
      } else if (item.type === 'empName') {
        this._writeEmployeeName(item.empId, item.fullName);
      }
    });
  }
}
