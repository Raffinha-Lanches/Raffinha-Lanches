import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  MessageCircle,
  MessageSquare,
  Package,
  Plus,
  Receipt,
  Route,
  Settings,
  Shield,
  Store,
  Truck,
  UserCog,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import {
  auth,
  createGoogleProviderForEmail,
  db,
  formatFirebaseAuthError,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  AdminSecurityConfig,
  AdminTab,
  AppNotification,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PHONE_DIGITS,
  BalcaoTab,
  CartItem,
  CashAdjustment,
  CashClosing,
  ChatChannel,
  ChatMessage,
  CustomerTab,
  FinanceSettings,
  FullUserAccount,
  InventoryItem,
  LEGACY_REMOVED_ADMIN_EMAILS,
  MenuItem,
  MotoboyExpense,
  MotoboyTab,
  Order,
  OrderReview,
  PROTECTED_ADMIN_TABS,
  PurchaseEntry,
  StockMovement,
  UserPrivateInfo,
  UserProfile,
  UserRole,
  WaChatMessage,
} from './types';
import { useWhatsAppSession } from './hooks/useWhatsAppSession';
import {
  INITIAL_FINANCE_SETTINGS,
  INITIAL_INVENTORY,
  INITIAL_MENU_ITEMS,
} from './data/seedData';
import {
  cleanLegacyOwnerDataIfNeeded,
  ensureBalcaoAtendimentoAccount,
  ensureBootstrapAdminAccount,
  ensureDesignatedAdminPhone,
  ensurePromotedAdminSession,
  ensureVerifiedStaffSession,
  normalizePhoneDigits,
  promoteDesignatedPhoneAdminIfNeeded,
  purgeExpiredMessagesAndNotifications,
  removeLegacyAdminAccounts,
  removeTestAccountsIfPresent,
  seedInitialDatabaseIfEmpty,
  syncExpandedCatalogIfMissing,
  verifyUserAccessPassword,
} from './services/firestoreService';
import {
  getOperationalDayCutoffMs,
  isWithinOperationalDay,
} from './utils/operationalDay';
import {
  ChatReadMap,
  countUnreadChatMessages,
  getChatThreadKey,
  loadChatReadMap,
  saveChatReadMap,
} from './utils/chatReadState';
import {
  isSoundAlertsEnabled,
  playMessageAlertSound,
  playNotificationChime,
  playOrderAlertSound,
  setSoundAlertsEnabled,
} from './utils/soundAlerts';
import { buildNearbyRouteClusters } from './utils/routeGrouping';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { NotificationCenter } from './components/NotificationCenter';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { CustomerView } from './components/CustomerView';
import { MotoboyView } from './components/MotoboyView';
import { BalcaoView } from './components/BalcaoView';
import { AdminView } from './components/AdminView';

const SESSION_STORAGE_KEY = 'rafinha_active_uid';
const MANUAL_VERIFIED_STORAGE_KEY = 'rafinha_manual_staff_verified_uid';
const GUEST_CART_STORAGE_KEY = 'rafinha_guest_cart_v1';

const GUEST_ACCOUNT: FullUserAccount = {
  uid: 'guest_visitor',
  displayName: 'Visitante',
  role: 'cliente',
  createdAt: null,
  updatedAt: null,
  privateInfo: null,
};

function readStoredGuestCart(): { items: CartItem[]; orderNotes: string } {
  try {
    const raw = sessionStorage.getItem(GUEST_CART_STORAGE_KEY);
    if (!raw) return { items: [], orderNotes: '' };
    const parsed = JSON.parse(raw) as { items?: CartItem[]; orderNotes?: string };
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      orderNotes: typeof parsed.orderNotes === 'string' ? parsed.orderNotes : '',
    };
  } catch {
    return { items: [], orderNotes: '' };
  }
}

interface ToastItem {
  id: string;
  title: string;
  body: string;
}

function RafinhaApp() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [adminVerifyUid, setAdminVerifyUid] = useState<string | null>(null);
  const [verifyingAdminAccess, setVerifyingAdminAccess] = useState(false);
  const [adminVerifyError, setAdminVerifyError] = useState<string | null>(null);
  const [staffVerifyUid, setStaffVerifyUid] = useState<string | null>(null);
  const [verifyingStaffAccess, setVerifyingStaffAccess] = useState(false);
  const [staffVerifyError, setStaffVerifyError] = useState<string | null>(null);
  const [staffGatePassword, setStaffGatePassword] = useState('');
  const [showStaffGatePassword, setShowStaffGatePassword] = useState(false);
  const [motoboyAuthModalOpen, setMotoboyAuthModalOpen] = useState(false);
  const [manualVerifiedUid, setManualVerifiedUid] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(MANUAL_VERIFIED_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [authModalMode, setAuthModalMode] = useState<'existing' | 'new' | null>(null);
  const [authCheckoutNotice, setAuthCheckoutNotice] = useState<string | null>(null);
  const [openCartSignal, setOpenCartSignal] = useState(0);
  const [customerCart, setCustomerCart] = useState<CartItem[]>(() => readStoredGuestCart().items);
  const [customerOrderNotes, setCustomerOrderNotes] = useState<string>(
    () => readStoredGuestCart().orderNotes
  );
  const returnToCartAfterAuthRef = useRef(false);

  const [sessionUid, setSessionUid] = useState<string | null>(() => {
    try {
      const stored = localStorage.getItem(SESSION_STORAGE_KEY);
      if (stored && stored.startsWith('test_')) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        return null;
      }
      return stored;
    } catch {
      return null;
    }
  });
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [userPrivateInfo, setUserPrivateInfo] = useState<UserPrivateInfo | null>(null);

  const [customerTab, setCustomerTab] = useState<CustomerTab>('menu');
  const [motoboyTab, setMotoboyTab] = useState<MotoboyTab>('general');
  const [motoboyViewMode, setMotoboyViewMode] = useState<'motoboy' | 'cliente'>('cliente');
  const [balcaoTab, setBalcaoTab] = useState<BalcaoTab>('new_order');
  const [adminTab, setAdminTab] = useState<AdminTab>('orders');
  const [mobileSubmenuOpen, setMobileSubmenuOpen] = useState(false);
  const [homeResetKey, setHomeResetKey] = useState(0);
  const [adminSecurityConfig, setAdminSecurityConfig] =
    useState<AdminSecurityConfig | null>(null);
  const [adminSecurityLoaded, setAdminSecurityLoaded] = useState(false);
  const [adminTabsUnlocked, setAdminTabsUnlocked] = useState(false);
  const [chatReadMap, setChatReadMap] = useState<ChatReadMap>({});

  useEffect(() => {
    setMotoboyViewMode('cliente');
    setMotoboyAuthModalOpen(false);
  }, [userProfile?.uid, userProfile?.role]);

  useEffect(() => {
    setChatReadMap(loadChatReadMap(userProfile?.uid || ''));
  }, [userProfile?.uid]);

  const markChatThreadRead = useCallback(
    (channel: ChatChannel, threadUserId: string, upToMs: number) => {
      const viewerUid = userProfile?.uid || '';
      if (!viewerUid || !threadUserId) return;
      const key = getChatThreadKey(channel, threadUserId);
      setChatReadMap((prev) => {
        const hasKey = Object.prototype.hasOwnProperty.call(prev, key);
        const prevMs = prev[key] || 0;
        if (hasKey && upToMs <= prevMs) return prev;
        const next = { ...prev, [key]: Math.max(prevMs, upToMs) };
        saveChatReadMap(viewerUid, next);
        return next;
      });
    },
    [userProfile?.uid]
  );

  const handleAdminTabChange = useCallback((nextTab: AdminTab) => {
    setAdminTab(nextTab);
    if (!PROTECTED_ADMIN_TABS.includes(nextTab)) {
      setAdminTabsUnlocked(false);
    }
  }, []);

  useEffect(() => {
    if (!PROTECTED_ADMIN_TABS.includes(adminTab)) {
      setAdminTabsUnlocked(false);
    }
  }, [adminTab]);

  // Operational day boundary (05:00 AM -> 04:59 AM next day)
  const [operationalCutoffMs, setOperationalCutoffMs] = useState<number>(() =>
    getOperationalDayCutoffMs()
  );

  // Real-time synced collections
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [reviews, setReviews] = useState<OrderReview[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [motoboyExpenses, setMotoboyExpenses] = useState<MotoboyExpense[]>([]);
  const [cashClosings, setCashClosings] = useState<CashClosing[]>([]);
  const [cashAdjustments, setCashAdjustments] = useState<CashAdjustment[]>([]);
  const [purchaseEntries, setPurchaseEntries] = useState<PurchaseEntry[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [financeSettings, setFinanceSettings] = useState<FinanceSettings>({
    ...INITIAL_FINANCE_SETTINGS,
  });

  // Real-time Toast queue & Sound Alert state
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    isSoundAlertsEnabled()
  );
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const seenOrderStatusRef = useRef<Record<string, string>>({});
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);
  const lastPurgedCutoffRef = useRef<number | null>(null);
  const requestedScreenRef = useRef<UserRole | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        GUEST_CART_STORAGE_KEY,
        JSON.stringify({
          items: customerCart,
          orderNotes: customerOrderNotes,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [customerCart, customerOrderNotes]);

  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const nextCutoff = getOperationalDayCutoffMs();
      setOperationalCutoffMs((prev) => (prev !== nextCutoff ? nextCutoff : prev));
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const pushToast = useCallback((title: string, body: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, title, body }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const activateSession = useCallback(
    (
      uid: string,
      desiredScreen?: UserRole,
      options?: { manualVerified?: boolean }
    ) => {
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, uid);
        if (options?.manualVerified) {
          sessionStorage.setItem(MANUAL_VERIFIED_STORAGE_KEY, uid);
        } else {
          sessionStorage.removeItem(MANUAL_VERIFIED_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      setManualVerifiedUid(options?.manualVerified ? uid : null);
      if (desiredScreen) {
        requestedScreenRef.current = desiredScreen;
      }
      setUserProfile(null);
      setUserPrivateInfo(null);
      setSessionUid(uid);
    },
    []
  );

  // Auth listener (auto-activates Admin when verified Admin session is active)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const userEmailLower = (user?.email || '').trim().toLowerCase();
      if (
        user &&
        (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(userEmailLower)
      ) {
        setFirebaseUser(null);
        setAdminVerifyUid(null);
        setAuthInitialized(true);
        void signOut(auth);
        try {
          localStorage.removeItem(SESSION_STORAGE_KEY);
        } catch {
          // Ignore storage error
        }
        setSessionUid(null);
        setUserProfile(null);
        setUserPrivateInfo(null);
        return;
      }

      setFirebaseUser(user);
      setAuthInitialized(true);
      if (!user) {
        setAdminVerifyUid(null);
        setStaffVerifyUid(null);
      }
      if (
        user &&
        user.emailVerified &&
        userEmailLower === BOOTSTRAP_ADMIN_EMAIL
      ) {
        setSessionUid((prev) => {
          if (prev && prev !== user.uid) return prev;
          try {
            localStorage.setItem(SESSION_STORAGE_KEY, user.uid);
          } catch {
            // Ignore
          }
          return user.uid;
        });
      }
    });
    return unsub;
  }, []);

  // Live user profile listener for active sessionUid
  useEffect(() => {
    if (!sessionUid) return;

    const unsubProfile = onSnapshot(
      doc(db, 'users', sessionUid),
      (snap) => {
        if (snap.exists()) {
          const prof = snap.data() as UserProfile;
          if (
            prof.role !== 'admin' &&
            firebaseUser &&
            firebaseUser.uid === sessionUid &&
            firebaseUser.emailVerified &&
            firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
          ) {
            void ensureBootstrapAdminAccount({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              emailVerified: firebaseUser.emailVerified,
              displayName: firebaseUser.displayName,
            });
          }
          setUserProfile((prev) => {
            if (prev && prev.role !== prof.role) {
              const roleLabel =
                prof.role === 'admin'
                  ? 'Administrador'
                  : prof.role === 'motoboy'
                  ? 'Motoboy'
                  : prof.role === 'balcao'
                  ? 'Atendente Balcão'
                  : 'Cliente';
              pushToast(
                'Tipo de conta atualizado',
                `Sua conta foi alterada para ${roleLabel}.`
              );
            } else if (!prev) {
              requestedScreenRef.current = null;
            }
            return prof;
          });
        } else {
          setUserProfile(null);
          if (
            firebaseUser &&
            firebaseUser.uid === sessionUid &&
            firebaseUser.emailVerified &&
            firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
          ) {
            void ensureBootstrapAdminAccount({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              emailVerified: firebaseUser.emailVerified,
              displayName: firebaseUser.displayName,
            });
          } else {
            try {
              localStorage.removeItem(SESSION_STORAGE_KEY);
              sessionStorage.removeItem(MANUAL_VERIFIED_STORAGE_KEY);
            } catch {
              // Ignore storage error
            }
            setManualVerifiedUid(null);
            setSessionUid(null);
            setUserPrivateInfo(null);
          }
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `users/${sessionUid}`);
      }
    );

    return () => {
      unsubProfile();
    };
  }, [sessionUid, firebaseUser, pushToast]);

  // Live private info listener (only after userProfile is confirmed to exist)
  useEffect(() => {
    if (!sessionUid || userProfile?.uid !== sessionUid) return;

    const unsubInfo = onSnapshot(
      doc(db, 'users', sessionUid, 'private', 'info'),
      (snap) => {
        const info = snap.exists() ? (snap.data() as UserPrivateInfo) : null;
        const infoEmailLower = (info?.email || '').trim().toLowerCase();
        if (
          info &&
          (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(infoEmailLower)
        ) {
          void signOut(auth);
          try {
            localStorage.removeItem(SESSION_STORAGE_KEY);
          } catch {
            // Ignore storage error
          }
          setSessionUid(null);
          setUserProfile(null);
          setUserPrivateInfo(null);
          return;
        }
        setUserPrivateInfo(info);
      },
      (err) => {
        handleFirestoreError(
          err,
          OperationType.GET,
          `users/${sessionUid}/private/info`
        );
      }
    );

    return () => {
      unsubInfo();
    };
  }, [sessionUid, userProfile?.uid]);

  const isBootstrapSignedIn = Boolean(
    authInitialized &&
      firebaseUser &&
      firebaseUser.emailVerified &&
      (firebaseUser.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
  );

  const isPromotedAdminAuthMatch = Boolean(
    authInitialized &&
      userProfile?.role === 'admin' &&
      firebaseUser &&
      firebaseUser.emailVerified &&
      userPrivateInfo?.email &&
      (firebaseUser.email || '').trim().toLowerCase() ===
        userPrivateInfo.email.trim().toLowerCase() &&
      !(LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(
        (firebaseUser.email || '').trim().toLowerCase()
      )
  );

  useEffect(() => {
    if (!userProfile || userProfile.role !== 'admin') {
      setAdminVerifyUid(null);
      return;
    }
    if (isBootstrapSignedIn && firebaseUser) {
      setAdminVerifyUid(firebaseUser.uid);
      return;
    }
    if (isPromotedAdminAuthMatch && firebaseUser && userPrivateInfo?.email) {
      let cancelled = false;
      void ensurePromotedAdminSession({
        authUid: firebaseUser.uid,
        targetUid: userProfile.uid,
        email: userPrivateInfo.email,
      })
        .then((ok) => {
          if (!cancelled && ok) {
            setAdminVerifyUid(firebaseUser.uid);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setAdminVerifyUid(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }
    setAdminVerifyUid(null);
  }, [
    userProfile,
    firebaseUser,
    userPrivateInfo?.email,
    isBootstrapSignedIn,
    isPromotedAdminAuthMatch,
  ]);

  const isManualAdminVerified = Boolean(
    userProfile?.role === 'admin' &&
      userPrivateInfo?.accessPasswordHash &&
      manualVerifiedUid === userProfile.uid
  );

  const adminSessionReady = Boolean(
    userProfile?.role === 'admin' &&
      (isManualAdminVerified ||
        (authInitialized &&
          firebaseUser &&
          adminVerifyUid === firebaseUser.uid &&
          (isBootstrapSignedIn || isPromotedAdminAuthMatch)))
  );

  const handleIncomingWhatsAppMessage = useCallback(
    (msg: WaChatMessage) => {
      if (!adminSessionReady) return;
      playMessageAlertSound();
      const isViewingChat =
        adminTab === 'chat' ||
        adminTab === 'chat_cliente' ||
        adminTab === 'chat_motoboy';
      if (!isViewingChat) {
        pushToast(`WhatsApp: ${msg.senderName}`, msg.text);
      }
    },
    [adminSessionReady, adminTab, pushToast]
  );

  const waSession = useWhatsAppSession(
    adminSessionReady,
    handleIncomingWhatsAppMessage
  );

  const isStaffAuthMatch = Boolean(
    authInitialized &&
      (userProfile?.role === 'motoboy' || userProfile?.role === 'balcao') &&
      firebaseUser &&
      firebaseUser.emailVerified &&
      userPrivateInfo?.email &&
      (firebaseUser.email || '').trim().toLowerCase() ===
        userPrivateInfo.email.trim().toLowerCase() &&
      !(LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(
        (firebaseUser.email || '').trim().toLowerCase()
      )
  );

  useEffect(() => {
    if (
      !userProfile ||
      (userProfile.role !== 'motoboy' && userProfile.role !== 'balcao')
    ) {
      setStaffVerifyUid(null);
      return;
    }
    if (isStaffAuthMatch && firebaseUser && userPrivateInfo?.email) {
      let cancelled = false;
      void ensureVerifiedStaffSession({
        authUid: firebaseUser.uid,
        targetUid: userProfile.uid,
        email: userPrivateInfo.email,
        role: userProfile.role,
      })
        .then((ok) => {
          if (!cancelled && ok) {
            setStaffVerifyUid(firebaseUser.uid);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setStaffVerifyUid(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }
    setStaffVerifyUid(null);
  }, [userProfile, firebaseUser, userPrivateInfo?.email, isStaffAuthMatch]);

  const isManualStaffVerified = Boolean(
    (userProfile?.role === 'motoboy' || userProfile?.role === 'balcao') &&
      userPrivateInfo?.accessPasswordHash &&
      manualVerifiedUid === userProfile.uid
  );

  const staffSessionReady = Boolean(
    (userProfile?.role === 'motoboy' || userProfile?.role === 'balcao') &&
      (isManualStaffVerified ||
        (authInitialized &&
          firebaseUser &&
          staffVerifyUid === firebaseUser.uid &&
          isStaffAuthMatch))
  );

  useEffect(() => {
    if (
      returnToCartAfterAuthRef.current &&
      userProfile?.role === 'cliente' &&
      customerCart.length > 0
    ) {
      returnToCartAfterAuthRef.current = false;
      setCustomerTab('menu');
      setOpenCartSignal((prev) => prev + 1);
    }
  }, [userProfile?.role, customerCart.length]);

  // Promote active session if its registered phone matches designated Admin phone (48) 99995-7755
  useEffect(() => {
    if (
      userProfile &&
      userProfile.role !== 'admin' &&
      userPrivateInfo &&
      normalizePhoneDigits(userPrivateInfo.phone || '') === BOOTSTRAP_ADMIN_PHONE_DIGITS
    ) {
      void promoteDesignatedPhoneAdminIfNeeded(userProfile.uid);
    }
  }, [userProfile, userPrivateInfo]);

  // Seed initial catalog when Admin connects and clear legacy pre-filled owner/admin data once
  useEffect(() => {
    if (adminSessionReady && sessionUid && !seededRef.current) {
      seededRef.current = true;
      void seedInitialDatabaseIfEmpty()
        .then(() => syncExpandedCatalogIfMissing())
        .then(() => removeLegacyAdminAccounts(sessionUid))
        .then(() => removeTestAccountsIfPresent())
        .then(() => ensureDesignatedAdminPhone(sessionUid))
        .then(() => ensureBalcaoAtendimentoAccount())
        .then(() => cleanLegacyOwnerDataIfNeeded(sessionUid))
        .catch(() => {
          seededRef.current = false;
        });
    }
  }, [adminSessionReady, sessionUid]);

  // Daily 05:00 AM purge of previous operational-day messages & notifications
  useEffect(() => {
    if (
      adminSessionReady &&
      lastPurgedCutoffRef.current !== operationalCutoffMs
    ) {
      lastPurgedCutoffRef.current = operationalCutoffMs;
      void purgeExpiredMessagesAndNotifications(operationalCutoffMs);
    }
  }, [adminSessionReady, operationalCutoffMs]);

  // Public catalog, stock availability & store hours (open before login)
  useEffect(() => {
    const unsubMenu = onSnapshot(
      query(collection(db, 'menuItems'), where('price', '>=', 0)),
      (snap) => {
        setMenuItems(snap.docs.map((d) => d.data() as MenuItem));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'menuItems')
    );

    const unsubInv = onSnapshot(
      query(collection(db, 'inventory'), where('quantity', '>=', 0)),
      (snap) => {
        setInventory(snap.docs.map((d) => d.data() as InventoryItem));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'inventory')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'finance'),
      (snap) => {
        if (snap.exists()) {
          setFinanceSettings(snap.data() as FinanceSettings);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/finance')
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('rating', '>=', 1), where('rating', '<=', 5)),
      (snap) => {
        setReviews(snap.docs.map((d) => d.data() as OrderReview));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'reviews')
    );

    return () => {
      unsubMenu();
      unsubInv();
      unsubSettings();
      unsubReviews();
    };
  }, []);

  // Real-time authenticated user/staff Firestore collections
  useEffect(() => {
    if (!sessionUid || !userProfile) {
      setOrders([]);
      setMessages([]);
      setNotifications([]);
      setAllUsers([]);
      setMotoboyExpenses([]);
      setCashClosings([]);
      setCashAdjustments([]);
      setPurchaseEntries([]);
      setStockMovements([]);
      setAdminSecurityConfig(null);
      setAdminSecurityLoaded(false);
      setAdminTabsUnlocked(false);
      return;
    }
    const isUnverifiedMotoboy =
      userProfile.role === 'motoboy' && !staffSessionReady;
    if (userProfile.role === 'admin' && !adminSessionReady) return;
    if (userProfile.role === 'balcao' && !staffSessionReady) {
      return;
    }

    const ordersSource =
      userProfile.role === 'cliente' || isUnverifiedMotoboy
        ? query(collection(db, 'orders'), where('customerId', '==', sessionUid))
        : query(collection(db, 'orders'), where('orderNumber', '>=', 1));

    const isInitialOrdersSnap = { current: true };
    const unsubOrders = onSnapshot(
      ordersSource,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        if (isInitialOrdersSnap.current) {
          list.forEach((o) => {
            seenOrderIdsRef.current.add(o.id);
            seenOrderStatusRef.current[o.id] = o.status;
          });
          isInitialOrdersSnap.current = false;
        } else {
          let shouldRingOrder = false;
          for (const o of list) {
            const isNew = !seenOrderIdsRef.current.has(o.id);
            const prevStatus = seenOrderStatusRef.current[o.id];
            if (isNew) {
              seenOrderIdsRef.current.add(o.id);
              if (userProfile.role === 'admin' || userProfile.role === 'balcao') {
                shouldRingOrder = true;
              } else if (
                userProfile.role === 'motoboy' &&
                !isUnverifiedMotoboy &&
                o.fulfillmentType !== 'balcao' &&
                ['confirmado', 'preparo', 'pronto'].includes(o.status)
              ) {
                shouldRingOrder = true;
              }
            } else if (
              userProfile.role === 'motoboy' &&
              !isUnverifiedMotoboy &&
              o.fulfillmentType !== 'balcao' &&
              !o.motoboyId &&
              ((prevStatus !== 'confirmado' && o.status === 'confirmado') ||
                (prevStatus !== 'preparo' && o.status === 'preparo') ||
                (prevStatus !== 'pronto' && o.status === 'pronto'))
            ) {
              shouldRingOrder = true;
            }
            seenOrderStatusRef.current[o.id] = o.status;
          }
          if (shouldRingOrder) {
            playOrderAlertSound();
          }
        }
        setOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const messagesSource =
      userProfile.role === 'admin'
        ? query(
            collection(db, 'messages'),
            where('channel', 'in', ['admin_cliente', 'admin_motoboy'])
          )
        : query(
            collection(db, 'messages'),
            where('threadUserId', '==', sessionUid)
          );

    const isInitialMessagesSnap = { current: true };
    const unsubMessages = onSnapshot(
      messagesSource,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ChatMessage);
        const currentCutoff = getOperationalDayCutoffMs();
        if (isInitialMessagesSnap.current) {
          list.forEach((m) => seenMessageIdsRef.current.add(m.id));
          isInitialMessagesSnap.current = false;
        } else {
          let shouldRingMsg = false;
          for (const m of list) {
            if (!seenMessageIdsRef.current.has(m.id)) {
              seenMessageIdsRef.current.add(m.id);
              if (
                m.senderId !== sessionUid &&
                isWithinOperationalDay(m.createdAt, currentCutoff)
              ) {
                shouldRingMsg = true;
              }
            }
          }
          if (shouldRingMsg) {
            playMessageAlertSound();
          }
        }
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'messages')
    );

    const notifSource =
      userProfile.role === 'admin'
        ? query(
            collection(db, 'notifications'),
            where('targetRole', '==', 'admin')
          )
        : query(
            collection(db, 'notifications'),
            where('targetRole', 'in', [
              'all',
              isUnverifiedMotoboy ? 'cliente' : userProfile.role,
            ])
          );

    const isInitialSnap = { current: true };
    const unsubNotifs = onSnapshot(
      notifSource,
      (snap) => {
        const currentCutoff = getOperationalDayCutoffMs();
        const list = snap.docs
          .map((d) => d.data() as AppNotification)
          .filter((n) => {
            if (!isWithinOperationalDay(n.createdAt, currentCutoff)) {
              return false;
            }
            if (userProfile.role === 'admin') {
              // Admin receives ONLY chat notifications from Cliente and Motoboy
              return n.targetRole === 'admin' && n.type === 'message';
            }
            if (n.targetRole === 'all') {
              return n.targetUserId === sessionUid;
            }
            return !n.targetUserId || n.targetUserId === sessionUid;
          })
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
            const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
            return tb - ta;
          });

        if (isInitialSnap.current) {
          list.forEach((n) => seenNotifIdsRef.current.add(n.id));
          isInitialSnap.current = false;
        } else {
          let shouldRingNotif = false;
          for (const n of list) {
            if (!seenNotifIdsRef.current.has(n.id)) {
              seenNotifIdsRef.current.add(n.id);
              if (!(n.readBy || []).includes(sessionUid)) {
                pushToast(n.title, n.body);
                if (n.type !== 'message') {
                  shouldRingNotif = true;
                }
              }
            }
          }
          if (shouldRingNotif) {
            playNotificationChime();
          }
        }
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    let unsubUsers = () => {};
    let unsubCashClosings = () => {};
    let unsubCashAdjustments = () => {};
    let unsubPurchaseEntries = () => {};
    let unsubStockMovements = () => {};
    let unsubAdminSecurity = () => {};
    if (userProfile.role === 'admin') {
      unsubUsers = onSnapshot(
        query(
          collection(db, 'users'),
          where('role', 'in', ['cliente', 'motoboy', 'balcao', 'admin'])
        ),
        (snap) => {
          setAllUsers(snap.docs.map((d) => d.data() as UserProfile));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'users')
      );
      unsubCashClosings = onSnapshot(
        query(collection(db, 'cashClosings'), where('totalOrdersCount', '>=', 0)),
        (snap) => {
          setCashClosings(snap.docs.map((d) => d.data() as CashClosing));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'cashClosings')
      );
      unsubCashAdjustments = onSnapshot(
        query(collection(db, 'cashAdjustments'), where('amount', '>=', 0)),
        (snap) => {
          setCashAdjustments(snap.docs.map((d) => d.data() as CashAdjustment));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'cashAdjustments')
      );
      unsubPurchaseEntries = onSnapshot(
        query(collection(db, 'purchaseEntries'), where('quantityAdded', '>', 0)),
        (snap) => {
          setPurchaseEntries(snap.docs.map((d) => d.data() as PurchaseEntry));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'purchaseEntries')
      );
      unsubStockMovements = onSnapshot(
        query(
          collection(db, 'stockMovements'),
          where('movementType', 'in', [
            'entrada_compra',
            'baixa_pedido',
            'ajuste_manual',
            'perda_quebra',
          ])
        ),
        (snap) => {
          setStockMovements(snap.docs.map((d) => d.data() as StockMovement));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'stockMovements')
      );
      unsubAdminSecurity = onSnapshot(
        doc(db, 'adminConfig', 'security'),
        (snap) => {
          setAdminSecurityConfig(
            snap.exists() ? (snap.data() as AdminSecurityConfig) : null
          );
          setAdminSecurityLoaded(true);
        },
        (err) => {
          setAdminSecurityLoaded(true);
          handleFirestoreError(err, OperationType.GET, 'adminConfig/security');
        }
      );
    } else {
      setAllUsers([]);
      setCashClosings([]);
      setCashAdjustments([]);
      setPurchaseEntries([]);
      setStockMovements([]);
      setAdminSecurityConfig(null);
      setAdminSecurityLoaded(false);
      setAdminTabsUnlocked(false);
    }

    let unsubExpenses = () => {};
    if (
      userProfile.role === 'admin' ||
      (userProfile.role === 'motoboy' && !isUnverifiedMotoboy)
    ) {
      const expensesSource =
        userProfile.role === 'admin'
          ? query(collection(db, 'motoboyExpenses'), where('amount', '>', 0))
          : query(
              collection(db, 'motoboyExpenses'),
              where('motoboyId', '==', sessionUid)
            );
      unsubExpenses = onSnapshot(
        expensesSource,
        (snap) => {
          setMotoboyExpenses(snap.docs.map((d) => d.data() as MotoboyExpense));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'motoboyExpenses')
      );
    } else {
      setMotoboyExpenses([]);
    }

    return () => {
      unsubOrders();
      unsubMessages();
      unsubNotifs();
      unsubUsers();
      unsubCashClosings();
      unsubCashAdjustments();
      unsubPurchaseEntries();
      unsubStockMovements();
      unsubAdminSecurity();
      unsubExpenses();
    };
  }, [sessionUid, userProfile, adminSessionReady, staffSessionReady, pushToast]);

  const effectiveMenuItems = useMemo(() => {
    const base = menuItems.length > 0 ? menuItems : INITIAL_MENU_ITEMS;
    const orderIndex = new Map<string, number>();
    INITIAL_MENU_ITEMS.forEach((item, idx) => orderIndex.set(item.id, idx));
    return [...base].sort((a, b) => {
      const ia = orderIndex.get(a.id) ?? 9999;
      const ib = orderIndex.get(b.id) ?? 9999;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [menuItems]);

  const effectiveInventory = useMemo(() => {
    const base = inventory.length > 0 ? inventory : INITIAL_INVENTORY;
    const orderIndex = new Map<string, number>();
    INITIAL_INVENTORY.forEach((item, idx) => orderIndex.set(item.id, idx));
    return [...base].sort((a, b) => {
      const ia = orderIndex.get(a.id) ?? 9999;
      const ib = orderIndex.get(b.id) ?? 9999;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [inventory]);

  const inventoryMap = useMemo(() => {
    const map: Record<string, InventoryItem> = {};
    for (const item of effectiveInventory) {
      map[item.id] = item;
    }
    return map;
  }, [effectiveInventory]);

  const fullAccount: FullUserAccount | null = useMemo(() => {
    if (!userProfile) return null;
    return {
      ...userProfile,
      privateInfo: userPrivateInfo,
    };
  }, [userProfile, userPrivateInfo]);

  const activeMessages = useMemo(
    () =>
      messages.filter((m) =>
        isWithinOperationalDay(m.createdAt, operationalCutoffMs)
      ),
    [messages, operationalCutoffMs]
  );

  const activeNotifications = useMemo(
    () =>
      notifications.filter((n) =>
        isWithinOperationalDay(n.createdAt, operationalCutoffMs)
      ),
    [notifications, operationalCutoffMs]
  );

  const customerUnreadChatCount = useMemo(() => {
    if (!fullAccount) return 0;
    return countUnreadChatMessages(activeMessages, fullAccount.uid, chatReadMap, {
      channel: 'admin_cliente',
      threadUserId: fullAccount.uid,
    });
  }, [activeMessages, fullAccount, chatReadMap]);

  const motoboyUnreadChatCount = useMemo(() => {
    if (!fullAccount) return 0;
    return countUnreadChatMessages(activeMessages, fullAccount.uid, chatReadMap, {
      channel: 'admin_motoboy',
      threadUserId: fullAccount.uid,
    });
  }, [activeMessages, fullAccount, chatReadMap]);

  const handleSelectNotification = useCallback(
    (notif: AppNotification) => {
      if (!fullAccount) return;
      setMobileSubmenuOpen(false);
      const bodyLower = (notif.body || '').toLowerCase();

      if (fullAccount.role === 'admin') {
        if (notif.type === 'message') {
          handleAdminTabChange('chat');
          return;
        }
        if (notif.type === 'stock') {
          handleAdminTabChange('inventory');
          return;
        }
        if (notif.type === 'role') {
          handleAdminTabChange('users');
          return;
        }
        handleAdminTabChange('orders');
        return;
      }

      if (fullAccount.role === 'motoboy') {
        if (notif.type === 'message') {
          const isClientThreadMsg =
            notif.targetRole === 'cliente' ||
            activeMessages.some(
              (m) =>
                m.channel === 'admin_cliente' &&
                m.threadUserId === fullAccount.uid &&
                notif.body &&
                m.text.includes(notif.body.slice(0, 30))
            );
          if (isClientThreadMsg && notif.targetRole === 'cliente') {
            setMotoboyViewMode('cliente');
            setCustomerTab('chat');
          } else {
            setMotoboyViewMode('motoboy');
            setMotoboyTab('chat');
          }
          return;
        }
        if (notif.type === 'delivery') {
          if (
            notif.targetRole === 'cliente' &&
            notif.targetUserId === fullAccount.uid
          ) {
            setMotoboyViewMode('cliente');
            setCustomerTab('orders');
          } else {
            setMotoboyViewMode('motoboy');
            setMotoboyTab(
              bodyLower.includes('você coletou') ? 'deliveries' : 'general'
            );
          }
          return;
        }
        if (notif.type === 'role') {
          setMotoboyViewMode('motoboy');
          setMotoboyTab('general');
          return;
        }
        setMotoboyViewMode('cliente');
        setCustomerTab('orders');
        return;
      }

      if (fullAccount.role === 'balcao') {
        setBalcaoTab('orders');
        return;
      }

      if (notif.type === 'message') {
        setCustomerTab('chat');
      } else if (notif.type === 'role') {
        setCustomerTab('profile');
      } else {
        setCustomerTab('orders');
      }
    },
    [fullAccount, activeMessages, handleAdminTabChange]
  );

  const nearbyRoutesGroupsCount = useMemo(() => {
    const activeDeliveries = orders.filter(
      (o) =>
        o.fulfillmentType !== 'balcao' &&
        !['entregue', 'cancelado', 'pendente'].includes(o.status)
    );
    return buildNearbyRouteClusters({ orders: activeDeliveries }).nearbyGroups.length;
  }, [orders]);

  const handleLogout = async () => {
    requestedScreenRef.current = null;
    returnToCartAfterAuthRef.current = false;
    setCustomerCart([]);
    setCustomerOrderNotes('');
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(MANUAL_VERIFIED_STORAGE_KEY);
      sessionStorage.removeItem(GUEST_CART_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setManualVerifiedUid(null);
    setStaffGatePassword('');
    setShowStaffGatePassword(false);
    setStaffVerifyError(null);
    setMotoboyAuthModalOpen(false);
    setMotoboyViewMode('cliente');
    setSessionUid(null);
    setUserProfile(null);
    setUserPrivateInfo(null);
    setMobileSubmenuOpen(false);
    setAdminTabsUnlocked(false);
    setAuthModalMode(null);
    setAuthCheckoutNotice(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
  };

  const handleConfirmPromotedAdminAccess = async () => {
    if (!fullAccount) return;
    setAdminVerifyError(null);
    setVerifyingAdminAccess(true);
    try {
      const isDesignatedAdminPhone =
        normalizePhoneDigits(fullAccount.privateInfo?.phone || '') ===
        BOOTSTRAP_ADMIN_PHONE_DIGITS;
      const targetEmail = (fullAccount.privateInfo?.email || '').trim().toLowerCase();
      const provider = createGoogleProviderForEmail(
        targetEmail || (isDesignatedAdminPhone ? BOOTSTRAP_ADMIN_EMAIL : undefined)
      );
      const result = await signInWithPopup(auth, provider);
      const gUser = result.user;
      const verifiedEmail = (gUser.email || '').trim().toLowerCase();

      if (
        !gUser.emailVerified ||
        (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(verifiedEmail)
      ) {
        await signOut(auth);
        setAdminVerifyError('Conta não autorizada para acesso administrativo.');
        return;
      }

      if (verifiedEmail === BOOTSTRAP_ADMIN_EMAIL) {
        await ensureBootstrapAdminAccount({
          uid: gUser.uid,
          email: gUser.email || BOOTSTRAP_ADMIN_EMAIL,
          emailVerified: gUser.emailVerified,
          displayName: gUser.displayName,
        });
        activateSession(gUser.uid, 'admin');
        return;
      }

      if (targetEmail && verifiedEmail !== targetEmail) {
        await signOut(auth);
        setAdminVerifyError(
          'Selecione a conta Google vinculada para liberar o acesso administrativo.'
        );
        return;
      }

      await ensurePromotedAdminSession({
        authUid: gUser.uid,
        targetUid: fullAccount.uid,
        email: verifiedEmail,
      });
      setAdminVerifyUid(gUser.uid);
    } catch (err) {
      setAdminVerifyError(
        formatFirebaseAuthError(err, 'Erro ao confirmar acesso.')
      );
    } finally {
      setVerifyingAdminAccess(false);
    }
  };

  const handleConfirmStaffAccess = async () => {
    if (
      !fullAccount ||
      (fullAccount.role !== 'motoboy' && fullAccount.role !== 'balcao')
    ) {
      return;
    }
    setStaffVerifyError(null);
    setVerifyingStaffAccess(true);
    try {
      const targetEmail = (fullAccount.privateInfo?.email || '').trim().toLowerCase();
      const provider = createGoogleProviderForEmail(targetEmail || undefined);
      const result = await signInWithPopup(auth, provider);
      const gUser = result.user;
      const verifiedEmail = (gUser.email || '').trim().toLowerCase();

      if (
        !gUser.emailVerified ||
        (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(verifiedEmail)
      ) {
        await signOut(auth);
        setStaffVerifyError('Conta Google não verificada para acesso de equipe.');
        return;
      }

      if (targetEmail && verifiedEmail !== targetEmail) {
        await signOut(auth);
        setStaffVerifyError(
          `Selecione a conta Google vinculada para liberar seu acesso de ${
            fullAccount.role === 'motoboy' ? 'Motoboy' : 'Atendente Balcão'
          }.`
        );
        return;
      }

      await ensureVerifiedStaffSession({
        authUid: gUser.uid,
        targetUid: fullAccount.uid,
        email: verifiedEmail,
        role: fullAccount.role,
      });
      setStaffVerifyUid(gUser.uid);
      if (fullAccount.role === 'motoboy' && motoboyAuthModalOpen) {
        setMotoboyAuthModalOpen(false);
        setMotoboyViewMode('motoboy');
        setMotoboyTab('general');
      }
    } catch (err) {
      setStaffVerifyError(
        formatFirebaseAuthError(err, 'Erro ao confirmar acesso.')
      );
    } finally {
      setVerifyingStaffAccess(false);
    }
  };

  const openGuestAuthScreen = (
    mode: 'existing' | 'new',
    notice?: string,
    returnToCart = false
  ) => {
    returnToCartAfterAuthRef.current = returnToCart;
    setAuthCheckoutNotice(notice || null);
    setAuthModalMode(mode);
  };

  if (!sessionUid || !fullAccount) {
    if (authModalMode !== null) {
      return (
        <AuthScreen
          initialMode={authModalMode}
          checkoutNotice={authCheckoutNotice}
          financeSettings={financeSettings}
          onBackToMenu={() => {
            setAuthModalMode(null);
            setAuthCheckoutNotice(null);
            returnToCartAfterAuthRef.current = false;
          }}
          onEnterSession={(uid, desiredScreen, options) => {
            setAuthModalMode(null);
            setAuthCheckoutNotice(null);
            activateSession(uid, desiredScreen, options);
          }}
        />
      );
    }

    const guestSubmenuItems = [
      {
        id: 'menu',
        label: 'Cardápio',
        icon: <UtensilsCrossed className="w-3.5 h-3.5" />,
        isActive: true,
        onClick: () => setHomeResetKey((k) => k + 1),
      },
      {
        id: 'orders',
        label: 'Meus Pedidos',
        icon: <Clock className="w-3.5 h-3.5" />,
        isActive: false,
        onClick: () =>
          openGuestAuthScreen(
            'existing',
            'Entre com seu número de celular cadastrado para acompanhar seus pedidos em tempo real.'
          ),
      },
      {
        id: 'chat',
        label: 'Falar com Admin',
        icon: <MessageCircle className="w-3.5 h-3.5" />,
        isActive: false,
        onClick: () =>
          openGuestAuthScreen(
            'existing',
            'Entre ou cadastre-se para conversar diretamente com o atendimento da loja.'
          ),
      },
    ];

    return (
      <div className="min-h-screen flex flex-col bg-slate-50 rafinha-no-print">
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <OfflineIndicator />

        <header className="sticky top-0 z-30 bg-[#23388F] text-white border-b border-blue-950/30 shadow-sm">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                setMobileSubmenuOpen(false);
                setHomeResetKey((k) => k + 1);
              }}
              className="flex items-center gap-3 shrink-0 text-left hover:opacity-90 transition-opacity cursor-pointer"
            >
              <img
                src={`${import.meta.env.BASE_URL}assets/aistudio/image_ba63f9f6.png`}
                alt="Logo Raffinha Lanches"
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover bg-[#23388F] ring-2 ring-white/20"
              />
              <span className="text-lg sm:text-xl font-extrabold tracking-tight whitespace-nowrap">
                Raffinha Lanches
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-2">
              <span className="text-sm font-semibold text-blue-100 whitespace-nowrap">
                Cardápio Online &amp; Pedidos
              </span>
            </nav>

            <div className="flex items-center gap-2.5 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => openGuestAuthScreen('existing')}
                className="px-3.5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Entrar / Cadastrar</span>
              </button>
            </div>
          </div>

          <div className="bg-[#18276B] border-t border-white/10">
            {/* Desktop */}
            <div className="hidden md:flex max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex-wrap items-center justify-center gap-1.5">
              {guestSubmenuItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    item.isActive
                      ? 'bg-[#E11D23] text-white font-bold ring-2 ring-white shadow-md'
                      : 'bg-[#C8191F] hover:bg-[#E11D23] text-white font-semibold border border-white/25 shadow-xs'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            {/* Mobile: Botão ativo abre a lista vertical de botões vermelhos no próprio local */}
            <div className="md:hidden px-4 py-2">
              {!mobileSubmenuOpen ? (
                <button
                  type="button"
                  onClick={() => setMobileSubmenuOpen(true)}
                  aria-expanded={false}
                  aria-label="Abrir opções de menu"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold ring-2 ring-white shadow-md cursor-pointer max-w-full"
                >
                  <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Cardápio</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-90" />
                </button>
              ) : (
                <div className="space-y-2 max-h-[65vh] overflow-y-auto py-0.5">
                  {guestSubmenuItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setMobileSubmenuOpen(false);
                        if (!item.isActive) {
                          item.onClick();
                        }
                      }}
                      aria-expanded={item.isActive ? true : undefined}
                      className={`w-full px-3.5 py-2.5 rounded-xl text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        item.isActive
                          ? 'bg-[#E11D23] text-white font-bold ring-2 ring-white shadow-md'
                          : 'bg-[#C8191F] hover:bg-[#E11D23] text-white font-semibold border border-white/25 shadow-xs'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.isActive && (
                        <ChevronUp className="w-4 h-4 shrink-0 opacity-90" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        {mobileSubmenuOpen && (
          <div
            className="fixed inset-0 z-20 md:hidden bg-slate-950/35"
            onClick={() => setMobileSubmenuOpen(false)}
          />
        )}

        <main className="flex-1">
          <CustomerView
            account={GUEST_ACCOUNT}
            menuItems={effectiveMenuItems}
            inventoryMap={inventoryMap}
            orders={[]}
            reviews={reviews}
            messages={[]}
            financeSettings={financeSettings}
            activeTab="menu"
            onTabChange={(nextTab) => {
              if (nextTab !== 'menu') {
                openGuestAuthScreen(
                  'existing',
                  'Entre ou cadastre-se para acessar seus pedidos, dados e atendimento.'
                );
              }
            }}
            homeResetKey={homeResetKey}
            onNotifyToast={pushToast}
            isGuest
            onRequireAuth={(mode, notice) => openGuestAuthScreen(mode, notice, true)}
            externalCart={customerCart}
            onExternalCartChange={setCustomerCart}
            externalOrderNotes={customerOrderNotes}
            onExternalOrderNotesChange={setCustomerOrderNotes}
            openCartSignal={openCartSignal}
          />
        </main>

        <footer className="bg-white border-t border-slate-200 py-5 px-4 text-center text-xs text-slate-500">
          Raffinha Lanches · Xis Prensados, Hambúrgueres, Porções, Bebidas &amp; Sobremesas
        </footer>

        {toasts.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-[calc(100%-2rem)]">
            {toasts.map((t) => (
              <div
                key={t.id}
                className="bg-slate-900 text-white rounded-2xl p-4 shadow-xl border border-slate-700 flex items-start justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-bold text-amber-300">{t.title}</p>
                  <p className="text-xs text-slate-200 mt-0.5 leading-relaxed">
                    {t.body}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setToasts((prev) => prev.filter((item) => item.id !== t.id))
                  }
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (fullAccount.role === 'admin' && !adminSessionReady) {
    const hasAdminManualPass = Boolean(fullAccount.privateInfo?.accessPasswordHash);
    const handleUnlockAdminWithPassword = async (e: React.FormEvent) => {
      e.preventDefault();
      setAdminVerifyError(null);
      if (!staffGatePassword.trim()) {
        setAdminVerifyError('Digite sua senha de acesso manual.');
        return;
      }
      setVerifyingAdminAccess(true);
      try {
        const ok = await verifyUserAccessPassword(
          staffGatePassword,
          fullAccount.privateInfo
        );
        if (!ok) {
          setAdminVerifyError(
            'Senha manual incorreta. Verifique sua senha ou confirme com a conta Google abaixo.'
          );
          return;
        }
        try {
          sessionStorage.setItem(MANUAL_VERIFIED_STORAGE_KEY, fullAccount.uid);
        } catch {
          // Ignore storage error
        }
        setManualVerifiedUid(fullAccount.uid);
        setStaffGatePassword('');
      } finally {
        setVerifyingAdminAccess(false);
      }
    };

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-200 p-6 sm:p-8 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#23388F]/10 text-[#23388F] flex items-center justify-center mx-auto">
            <Shield className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">
              {authInitialized || hasAdminManualPass
                ? 'Confirmação de Acesso Administrativo'
                : 'Verificando Sessão...'}
            </h2>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              {hasAdminManualPass
                ? `Digite a senha manual do Administrador (${
                    fullAccount.privateInfo?.fullName || fullAccount.displayName
                  }) ou confirme via Google abaixo.`
                : authInitialized
                ? `A conta de ${
                    fullAccount.privateInfo?.fullName || fullAccount.displayName
                  } possui permissão de Administrador. Confirme seu acesso para abrir o painel.`
                : 'Aguarde um instante enquanto validamos seu acesso administrativo.'}
            </p>
          </div>

          {adminVerifyError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-medium text-left">
              {adminVerifyError}
            </div>
          )}

          {hasAdminManualPass && (
            <form onSubmit={handleUnlockAdminWithPassword} className="space-y-2.5 text-left">
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  value={staffGatePassword}
                  onChange={(e) => setStaffGatePassword(e.target.value)}
                  placeholder="Senha manual de administrador"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
              </div>
              <button
                type="submit"
                disabled={verifyingAdminAccess}
                className="w-full py-3 px-5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {verifyingAdminAccess ? 'Verificando...' : 'Entrar no Painel Admin'}
              </button>
            </form>
          )}

          {authInitialized && (
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={verifyingAdminAccess}
                onClick={handleConfirmPromotedAdminAccess}
                className={`w-full py-3 px-5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer ${
                  hasAdminManualPass
                    ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                    : 'bg-[#23388F] hover:bg-[#1a2c73] text-white shadow-sm'
                }`}
              >
                <Shield className="w-4 h-4" />
                {verifyingAdminAccess
                  ? 'Confirmando...'
                  : 'Confirmar Acesso Administrativo com Google'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2.5 px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm transition-colors cursor-pointer"
              >
                Sair da Conta
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (
    (fullAccount.role === 'balcao' ||
      (fullAccount.role === 'motoboy' && motoboyViewMode === 'motoboy')) &&
    !staffSessionReady
  ) {
    const roleTitle =
      fullAccount.role === 'motoboy' ? 'Motoboy' : 'Atendente Balcão';
    const hasManualPass = Boolean(fullAccount.privateInfo?.accessPasswordHash);
    const handleUnlockStaffWithPassword = async (e: React.FormEvent) => {
      e.preventDefault();
      setStaffVerifyError(null);
      if (!staffGatePassword.trim()) {
        setStaffVerifyError('Digite sua senha de acesso manual.');
        return;
      }
      setVerifyingStaffAccess(true);
      try {
        const ok = await verifyUserAccessPassword(
          staffGatePassword,
          fullAccount.privateInfo
        );
        if (!ok) {
          setStaffVerifyError(
            'Senha manual incorreta. Caso tenha esquecido, peça ao Administrador em Contas e Cargos > Editar.'
          );
          return;
        }
        try {
          sessionStorage.setItem(MANUAL_VERIFIED_STORAGE_KEY, fullAccount.uid);
        } catch {
          // Ignore storage error
        }
        setManualVerifiedUid(fullAccount.uid);
        setStaffGatePassword('');
        setShowStaffGatePassword(false);
      } finally {
        setVerifyingStaffAccess(false);
      }
    };

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-200 p-6 sm:p-8 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#23388F]/10 text-[#23388F] flex items-center justify-center mx-auto">
            {fullAccount.role === 'motoboy' ? (
              <Truck className="w-7 h-7" />
            ) : (
              <Store className="w-7 h-7" />
            )}
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">
              {`Verificação de Equipe (${roleTitle})`}
            </h2>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              {hasManualPass
                ? `Digite a senha manual de ${roleTitle} (${
                    fullAccount.privateInfo?.fullName || fullAccount.displayName
                  })${fullAccount.privateInfo?.email ? ' ou confirme via Google abaixo' : ''}.`
                : `A conta de ${roleTitle} (${
                    fullAccount.privateInfo?.fullName || fullAccount.displayName
                  }) precisa confirmar acesso ou ter uma senha manual definida em Contas e Cargos > Editar.`}
            </p>
          </div>

          {staffVerifyError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-medium text-left">
              {staffVerifyError}
            </div>
          )}

          {hasManualPass && (
            <form onSubmit={handleUnlockStaffWithPassword} className="space-y-2.5 text-left">
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showStaffGatePassword ? 'text' : 'password'}
                  autoFocus
                  value={staffGatePassword}
                  onChange={(e) => setStaffGatePassword(e.target.value)}
                  placeholder="Senha manual de acesso"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
                <button
                  type="button"
                  onClick={() => setShowStaffGatePassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showStaffGatePassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showStaffGatePassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              <button
                type="submit"
                disabled={verifyingStaffAccess}
                className="w-full py-3 px-5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {verifyingStaffAccess ? 'Verificando...' : `Entrar com Senha (${roleTitle})`}
              </button>
            </form>
          )}

          <div className="space-y-2.5 pt-1">
            {authInitialized && fullAccount.privateInfo?.email && (
              <button
                type="button"
                disabled={verifyingStaffAccess}
                onClick={handleConfirmStaffAccess}
                className={`w-full py-3 px-5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer ${
                  hasManualPass
                    ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                    : 'bg-[#23388F] hover:bg-[#1a2c73] text-white shadow-sm'
                }`}
              >
                <Shield className="w-4 h-4" />
                {verifyingStaffAccess
                  ? 'Confirmando...'
                  : `Confirmar com Google (${roleTitle})`}
              </button>
            )}
            {fullAccount.role === 'motoboy' && (
              <button
                type="button"
                onClick={() => {
                  setMotoboyViewMode('cliente');
                  setStaffVerifyError(null);
                  setStaffGatePassword('');
                  setShowStaffGatePassword(false);
                }}
                className="w-full py-2.5 px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm transition-colors cursor-pointer"
              >
                Voltar para Cliente
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full py-2.5 px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              Sair da Conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  const effectiveScreen: UserRole =
    fullAccount.role === 'motoboy' ? motoboyViewMode : fullAccount.role;

  const handleGoHome = () => {
    setCustomerTab('menu');
    setMotoboyTab('general');
    setBalcaoTab('new_order');
    handleAdminTabChange('orders');
    setMobileSubmenuOpen(false);
    setHomeResetKey((k) => k + 1);
  };

  // Submenu badge counts
  const customerActiveOrderCount = orders.filter(
    (o) =>
      o.customerId === fullAccount.uid &&
      o.status !== 'entregue' &&
      o.status !== 'cancelado'
  ).length;

  const motoboyGeneralCount = orders.filter(
    (o) =>
      o.fulfillmentType !== 'balcao' &&
      !o.motoboyId &&
      ['confirmado', 'preparo', 'pronto'].includes(o.status)
  ).length;

  const motoboyDeliveriesCount = orders.filter(
    (o) =>
      o.fulfillmentType !== 'balcao' &&
      o.motoboyId === fullAccount.uid &&
      ['confirmado', 'preparo', 'pronto', 'saiu_para_entrega'].includes(o.status)
  ).length;

  const motoboyFinishedCount = orders.filter(
    (o) =>
      o.status === 'entregue' &&
      o.fulfillmentType !== 'balcao' &&
      (fullAccount.role === 'admin' || o.motoboyId === fullAccount.uid)
  ).length;

  const motoboyOpenExpensesCount = motoboyExpenses.filter(
    (e) =>
      !e.cashClosingId &&
      (fullAccount.role === 'admin' || e.motoboyId === fullAccount.uid)
  ).length;

  const balcaoAllActiveCount = orders.filter(
    (o) => o.status !== 'entregue' && o.status !== 'cancelado'
  ).length;

  const balcaoOpenCount = orders.filter(
    (o) =>
      o.fulfillmentType === 'balcao' &&
      o.status !== 'cancelado' &&
      (o.paymentPending || o.status !== 'entregue')
  ).length;

  const balcaoFinishedCount = orders.filter(
    (o) =>
      o.fulfillmentType === 'balcao' &&
      o.status === 'entregue' &&
      !o.paymentPending
  ).length;

  const adminPendingOrdersCount = orders.filter((o) => o.status === 'pendente').length;
  const adminOpenFinishedCount = orders.filter(
    (o) => o.status === 'entregue' && !o.cashClosingId
  ).length;
  const adminLowStockCount = effectiveInventory.filter(
    (i) => i.quantity <= i.minQuantity
  ).length;

  const submenuItems: {
    id: string;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    requiresPassword?: boolean;
    isActive: boolean;
    onClick: () => void;
  }[] =
    effectiveScreen === 'cliente'
      ? [
          {
            id: 'menu',
            label: 'Cardápio',
            icon: <UtensilsCrossed className="w-3.5 h-3.5" />,
            isActive: customerTab === 'menu',
            onClick: () => setCustomerTab('menu'),
          },
          {
            id: 'orders',
            label: 'Meus Pedidos',
            icon: <Clock className="w-3.5 h-3.5" />,
            badge: customerActiveOrderCount,
            isActive: customerTab === 'orders',
            onClick: () => setCustomerTab('orders'),
          },
          {
            id: 'chat',
            label: 'Falar com Admin',
            icon: <MessageCircle className="w-3.5 h-3.5" />,
            badge: customerUnreadChatCount,
            isActive: customerTab === 'chat',
            onClick: () => setCustomerTab('chat'),
          },
          {
            id: 'profile',
            label: 'Meus Dados',
            icon: <UserCog className="w-3.5 h-3.5" />,
            isActive: customerTab === 'profile',
            onClick: () => setCustomerTab('profile'),
          },
        ]
      : effectiveScreen === 'motoboy'
      ? [
          {
            id: 'general',
            label: 'Pedidos Gerais',
            icon: <ClipboardList className="w-3.5 h-3.5" />,
            badge: motoboyGeneralCount,
            isActive: motoboyTab === 'general',
            onClick: () => setMotoboyTab('general'),
          },
          {
            id: 'nearby_routes',
            label: 'Rotas Próximas',
            icon: <Route className="w-3.5 h-3.5" />,
            badge: nearbyRoutesGroupsCount,
            isActive: motoboyTab === 'nearby_routes',
            onClick: () => setMotoboyTab('nearby_routes'),
          },
          {
            id: 'deliveries',
            label: 'Minhas Entregas',
            icon: <Truck className="w-3.5 h-3.5" />,
            badge: motoboyDeliveriesCount,
            isActive: motoboyTab === 'deliveries',
            onClick: () => setMotoboyTab('deliveries'),
          },
          {
            id: 'finished',
            label: 'Pedidos Finalizados',
            icon: <ClipboardCheck className="w-3.5 h-3.5" />,
            badge: motoboyFinishedCount,
            isActive: motoboyTab === 'finished',
            onClick: () => setMotoboyTab('finished'),
          },
          {
            id: 'expenses',
            label: 'Notas / Gastos',
            icon: <Receipt className="w-3.5 h-3.5" />,
            badge: motoboyOpenExpensesCount,
            isActive: motoboyTab === 'expenses',
            onClick: () => setMotoboyTab('expenses'),
          },
          {
            id: 'chat',
            label: 'Falar com Admin',
            icon: <MessageCircle className="w-3.5 h-3.5" />,
            badge: motoboyUnreadChatCount,
            isActive: motoboyTab === 'chat',
            onClick: () => setMotoboyTab('chat'),
          },
        ]
      : effectiveScreen === 'balcao'
      ? [
          {
            id: 'orders',
            label: 'Pedidos',
            icon: <ClipboardList className="w-3.5 h-3.5" />,
            badge: balcaoAllActiveCount,
            isActive: balcaoTab === 'orders',
            onClick: () => setBalcaoTab('orders'),
          },
          {
            id: 'new_order',
            label: 'Lançar Pedido Mesa',
            icon: <Plus className="w-3.5 h-3.5" />,
            isActive: balcaoTab === 'new_order',
            onClick: () => setBalcaoTab('new_order'),
          },
          {
            id: 'open_tables',
            label: 'Mesas Abertas / Receber',
            icon: <Store className="w-3.5 h-3.5" />,
            badge: balcaoOpenCount,
            isActive: balcaoTab === 'open_tables',
            onClick: () => setBalcaoTab('open_tables'),
          },
          {
            id: 'finished',
            label: 'Finalizados',
            icon: <ClipboardCheck className="w-3.5 h-3.5" />,
            badge: balcaoFinishedCount,
            isActive: balcaoTab === 'finished',
            onClick: () => setBalcaoTab('finished'),
          },
        ]
      : [
          {
            id: 'orders',
            label: 'Pedidos',
            icon: <ClipboardList className="w-3.5 h-3.5" />,
            badge: adminPendingOrdersCount,
            isActive: adminTab === 'orders',
            onClick: () => handleAdminTabChange('orders'),
          },
          {
            id: 'nearby_routes',
            label: 'Rotas Próximas',
            icon: <Route className="w-3.5 h-3.5" />,
            badge: nearbyRoutesGroupsCount,
            isActive: adminTab === 'nearby_routes',
            onClick: () => handleAdminTabChange('nearby_routes'),
          },
          {
            id: 'chat',
            label: 'Chat',
            icon: <MessageSquare className="w-3.5 h-3.5" />,
            badge: waSession.totalUnread,
            isActive:
              adminTab === 'chat' ||
              adminTab === 'chat_cliente' ||
              adminTab === 'chat_motoboy',
            onClick: () => handleAdminTabChange('chat'),
          },
          {
            id: 'cash_closing',
            label: 'Fechar Caixa',
            icon: <Wallet className="w-3.5 h-3.5" />,
            badge: adminOpenFinishedCount,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('cash_closing'),
            isActive: adminTab === 'cash_closing',
            onClick: () => handleAdminTabChange('cash_closing'),
          },
          {
            id: 'reports',
            label: 'Margem & Lucro',
            icon: <BarChart3 className="w-3.5 h-3.5" />,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('reports'),
            isActive: adminTab === 'reports',
            onClick: () => handleAdminTabChange('reports'),
          },
          {
            id: 'menu',
            label: 'Cardápio & Preços',
            icon: <UtensilsCrossed className="w-3.5 h-3.5" />,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('menu'),
            isActive: adminTab === 'menu',
            onClick: () => handleAdminTabChange('menu'),
          },
          {
            id: 'inventory',
            label: 'Estoque',
            icon: <Package className="w-3.5 h-3.5" />,
            badge: adminLowStockCount,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('inventory'),
            isActive: adminTab === 'inventory',
            onClick: () => handleAdminTabChange('inventory'),
          },
          {
            id: 'gerencia',
            label: 'Gerência',
            icon: <Settings className="w-3.5 h-3.5" />,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('gerencia'),
            isActive: adminTab === 'gerencia',
            onClick: () => handleAdminTabChange('gerencia'),
          },
          {
            id: 'users',
            label: 'Contas e Cargos',
            icon: <Users className="w-3.5 h-3.5" />,
            requiresPassword: PROTECTED_ADMIN_TABS.includes('users'),
            isActive: adminTab === 'users',
            onClick: () => handleAdminTabChange('users'),
          },
        ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 rafinha-no-print">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <OfflineIndicator />
      {/* Top Bar Contract: Brand — Screen Links — Primary Actions */}
      <header className="sticky top-0 z-30 bg-[#23388F] text-white border-b border-blue-950/30 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Brand Logo & Title (Returns to Main Screen) */}
          <button
            type="button"
            onClick={handleGoHome}
            className="flex items-center gap-3 shrink-0 text-left hover:opacity-90 transition-opacity cursor-pointer"
            title="Voltar para a Tela Principal"
          >
            <img
              src={`${import.meta.env.BASE_URL}assets/aistudio/image_ba63f9f6.png`}
              alt="Logo Raffinha Lanches"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover bg-[#23388F] ring-2 ring-white/20"
            />
            <span className="text-lg sm:text-xl font-extrabold tracking-tight whitespace-nowrap">
              Raffinha Lanches
            </span>
          </button>

          {/* Zone 2: Role Screen Title */}
          <nav className="hidden md:flex items-center gap-2">
            <span className="text-sm font-semibold text-blue-100 whitespace-nowrap">
              {fullAccount.role === 'admin'
                ? 'Painel Administrativo'
                : fullAccount.role === 'motoboy'
                ? motoboyViewMode === 'cliente'
                  ? 'Modo Cliente (Motoboy)'
                  : 'Painel do Motoboy'
                : fullAccount.role === 'balcao'
                ? 'Atendimento Balcão & Mesas'
                : 'Cardápio & Pedidos'}
            </span>
          </nav>

          {/* Zone 3: Motoboy-Customer Switcher, PWA Install, Sound Toggle, Notifications & Account Logout */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {fullAccount.role === 'motoboy' && (
              <button
                type="button"
                onClick={() => {
                  setMobileSubmenuOpen(false);
                  if (motoboyViewMode === 'motoboy') {
                    setMotoboyViewMode('cliente');
                    setCustomerTab('menu');
                    return;
                  }
                  if (!staffSessionReady) {
                    setStaffVerifyError(null);
                    setStaffGatePassword('');
                    setShowStaffGatePassword(false);
                    setMotoboyAuthModalOpen(true);
                    return;
                  }
                  setMotoboyViewMode('motoboy');
                  setMotoboyTab('general');
                }}
                title={
                  motoboyViewMode === 'motoboy'
                    ? 'Trocar de sistema: abrir como Cliente normal'
                    : 'Voltar para Aba Motoboy'
                }
                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-xs border ${
                  motoboyViewMode === 'cliente'
                    ? 'bg-[#E11D23] border-white/40 text-white hover:bg-[#c5161c]'
                    : 'bg-blue-950/60 border-white/25 text-white hover:bg-blue-950'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                {motoboyViewMode === 'motoboy' ? (
                  <>
                    <UtensilsCrossed className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                    <span className="hidden sm:inline">Abrir como Cliente</span>
                    <span className="sm:hidden">Cliente</span>
                  </>
                ) : (
                  <>
                    <Truck className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                    <span className="hidden sm:inline">Aba Motoboy</span>
                    <span className="sm:hidden">Motoboy</span>
                  </>
                )}
              </button>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                setSoundAlertsEnabled(next);
                if (next) playNotificationChime();
              }}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                soundEnabled
                  ? 'bg-blue-950/50 hover:bg-blue-950 text-white'
                  : 'bg-blue-950/30 text-blue-200/70 hover:text-white'
              }`}
              title={
                soundEnabled
                  ? 'Alertas sonoros ativados (clique para silenciar)'
                  : 'Alertas sonoros silenciados (clique para ativar)'
              }
              aria-label={
                soundEnabled ? 'Silenciar alertas sonoros' : 'Ativar alertas sonoros'
              }
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>
            <div className="text-slate-900">
              <NotificationCenter
                notifications={activeNotifications}
                currentUserId={fullAccount.uid}
                onSelectNotification={handleSelectNotification}
              />
            </div>
            <div className="hidden sm:block text-right">
              <p className="text-xs font-bold text-white leading-tight truncate max-w-[140px]">
                {fullAccount.privateInfo?.fullName || fullAccount.displayName}
              </p>
              <p className="text-[11px] text-blue-200 capitalize">
                {fullAccount.role === 'admin'
                  ? 'Administrador'
                  : fullAccount.role === 'motoboy'
                  ? 'Motoboy'
                  : fullAccount.role === 'balcao'
                  ? 'Atendente Balcão'
                  : 'Cliente'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-2 rounded-xl bg-blue-950/50 hover:bg-blue-950 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              title="Sair da conta"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {/* Zone 4: Unified Red-Button Submenu Bar — Desktop Horizontal & Mobile Collapsible Drawer */}
        <div className="bg-[#18276B] border-t border-white/10">
          {/* Desktop */}
          <div className="hidden md:flex max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex-wrap items-center justify-center gap-1.5">
            {submenuItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`px-3 py-1.5 rounded-lg text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  item.isActive
                    ? 'bg-[#E11D23] text-white font-bold ring-2 ring-white shadow-md'
                    : 'bg-[#C8191F] hover:bg-[#E11D23] text-white font-semibold border border-white/25 shadow-xs'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.requiresPassword && !adminTabsUnlocked && (
                  <Lock className="w-3 h-3 opacity-90 shrink-0" />
                )}
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-bold leading-none ${
                      item.isActive
                        ? 'bg-white text-[#E11D23]'
                        : 'bg-white/20 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Mobile: Botão ativo abre a lista vertical de botões vermelhos no próprio local */}
          {(() => {
            const activeSubItem =
              submenuItems.find((item) => item.isActive) || submenuItems[0];
            const otherBadgesTotal = submenuItems
              .filter((item) => !item.isActive)
              .reduce((sum, item) => sum + (item.badge || 0), 0);

            return (
              <div className="md:hidden px-4 py-2">
                {!mobileSubmenuOpen ? (
                  activeSubItem && (
                    <button
                      type="button"
                      onClick={() => setMobileSubmenuOpen(true)}
                      aria-expanded={false}
                      aria-label="Abrir opções de menu"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold ring-2 ring-white shadow-md cursor-pointer max-w-full"
                    >
                      {activeSubItem.icon}
                      <span className="truncate">{activeSubItem.label}</span>
                      {activeSubItem.requiresPassword && !adminTabsUnlocked && (
                        <Lock className="w-3 h-3 opacity-90 shrink-0" />
                      )}
                      {activeSubItem.badge !== undefined && activeSubItem.badge > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-white text-[#E11D23] text-[10px] font-mono-num font-bold leading-none shrink-0">
                          {activeSubItem.badge}
                        </span>
                      )}
                      {otherBadgesTotal > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-white/20 text-white text-[10px] font-mono-num font-bold leading-none shrink-0">
                          +{otherBadgesTotal}
                        </span>
                      )}
                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-90" />
                    </button>
                  )
                ) : (
                  <div className="space-y-2 max-h-[65vh] overflow-y-auto py-0.5">
                    {submenuItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setMobileSubmenuOpen(false);
                          if (!item.isActive) {
                            item.onClick();
                          }
                        }}
                        aria-expanded={item.isActive ? true : undefined}
                        className={`w-full px-3.5 py-2.5 rounded-xl text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          item.isActive
                            ? 'bg-[#E11D23] text-white font-bold ring-2 ring-white shadow-md'
                            : 'bg-[#C8191F] hover:bg-[#E11D23] text-white font-semibold border border-white/25 shadow-xs'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                          {item.requiresPassword && !adminTabsUnlocked && (
                            <Lock className="w-3 h-3 opacity-90 shrink-0" />
                          )}
                        </span>
                        <span className="inline-flex items-center gap-2 shrink-0">
                          {item.badge !== undefined && item.badge > 0 && (
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold leading-none ${
                                item.isActive
                                  ? 'bg-white text-[#E11D23]'
                                  : 'bg-white/20 text-white'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                          {item.isActive && (
                            <ChevronUp className="w-4 h-4 shrink-0 opacity-90" />
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </header>

      {mobileSubmenuOpen && (
        <div
          className="fixed inset-0 z-20 md:hidden bg-slate-950/35"
          onClick={() => setMobileSubmenuOpen(false)}
        />
      )}

      {/* Main Content */}
      <main className="flex-1">
        {effectiveScreen === 'cliente' && (
          <CustomerView
            account={fullAccount}
            menuItems={effectiveMenuItems}
            inventoryMap={inventoryMap}
            orders={orders}
            reviews={reviews}
            messages={activeMessages}
            financeSettings={financeSettings}
            activeTab={customerTab}
            onTabChange={setCustomerTab}
            homeResetKey={homeResetKey}
            onNotifyToast={pushToast}
            externalCart={customerCart}
            onExternalCartChange={setCustomerCart}
            externalOrderNotes={customerOrderNotes}
            onExternalOrderNotesChange={setCustomerOrderNotes}
            openCartSignal={openCartSignal}
            onMarkChatThreadRead={markChatThreadRead}
          />
        )}

        {effectiveScreen === 'motoboy' && (
          <MotoboyView
            account={fullAccount}
            orders={orders}
            messages={activeMessages}
            motoboyExpenses={motoboyExpenses}
            financeSettings={financeSettings}
            activeTab={motoboyTab}
            onTabChange={setMotoboyTab}
            onNotifyToast={pushToast}
            onMarkChatThreadRead={markChatThreadRead}
          />
        )}

        {effectiveScreen === 'balcao' && (
          <BalcaoView
            account={fullAccount}
            menuItems={effectiveMenuItems}
            inventoryMap={inventoryMap}
            orders={orders}
            financeSettings={financeSettings}
            activeTab={balcaoTab}
            onTabChange={setBalcaoTab}
            onNotifyToast={pushToast}
          />
        )}

        {effectiveScreen === 'admin' && fullAccount.role === 'admin' && (
          <AdminView
            account={fullAccount}
            users={allUsers}
            menuItems={effectiveMenuItems}
            inventory={effectiveInventory}
            inventoryMap={inventoryMap}
            orders={orders}
            reviews={reviews}
            motoboyExpenses={motoboyExpenses}
            cashClosings={cashClosings}
            cashAdjustments={cashAdjustments}
            purchaseEntries={purchaseEntries}
            stockMovements={stockMovements}
            financeSettings={financeSettings}
            activeTab={adminTab}
            onTabChange={handleAdminTabChange}
            onNotifyToast={pushToast}
            adminSecurityConfig={adminSecurityConfig}
            adminSecurityLoaded={adminSecurityLoaded}
            adminTabsUnlocked={adminTabsUnlocked}
            onUnlockAdminTabs={() => setAdminTabsUnlocked(true)}
            onLockAdminTabs={() => setAdminTabsUnlocked(false)}
            operationalCutoffMs={operationalCutoffMs}
            waSession={waSession}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 px-4 text-center text-xs text-slate-500">
        Raffinha Lanches · Xis Prensados, Hambúrgueres, Porções, Bebidas &amp; Sobremesas
      </footer>

      {/* Real-Time Cross-Screen Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-[calc(100%-2rem)]">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="bg-slate-900 text-white rounded-2xl p-4 shadow-xl border border-slate-700 flex items-start justify-between gap-3"
            >
              <div>
                <p className="text-xs font-bold text-amber-300">{t.title}</p>
                <p className="text-xs text-slate-200 mt-0.5 leading-relaxed">
                  {t.body}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((item) => item.id !== t.id))
                }
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Motoboy Password Modal when switching from Cliente -> Aba Motoboy */}
      {motoboyAuthModalOpen &&
        fullAccount.role === 'motoboy' &&
        !staffSessionReady && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 p-6 sm:p-7 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#E11D23]/10 text-[#E11D23] flex items-center justify-center shrink-0">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#23388F]/10 text-[#23388F] text-[11px] font-bold">
                      <KeyRound className="w-3 h-3" />
                      Acesso Aba Motoboy
                    </span>
                    <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">
                      Digite sua Senha de Acesso
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMotoboyAuthModalOpen(false);
                    setStaffVerifyError(null);
                    setStaffGatePassword('');
                    setShowStaffGatePassword(false);
                  }}
                  className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                  aria-label="Fechar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">
                Colaborador identificado:{' '}
                <strong className="text-slate-800">
                  {fullAccount.privateInfo?.fullName || fullAccount.displayName}
                </strong>
              </p>

              {staffVerifyError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-medium">
                  {staffVerifyError}
                </div>
              )}

              {fullAccount.privateInfo?.accessPasswordHash ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setStaffVerifyError(null);
                    if (!staffGatePassword.trim()) {
                      setStaffVerifyError('Digite sua senha de acesso manual para continuar.');
                      return;
                    }
                    setVerifyingStaffAccess(true);
                    try {
                      const ok = await verifyUserAccessPassword(
                        staffGatePassword,
                        fullAccount.privateInfo
                      );
                      if (!ok) {
                        setStaffVerifyError(
                          'Senha manual incorreta. Caso tenha esquecido, peça ao Administrador para redefinir em Contas e Cargos > Editar.'
                        );
                        return;
                      }
                      try {
                        sessionStorage.setItem(
                          MANUAL_VERIFIED_STORAGE_KEY,
                          fullAccount.uid
                        );
                      } catch {
                        // Ignore storage error
                      }
                      setManualVerifiedUid(fullAccount.uid);
                      setStaffGatePassword('');
                      setShowStaffGatePassword(false);
                      setMotoboyAuthModalOpen(false);
                      setMotoboyViewMode('motoboy');
                      setMotoboyTab('general');
                    } finally {
                      setVerifyingStaffAccess(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label
                      htmlFor="motoboy-switch-password"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Senha de Acesso Manual *
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="motoboy-switch-password"
                        type={showStaffGatePassword ? 'text' : 'password'}
                        required
                        autoFocus
                        value={staffGatePassword}
                        onChange={(e) => setStaffGatePassword(e.target.value)}
                        placeholder="Digite a senha definida pelo administrador"
                        className="w-full pl-10 pr-10 py-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffGatePassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={showStaffGatePassword ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        {showStaffGatePassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      Esqueceu a senha? Solicite ao Administrador em Contas e Cargos &gt; Editar.
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={verifyingStaffAccess}
                    className="w-full py-3 px-5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    {verifyingStaffAccess ? 'Verificando...' : 'Entrar na Aba Motoboy'}
                  </button>
                </form>
              ) : (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-1.5">
                  <p className="font-bold">Senha manual ainda não definida</p>
                  <p>
                    O administrador ainda não definiu uma senha manual para esta conta em{' '}
                    <strong>Contas e Cargos &gt; Editar</strong>.
                    {fullAccount.privateInfo?.email
                      ? ' Você pode confirmar pelo Google abaixo ou pedir a senha ao administrador.'
                      : ' Peça ao administrador para cadastrar uma senha manual.'}
                  </p>
                </div>
              )}

              <div className="pt-2 space-y-2 border-t border-slate-200">
                {authInitialized && fullAccount.privateInfo?.email && (
                  <button
                    type="button"
                    disabled={verifyingStaffAccess}
                    onClick={handleConfirmStaffAccess}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Shield className="w-4 h-4 text-[#23388F]" />
                    {verifyingStaffAccess
                      ? 'Confirmando...'
                      : 'Confirmar Acesso com Google'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={verifyingStaffAccess}
                  onClick={() => {
                    setMotoboyAuthModalOpen(false);
                    setStaffVerifyError(null);
                    setStaffGatePassword('');
                    setShowStaffGatePassword(false);
                  }}
                  className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Continuar como Cliente
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RafinhaApp />
    </ErrorBoundary>
  );
}
