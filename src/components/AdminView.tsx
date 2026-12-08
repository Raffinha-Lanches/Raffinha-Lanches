import React, { useEffect, useMemo, useRef, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  Beer,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  DollarSign,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Flame,
  History,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Link2,
  LocateFixed,
  Lock,
  MapPin,
  MessageCircle,
  Minus,
  PackagePlus,
  Phone,
  Plus,
  Power,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Star,
  Store,
  Trash2,
  TrendingUp,
  Truck,
  Unlock,
  Upload,
  UserPlus,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { auth, createGoogleProviderForEmail } from '../firebase';
import {
  AdminSecurityConfig,
  AdminTab,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PHONE_DIGITS,
  CashAdjustment,
  CashAdjustmentType,
  CashClosing,
  CashClosingIngredientUsage,
  CashClosingMotoboySummary,
  DeliveryFeeMode,
  FinanceSettings,
  FixedExpenseItem,
  FullUserAccount,
  InventoryCategory,
  InventoryItem,
  MeasureUnit,
  MenuCategory,
  MenuExtra,
  MenuItem,
  MotoboyExpense,
  NeighborhoodFeeRule,
  Order,
  OrderReview,
  OrderStatus,
  PROTECTED_ADMIN_TABS,
  PurchaseEntry,
  RecipeIngredient,
  StockMovement,
  StockMovementType,
  StoreDaySchedule,
  UserPrivateInfo,
  UserProfile,
  UserRole,
  WhatsappQuickReply,
} from '../types';
import {
  DEFAULT_WHATSAPP_QUICK_REPLIES,
  calculateMenuItemCost,
  createSafeId,
  formatCPF,
  formatCurrency,
  formatPhone,
  MENU_CATEGORY_LABELS,
  MENU_CATEGORY_OPTIONS,
} from '../data/seedData';
import {
  ALL_CRICIUMA_NEIGHBORHOODS,
  CRICIUMA_NEIGHBORHOOD_GROUPS,
  buildDefaultNeighborhoodFeeRules,
  getNeighborhoodRegionGroup,
  mergeNeighborhoodFeeRules,
  normalizeNeighborhoodKey,
} from '../data/criciumaNeighborhoods';
import {
  adjustInventoryWithAudit,
  adminCreateUserAccount,
  closeDailyCashRegister,
  confirmOrderAndDeductStock,
  createCashAdjustmentWithOptionalStock,
  deleteCashAdjustmentWithOptionalStock,
  deleteInventoryItem,
  deleteMenuItem,
  deleteUserAccount,
  ensureBalcaoAtendimentoAccount,
  fetchUserPrivateInfoForAdmin,
  migrateLegacyGramsInventoryToKg,
  normalizePhoneDigits,
  purgeUnregisteredCashData,
  recordInventoryPurchaseEntry,
  saveAdminTabPassword,
  saveFinanceSettings,
  saveInventoryItem,
  saveInventoryItemWithAudit,
  saveMenuItem,
  saveStockThresholdsBatch,
  syncOfficialMenuCatalog,
  updateOrderStatus,
  updateUserAccountDetails,
  updateUserAccountRole,
  verifyAdminTabPassword,
} from '../services/firestoreService';
import {
  clampStockQuantity,
  formatStockQuantity,
  getEffectiveStockThresholds,
  getInventoryUnitUsageLabel,
  getMenuItemMissingIngredients,
  getRecipeIngredientCost,
  getStockAlertInfo,
  MAX_STOCK_QUANTITY,
  StockAlertSeverity,
} from '../utils/inventoryUnits';
import { isAutoPrintEnabled, setAutoPrintEnabled } from '../utils/autoPrint';
import {
  getPaperSizeLabel,
  getPrinterConfig,
  PRINTER_CONFIG_EVENT,
  PrinterConfig,
} from '../utils/printerConfig';
import {
  getOperationalDayCutoffMs,
  isWithinOperationalDay,
} from '../utils/operationalDay';
import {
  DailyMarginRow,
  exportCashClosingToExcel,
  exportInventoryToExcel,
  exportMarginReportToExcel,
} from '../utils/excelExport';
import {
  evaluateStoreOpenStatus,
  isOvernightShift,
  normalizeOpeningHours,
  WEEKDAY_NAMES_FULL,
  WEEKDAY_NAMES_SHORT,
} from '../utils/storeHours';
import { WhatsAppChatHub } from './WhatsAppChatHub';
import { WhatsAppQrSection } from './WhatsAppQrSection';
import { WhatsAppSessionController } from '../hooks/useWhatsAppSession';
import { NearbyRoutesPanel } from './NearbyRoutesPanel';
import { PrinterSettingsForm, PrinterSettingsModal } from './PrinterSettingsModal';
import { PrintPayload, ReceiptPrintModal } from './ReceiptPrintModal';

interface AdminViewProps {
  account: FullUserAccount;
  users: UserProfile[];
  menuItems: MenuItem[];
  inventory: InventoryItem[];
  inventoryMap: Record<string, InventoryItem>;
  orders: Order[];
  reviews?: OrderReview[];
  motoboyExpenses: MotoboyExpense[];
  cashClosings: CashClosing[];
  cashAdjustments?: CashAdjustment[];
  purchaseEntries: PurchaseEntry[];
  stockMovements: StockMovement[];
  financeSettings: FinanceSettings;
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  onNotifyToast: (title: string, body: string) => void;
  adminSecurityConfig: AdminSecurityConfig | null;
  adminSecurityLoaded: boolean;
  adminTabsUnlocked: boolean;
  onUnlockAdminTabs: () => void;
  onLockAdminTabs: () => void;
  operationalCutoffMs?: number;
  waSession: WhatsAppSessionController;
}

const PROTECTED_TAB_LABELS: Record<AdminTab, string> = {
  orders: 'Pedidos',
  nearby_routes: 'Rotas Próximas',
  chat: 'Chat & WhatsApp',
  chat_cliente: 'Chat Cliente',
  chat_motoboy: 'Chat Motoboy',
  cash_closing: 'Fechar Caixa',
  reports: 'Margem & Lucro',
  menu: 'Cardápio & Preços',
  inventory: 'Estoque',
  gerencia: 'Gerência',
  users: 'Contas e Cargos',
};

const PRESET_IMAGES = [
  { label: 'Duplo Artesanal', url: `${import.meta.env.BASE_URL}src/assets/images/hero_artisan_burger_1795924435054.jpg` },
  { label: 'X-Salada Clássico', url: `${import.meta.env.BASE_URL}src/assets/images/burger_classic_xburger_1795924435140.jpg` },
  { label: 'Bacon Caramelizado', url: `${import.meta.env.BASE_URL}src/assets/images/burger_bacon_especial_1795924435370.jpg` },
  { label: 'Frango Crispy', url: `${import.meta.env.BASE_URL}src/assets/images/burger_frango_crispy_1795924435981.jpg` },
  { label: 'Refrigerante Gelado', url: `${import.meta.env.BASE_URL}src/assets/images/drink_refrigerante_lata_1795924436663.jpg` },
  { label: 'Sem foto (ícone da categoria)', url: '' },
];

function getTodayLocalKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

async function compressMenuImageFile(source: File | HTMLVideoElement): Promise<string> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Editor de imagem indisponível neste navegador.');

  if (source instanceof HTMLVideoElement) {
    const srcW = source.videoWidth || 640;
    const srcH = source.videoHeight || 480;
    const maxW = 640;
    const scale = srcW > maxW ? maxW / srcW : 1;
    canvas.width = Math.round(srcW * scale);
    canvas.height = Math.round(srcH * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  } else {
    const imgUrl = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
        el.src = imgUrl;
      });
      const maxW = 640;
      const scale = img.width > maxW ? maxW / img.width : 1;
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  let quality = 0.72;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 280000 && quality > 0.24) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (dataUrl.length > 340000) {
    throw new Error('A foto ficou muito pesada. Tente outra imagem menor.');
  }
  return dataUrl;
}

export const AdminView: React.FC<AdminViewProps> = ({
  account,
  users,
  menuItems,
  inventory,
  inventoryMap,
  orders,
  reviews = [],
  motoboyExpenses,
  cashClosings,
  cashAdjustments = [],
  purchaseEntries,
  stockMovements,
  financeSettings,
  activeTab,
  onTabChange,
  onNotifyToast,
  adminSecurityConfig,
  adminSecurityLoaded,
  adminTabsUnlocked,
  onUnlockAdminTabs,
  onLockAdminTabs,
  operationalCutoffMs,
  waSession,
}) => {
  const effectiveCutoffMs = operationalCutoffMs ?? getOperationalDayCutoffMs();
  // Admin Protected Tabs Lock State
  const [pinInput, setPinInput] = useState('');
  const [showPinInput, setShowPinInput] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinResetMode, setPinResetMode] = useState(false);

  // Change password inside Gerência
  const [currentPinDraft, setCurrentPinDraft] = useState('');
  const [nextPinDraft, setNextPinDraft] = useState('');
  const [confirmNextPinDraft, setConfirmNextPinDraft] = useState('');
  const [showChangePins, setShowChangePins] = useState(false);
  const [changePinError, setChangePinError] = useState<string | null>(null);
  const [savingNewPin, setSavingNewPin] = useState(false);

  const [orderFilter, setOrderFilter] = useState<'active' | 'finished_today' | 'all'>('active');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFulfillmentFilter, setOrderFulfillmentFilter] = useState<'all' | 'entrega' | 'balcao'>('all');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | OrderStatus>('all');
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [selectedClosingMotoboyId, setSelectedClosingMotoboyId] = useState<string | null>('caixa_geral');
  const [closingUseTodayPreset, setClosingUseTodayPreset] = useState(true);
  const [closingDayFilter, setClosingDayFilter] = useState<string>(() => getTodayLocalKey().split('-')[2]);
  const [closingMonthFilter, setClosingMonthFilter] = useState<string>(() => getTodayLocalKey().split('-')[1]);
  const [closingYearFilter, setClosingYearFilter] = useState<string>(() => getTodayLocalKey().split('-')[0]);
  const [purgingOrphanCash, setPurgingOrphanCash] = useState(false);
  const [closingNotes, setClosingNotes] = useState('');
  const [closingCash, setClosingCash] = useState(false);
  const [savingCashToggle, setSavingCashToggle] = useState(false);
  const [adjType, setAdjType] = useState<CashAdjustmentType>('acrescimo');
  const [adjDescription, setAdjDescription] = useState('');
  const [adjDateKey, setAdjDateKey] = useState<string>(() => getTodayLocalKey());
  const [adjAmountInput, setAdjAmountInput] = useState('');
  const [adjCostDeltaInput, setAdjCostDeltaInput] = useState('0');
  const [adjInventoryItemId, setAdjInventoryItemId] = useState('');
  const [adjStockDirection, setAdjStockDirection] = useState<'saida' | 'entrada'>('entrada');
  const [adjStockQtyInput, setAdjStockQtyInput] = useState('0');
  const [savingCashAdjustment, setSavingCashAdjustment] = useState(false);
  const [deletingCashAdjustmentId, setDeletingCashAdjustmentId] = useState<string | null>(null);
  const [zoomReceiptPhotoUrl, setZoomReceiptPhotoUrl] = useState<string | null>(null);
  const [printPayload, setPrintPayload] = useState<PrintPayload | null>(null);
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState(false);
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() =>
    getPrinterConfig()
  );
  const [autoPrintEnabled, setAutoPrintEnabledState] = useState<boolean>(() =>
    isAutoPrintEnabled()
  );

  useEffect(() => {
    const syncPrinter = () => {
      const cfg = getPrinterConfig();
      setPrinterConfig(cfg);
      setAutoPrintEnabledState(cfg.autoPrint);
    };
    window.addEventListener(PRINTER_CONFIG_EVENT, syncPrinter);
    return () => window.removeEventListener(PRINTER_CONFIG_EVENT, syncPrinter);
  }, []);

  const handleToggleAutoPrint = () => {
    const next = !autoPrintEnabled;
    setAutoPrintEnabledState(next);
    setAutoPrintEnabled(next);
  };

  // Quick price edit state & inline stock quantity draft state
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [savingQtyIds, setSavingQtyIds] = useState<Record<string, boolean>>({});
  const savingQtyLockRef = useRef<Set<string>>(new Set());
  const [savedQtyNoticeId, setSavedQtyNoticeId] = useState<string | null>(null);

  // Menu Editor Modal & Filter
  const [menuCatFilter, setMenuCatFilter] = useState<'all' | MenuCategory>('all');
  const [syncingOfficialCatalog, setSyncingOfficialCatalog] = useState(false);
  const [editingMenu, setEditingMenu] = useState<Omit<MenuItem, 'updatedAt'> | null>(null);
  const menuPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const menuCameraInputRef = useRef<HTMLInputElement | null>(null);
  const menuVideoRef = useRef<HTMLVideoElement | null>(null);
  const menuStreamRef = useRef<MediaStream | null>(null);
  const [menuCameraOpen, setMenuCameraOpen] = useState(false);
  const [menuCameraError, setMenuCameraError] = useState<string | null>(null);
  const [uploadingMenuPhoto, setUploadingMenuPhoto] = useState(false);

  const stopMenuCameraStream = () => {
    if (menuStreamRef.current) {
      menuStreamRef.current.getTracks().forEach((t) => t.stop());
      menuStreamRef.current = null;
    }
    setMenuCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (menuStreamRef.current) {
        menuStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (!editingMenu) {
      stopMenuCameraStream();
      setMenuCameraError(null);
    }
  }, [editingMenu]);

  // Inventory Editor / Add, Threshold Modal & Purchase Entry Modal
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [purchaseItemId, setPurchaseItemId] = useState<string>('');
  const [purchaseSupplier, setPurchaseSupplier] = useState('');
  const [purchaseInvoice, setPurchaseInvoice] = useState('');
  const [purchaseQty, setPurchaseQty] = useState('');
  const [purchaseTotalCost, setPurchaseTotalCost] = useState('');
  const [purchaseNotes, setPurchaseNotes] = useState('');
  const [savingPurchase, setSavingPurchase] = useState(false);

  const [stockAlertFilter, setStockAlertFilter] = useState<'all' | StockAlertSeverity>('all');
  const [stockSearch, setStockSearch] = useState('');
  const [stockCatFilter, setStockCatFilter] = useState<'all' | InventoryCategory>('all');
  const [movementFilter, setMovementFilter] = useState<'all' | StockMovementType>('all');
  const [migratingGrams, setMigratingGrams] = useState(false);
  const [thresholdModalTier, setThresholdModalTier] = useState<StockAlertSeverity | null>(null);
  const [thresholdDrafts, setThresholdDrafts] = useState<
    Record<string, { criticalMax: number; normalMin: number }>
  >({});
  const [batchThresholdUnit, setBatchThresholdUnit] = useState<'all' | MeasureUnit>('kg');
  const [batchCriticalInput, setBatchCriticalInput] = useState<string>('1');
  const [batchNormalInput, setBatchNormalInput] = useState<string>('3');
  const [savingThresholds, setSavingThresholds] = useState(false);
  const [invDraft, setInvDraft] = useState<Omit<InventoryItem, 'updatedAt'>>({
    id: '',
    name: '',
    category: 'ingrediente',
    unit: 'kg',
    quantity: 0,
    minQuantity: 1,
    criticalQuantity: 0.5,
    normalQuantity: 1,
    costPerUnit: 25,
    isSoda: false,
  });

  // Finance & Fixed Expenses
  const [fixedExpensesDraft, setFixedExpensesDraft] = useState<FixedExpenseItem[]>(
    financeSettings.fixedExpenses
  );
  const [estOrdersDraft, setEstOrdersDraft] = useState<string>(
    String(financeSettings.estimatedMonthlyOrders)
  );
  const [deliveryFeeDraft, setDeliveryFeeDraft] = useState<string>(
    String(financeSettings.deliveryFee)
  );
  // Gerência State
  const [storeOpenDraft, setStoreOpenDraft] = useState<boolean>(
    financeSettings.storeOpen !== false
  );
  const [autoScheduleEnabledDraft, setAutoScheduleEnabledDraft] = useState<boolean>(
    Boolean(financeSettings.autoScheduleEnabled)
  );
  const [openingHoursDraft, setOpeningHoursDraft] = useState<StoreDaySchedule[]>(() =>
    normalizeOpeningHours(financeSettings.openingHours)
  );
  const [batchOpenTime, setBatchOpenTime] = useState<string>('18:00');
  const [batchCloseTime, setBatchCloseTime] = useState<string>('23:30');
  const [scheduleClockMs, setScheduleClockMs] = useState<number>(() => Date.now());
  const [closedMessageDraft, setClosedMessageDraft] = useState<string>(
    financeSettings.closedMessage || ''
  );
  const [pixKeyDraft, setPixKeyDraft] = useState<string>(
    financeSettings.pixKey || ''
  );
  const [pixMerchantNameDraft, setPixMerchantNameDraft] = useState<string>(
    financeSettings.pixMerchantName || ''
  );
  const [pixMerchantCityDraft, setPixMerchantCityDraft] = useState<string>(
    financeSettings.pixMerchantCity || ''
  );
  const [deliveryFeeModeDraft, setDeliveryFeeModeDraft] = useState<DeliveryFeeMode>(
    financeSettings.deliveryFeeMode || 'fixed'
  );
  const [neighborhoodFeesDraft, setNeighborhoodFeesDraft] = useState<NeighborhoodFeeRule[]>(
    () =>
      financeSettings.neighborhoodFees && financeSettings.neighborhoodFees.length > 0
        ? financeSettings.neighborhoodFees
        : buildDefaultNeighborhoodFeeRules(financeSettings.deliveryFee ?? 6)
  );
  const [newNeighborhoodName, setNewNeighborhoodName] = useState('');
  const [newNeighborhoodFee, setNewNeighborhoodFee] = useState('8');
  const [neighborhoodSearch, setNeighborhoodSearch] = useState('');
  const [batchRegionId, setBatchRegionId] = useState<string>('all');
  const [batchRegionFee, setBatchRegionFee] = useState<string>(
    String(financeSettings.deliveryFee ?? 6)
  );
  const [storeAddressDraft, setStoreAddressDraft] = useState<string>(
    financeSettings.storeAddress || ''
  );
  const [storeLatDraft, setStoreLatDraft] = useState<string>(
    financeSettings.storeLat !== undefined ? String(financeSettings.storeLat) : ''
  );
  const [storeLngDraft, setStoreLngDraft] = useState<string>(
    financeSettings.storeLng !== undefined ? String(financeSettings.storeLng) : ''
  );
  const [distanceBaseFeeDraft, setDistanceBaseFeeDraft] = useState<string>(
    String(financeSettings.distanceBaseFee ?? financeSettings.deliveryFee ?? 7)
  );
  const [distanceBaseKmDraft, setDistanceBaseKmDraft] = useState<string>(
    String(financeSettings.distanceBaseKm ?? 2)
  );
  const [distanceFeePerKmDraft, setDistanceFeePerKmDraft] = useState<string>(
    String(financeSettings.distanceFeePerKm ?? 2.5)
  );
  const [maxDeliveryRadiusKmDraft, setMaxDeliveryRadiusKmDraft] = useState<string>(
    String(financeSettings.maxDeliveryRadiusKm ?? 12)
  );
  const [simDistanceKm, setSimDistanceKm] = useState<string>('4.5');
  const [locatingStoreCoords, setLocatingStoreCoords] = useState(false);
  const [savingGerencia, setSavingGerencia] = useState(false);
  const [cashAlterationEnabledDraft, setCashAlterationEnabledDraft] = useState<boolean>(
    Boolean(financeSettings.cashAlterationEnabled)
  );
  const [cashAffectProfitMarginDraft, setCashAffectProfitMarginDraft] = useState<boolean>(
    financeSettings.cashAffectProfitMargin !== false
  );
  const [cashAffectStockDraft, setCashAffectStockDraft] = useState<boolean>(
    financeSettings.cashAffectStock !== false
  );
  const [whatsappSenderPhoneDraft, setWhatsappSenderPhoneDraft] = useState<string>(
    financeSettings.whatsappSenderPhone || ''
  );
  const [whatsappNotifyOutDraft, setWhatsappNotifyOutDraft] = useState<boolean>(
    financeSettings.whatsappNotifyOnOutForDelivery !== false
  );
  const [whatsappQuickRepliesDraft, setWhatsappQuickRepliesDraft] = useState<WhatsappQuickReply[]>(
    () =>
      Array.isArray(financeSettings.whatsappQuickReplies)
        ? financeSettings.whatsappQuickReplies
        : DEFAULT_WHATSAPP_QUICK_REPLIES
  );
  const [newQuickReplyLabel, setNewQuickReplyLabel] = useState('');
  const [newQuickReplyText, setNewQuickReplyText] = useState('');
  const [editingQuickReplyId, setEditingQuickReplyId] = useState<string | null>(null);
  const [editingQuickReplyLabel, setEditingQuickReplyLabel] = useState('');
  const [editingQuickReplyText, setEditingQuickReplyText] = useState('');
  const [savingQuickReplies, setSavingQuickReplies] = useState(false);

  const [targetMarginPct, setTargetMarginPct] = useState<number>(45);
  const [todayKey, setTodayKey] = useState<string>(() => getTodayLocalKey());
  const [hasCustomReportRange, setHasCustomReportRange] = useState<boolean>(false);
  const [reportStartDate, setReportStartDate] = useState<string>(() => getTodayLocalKey());
  const [reportEndDate, setReportEndDate] = useState<string>(() => getTodayLocalKey());

  // Private Info cache & filters for Users management tab
  const [privateInfoMap, setPrivateInfoMap] = useState<Record<string, UserPrivateInfo | null>>({});
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | UserRole>('all');
  const [editingUserDraft, setEditingUserDraft] = useState<{
    uid: string;
    fullName: string;
    cpf: string;
    hiddenEmail: string;
    phone: string;
    address: string;
    currentRole: UserRole;
    newRole: UserRole;
    hasAccessPassword: boolean;
    newAccessPassword: string;
  } | null>(null);
  const [showEditUserPassword, setShowEditUserPassword] = useState(false);
  const [editUserError, setEditUserError] = useState<string | null>(null);
  const [savingUserEdit, setSavingUserEdit] = useState(false);
  const [confirmingDeleteUser, setConfirmingDeleteUser] = useState(false);
  const [deletingUser, setDeletingUser] = useState(false);
  const balcaoAccountEnsuredRef = useRef(false);
  const [createUserModalOpen, setCreateUserModalOpen] = useState(false);
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserCpf, setNewUserCpf] = useState('');
  const [newUserAddress, setNewUserAddress] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('cliente');
  const [newUserAccessPassword, setNewUserAccessPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);

  useEffect(() => {
    setFixedExpensesDraft(financeSettings.fixedExpenses);
    setEstOrdersDraft(String(financeSettings.estimatedMonthlyOrders));
    setDeliveryFeeDraft(String(financeSettings.deliveryFee));
    setStoreOpenDraft(financeSettings.storeOpen !== false);
    setAutoScheduleEnabledDraft(Boolean(financeSettings.autoScheduleEnabled));
    setOpeningHoursDraft(normalizeOpeningHours(financeSettings.openingHours));
    setClosedMessageDraft(financeSettings.closedMessage || '');
    setPixKeyDraft(financeSettings.pixKey || '');
    setPixMerchantNameDraft(financeSettings.pixMerchantName || '');
    setPixMerchantCityDraft(financeSettings.pixMerchantCity || '');
    setDeliveryFeeModeDraft(financeSettings.deliveryFeeMode || 'fixed');
    setNeighborhoodFeesDraft(
      financeSettings.neighborhoodFees && financeSettings.neighborhoodFees.length > 0
        ? financeSettings.neighborhoodFees
        : buildDefaultNeighborhoodFeeRules(financeSettings.deliveryFee ?? 6)
    );
    setStoreAddressDraft(financeSettings.storeAddress || '');
    setStoreLatDraft(
      financeSettings.storeLat !== undefined ? String(financeSettings.storeLat) : ''
    );
    setStoreLngDraft(
      financeSettings.storeLng !== undefined ? String(financeSettings.storeLng) : ''
    );
    setDistanceBaseFeeDraft(
      String(financeSettings.distanceBaseFee ?? financeSettings.deliveryFee ?? 7)
    );
    setDistanceBaseKmDraft(String(financeSettings.distanceBaseKm ?? 2));
    setDistanceFeePerKmDraft(String(financeSettings.distanceFeePerKm ?? 2.5));
    setMaxDeliveryRadiusKmDraft(String(financeSettings.maxDeliveryRadiusKm ?? 12));
    setCashAlterationEnabledDraft(Boolean(financeSettings.cashAlterationEnabled));
    setCashAffectProfitMarginDraft(financeSettings.cashAffectProfitMargin !== false);
    setCashAffectStockDraft(financeSettings.cashAffectStock !== false);
    setWhatsappSenderPhoneDraft(financeSettings.whatsappSenderPhone || '');
    setWhatsappNotifyOutDraft(
      financeSettings.whatsappNotifyOnOutForDelivery !== false
    );
    setWhatsappQuickRepliesDraft(
      Array.isArray(financeSettings.whatsappQuickReplies)
        ? financeSettings.whatsappQuickReplies
        : DEFAULT_WHATSAPP_QUICK_REPLIES
    );
  }, [financeSettings]);

  // Mantém a data atual sincronizada automaticamente ao virar a meia-noite ou retornar para a aba
  useEffect(() => {
    const syncToday = () => {
      const current = getTodayLocalKey();
      setTodayKey((prev) => (prev === current ? prev : current));
      setScheduleClockMs(Date.now());
    };
    const interval = window.setInterval(syncToday, 30000);
    window.addEventListener('focus', syncToday);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncToday();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!hasCustomReportRange) {
      setReportStartDate(todayKey);
      setReportEndDate(todayKey);
    }
    if (closingUseTodayPreset) {
      const [y, m, d] = todayKey.split('-');
      setClosingYearFilter(y);
      setClosingMonthFilter(m);
      setClosingDayFilter(d);
    }
  }, [todayKey, hasCustomReportRange, closingUseTodayPreset]);

  useEffect(() => {
    setPinError(null);
    if (!adminTabsUnlocked) {
      setPinInput('');
      setShowPinInput(false);
      setPinResetMode(false);
    }
  }, [activeTab, adminTabsUnlocked]);

  useEffect(() => {
    const needsPrivateInfo =
      (activeTab === 'users' && adminTabsUnlocked) ||
      activeTab === 'chat' ||
      activeTab === 'chat_cliente' ||
      activeTab === 'chat_motoboy' ||
      activeTab === 'gerencia';
    if (!needsPrivateInfo) return;
    if (
      activeTab === 'users' &&
      adminTabsUnlocked &&
      users.length > 0 &&
      !users.some((u) => u.role === 'balcao') &&
      !balcaoAccountEnsuredRef.current
    ) {
      balcaoAccountEnsuredRef.current = true;
      void ensureBalcaoAtendimentoAccount();
    }
    users.forEach((u) => {
      if (privateInfoMap[u.uid] === undefined) {
        fetchUserPrivateInfoForAdmin(u.uid).then((info) => {
          setPrivateInfoMap((prev) => ({ ...prev, [u.uid]: info }));
        });
      }
    });
  }, [activeTab, adminTabsUnlocked, users, privateInfoMap]);

  const todayOrders = useMemo(
    () => orders.filter((o) => isWithinOperationalDay(o.createdAt, effectiveCutoffMs)),
    [orders, effectiveCutoffMs]
  );

  const openFinishedOrders = useMemo(() => {
    return [...orders]
      .filter((o) => o.status === 'entregue' && !o.cashClosingId)
      .sort((a, b) => {
        const ta =
          (a.deliveredAt as { toMillis?: () => number })?.toMillis?.() ||
          (a.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
          0;
        const tb =
          (b.deliveredAt as { toMillis?: () => number })?.toMillis?.() ||
          (b.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
          0;
        return tb - ta;
      });
  }, [orders]);

  const sortedOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return [...orders]
      .filter((o) => {
        if (orderFilter === 'finished_today') {
          if (!(o.status === 'entregue' && !o.cashClosingId)) return false;
        } else if (orderFilter === 'active') {
          if (['entregue', 'cancelado'].includes(o.status)) return false;
        }
        if (orderFulfillmentFilter !== 'all') {
          const type = o.fulfillmentType === 'balcao' ? 'balcao' : 'entrega';
          if (type !== orderFulfillmentFilter) return false;
        }
        if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          String(o.orderNumber).includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          (o.customerPhone || '').toLowerCase().includes(q) ||
          (o.deliveryAddress || '').toLowerCase().includes(q) ||
          (o.tableNumber || '').toLowerCase().includes(q) ||
          (o.motoboyName || '').toLowerCase().includes(q) ||
          (o.notes || '').toLowerCase().includes(q) ||
          o.items.some((it) => it.name.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        return tb - ta;
      });
  }, [orders, orderFilter, orderSearch, orderFulfillmentFilter, orderStatusFilter]);

  const userRoleCounts = useMemo(() => {
    const counts: Record<'all' | UserRole, number> = {
      all: users.length,
      cliente: 0,
      motoboy: 0,
      balcao: 0,
      admin: 0,
    };
    for (const u of users) {
      counts[u.role] = (counts[u.role] || 0) + 1;
    }
    return counts;
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (!q) return true;
      const pInfo = privateInfoMap[u.uid];
      const nameMatch =
        (pInfo?.fullName || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q);
      const phoneMatch =
        (pInfo?.phone || '').toLowerCase().includes(q) ||
        (digits.length >= 2 && (pInfo?.phone || '').replace(/\D/g, '').includes(digits));
      const cpfMatch =
        (pInfo?.cpf || '').toLowerCase().includes(q) ||
        (digits.length >= 2 && (pInfo?.cpf || '').replace(/\D/g, '').includes(digits));
      return nameMatch || phoneMatch || cpfMatch;
    });
  }, [users, privateInfoMap, userSearch, userRoleFilter]);

  // Cash Register Closing (Fechar Caixa) Data — strictly reflecting Contas e Cargos + Dia / Mês / Ano filter
  const reviewsByOrderId = useMemo(() => {
    const map: Record<string, OrderReview> = {};
    for (const r of reviews) {
      map[r.orderId] = r;
    }
    return map;
  }, [reviews]);

  const registeredUserIdSet = useMemo(
    () => new Set(users.map((u) => u.uid)),
    [users]
  );

  const registeredMotoboys = useMemo(() => {
    const seenIds = new Set<string>();
    const list: UserProfile[] = [];
    for (const u of users) {
      if (u.role !== 'motoboy' || seenIds.has(u.uid)) continue;
      seenIds.add(u.uid);
      list.push(u);
    }
    return list;
  }, [users]);

  const orphanCashRecords = useMemo(() => {
    const orphanOrders = orders.filter(
      (o) =>
        !o.cashClosingId &&
        o.fulfillmentType !== 'balcao' &&
        Boolean(o.motoboyId && o.motoboyId.trim()) &&
        !registeredUserIdSet.has(o.motoboyId as string)
    );
    const orphanExpenses = motoboyExpenses.filter(
      (e) =>
        !e.cashClosingId &&
        Boolean(e.motoboyId && e.motoboyId.trim()) &&
        !registeredUserIdSet.has(e.motoboyId)
    );
    const names = Array.from(
      new Set([
        ...orphanOrders.map((o) => o.motoboyName || o.motoboyId || 'Sem cadastro'),
        ...orphanExpenses.map((e) => e.motoboyName || e.motoboyId || 'Sem cadastro'),
      ])
    );
    return {
      orphanOrders,
      orphanExpenses,
      totalCount: orphanOrders.length + orphanExpenses.length,
      names,
    };
  }, [orders, motoboyExpenses, registeredUserIdSet]);

  const closingAvailableYears = useMemo(() => {
    const years = new Set<string>([
      todayKey.split('-')[0],
      '2024',
      '2025',
      '2026',
      '2027',
    ]);
    for (const o of orders) {
      const ms = (o.deliveredAt || o.updatedAt || o.createdAt) as
        | { toMillis?: () => number }
        | undefined;
      const millis = ms?.toMillis?.();
      if (millis) years.add(String(new Date(millis).getFullYear()));
    }
    for (const c of cashClosings) {
      const millis = (c.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.();
      if (millis) years.add(String(new Date(millis).getFullYear()));
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [todayKey, orders, cashClosings]);

  const matchesClosingDateFilter = useMemo(() => {
    return (ts: unknown): boolean => {
      if (closingUseTodayPreset) {
        const ms = (ts as { toMillis?: () => number } | undefined)?.toMillis?.();
        return ms ? isWithinOperationalDay(ts, effectiveCutoffMs) : true;
      }
      const ms = (ts as { toMillis?: () => number } | undefined)?.toMillis?.();
      const d = ms ? new Date(ms) : new Date();
      const y = String(d.getFullYear());
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      if (closingYearFilter !== 'all' && y !== closingYearFilter) return false;
      if (closingMonthFilter !== 'all' && m !== closingMonthFilter) return false;
      if (closingDayFilter !== 'all' && day !== closingDayFilter) return false;
      return true;
    };
  }, [
    closingUseTodayPreset,
    effectiveCutoffMs,
    closingYearFilter,
    closingMonthFilter,
    closingDayFilter,
  ]);

  const closingDateFilterLabel = useMemo(() => {
    if (closingUseTodayPreset) {
      const [y, m, d] = todayKey.split('-');
      return `Hoje (${d}/${m}/${y})`;
    }
    const dayLabel = closingDayFilter === 'all' ? 'Todos os dias' : `Dia ${closingDayFilter}`;
    const monthLabel = closingMonthFilter === 'all' ? 'Todos os meses' : `Mês ${closingMonthFilter}`;
    const yearLabel = closingYearFilter === 'all' ? 'Todos os anos' : closingYearFilter;
    return `${dayLabel} · ${monthLabel} · ${yearLabel}`;
  }, [
    closingUseTodayPreset,
    todayKey,
    closingDayFilter,
    closingMonthFilter,
    closingYearFilter,
  ]);

  const closingPeriodOrders = useMemo(() => {
    return [...orders]
      .filter((o) => {
        if (o.status !== 'entregue') return false;
        if (
          o.fulfillmentType !== 'balcao' &&
          o.motoboyId &&
          o.motoboyId.trim() &&
          !registeredUserIdSet.has(o.motoboyId)
        ) {
          return false;
        }
        return matchesClosingDateFilter(o.deliveredAt || o.updatedAt || o.createdAt);
      })
      .sort((a, b) => {
        const ta =
          (a.deliveredAt as { toMillis?: () => number })?.toMillis?.() ||
          (a.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
          (a.createdAt as { toMillis?: () => number })?.toMillis?.() ||
          0;
        const tb =
          (b.deliveredAt as { toMillis?: () => number })?.toMillis?.() ||
          (b.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
          (b.createdAt as { toMillis?: () => number })?.toMillis?.() ||
          0;
        return tb - ta;
      });
  }, [orders, registeredUserIdSet, matchesClosingDateFilter]);

  const closingPeriodExpenses = useMemo(() => {
    return motoboyExpenses.filter(
      (e) =>
        registeredUserIdSet.has(e.motoboyId) &&
        matchesClosingDateFilter(e.createdAt)
    );
  }, [motoboyExpenses, registeredUserIdSet, matchesClosingDateFilter]);

  const isCashAlterationActive = cashAlterationEnabledDraft;
  const isCashProfitMarginActive =
    cashAlterationEnabledDraft && cashAffectProfitMarginDraft;
  const isCashStockActive = cashAlterationEnabledDraft && cashAffectStockDraft;

  const closingPeriodAdjustments = useMemo(() => {
    return [...cashAdjustments]
      .filter((adj) => {
        if (closingUseTodayPreset) {
          if (adj.dateKey === todayKey) return true;
          const ms = (adj.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.();
          return ms ? isWithinOperationalDay(adj.createdAt, effectiveCutoffMs) : false;
        }
        const [y, m, d] = (adj.dateKey || '').split('-');
        if (closingYearFilter !== 'all' && y !== closingYearFilter) return false;
        if (closingMonthFilter !== 'all' && m !== closingMonthFilter) return false;
        if (closingDayFilter !== 'all' && d !== closingDayFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        return tb - ta;
      });
  }, [
    cashAdjustments,
    closingUseTodayPreset,
    todayKey,
    effectiveCutoffMs,
    closingYearFilter,
    closingMonthFilter,
    closingDayFilter,
  ]);

  const motoboyClosingGroups = useMemo(() => {
    type ClosingGroupItem = {
      motoboyId: string;
      motoboyName: string;
      orders: Order[];
      openOrders: Order[];
      expenses: MotoboyExpense[];
      openExpenses: MotoboyExpense[];
      adjustments: CashAdjustment[];
      openAdjustments: CashAdjustment[];
      ordersTotal: number;
      openOrdersTotal: number;
      adjustmentsTotal: number;
      companyExpenses: number;
      pocketExpenses: number;
      isBalcao?: boolean;
      isGeneral?: boolean;
    };

    const getSignedAdj = (a: CashAdjustment) =>
      a.adjustmentType === 'acrescimo' ? a.amount : -a.amount;

    const individualMap = new Map<string, ClosingGroupItem>();

    // Strictly seed ONLY active registered motoboys from Contas e Cargos (no duplicates, no unregistered accounts)
    for (const u of registeredMotoboys) {
      individualMap.set(u.uid, {
        motoboyId: u.uid,
        motoboyName: u.displayName,
        orders: [],
        openOrders: [],
        expenses: [],
        openExpenses: [],
        adjustments: [],
        openAdjustments: [],
        ordersTotal: 0,
        openOrdersTotal: 0,
        adjustmentsTotal: 0,
        companyExpenses: 0,
        pocketExpenses: 0,
        isBalcao: false,
        isGeneral: false,
      });
    }

    // Always include Balcão de Atendimentos card in Fechar Caixa
    individualMap.set('balcao_local', {
      motoboyId: 'balcao_local',
      motoboyName: 'Balcão de Atendimentos',
      orders: [],
      openOrders: [],
      expenses: [],
      openExpenses: [],
      adjustments: [],
      openAdjustments: [],
      ordersTotal: 0,
      openOrdersTotal: 0,
      adjustmentsTotal: 0,
      companyExpenses: 0,
      pocketExpenses: 0,
      isBalcao: true,
      isGeneral: false,
    });

    const generalGroup: ClosingGroupItem = {
      motoboyId: 'caixa_geral',
      motoboyName: 'Caixa Geral (Todos os Pedidos)',
      orders: [...closingPeriodOrders],
      openOrders: closingPeriodOrders.filter((o) => !o.cashClosingId),
      expenses: [...closingPeriodExpenses],
      openExpenses: closingPeriodExpenses.filter((e) => !e.cashClosingId),
      adjustments: [...closingPeriodAdjustments],
      openAdjustments: closingPeriodAdjustments.filter((a) => !a.cashClosingId),
      ordersTotal: closingPeriodOrders.reduce((s, o) => s + o.total, 0),
      openOrdersTotal: closingPeriodOrders
        .filter((o) => !o.cashClosingId)
        .reduce((s, o) => s + o.total, 0),
      adjustmentsTotal: closingPeriodAdjustments.reduce(
        (s, a) => s + getSignedAdj(a),
        0
      ),
      companyExpenses: closingPeriodExpenses
        .filter((e) => e.paymentSource === 'caixa_empresa')
        .reduce((s, e) => s + e.amount, 0),
      pocketExpenses: closingPeriodExpenses
        .filter((e) => e.paymentSource === 'proprio_bolso')
        .reduce((s, e) => s + e.amount, 0),
      isBalcao: false,
      isGeneral: true,
    };

    for (const o of closingPeriodOrders) {
      const isBalcaoOrder = o.fulfillmentType === 'balcao' || !o.motoboyId;
      const targetKey = isBalcaoOrder ? 'balcao_local' : (o.motoboyId as string);
      const targetGroup = individualMap.get(targetKey);
      if (!targetGroup) continue;
      targetGroup.orders.push(o);
      targetGroup.ordersTotal += o.total;
      if (!o.cashClosingId) {
        targetGroup.openOrders.push(o);
        targetGroup.openOrdersTotal += o.total;
      }
    }

    for (const exp of closingPeriodExpenses) {
      const targetGroup = individualMap.get(exp.motoboyId);
      if (!targetGroup) continue;
      targetGroup.expenses.push(exp);
      if (!exp.cashClosingId) {
        targetGroup.openExpenses.push(exp);
      }
      if (exp.paymentSource === 'caixa_empresa') {
        targetGroup.companyExpenses += exp.amount;
      } else {
        targetGroup.pocketExpenses += exp.amount;
      }
    }

    for (const adj of closingPeriodAdjustments) {
      const targetGroup = individualMap.get(adj.targetGroupId);
      if (!targetGroup) continue;
      targetGroup.adjustments.push(adj);
      targetGroup.adjustmentsTotal += getSignedAdj(adj);
      if (!adj.cashClosingId) {
        targetGroup.openAdjustments.push(adj);
      }
    }

    const sortedIndividuals = Array.from(individualMap.values()).sort((a, b) => {
      if (a.isBalcao && !b.isBalcao) return 1;
      if (!a.isBalcao && b.isBalcao) return -1;
      const aActive =
        a.openOrders.length + a.openExpenses.length + a.openAdjustments.length;
      const bActive =
        b.openOrders.length + b.openExpenses.length + b.openAdjustments.length;
      if (bActive !== aActive) return bActive - aActive;
      if (b.ordersTotal !== a.ordersTotal) return b.ordersTotal - a.ordersTotal;
      return a.motoboyName.localeCompare(b.motoboyName, 'pt-BR');
    });

    return [generalGroup, ...sortedIndividuals];
  }, [
    registeredMotoboys,
    closingPeriodOrders,
    closingPeriodExpenses,
    closingPeriodAdjustments,
  ]);

  useEffect(() => {
    if (motoboyClosingGroups.length === 0) {
      if (selectedClosingMotoboyId !== null) setSelectedClosingMotoboyId(null);
      return;
    }
    const stillExists =
      selectedClosingMotoboyId !== null &&
      motoboyClosingGroups.some((g) => g.motoboyId === selectedClosingMotoboyId);
    if (!stillExists) {
      setSelectedClosingMotoboyId('caixa_geral');
    }
  }, [motoboyClosingGroups, selectedClosingMotoboyId]);

  const selectedClosingGroup = useMemo(() => {
    if (motoboyClosingGroups.length === 0) return null;
    return (
      motoboyClosingGroups.find((g) => g.motoboyId === selectedClosingMotoboyId) ||
      motoboyClosingGroups[0]
    );
  }, [motoboyClosingGroups, selectedClosingMotoboyId]);

  const computeCashClosingSummary = (
    targetOrders: Order[],
    targetExpenses: MotoboyExpense[],
    targetAdjustments: CashAdjustment[] = []
  ) => {
    const ingMap = new Map<string, CashClosingIngredientUsage>();
    let grossSales = 0;
    let deliveryFeesTotal = 0;
    let pixTotal = 0;
    let cardTotal = 0;
    let cashTotal = 0;

    for (const o of targetOrders) {
      grossSales += o.total;
      deliveryFeesTotal += o.deliveryFee;
      if (o.paymentMethod === 'pix') pixTotal += o.total;
      else if (o.paymentMethod === 'cartao') cardTotal += o.total;
      else cashTotal += o.total;

      for (const item of o.items) {
        for (const ing of item.recipeSnapshot) {
          if (item.removedIngredients.includes(ing.name)) continue;
          const amt = ing.amount * item.quantity;
          const invRef = inventoryMap[ing.inventoryItemId];
          const ingCost = getRecipeIngredientCost(amt, ing.unit, invRef);
          const existingIng = ingMap.get(ing.inventoryItemId) || {
            inventoryItemId: ing.inventoryItemId,
            name: ing.name,
            unit: ing.unit,
            totalAmount: 0,
            totalCost: 0,
          };
          existingIng.totalAmount = Number((existingIng.totalAmount + amt).toFixed(3));
          existingIng.totalCost = Number((existingIng.totalCost + ingCost).toFixed(2));
          ingMap.set(ing.inventoryItemId, existingIng);
        }
        for (const ext of item.addedExtras) {
          const amt = ext.amount * item.quantity;
          const invRef = inventoryMap[ext.inventoryItemId];
          const extCost = getRecipeIngredientCost(amt, ext.unit, invRef);
          const existingIng = ingMap.get(ext.inventoryItemId) || {
            inventoryItemId: ext.inventoryItemId,
            name: invRef?.name || ext.name,
            unit: ext.unit,
            totalAmount: 0,
            totalCost: 0,
          };
          existingIng.totalAmount = Number((existingIng.totalAmount + amt).toFixed(3));
          existingIng.totalCost = Number((existingIng.totalCost + extCost).toFixed(2));
          ingMap.set(ext.inventoryItemId, existingIng);
        }
      }
    }

    const ingredientsConsumed = Array.from(ingMap.values()).sort(
      (a, b) => b.totalCost - a.totalCost
    );
    const totalIngredientsCost = ingredientsConsumed.reduce((s, i) => s + i.totalCost, 0);
    const motoboyCompanyExpenses = targetExpenses
      .filter((e) => e.paymentSource === 'caixa_empresa')
      .reduce((s, e) => s + e.amount, 0);
    const motoboyPocketExpenses = targetExpenses
      .filter((e) => e.paymentSource === 'proprio_bolso')
      .reduce((s, e) => s + e.amount, 0);
    const manualAdjustmentTotal = targetAdjustments.reduce(
      (s, a) => s + (a.adjustmentType === 'acrescimo' ? a.amount : -a.amount),
      0
    );
    const manualAdjustmentCost = targetAdjustments.reduce(
      (s, a) => s + (Number(a.costDelta) || 0),
      0
    );
    const netCashTotal =
      grossSales +
      manualAdjustmentTotal -
      motoboyCompanyExpenses -
      motoboyPocketExpenses;
    const netProfitAfterStock =
      netCashTotal - totalIngredientsCost - manualAdjustmentCost;

    return {
      grossSales,
      deliveryFeesTotal,
      pixTotal,
      cardTotal,
      cashTotal,
      ingredientsConsumed,
      totalIngredientsCost,
      motoboyCompanyExpenses,
      motoboyPocketExpenses,
      manualAdjustmentTotal,
      manualAdjustmentCost,
      netCashTotal,
      netProfitAfterStock,
    };
  };

  const selectedClosingSummary = useMemo(
    () =>
      computeCashClosingSummary(
        selectedClosingGroup?.orders || [],
        selectedClosingGroup?.expenses || [],
        selectedClosingGroup?.adjustments || []
      ),
    [selectedClosingGroup, inventoryMap]
  );

  const selectedClosingOpenSummary = useMemo(
    () =>
      computeCashClosingSummary(
        selectedClosingGroup?.openOrders || [],
        selectedClosingGroup?.openExpenses || [],
        selectedClosingGroup?.openAdjustments || []
      ),
    [selectedClosingGroup, inventoryMap]
  );

  const validOpenFinishedOrders = useMemo(
    () =>
      openFinishedOrders.filter(
        (o) =>
          o.fulfillmentType === 'balcao' ||
          !o.motoboyId ||
          registeredUserIdSet.has(o.motoboyId)
      ),
    [openFinishedOrders, registeredUserIdSet]
  );

  const openAdjustmentsTotal = useMemo(
    () =>
      cashAdjustments
        .filter((a) => !a.cashClosingId)
        .reduce(
          (s, a) => s + (a.adjustmentType === 'acrescimo' ? a.amount : -a.amount),
          0
        ),
    [cashAdjustments]
  );

  const totalAllOpenSales = useMemo(
    () =>
      validOpenFinishedOrders.reduce((sum, o) => sum + o.total, 0) +
      openAdjustmentsTotal,
    [validOpenFinishedOrders, openAdjustmentsTotal]
  );

  const sortedCashClosings = useMemo(() => {
    return [...cashClosings]
      .filter((c) => matchesClosingDateFilter(c.createdAt))
      .sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        return tb - ta;
      });
  }, [cashClosings, matchesClosingDateFilter]);

  const sortedPurchaseEntries = useMemo(() => {
    return [...purchaseEntries].sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [purchaseEntries]);

  const sortedStockMovements = useMemo(() => {
    return [...stockMovements].sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [stockMovements]);

  // Finance Calculations
  const totalFixedExpenses = fixedExpensesDraft.reduce(
    (sum, e) => sum + (Number(e.monthlyAmount) || 0),
    0
  );
  const fixedCostPerOrder =
    totalFixedExpenses / Math.max(1, Number(estOrdersDraft) || 1);

  const normalizedPeriod = useMemo(() => {
    const fallbackNow = new Date();
    const fallbackStr = `${fallbackNow.getFullYear()}-${String(
      fallbackNow.getMonth() + 1
    ).padStart(2, '0')}-${String(fallbackNow.getDate()).padStart(2, '0')}`;
    const rawStart = reportStartDate || fallbackStr;
    const rawEnd = reportEndDate || rawStart;
    const startStr = rawStart <= rawEnd ? rawStart : rawEnd;
    const endStr = rawStart <= rawEnd ? rawEnd : rawStart;

    const [sy, sm, sd] = startStr.split('-').map(Number);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const startDateObj = new Date(sy, (sm || 1) - 1, sd || 1, 0, 0, 0, 0);
    const endDateObj = new Date(ey, (em || 1) - 1, ed || 1, 23, 59, 59, 999);

    const fmtBr = (iso: string) => {
      const [y, m, d] = iso.split('-');
      return `${d}/${m}/${y}`;
    };

    return {
      startStr,
      endStr,
      startMs: startDateObj.getTime(),
      endMs: endDateObj.getTime(),
      label: `${fmtBr(startStr)} até ${fmtBr(endStr)}`,
    };
  }, [reportStartDate, reportEndDate]);

  const periodOrders = useMemo(() => {
    return orders.filter((o) => {
      if (o.status === 'cancelado') return false;
      const ms = (o.createdAt as { toMillis?: () => number })?.toMillis?.() ?? Date.now();
      return ms >= normalizedPeriod.startMs && ms <= normalizedPeriod.endMs;
    });
  }, [orders, normalizedPeriod]);

  // Só conta em Margem & Lucro quando o botão de Alteração no Caixa e a opção Margem & Lucro estão ativados
  const periodCashAdjustments = useMemo(() => {
    if (!isCashProfitMarginActive) return [];
    return cashAdjustments.filter(
      (adj) =>
        adj.appliedToProfitMargin &&
        adj.dateKey >= normalizedPeriod.startStr &&
        adj.dateKey <= normalizedPeriod.endStr
    );
  }, [cashAdjustments, isCashProfitMarginActive, normalizedPeriod]);

  const dailyMarginRows = useMemo<DailyMarginRow[]>(() => {
    const byDay = new Map<string, { count: number; gross: number; cmv: number }>();

    for (const o of periodOrders) {
      const ms = (o.createdAt as { toMillis?: () => number })?.toMillis?.() ?? Date.now();
      const d = new Date(ms);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const prev = byDay.get(key) || { count: 0, gross: 0, cmv: 0 };
      prev.count += 1;
      prev.gross += o.subtotal;
      prev.cmv += o.estimatedProductionCost;
      byDay.set(key, prev);
    }

    for (const adj of periodCashAdjustments) {
      const prev = byDay.get(adj.dateKey) || { count: 0, gross: 0, cmv: 0 };
      prev.gross += adj.adjustmentType === 'acrescimo' ? adj.amount : -adj.amount;
      prev.cmv += Number(adj.costDelta) || 0;
      byDay.set(adj.dateKey, prev);
    }

    const dailyFixedRate = totalFixedExpenses / 30;
    const rows: DailyMarginRow[] = [];
    const cursor = new Date(normalizedPeriod.startMs);
    cursor.setHours(0, 0, 0, 0);
    const endCursor = new Date(normalizedPeriod.endMs);
    endCursor.setHours(0, 0, 0, 0);

    let guard = 0;
    while (cursor.getTime() <= endCursor.getTime() && guard < 366) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const d = String(cursor.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${d}`;
      const agg = byDay.get(key) || { count: 0, gross: 0, cmv: 0 };
      const weekdayLabel = cursor.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');

      rows.push({
        dateKey: key,
        dateLabel: `${d}/${m}/${y}`,
        weekdayLabel,
        ordersCount: agg.count,
        grossRevenue: agg.gross,
        totalCmv: agg.cmv,
        fixedExpenseProrated: dailyFixedRate,
        netProfit: agg.gross - agg.cmv - dailyFixedRate,
      });

      cursor.setDate(cursor.getDate() + 1);
      guard += 1;
    }

    return rows;
  }, [periodOrders, periodCashAdjustments, normalizedPeriod, totalFixedExpenses]);

  const periodFixedExpenses = useMemo(
    () => (totalFixedExpenses / 30) * Math.max(1, dailyMarginRows.length),
    [totalFixedExpenses, dailyMarginRows.length]
  );

  const periodStats = useMemo(() => {
    let grossRevenue = 0;
    let totalCmv = 0;
    const itemSales: Record<string, { name: string; qty: number; revenue: number; cost: number }> = {};

    for (const o of periodOrders) {
      grossRevenue += o.subtotal;
      totalCmv += o.estimatedProductionCost;
      for (const it of o.items) {
        if (!itemSales[it.menuItemId]) {
          itemSales[it.menuItemId] = {
            name: it.name,
            qty: 0,
            revenue: 0,
            cost: 0,
          };
        }
        itemSales[it.menuItemId].qty += it.quantity;
        itemSales[it.menuItemId].revenue += it.totalPrice;
        const menuRef = menuItems.find((m) => m.id === it.menuItemId);
        const unitCost = menuRef
          ? calculateMenuItemCost(
              menuRef,
              inventoryMap,
              it.removedIngredients,
              it.addedExtras
            )
          : o.estimatedProductionCost / Math.max(1, o.items.length);
        itemSales[it.menuItemId].cost += unitCost * it.quantity;
      }
    }

    let manualAdjustmentTotal = 0;
    let manualAdjustmentCost = 0;
    for (const adj of periodCashAdjustments) {
      const signed = adj.adjustmentType === 'acrescimo' ? adj.amount : -adj.amount;
      manualAdjustmentTotal += signed;
      manualAdjustmentCost += Number(adj.costDelta) || 0;
    }

    grossRevenue += manualAdjustmentTotal;
    totalCmv += manualAdjustmentCost;

    const netProfit = grossRevenue - totalCmv - periodFixedExpenses;
    const avgTicket =
      periodOrders.length > 0 ? grossRevenue / periodOrders.length : 0;

    return {
      grossRevenue,
      totalCmv,
      manualAdjustmentTotal,
      manualAdjustmentCost,
      netProfit,
      avgTicket,
      count: periodOrders.length,
      topItems: Object.values(itemSales).sort((a, b) => b.revenue - a.revenue),
    };
  }, [periodOrders, periodCashAdjustments, menuItems, inventoryMap, periodFixedExpenses]);

  // Handlers
  const handleConfirmOrder = async (order: Order) => {
    setProcessingOrderId(order.id);
    try {
      const isPix = order.paymentMethod === 'pix';
      await confirmOrderAndDeductStock(order, {
        ...(isPix ? { pixPaid: true } : {}),
        actor: {
          uid: account.uid,
          name: account.privateInfo?.fullName || account.displayName,
          role: account.role,
        },
      });
      onNotifyToast(
        isPix
          ? `Pix Confirmado — Pedido #${order.orderNumber}`
          : `Pedido #${order.orderNumber} Na Chapa`,
        isPix
          ? 'Pagamento Pix aprovado pelo Administrador! Baixa de insumos feita e pedido enviado direto para Na Chapa.'
          : 'Baixa automática dos insumos realizada e pedido enviado direto para Na Chapa.'
      );
      if (autoPrintEnabled) {
        setPrintPayload({
          type: 'order',
          order: {
            ...order,
            status: 'preparo',
            stockDeducted: true,
            ...(isPix ? { pixPaid: true } : {}),
          },
          autoPrint: true,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao confirmar pedido.';
      onNotifyToast('Erro ao confirmar pedido', msg);
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleAdvanceStatus = async (order: Order, next: OrderStatus) => {
    setProcessingOrderId(order.id);
    try {
      const waRes = await updateOrderStatus(order, next, {
        uid: account.uid,
        name: account.privateInfo?.fullName || account.displayName,
        role: account.role,
      });
      onNotifyToast(
        `Pedido #${order.orderNumber} atualizado`,
        next === 'cancelado' && order.stockDeducted
          ? 'Pedido cancelado e insumos estornados ao estoque.'
          : next === 'saiu_para_entrega' && waRes?.sent
          ? 'Saiu para entrega e mensagem enviada no WhatsApp do cliente!'
          : next === 'saiu_para_entrega' && waRes?.reason
          ? `Saiu para entrega. WhatsApp: ${waRes.reason}`
          : `Status: ${next}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao atualizar status do pedido.';
      onNotifyToast('Erro ao atualizar pedido', msg);
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleQuickPriceSave = async (item: MenuItem, newPrice?: number) => {
    const val =
      newPrice !== undefined
        ? newPrice
        : parseFloat((priceDrafts[item.id] ?? String(item.price)).replace(',', '.'));
    if (isNaN(val) || val < 0) return;
    await saveMenuItem({
      ...item,
      price: Number(val.toFixed(2)),
    });
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    onNotifyToast('Preço atualizado', `${item.name} agora custa ${formatCurrency(val)}.`);
  };

  const handleMenuPhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingMenu) return;
    if (!file.type.startsWith('image/')) {
      onNotifyToast('Arquivo inválido', 'Selecione uma imagem (JPG, PNG, WEBP).');
      return;
    }
    setUploadingMenuPhoto(true);
    setMenuCameraError(null);
    try {
      const compressedDataUrl = await compressMenuImageFile(file);
      setEditingMenu((prev) => (prev ? { ...prev, imageUrl: compressedDataUrl } : prev));
      onNotifyToast('Foto carregada', 'Imagem pronta para salvar no lanche.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao processar a foto.';
      onNotifyToast('Erro na foto', msg);
    } finally {
      setUploadingMenuPhoto(false);
    }
  };

  const handleOpenMenuCamera = async () => {
    setMenuCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      menuCameraInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      menuStreamRef.current = stream;
      setMenuCameraOpen(true);
      setTimeout(() => {
        if (menuVideoRef.current) {
          menuVideoRef.current.srcObject = stream;
          void menuVideoRef.current.play();
        }
      }, 60);
    } catch {
      setMenuCameraError(
        'Abrindo câmera do aparelho...'
      );
      menuCameraInputRef.current?.click();
    }
  };

  const handleCaptureMenuCameraPhoto = async () => {
    if (!menuVideoRef.current) return;
    setUploadingMenuPhoto(true);
    try {
      const compressedDataUrl = await compressMenuImageFile(menuVideoRef.current);
      setEditingMenu((prev) => (prev ? { ...prev, imageUrl: compressedDataUrl } : prev));
      stopMenuCameraStream();
      setMenuCameraError(null);
      onNotifyToast('Foto capturada!', 'Imagem do lanche pronta para salvar.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao capturar foto da câmera.';
      setMenuCameraError(msg);
    } finally {
      setUploadingMenuPhoto(false);
    }
  };

  const handleSaveMenuModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMenu) return;
    try {
      const id = editingMenu.id || createSafeId('menu');
      await saveMenuItem({
        ...editingMenu,
        id,
        imageUrl: (editingMenu.imageUrl || '').trim(),
        isSoda: editingMenu.category === 'bebidas',
      });
      setEditingMenu(null);
      onNotifyToast('Cardápio salvo', `${editingMenu.name} atualizado em tempo real.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar item do cardápio.';
      onNotifyToast('Erro ao salvar lanche', msg);
    }
  };

  const handleSaveInventoryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = invDraft.id || createSafeId('inv');
    const safeCritical = clampStockQuantity(
      invDraft.criticalQuantity ?? invDraft.minQuantity * 0.5
    );
    const safeNormal = clampStockQuantity(
      Math.max(invDraft.normalQuantity ?? invDraft.minQuantity, safeCritical)
    );
    const safeItem: Omit<InventoryItem, 'updatedAt'> = {
      ...invDraft,
      id,
      quantity: clampStockQuantity(invDraft.quantity),
      minQuantity: safeNormal,
      criticalQuantity: safeCritical,
      normalQuantity: safeNormal,
      isSoda: invDraft.category === 'bebida',
    };
    try {
      await saveInventoryItemWithAudit({
        item: safeItem,
        reason: invDraft.id
          ? `Edição cadastral de insumo (${invDraft.name})`
          : `Cadastro de novo insumo (${invDraft.name})`,
        actorUid: account.uid,
        actorName: account.privateInfo?.fullName || account.displayName,
        actorRole: account.role,
      });
      setInvModalOpen(false);
      onNotifyToast('Estoque atualizado', `${invDraft.name} salvo no sistema.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar insumo no Firestore.';
      onNotifyToast('Erro ao salvar estoque', msg);
    }
  };

  const openThresholdConfigModal = (tier: StockAlertSeverity) => {
    const drafts: Record<string, { criticalMax: number; normalMin: number }> = {};
    for (const item of inventory) {
      drafts[item.id] = getEffectiveStockThresholds(item);
    }
    setThresholdDrafts(drafts);
    setThresholdModalTier(tier);
  };

  const handleSaveThresholdsModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingThresholds(true);
    try {
      const updates = inventory.map((item) => {
        const draft = thresholdDrafts[item.id] ?? getEffectiveStockThresholds(item);
        const safeCritical = clampStockQuantity(draft.criticalMax);
        const safeNormal = clampStockQuantity(Math.max(draft.normalMin, safeCritical));
        return {
          id: item.id,
          criticalQuantity: safeCritical,
          minQuantity: safeNormal,
          normalQuantity: safeNormal,
        };
      });
      await saveStockThresholdsBatch(updates);
      setThresholdModalTier(null);
      onNotifyToast(
        'Critérios de Estoque Salvos',
        'Quantidades Normal, Média e Crítica atualizadas no sistema.'
      );
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleQuickReplenish = async (
    item: InventoryItem,
    delta: number,
    movementType: Extract<StockMovementType, 'ajuste_manual' | 'perda_quebra'> = 'ajuste_manual'
  ) => {
    if (savingQtyLockRef.current.has(item.id) || savingQtyIds[item.id]) return;
    savingQtyLockRef.current.add(item.id);
    setSavingQtyIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const nextQty = await adjustInventoryWithAudit({
        inventoryItemId: item.id,
        delta,
        movementType,
        reason:
          movementType === 'perda_quebra'
            ? 'Baixa rápida por perda/quebra no painel'
            : delta > 0
            ? 'Reposição rápida manual no painel'
            : 'Ajuste rápido manual no painel',
        actorUid: account.uid,
        actorName: account.privateInfo?.fullName || account.displayName,
        actorRole: account.role,
        fallbackItem: item,
      });
      setQtyDrafts((prev) => {
        if (!(item.id in prev)) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setSavedQtyNoticeId(item.id);
      window.setTimeout(() => {
        setSavedQtyNoticeId((prev) => (prev === item.id ? null : prev));
      }, 1800);
      onNotifyToast(
        movementType === 'perda_quebra' ? 'Perda registrada' : 'Estoque ajustado',
        `${item.name}: ${formatStockQuantity(nextQty, item.unit)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verifique sua permissão de Administrador.';
      onNotifyToast('Erro ao ajustar estoque', msg);
    } finally {
      savingQtyLockRef.current.delete(item.id);
      setSavingQtyIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleUpdateIngredientCost = async (item: InventoryItem, newCost: number) => {
    if (isNaN(newCost) || newCost < 0) return;
    try {
      await saveInventoryItem({ ...item, costPerUnit: newCost });
      onNotifyToast(
        'Custo de insumo atualizado',
        `Custos de produção e margens recalculados para ${item.name}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar custo.';
      onNotifyToast('Erro ao atualizar custo', msg);
    }
  };

  const handleUpdateIngredientQuantity = async (
    item: InventoryItem,
    rawValue: string
  ) => {
    if (savingQtyLockRef.current.has(item.id) || savingQtyIds[item.id]) return;
    const normalized = rawValue.replace(',', '.').trim();
    const parsed = parseFloat(normalized);
    if (!Number.isFinite(parsed) || normalized === '') {
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    const clamped = clampStockQuantity(parsed);
    if (Math.abs(clamped - item.quantity) < 0.0001) {
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }

    savingQtyLockRef.current.add(item.id);
    setSavingQtyIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const savedQty = await adjustInventoryWithAudit({
        inventoryItemId: item.id,
        nextQuantity: clamped,
        movementType: 'ajuste_manual',
        reason: 'Ajuste manual direto na tabela de estoque',
        actorUid: account.uid,
        actorName: account.privateInfo?.fullName || account.displayName,
        actorRole: account.role,
        fallbackItem: item,
      });
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setSavedQtyNoticeId(item.id);
      window.setTimeout(() => {
        setSavedQtyNoticeId((prev) => (prev === item.id ? null : prev));
      }, 1800);
      onNotifyToast(
        'Quantidade em estoque atualizada',
        `${item.name}: ${formatStockQuantity(savedQty, item.unit)} salvo no estoque.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar quantidade no Firestore.';
      onNotifyToast('Erro ao atualizar estoque', msg);
    } finally {
      savingQtyLockRef.current.delete(item.id);
      setSavingQtyIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const openPurchaseModal = (preselectedItemId?: string) => {
    const defaultId = preselectedItemId || inventory[0]?.id || '';
    setPurchaseItemId(defaultId);
    setPurchaseSupplier('');
    setPurchaseInvoice('');
    setPurchaseQty('');
    setPurchaseTotalCost('');
    setPurchaseNotes('');
    setPurchaseModalOpen(true);
  };

  const handleSavePurchaseEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purchaseItemId || savingPurchase) return;
    const added = parseFloat(purchaseQty.replace(',', '.'));
    const totalPaid = parseFloat(purchaseTotalCost.replace(',', '.'));
    if (!Number.isFinite(added) || added <= 0) {
      onNotifyToast('Quantidade inválida', 'Informe a quantidade comprada maior que zero.');
      return;
    }
    if (!Number.isFinite(totalPaid) || totalPaid < 0) {
      onNotifyToast('Valor inválido', 'Informe o valor total pago pela compra.');
      return;
    }
    if (!purchaseSupplier.trim()) {
      onNotifyToast('Fornecedor obrigatório', 'Informe o nome do fornecedor.');
      return;
    }

    setSavingPurchase(true);
    try {
      const targetItem = inventoryMap[purchaseItemId];
      const { newQuantity, newAverageCost } = await recordInventoryPurchaseEntry({
        inventoryItemId: purchaseItemId,
        supplierName: purchaseSupplier.trim(),
        invoiceNumber: purchaseInvoice.trim() || undefined,
        quantityAdded: added,
        totalCost: totalPaid,
        recordedByUid: account.uid,
        recordedByName: account.privateInfo?.fullName || account.displayName,
        notes: purchaseNotes.trim() || undefined,
      });
      setPurchaseModalOpen(false);
      onNotifyToast(
        'Entrada de Compra Registrada!',
        `${targetItem?.name || 'Insumo'} atualizado para ${formatStockQuantity(
          newQuantity,
          targetItem?.unit || 'un'
        )} · Novo custo médio: ${formatCurrency(newAverageCost)}/${targetItem?.unit || 'un'}.`
      );
    } finally {
      setSavingPurchase(false);
    }
  };

  const buildMergedFinancePayload = (
    overrides?: Partial<Omit<FinanceSettings, 'updatedAt'>>
  ): Omit<FinanceSettings, 'updatedAt'> => {
    const parsedLat = parseFloat(storeLatDraft.replace(',', '.'));
    const parsedLng = parseFloat(storeLngDraft.replace(',', '.'));

    return {
      fixedExpenses: fixedExpensesDraft,
      estimatedMonthlyOrders: Math.max(1, Number(estOrdersDraft) || 1),
      deliveryFee: Math.max(0, Number(deliveryFeeDraft.replace(',', '.')) || 0),
      storeOpen: storeOpenDraft,
      autoScheduleEnabled: autoScheduleEnabledDraft,
      openingHours: normalizeOpeningHours(openingHoursDraft),
      closedMessage: closedMessageDraft.trim(),
      pixKey: pixKeyDraft.trim(),
      pixMerchantName: pixMerchantNameDraft.trim(),
      pixMerchantCity: pixMerchantCityDraft.trim(),
      deliveryFeeMode: deliveryFeeModeDraft,
      neighborhoodFees: neighborhoodFeesDraft,
      storeAddress: storeAddressDraft.trim(),
      ...(Number.isFinite(parsedLat) ? { storeLat: parsedLat } : {}),
      ...(Number.isFinite(parsedLng) ? { storeLng: parsedLng } : {}),
      distanceBaseFee: Math.max(0, Number(distanceBaseFeeDraft.replace(',', '.')) || 0),
      distanceBaseKm: Math.max(0, Number(distanceBaseKmDraft.replace(',', '.')) || 0),
      distanceFeePerKm: Math.max(0, Number(distanceFeePerKmDraft.replace(',', '.')) || 0),
      maxDeliveryRadiusKm: Math.max(0, Number(maxDeliveryRadiusKmDraft.replace(',', '.')) || 0),
      whatsappProvider: 'evolution',
      whatsappSenderPhone: whatsappSenderPhoneDraft.trim(),
      whatsappNotifyOnOutForDelivery: whatsappNotifyOutDraft,
      whatsappQuickReplies: whatsappQuickRepliesDraft,
      cashAlterationEnabled: cashAlterationEnabledDraft,
      cashAffectProfitMargin: cashAffectProfitMarginDraft,
      cashAffectStock: cashAffectStockDraft,
      ...overrides,
    };
  };

  const liveScheduleStatus = useMemo(
    () =>
      evaluateStoreOpenStatus(
        {
          storeOpen: storeOpenDraft,
          autoScheduleEnabled: autoScheduleEnabledDraft,
          openingHours: openingHoursDraft,
        },
        new Date(scheduleClockMs)
      ),
    [storeOpenDraft, autoScheduleEnabledDraft, openingHoursDraft, scheduleClockMs]
  );

  const handleSaveFinanceSettings = async () => {
    await saveFinanceSettings(buildMergedFinancePayload());
    onNotifyToast('Configurações financeiras salvas', 'Margens e despesas fixas atualizadas.');
  };

  const handleToggleCashAlterationSettings = async (
    patch: Partial<{
      cashAlterationEnabled: boolean;
      cashAffectProfitMargin: boolean;
      cashAffectStock: boolean;
    }>
  ) => {
    const nextEnabled = patch.cashAlterationEnabled ?? cashAlterationEnabledDraft;
    const nextMargin = patch.cashAffectProfitMargin ?? cashAffectProfitMarginDraft;
    const nextStock = patch.cashAffectStock ?? cashAffectStockDraft;
    setCashAlterationEnabledDraft(nextEnabled);
    setCashAffectProfitMarginDraft(nextMargin);
    setCashAffectStockDraft(nextStock);
    setSavingCashToggle(true);
    try {
      await saveFinanceSettings(
        buildMergedFinancePayload({
          cashAlterationEnabled: nextEnabled,
          cashAffectProfitMargin: nextMargin,
          cashAffectStock: nextStock,
        })
      );
      if (patch.cashAlterationEnabled !== undefined) {
        onNotifyToast(
          nextEnabled
            ? 'Alteração no Caixa Ativada!'
            : 'Alteração no Caixa Desativada!',
          nextEnabled
            ? 'Alterações no caixa podem refletir nas abas selecionadas (Margem & Lucro / Estoque).'
            : 'Desativada: alterações no caixa valem apenas no Caixa e não contam em Margem & Lucro nem Estoque.'
        );
      } else {
        onNotifyToast(
          'Regras de Alteração no Caixa Salvas!',
          `Margem & Lucro: ${nextEnabled && nextMargin ? 'Ativa' : 'Desativada'} · Estoque: ${
            nextEnabled && nextStock ? 'Ativo' : 'Desativado'
          }.`
        );
      }
    } catch (err) {
      onNotifyToast(
        'Erro ao atualizar alteração no caixa',
        err instanceof Error ? err.message : 'Não foi possível salvar a configuração.'
      );
    } finally {
      setSavingCashToggle(false);
    }
  };

  const handleCreateCashAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClosingGroup) return;
    const parsedAmount = parseFloat(adjAmountInput.replace(',', '.'));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      onNotifyToast('Valor inválido', 'Informe um valor maior que zero para a alteração no caixa.');
      return;
    }
    const parsedCostDelta = parseFloat((adjCostDeltaInput || '0').replace(',', '.'));
    const safeCostDelta = Number.isFinite(parsedCostDelta) ? parsedCostDelta : 0;
    const parsedStockQty = parseFloat((adjStockQtyInput || '0').replace(',', '.'));
    const absStockQty = Number.isFinite(parsedStockQty) && parsedStockQty > 0 ? parsedStockQty : 0;
    const signedStockDelta =
      adjInventoryItemId && absStockQty > 0
        ? adjStockDirection === 'saida'
          ? -absStockQty
          : absStockQty
        : 0;
    const targetInvItem = adjInventoryItemId ? inventoryMap[adjInventoryItemId] : undefined;

    setSavingCashAdjustment(true);
    try {
      await createCashAdjustmentWithOptionalStock({
        dateKey: adjDateKey || todayKey,
        targetGroupId: selectedClosingGroup.motoboyId,
        targetGroupName: selectedClosingGroup.motoboyName,
        adjustmentType: adjType,
        description:
          adjDescription.trim() ||
          (adjType === 'acrescimo' ? 'Acréscimo manual no caixa' : 'Desconto manual no caixa'),
        amount: parsedAmount,
        costDelta: safeCostDelta,
        inventoryItemId: targetInvItem?.id,
        stockDelta: signedStockDelta,
        fallbackItem: targetInvItem,
        appliedToProfitMargin: isCashProfitMarginActive,
        appliedToStock: isCashStockActive && Boolean(targetInvItem && Math.abs(signedStockDelta) > 0),
        adminUid: account.uid,
        adminName: account.privateInfo?.fullName || account.displayName,
      });

      setAdjDescription('');
      setAdjAmountInput('');
      setAdjCostDeltaInput('0');
      setAdjStockQtyInput('0');
      setAdjInventoryItemId('');

      const affectedTabs = [
        isCashProfitMarginActive ? 'Margem & Lucro' : null,
        isCashStockActive && targetInvItem && Math.abs(signedStockDelta) > 0 ? 'Estoque' : null,
      ].filter(Boolean);

      onNotifyToast(
        'Alteração no Caixa Lançada!',
        affectedTabs.length > 0
          ? `Aplicada no Caixa e sincronizada com: ${affectedTabs.join(' e ')}.`
          : 'Lançada somente no Fechamento de Caixa (não contou nas outras abas).'
      );
    } catch (err) {
      onNotifyToast(
        'Erro ao lançar alteração',
        err instanceof Error ? err.message : 'Tente novamente.'
      );
    } finally {
      setSavingCashAdjustment(false);
    }
  };

  const handleDeleteCashAdjustment = async (adj: CashAdjustment) => {
    setDeletingCashAdjustmentId(adj.id);
    try {
      await deleteCashAdjustmentWithOptionalStock({
        adjustment: adj,
        revertStock: isCashStockActive,
        adminUid: account.uid,
        adminName: account.privateInfo?.fullName || account.displayName,
      });
      onNotifyToast(
        'Alteração Removida',
        adj.appliedToStock && isCashStockActive
          ? 'Registro excluído e saldo de estoque estornado automaticamente.'
          : 'Registro excluído do caixa.'
      );
    } catch (err) {
      onNotifyToast(
        'Erro ao remover alteração',
        err instanceof Error ? err.message : 'Tente novamente.'
      );
    } finally {
      setDeletingCashAdjustmentId(null);
    }
  };

  const handleToggleStoreOpenNow = async () => {
    const currentlyOpen = autoScheduleEnabledDraft ? liveScheduleStatus.isOpen : storeOpenDraft;
    const nextOpen = !currentlyOpen;
    const wasAuto = autoScheduleEnabledDraft;
    setAutoScheduleEnabledDraft(false);
    setStoreOpenDraft(nextOpen);
    setSavingGerencia(true);
    try {
      await saveFinanceSettings(
        buildMergedFinancePayload({
          autoScheduleEnabled: false,
          storeOpen: nextOpen,
        })
      );
      onNotifyToast(
        nextOpen ? 'Loja Aberta para Pedidos!' : 'Loja Fechada no Momento',
        wasAuto
          ? `Modo automático pausado e loja alterada manualmente para ${nextOpen ? 'aberta' : 'fechada'}.`
          : nextOpen
          ? 'Os clientes já podem enviar novos pedidos normalmente.'
          : 'Novos pedidos no aplicativo do cliente foram pausados.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar status da loja.';
      onNotifyToast('Erro ao alterar status', msg);
    } finally {
      setSavingGerencia(false);
    }
  };

  const handleToggleAutoSchedule = async () => {
    const nextAuto = !autoScheduleEnabledDraft;
    setAutoScheduleEnabledDraft(nextAuto);
    setSavingGerencia(true);
    try {
      const normalizedHours = normalizeOpeningHours(openingHoursDraft);
      await saveFinanceSettings(
        buildMergedFinancePayload({
          autoScheduleEnabled: nextAuto,
          openingHours: normalizedHours,
        })
      );
      const preview = evaluateStoreOpenStatus(
        {
          storeOpen: storeOpenDraft,
          autoScheduleEnabled: nextAuto,
          openingHours: normalizedHours,
        },
        new Date()
      );
      onNotifyToast(
        nextAuto ? 'Horário Automático Ativado!' : 'Modo Manual Ativado',
        nextAuto
          ? `${preview.statusHeadline} · ${preview.nextTransitionText}`
          : 'A abertura e o fechamento voltaram ao controle manual.'
      );
    } catch (err) {
      setAutoScheduleEnabledDraft(!nextAuto);
      const msg = err instanceof Error ? err.message : 'Falha ao salvar horário automático.';
      onNotifyToast('Erro ao salvar horário automático', msg);
    } finally {
      setSavingGerencia(false);
    }
  };

  const handleUpdateScheduleDay = (
    day: StoreDaySchedule['day'],
    patch: Partial<StoreDaySchedule>
  ) => {
    setOpeningHoursDraft((prev) =>
      prev.map((row) => (row.day === day ? { ...row, ...patch } : row))
    );
  };

  const handleApplyBatchHoursToActiveDays = () => {
    setOpeningHoursDraft((prev) =>
      prev.map((row) =>
        row.enabled
          ? { ...row, openTime: batchOpenTime, closeTime: batchCloseTime }
          : row
      )
    );
    onNotifyToast(
      'Horário aplicado aos dias ativos',
      `Abertura ${batchOpenTime} e fechamento ${batchCloseTime}. Clique em Salvar para confirmar.`
    );
  };

  const handleSaveGerenciaSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingGerencia(true);
    try {
      await saveFinanceSettings(buildMergedFinancePayload());
      onNotifyToast(
        'Gerência atualizada!',
        'Status da loja, horários, Pix, entrega e WhatsApp salvos.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar configurações de gerência.';
      onNotifyToast('Erro ao salvar Gerência', msg);
    } finally {
      setSavingGerencia(false);
    }
  };

  const persistWhatsappQuickReplies = async (
    nextList: WhatsappQuickReply[],
    toastTitle: string,
    toastBody: string
  ) => {
    const previous = whatsappQuickRepliesDraft;
    setWhatsappQuickRepliesDraft(nextList);
    setSavingQuickReplies(true);
    try {
      await saveFinanceSettings(
        buildMergedFinancePayload({ whatsappQuickReplies: nextList })
      );
      onNotifyToast(toastTitle, toastBody);
    } catch (err) {
      setWhatsappQuickRepliesDraft(previous);
      const msg =
        err instanceof Error ? err.message : 'Falha ao salvar mensagens rápidas.';
      onNotifyToast('Erro ao salvar mensagens', msg);
    } finally {
      setSavingQuickReplies(false);
    }
  };

  const handleCreateQuickReply = async () => {
    const label = newQuickReplyLabel.trim().slice(0, 60);
    const text = newQuickReplyText.trim().slice(0, 800);
    if (!label || !text) {
      onNotifyToast(
        'Campos obrigatórios',
        'Preencha o título do botão e o texto da mensagem rápida.'
      );
      return;
    }
    if (whatsappQuickRepliesDraft.length >= 30) {
      onNotifyToast(
        'Limite atingido',
        'Você pode cadastrar no máximo 30 mensagens rápidas.'
      );
      return;
    }
    const created: WhatsappQuickReply = {
      id: createSafeId('qr'),
      label,
      text,
    };
    const nextList = [...whatsappQuickRepliesDraft, created];
    setNewQuickReplyLabel('');
    setNewQuickReplyText('');
    await persistWhatsappQuickReplies(
      nextList,
      'Mensagem rápida criada!',
      `O botão "${label}" já está disponível no Chat do WhatsApp.`
    );
  };

  const handleStartEditQuickReply = (item: WhatsappQuickReply) => {
    setEditingQuickReplyId(item.id);
    setEditingQuickReplyLabel(item.label);
    setEditingQuickReplyText(item.text);
  };

  const handleSaveEditQuickReply = async () => {
    if (!editingQuickReplyId) return;
    const label = editingQuickReplyLabel.trim().slice(0, 60);
    const text = editingQuickReplyText.trim().slice(0, 800);
    if (!label || !text) {
      onNotifyToast(
        'Campos obrigatórios',
        'Preencha o título do botão e o texto da mensagem.'
      );
      return;
    }
    const nextList = whatsappQuickRepliesDraft.map((item) =>
      item.id === editingQuickReplyId ? { ...item, label, text } : item
    );
    setEditingQuickReplyId(null);
    setEditingQuickReplyLabel('');
    setEditingQuickReplyText('');
    await persistWhatsappQuickReplies(
      nextList,
      'Mensagem rápida atualizada!',
      `As alterações em "${label}" foram salvas.`
    );
  };

  const handleDeleteQuickReply = async (item: WhatsappQuickReply) => {
    const nextList = whatsappQuickRepliesDraft.filter((q) => q.id !== item.id);
    if (editingQuickReplyId === item.id) {
      setEditingQuickReplyId(null);
      setEditingQuickReplyLabel('');
      setEditingQuickReplyText('');
    }
    await persistWhatsappQuickReplies(
      nextList,
      'Mensagem rápida removida',
      `"${item.label}" foi removida dos atalhos do Chat.`
    );
  };

  const handleRestoreDefaultQuickReplies = async () => {
    const existingIds = new Set(whatsappQuickRepliesDraft.map((q) => q.id));
    const missingDefaults = DEFAULT_WHATSAPP_QUICK_REPLIES.filter(
      (def) => !existingIds.has(def.id)
    );
    const nextList =
      missingDefaults.length > 0
        ? [...whatsappQuickRepliesDraft, ...missingDefaults].slice(0, 30)
        : DEFAULT_WHATSAPP_QUICK_REPLIES;
    await persistWhatsappQuickReplies(
      nextList,
      'Mensagens padrão restauradas',
      'Os atalhos padrão do chat foram restaurados.'
    );
  };

  const handleAddNeighborhoodFee = () => {
    const name = newNeighborhoodName.trim();
    const fee = Math.max(0, parseFloat(newNeighborhoodFee.replace(',', '.')) || 0);
    if (!name) return;
    const norm = normalizeNeighborhoodKey(name);
    const exists = neighborhoodFeesDraft.some(
      (r) => normalizeNeighborhoodKey(r.neighborhood) === norm
    );
    if (exists) {
      setNeighborhoodFeesDraft((prev) =>
        prev.map((r) =>
          normalizeNeighborhoodKey(r.neighborhood) === norm ? { ...r, fee } : r
        )
      );
      onNotifyToast(
        'Bairro atualizado',
        `A taxa do bairro ${name} foi atualizada para ${formatCurrency(fee)}.`
      );
    } else {
      setNeighborhoodFeesDraft((prev) => [
        ...prev,
        { id: createSafeId('nbh'), neighborhood: name, fee },
      ]);
    }
    setNewNeighborhoodName('');
  };

  const handleLoadMissingCriciumaNeighborhoods = () => {
    const fallbackFee = Math.max(0, parseFloat(deliveryFeeDraft.replace(',', '.')) || 6);
    const merged = mergeNeighborhoodFeeRules(neighborhoodFeesDraft, fallbackFee);
    setNeighborhoodFeesDraft(merged);
    onNotifyToast(
      'Bairros de Criciúma carregados',
      `${merged.length} bairros disponíveis na lista. Clique em Salvar para confirmar.`
    );
  };

  const handleApplyBatchRegionFee = () => {
    const fee = Math.max(0, parseFloat(batchRegionFee.replace(',', '.')) || 0);
    let updatedCount = 0;
    setNeighborhoodFeesDraft((prev) =>
      prev.map((rule) => {
        const group = getNeighborhoodRegionGroup(rule.neighborhood);
        const matchesRegion =
          batchRegionId === 'all' ||
          (batchRegionId === 'custom' && !group) ||
          group?.regionId === batchRegionId;
        if (!matchesRegion) return rule;
        updatedCount += 1;
        return { ...rule, fee };
      })
    );
    onNotifyToast(
      'Taxa aplicada em lote',
      `${updatedCount} bairro(s) atualizados para ${formatCurrency(fee)}. Clique em Salvar para gravar.`
    );
  };

  const handleResolveStoreGps = () => {
    if (!('geolocation' in navigator)) {
      onNotifyToast('GPS indisponível', 'Seu navegador não suporta geolocalização.');
      return;
    }
    setLocatingStoreCoords(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setStoreLatDraft(String(lat));
        setStoreLngDraft(String(lng));
        try {
          const res = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
          if (res.ok) {
            const data = (await res.json()) as { formattedAddress?: string };
            if (data.formattedAddress) setStoreAddressDraft(data.formattedAddress);
          }
        } catch {
          // Coords still filled even if reverse geocode fails
        } finally {
          setLocatingStoreCoords(false);
          onNotifyToast('Localização da loja obtida', `Lat ${lat}, Lng ${lng} preenchidos.`);
        }
      },
      () => {
        setLocatingStoreCoords(false);
        onNotifyToast('GPS bloqueado', 'Permita a localização ou informe o endereço para buscar coordenadas.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleGeocodeStoreAddress = async () => {
    if (storeAddressDraft.trim().length < 5) {
      onNotifyToast('Endereço curto', 'Digite o endereço completo da loja para buscar coordenadas.');
      return;
    }
    setLocatingStoreCoords(true);
    try {
      const res = await fetch(
        `/api/geocode?address=${encodeURIComponent(storeAddressDraft.trim())}`
      );
      const data = (await res.json()) as {
        lat?: number;
        lng?: number;
        formattedAddress?: string;
        error?: string;
      };
      if (!res.ok || typeof data.lat !== 'number' || typeof data.lng !== 'number') {
        onNotifyToast('Não localizado', data.error || 'Verifique o endereço digitado.');
        return;
      }
      setStoreLatDraft(String(Number(data.lat.toFixed(6))));
      setStoreLngDraft(String(Number(data.lng.toFixed(6))));
      if (data.formattedAddress) setStoreAddressDraft(data.formattedAddress);
      onNotifyToast('Coordenadas encontradas', 'Latitude e longitude da loja atualizadas.');
    } catch {
      onNotifyToast('Erro na busca', 'Falha ao consultar coordenadas da loja.');
    } finally {
      setLocatingStoreCoords(false);
    }
  };

  const handleChangeUserRole = async (targetUser: UserProfile, newRole: UserRole) => {
    if (targetUser.role === newRole) return;
    try {
      await updateUserAccountRole({
        targetUser,
        newRole,
        adminUid: account.uid,
      });
      onNotifyToast(
        'Cargo atualizado em tempo real',
        `${targetUser.displayName} agora é ${newRole.toUpperCase()}.`
      );
    } catch (err) {
      onNotifyToast(
        'Não foi possível alterar o cargo',
        err instanceof Error ? err.message : 'Erro ao atualizar tipo de conta.'
      );
    }
  };

  const isProtectedTab = PROTECTED_ADMIN_TABS.includes(activeTab);
  const isTabLocked = isProtectedTab && !adminTabsUnlocked;

  const handleUnlockWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminSecurityConfig) return;
    setPinError(null);
    if (!pinInput.trim()) {
      setPinError('Digite a senha administrativa.');
      return;
    }
    setPinBusy(true);
    try {
      const valid = await verifyAdminTabPassword(pinInput, adminSecurityConfig);
      if (!valid) {
        setPinError('Senha incorreta. Tente novamente.');
        return;
      }
      setPinInput('');
      setPinResetMode(false);
      onUnlockAdminTabs();
      onNotifyToast(
        'Áreas administrativas liberadas',
        `Acesso liberado para ${PROTECTED_TAB_LABELS[activeTab]}.`
      );
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Erro ao verificar senha.');
    } finally {
      setPinBusy(false);
    }
  };

  const handleCreateOrResetAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const cleanNew = newPinInput.trim();
    const cleanConfirm = confirmPinInput.trim();
    if (cleanNew.length < 4) {
      setPinError('A senha deve ter no mínimo 4 caracteres.');
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setPinError('A confirmação da senha não confere.');
      return;
    }
    setPinBusy(true);
    try {
      await saveAdminTabPassword({
        newPassword: cleanNew,
        actorUid: account.uid,
      });
      setNewPinInput('');
      setConfirmPinInput('');
      setPinResetMode(false);
      onUnlockAdminTabs();
      onNotifyToast(
        'Senha administrativa configurada!',
        'As abas protegidas foram desbloqueadas para esta sessão.'
      );
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Erro ao salvar senha.');
    } finally {
      setPinBusy(false);
    }
  };

  const handleGoogleRecoveryForPin = async () => {
    setPinError(null);
    setPinBusy(true);
    try {
      const targetEmail = (account.privateInfo?.email || '').trim().toLowerCase();
      const provider = createGoogleProviderForEmail(targetEmail || undefined);
      const result = await signInWithPopup(auth, provider);
      const gUser = result.user;
      const verifiedEmail = (gUser.email || '').trim().toLowerCase();
      const expectedEmail = targetEmail || BOOTSTRAP_ADMIN_EMAIL;
      if (!gUser.emailVerified || (expectedEmail && verifiedEmail !== expectedEmail)) {
        setPinError(
          `Confirme com a conta Google do administrador (${expectedEmail}) para redefinir a senha.`
        );
        return;
      }
      setPinResetMode(true);
      setNewPinInput('');
      setConfirmPinInput('');
      onNotifyToast(
        'Identidade confirmada',
        'Defina agora a nova senha das abas administrativas.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao reautenticar.';
      setPinError(
        msg.includes('popup-closed')
          ? 'Verificação Google fechada antes de concluir.'
          : msg
      );
    } finally {
      setPinBusy(false);
    }
  };

  const handleChangeAdminPinInGerencia = async () => {
    setChangePinError(null);
    const cleanNew = nextPinDraft.trim();
    const cleanConfirm = confirmNextPinDraft.trim();
    if (cleanNew.length < 4) {
      setChangePinError('A nova senha deve ter no mínimo 4 caracteres.');
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setChangePinError('A confirmação da nova senha não confere.');
      return;
    }
    setSavingNewPin(true);
    try {
      if (adminSecurityConfig) {
        const currentValid = await verifyAdminTabPassword(
          currentPinDraft,
          adminSecurityConfig
        );
        if (!currentValid) {
          setChangePinError('A senha atual informada está incorreta.');
          return;
        }
      }
      await saveAdminTabPassword({
        newPassword: cleanNew,
        actorUid: account.uid,
      });
      setCurrentPinDraft('');
      setNextPinDraft('');
      setConfirmNextPinDraft('');
      onNotifyToast(
        'Senha administrativa atualizada!',
        'Use a nova senha nos próximos acessos às abas protegidas.'
      );
    } catch (err) {
      setChangePinError(
        err instanceof Error ? err.message : 'Falha ao atualizar senha.'
      );
    } finally {
      setSavingNewPin(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {isProtectedTab && adminTabsUnlocked && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-900">
            <Unlock className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Áreas protegidas desbloqueadas ({PROTECTED_TAB_LABELS[activeTab]})
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onLockAdminTabs();
              setPinInput('');
              onNotifyToast(
                'Áreas bloqueadas',
                'A senha será solicitada novamente para acessar estas abas.'
              );
            }}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Lock className="w-3.5 h-3.5" />
            Bloquear Áreas Agora
          </button>
        </div>
      )}

      {isTabLocked ? (
        <div className="max-w-md mx-auto py-6">
          <div className="bg-white border border-slate-200 rounded-3xl shadow-lg p-6 sm:p-8 space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#E11D23]/10 text-[#E11D23] flex items-center justify-center mx-auto">
              {!adminSecurityConfig || pinResetMode ? (
                <KeyRound className="w-7 h-7" />
              ) : (
                <Lock className="w-7 h-7" />
              )}
            </div>

            {!adminSecurityLoaded ? (
              <div className="text-center space-y-2 py-2">
                <h2 className="text-lg font-extrabold text-slate-900">
                  Verificando Proteção...
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Carregando configuração de segurança para{' '}
                  <strong>{PROTECTED_TAB_LABELS[activeTab]}</strong>.
                </p>
              </div>
            ) : !adminSecurityConfig || pinResetMode ? (
              <form onSubmit={handleCreateOrResetAdminPin} className="space-y-4">
                <div className="text-center">
                  <h2 className="text-xl font-extrabold text-slate-900">
                    {pinResetMode
                      ? 'Redefinir Senha Administrativa'
                      : 'Definir Senha das Abas Protegidas'}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                    Para proteger{' '}
                    <strong>
                      Fechar Caixa, Margem &amp; Lucro, Cardápio &amp; Preços, Estoque,
                      Gerência e Contas e Cargos
                    </strong>
                    , crie uma senha administrativa.
                  </p>
                </div>

                {pinError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                    {pinError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nova Senha Administrativa (mín. 4 caracteres)
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPin ? 'text' : 'password'}
                      autoFocus
                      required
                      minLength={4}
                      value={newPinInput}
                      onChange={(e) => setNewPinInput(e.target.value)}
                      placeholder="Digite a nova senha"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPin((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showNewPin ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showNewPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Confirmar Senha
                  </label>
                  <input
                    type={showNewPin ? 'text' : 'password'}
                    required
                    minLength={4}
                    value={confirmPinInput}
                    onChange={(e) => setConfirmPinInput(e.target.value)}
                    placeholder="Repita a senha"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                  />
                </div>

                <div className="space-y-2 pt-1">
                  <button
                    type="submit"
                    disabled={pinBusy}
                    className="w-full py-3 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {pinBusy ? 'Salvando...' : 'Salvar Senha e Acessar'}
                  </button>
                  {pinResetMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setPinResetMode(false);
                        setPinError(null);
                      }}
                      className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Voltar para digitar senha
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onTabChange('orders')}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Voltar para Pedidos
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleUnlockWithPassword} className="space-y-4">
                <div className="text-center">
                  <span className="inline-block px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-[#E11D23] text-[11px] font-extrabold uppercase tracking-wider mb-2">
                    Área Protegida
                  </span>
                  <h2 className="text-xl font-extrabold text-slate-900">
                    Acessar {PROTECTED_TAB_LABELS[activeTab]}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                    Digite a senha administrativa para liberar as abas de gestão e financeiro.
                  </p>
                </div>

                {pinError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                    {pinError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Senha Administrativa
                  </label>
                  <div className="relative">
                    <input
                      type={showPinInput ? 'text' : 'password'}
                      autoFocus
                      required
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="Digite sua senha"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPinInput((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPinInput ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPinInput ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <button
                    type="submit"
                    disabled={pinBusy}
                    className="w-full py-3 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
                  >
                    <Unlock className="w-4 h-4" />
                    {pinBusy ? 'Verificando...' : 'Desbloquear Acesso'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onTabChange('orders')}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Voltar para Pedidos
                  </button>
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={() => void handleGoogleRecoveryForPin()}
                    className="w-full py-2 px-3 text-xs font-semibold text-[#23388F] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    Esqueci a senha (reautenticar com Google)
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : (
        <>

      {/* TAB 1: CONTROLE DE PEDIDOS */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                Controle de Pedidos em Tempo Real
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Os insumos são baixados automaticamente no pedido (com estorno automático em caso de cancelamento).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
                <button
                  type="button"
                  onClick={() => setOrderFilter('active')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    orderFilter === 'active' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Em Andamento
                </button>
                <button
                  type="button"
                  onClick={() => setOrderFilter('finished_today')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    orderFilter === 'finished_today'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600'
                  }`}
                >
                  Finalizados no Dia ({openFinishedOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOrderFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    orderFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Todos ({orders.length})
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPrinterSettingsOpen(true)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                title={`Impressora padrão: ${printerConfig.printerName}`}
              >
                <Settings2 className="w-4 h-4 text-[#23388F]" />
                <span>Impressora ({getPaperSizeLabel(printerConfig.paperSize)})</span>
              </button>
              <button
                type="button"
                onClick={handleToggleAutoPrint}
                className={`px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  autoPrintEnabled
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
                title="Abrir e imprimir automaticamente o cupom ao confirmar um pedido"
              >
                <Printer className="w-4 h-4" />
                <span>Impressão Auto: {autoPrintEnabled ? 'ON' : 'OFF'}</span>
              </button>
              <button
                type="button"
                onClick={() => onTabChange('cash_closing')}
                className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
              >
                <Wallet className="w-4 h-4" />
                Fechar Caixa ({openFinishedOrders.length})
              </button>
            </div>
          </div>

          {/* Search & Filters for Orders */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Buscar pedido por #número, cliente, telefone, endereço, mesa, motoboy ou item..."
                className="w-full pl-10 pr-8 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
              />
              {orderSearch && (
                <button
                  type="button"
                  onClick={() => setOrderSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Limpar busca de pedidos"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {[
                  { id: 'all' as const, label: 'Todos Tipos' },
                  { id: 'entrega' as const, label: 'Entrega' },
                  { id: 'balcao' as const, label: 'Balcão / Mesa' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOrderFulfillmentFilter(opt.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      orderFulfillmentFilter === opt.id
                        ? 'bg-white text-[#23388F] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <select
                value={orderStatusFilter}
                onChange={(e) => setOrderStatusFilter(e.target.value as 'all' | OrderStatus)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                aria-label="Filtrar pedidos por status"
              >
                <option value="all">Todos Status</option>
                <option value="pendente">Pendente</option>
                <option value="confirmado">Confirmado</option>
                <option value="preparo">Em Preparo</option>
                <option value="pronto">Pronto</option>
                <option value="saiu_para_entrega">Saiu p/ Entrega</option>
                <option value="entregue">Entregue</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
          </div>

          {sortedOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-500">
              Nenhum pedido encontrado nesta visualização.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {sortedOrders.map((order) => (
                <div
                  key={order.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono-num font-extrabold text-slate-900 text-sm">
                            #{order.orderNumber}
                          </span>
                          {order.fulfillmentType === 'balcao' && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold">
                              {order.tableNumber
                                ? `Mesa ${order.tableNumber}`
                                : 'Retirar no Balcão'}
                            </span>
                          )}
                          <span>·</span>
                          <span className="font-semibold uppercase text-[#23388F]">
                            {order.status.replace(/_/g, ' ')}
                          </span>
                          {order.stockDeducted && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-700 font-semibold">
                                Insumos baixados
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-slate-900 mt-1">
                          {order.customerName}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {order.deliveryAddress} · {order.customerPhone}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-base font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(order.total)}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono-num">
                          Custo prod.: {formatCurrency(order.estimatedProductionCost)}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-sm">
                      {order.items.map((it, idx) => (
                        <div key={idx} className="text-slate-700">
                          <span className="font-semibold text-slate-900">
                            {it.quantity}x {it.name}
                          </span>
                          {it.removedIngredients.length > 0 && (
                            <span className="text-xs text-red-600 ml-1.5">
                              (Sem {it.removedIngredients.join(', ')})
                            </span>
                          )}
                          {it.addedExtras.length > 0 && (
                            <span className="text-xs text-emerald-700 ml-1.5">
                              (+ {it.addedExtras.map((e) => e.name).join(', ')})
                            </span>
                          )}
                          {it.notes && (
                            <p className="text-xs text-slate-500 mt-0.5 pl-2">
                              Obs item: {it.notes}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    {order.notes && order.notes.trim() && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                        <strong className="font-bold">Observação do pedido:</strong>{' '}
                        {order.notes}
                      </div>
                    )}

                    {reviewsByOrderId[order.id] && (
                      <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[#23388F] flex items-center gap-1">
                            Avaliação do Cliente:
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-amber-500 font-bold">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star
                                key={star}
                                className={`w-3.5 h-3.5 ${
                                  star <= reviewsByOrderId[order.id].rating
                                    ? 'fill-amber-400 text-amber-500'
                                    : 'text-slate-300'
                                }`}
                              />
                            ))}
                            <span className="ml-1 text-slate-800 font-mono-num">
                              {reviewsByOrderId[order.id].rating}/5
                            </span>
                          </span>
                        </div>
                        {reviewsByOrderId[order.id].comment && (
                          <p className="text-slate-700 italic">
                            &ldquo;{reviewsByOrderId[order.id].comment}&rdquo;
                          </p>
                        )}
                      </div>
                    )}

                    <div className="text-xs text-slate-600 flex flex-wrap gap-3 pt-1">
                      <span>
                        Pagamento:{' '}
                        {order.paymentPending
                          ? 'NO FINAL (BALCÃO)'
                          : order.paymentMethod.toUpperCase()}
                        {order.paymentMethod === 'pix' && (
                          <span
                            className={`ml-1 font-semibold ${
                              order.pixPaid ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            ({order.pixPaid ? 'Pix Pago' : 'Aguardando Pix'})
                          </span>
                        )}
                      </span>
                      {order.needsChange && (
                        <span className="text-amber-700 font-semibold">
                          · Troco: {formatCurrency(order.changeAmount)} (p/ {formatCurrency(order.changeFor)})
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                    {order.status === 'pendente' && (
                      <button
                        type="button"
                        disabled={processingOrderId === order.id}
                        onClick={() => handleConfirmOrder(order)}
                        className={`px-4 py-2 rounded-xl text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                          order.paymentMethod === 'pix'
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-[#E11D23] hover:bg-[#c5161c]'
                        }`}
                      >
                        {order.paymentMethod === 'pix'
                          ? 'Confirmar Pagamento Pix → Na Chapa'
                          : 'Confirmar Pedido → Na Chapa'}
                      </button>
                    )}
                    {order.status === 'confirmado' && (
                      <button
                        type="button"
                        disabled={processingOrderId === order.id}
                        onClick={() => handleAdvanceStatus(order, 'preparo')}
                        className="px-4 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        Iniciar Preparo na Chapa
                      </button>
                    )}
                    {order.status === 'preparo' && order.fulfillmentType === 'balcao' && (
                      <button
                        type="button"
                        disabled={processingOrderId === order.id}
                        onClick={() => handleAdvanceStatus(order, 'pronto')}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        Marcar Pronto (Balcão)
                      </button>
                    )}
                    {order.status === 'preparo' && order.fulfillmentType !== 'balcao' && (
                      <span className="px-3 py-1.5 rounded-xl bg-blue-50 text-[#23388F] text-xs font-semibold">
                        Aguardando motoboy coletar (vai direto p/ Pronto e Em Rota)
                      </span>
                    )}
                    {(order.status === 'pronto' || order.status === 'saiu_para_entrega') && (
                      <button
                        type="button"
                        disabled={processingOrderId === order.id}
                        onClick={() => handleAdvanceStatus(order, 'entregue')}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        Finalizar Pedido (Entregue)
                      </button>
                    )}
                    {!['entregue', 'cancelado'].includes(order.status) && (
                      <button
                        type="button"
                        disabled={processingOrderId === order.id}
                        onClick={() => handleAdvanceStatus(order, 'cancelado')}
                        className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:text-red-600 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPrintPayload({ type: 'order', order })}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Cupom 80mm
                    </button>
                    {order.status === 'entregue' && !order.cashClosingId && (
                      <button
                        type="button"
                        onClick={() => onTabChange('cash_closing')}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 text-[#23388F] hover:bg-blue-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        Disponível p/ Fechar Caixa
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: ROTAS PRÓXIMAS */}
      {activeTab === 'nearby_routes' && (
        <NearbyRoutesPanel
          mode="admin"
          account={account}
          orders={orders}
          financeSettings={financeSettings}
          onNotifyToast={onNotifyToast}
        />
      )}

      {/* TAB: FECHAR CAIXA — CAIXA GERAL + MOTOBOYS CADASTRADOS + BALCÃO DE ATENDIMENTOS */}
      {activeTab === 'cash_closing' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                Fechamento de Caixa — Caixa Geral, Motoboys &amp; Balcão
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Veja o Caixa Geral com todos os pedidos atendidos no período ou selecione um Motoboy cadastrado em Contas e Cargos / Balcão de Atendimentos.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-left sm:text-right bg-white border border-slate-200 rounded-xl px-4 py-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase">
                  Total Geral em Aberto (Cadastrados)
                </span>
                <p className="text-lg font-extrabold text-[#23388F] font-mono-num">
                  {validOpenFinishedOrders.length} pedido(s) · {formatCurrency(totalAllOpenSales)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportCashClosingToExcel({
                    selectedMotoboyName: selectedClosingGroup?.motoboyName || 'Caixa Geral',
                    orders: selectedClosingGroup?.orders || [],
                    expenses: selectedClosingGroup?.expenses || [],
                    adjustments: selectedClosingGroup?.adjustments || [],
                    ingredientsConsumed: selectedClosingSummary.ingredientsConsumed,
                    summary: selectedClosingSummary,
                    cashClosings: sortedCashClosings,
                  });
                  onNotifyToast(
                    'Excel Gerado!',
                    'Relatório de Fechamento de Caixa baixado em .xlsx.'
                  );
                }}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Download Excel
              </button>
            </div>
          </div>

          {/* Botão de Acionamento — Alteração no Caixa (Margem de Lucro / Estoque) */}
          <div
            className={`border rounded-2xl p-4 sm:p-5 transition-colors ${
              isCashAlterationActive
                ? 'bg-emerald-50/70 border-emerald-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                    isCashAlterationActive
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-100 text-slate-600 border-slate-300'
                  }`}
                >
                  <Power className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Alteração no Caixa (Margem de Lucro / Estoque)
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold ${
                        isCashAlterationActive
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {isCashAlterationActive ? 'ATIVADA' : 'DESATIVADA'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {isCashAlterationActive
                      ? 'Ativado: o painel de alterações no caixa fica liberado e reflete nas abas marcadas ao lado.'
                      : 'Desativado: o painel de alterações no caixa fica oculto e não conta em Margem & Lucro, Estoque nem nas outras abas.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={isCashAlterationActive}
                  disabled={savingCashToggle}
                  onClick={() =>
                    void handleToggleCashAlterationSettings({
                      cashAlterationEnabled: !isCashAlterationActive,
                    })
                  }
                  className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors shadow-xs disabled:opacity-60 ${
                    isCashAlterationActive
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-[#23388F] hover:bg-[#1a2c73] text-white'
                  }`}
                >
                  <Power className="w-4 h-4" />
                  {savingCashToggle
                    ? 'Salvando...'
                    : isCashAlterationActive
                    ? 'Alteração Ativada (Clique p/ Desativar)'
                    : 'Ativar Alteração no Caixa'}
                </button>

                {isCashAlterationActive && (
                  <>
                    <button
                      type="button"
                      disabled={savingCashToggle}
                      onClick={() =>
                        void handleToggleCashAlterationSettings({
                          cashAffectProfitMargin: !cashAffectProfitMarginDraft,
                        })
                      }
                      className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        isCashProfitMarginActive
                          ? 'bg-white border-emerald-500 text-emerald-800 shadow-xs'
                          : 'bg-slate-100 border-slate-300 text-slate-600'
                      }`}
                    >
                      {isCashProfitMarginActive ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <X className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Contar em Margem &amp; Lucro
                    </button>

                    <button
                      type="button"
                      disabled={savingCashToggle}
                      onClick={() =>
                        void handleToggleCashAlterationSettings({
                          cashAffectStock: !cashAffectStockDraft,
                        })
                      }
                      className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        isCashStockActive
                          ? 'bg-white border-emerald-500 text-emerald-800 shadow-xs'
                          : 'bg-slate-100 border-slate-300 text-slate-600'
                      }`}
                    >
                      {isCashStockActive ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <X className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Alterar Estoque
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Filtro por Dia / Mês / Ano + Limpeza de Registros Sem Cadastro */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#23388F]" />
                <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                  Filtrar Caixa por Dia / Mês / Ano:
                </span>
                <span className="text-xs font-semibold text-[#23388F] bg-blue-50 px-2.5 py-0.5 rounded-lg">
                  {closingDateFilterLabel}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const [y, m, d] = todayKey.split('-');
                    setClosingUseTodayPreset(true);
                    setClosingYearFilter(y);
                    setClosingMonthFilter(m);
                    setClosingDayFilter(d);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    closingUseTodayPreset
                      ? 'bg-[#23388F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Hoje
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const [y, m] = todayKey.split('-');
                    setClosingUseTodayPreset(false);
                    setClosingYearFilter(y);
                    setClosingMonthFilter(m);
                    setClosingDayFilter('all');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    !closingUseTodayPreset &&
                    closingDayFilter === 'all' &&
                    closingMonthFilter === todayKey.split('-')[1] &&
                    closingYearFilter === todayKey.split('-')[0]
                      ? 'bg-[#23388F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Este Mês
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const [y] = todayKey.split('-');
                    setClosingUseTodayPreset(false);
                    setClosingYearFilter(y);
                    setClosingMonthFilter('all');
                    setClosingDayFilter('all');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    !closingUseTodayPreset &&
                    closingDayFilter === 'all' &&
                    closingMonthFilter === 'all' &&
                    closingYearFilter === todayKey.split('-')[0]
                      ? 'bg-[#23388F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Este Ano
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClosingUseTodayPreset(false);
                    setClosingYearFilter('all');
                    setClosingMonthFilter('all');
                    setClosingDayFilter('all');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    !closingUseTodayPreset &&
                    closingDayFilter === 'all' &&
                    closingMonthFilter === 'all' &&
                    closingYearFilter === 'all'
                      ? 'bg-[#23388F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Todos
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Dia
                </label>
                <select
                  value={closingUseTodayPreset ? todayKey.split('-')[2] : closingDayFilter}
                  onChange={(e) => {
                    setClosingUseTodayPreset(false);
                    setClosingDayFilter(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 cursor-pointer"
                >
                  <option value="all">Todos os dias</option>
                  {Array.from({ length: 31 }, (_, idx) => {
                    const val = String(idx + 1).padStart(2, '0');
                    return (
                      <option key={val} value={val}>
                        Dia {val}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Mês
                </label>
                <select
                  value={closingUseTodayPreset ? todayKey.split('-')[1] : closingMonthFilter}
                  onChange={(e) => {
                    setClosingUseTodayPreset(false);
                    setClosingMonthFilter(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 cursor-pointer"
                >
                  <option value="all">Todos os meses</option>
                  {[
                    { v: '01', n: 'Janeiro' },
                    { v: '02', n: 'Fevereiro' },
                    { v: '03', n: 'Março' },
                    { v: '04', n: 'Abril' },
                    { v: '05', n: 'Maio' },
                    { v: '06', n: 'Junho' },
                    { v: '07', n: 'Julho' },
                    { v: '08', n: 'Agosto' },
                    { v: '09', n: 'Setembro' },
                    { v: '10', n: 'Outubro' },
                    { v: '11', n: 'Novembro' },
                    { v: '12', n: 'Dezembro' },
                  ].map((m) => (
                    <option key={m.v} value={m.v}>
                      {m.v} - {m.n}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Ano
                </label>
                <select
                  value={closingUseTodayPreset ? todayKey.split('-')[0] : closingYearFilter}
                  onChange={(e) => {
                    setClosingUseTodayPreset(false);
                    setClosingYearFilter(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 cursor-pointer"
                >
                  <option value="all">Todos os anos</option>
                  {closingAvailableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {orphanCashRecords.totalCount > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950 space-y-0.5">
                  <p className="font-extrabold">
                    Encontrados {orphanCashRecords.totalCount} registro(s) antigos de contas que não existem mais em Contas e Cargos
                  </p>
                  <p className="text-amber-900">
                    Contas ocultadas automaticamente: <strong>{orphanCashRecords.names.join(', ')}</strong>. Limpe esses registros órfãos do banco de dados quando desejar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={purgingOrphanCash}
                onClick={async () => {
                  setPurgingOrphanCash(true);
                  try {
                    const res = await purgeUnregisteredCashData(
                      users.map((u) => u.uid)
                    );
                    onNotifyToast(
                      'Registros sem cadastro limpos!',
                      `${res.deletedOrders} pedido(s) e ${res.deletedExpenses} nota(s) antigos removidos.`
                    );
                  } finally {
                    setPurgingOrphanCash(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {purgingOrphanCash
                  ? 'Limpando...'
                  : `Limpar Sem Cadastro (${orphanCashRecords.totalCount})`}
              </button>
            </div>
          )}

          {/* Caixa Geral, Motoboys Cadastrados & Balcão Cards Grid */}
          <div className="space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#23388F]" />
              Caixa Geral, Motoboys Cadastrados e Balcão de Atendimentos
            </h3>

            {motoboyClosingGroups.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                Nenhum motoboy ou atendimento de balcão finalizado para o período selecionado.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {motoboyClosingGroups.map((group) => {
                  const isSelected = selectedClosingGroup?.motoboyId === group.motoboyId;
                  const hasOpenItems =
                    group.openOrders.length > 0 || group.openExpenses.length > 0;
                  const hasPeriodOrders = group.orders.length > 0 || group.expenses.length > 0;
                  return (
                    <button
                      key={group.motoboyId}
                      type="button"
                      onClick={() => setSelectedClosingMotoboyId(group.motoboyId)}
                      className={`text-left bg-white border rounded-2xl p-4 transition-all cursor-pointer space-y-3 ${
                        isSelected
                          ? 'border-[#23388F] ring-2 ring-[#23388F]/20 shadow-sm'
                          : group.isGeneral
                          ? 'border-blue-200 bg-blue-50/30 hover:border-blue-300'
                          : group.isBalcao
                          ? 'border-emerald-200 hover:border-emerald-300'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                              group.isGeneral
                                ? 'bg-[#23388F] text-white'
                                : group.isBalcao
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-blue-50 text-[#23388F]'
                            }`}
                          >
                            {group.isGeneral ? (
                              <Layers className="w-4 h-4" />
                            ) : group.isBalcao ? (
                              <Store className="w-4 h-4" />
                            ) : (
                              <Truck className="w-4 h-4" />
                            )}
                          </div>
                          <div>
                            <p className="text-sm font-extrabold text-slate-900">
                              {group.motoboyName}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {group.orders.length} pedido(s) atendido(s)
                              {group.isGeneral
                                ? ' · Delivery + Balcão'
                                : group.isBalcao
                                ? ' · Mesas & Balcão'
                                : ''}
                              {group.expenses.length > 0
                                ? ` · ${group.expenses.length} nota(s)`
                                : ''}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                            isSelected
                              ? 'bg-[#23388F] text-white'
                              : hasOpenItems
                              ? 'bg-emerald-50 text-emerald-700'
                              : hasPeriodOrders
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {isSelected
                            ? 'Selecionado'
                            : hasOpenItems
                            ? `${group.openOrders.length} em aberto`
                            : hasPeriodOrders
                            ? 'Caixa Fechado'
                            : group.isGeneral
                            ? 'Sem pedidos'
                            : group.isBalcao
                            ? 'Sem pedidos'
                            : 'Sem entregas'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                        <span className="text-slate-600 font-semibold">
                          {group.isGeneral
                            ? 'Total Geral do Período'
                            : group.isBalcao
                            ? 'Total Balcão'
                            : 'Total Entregas'}
                        </span>
                        <span className="font-mono-num font-extrabold text-emerald-700 text-sm">
                          {formatCurrency(group.ordersTotal)}
                        </span>
                      </div>

                      {group.openOrders.length > 0 &&
                        group.openOrders.length < group.orders.length && (
                          <div className="text-[11px] text-[#23388F] font-semibold flex justify-between pt-1 border-t border-slate-100">
                            <span>Restante em aberto para fechar:</span>
                            <span className="font-mono-num">
                              {group.openOrders.length} ped. · {formatCurrency(group.openOrdersTotal)}
                            </span>
                          </div>
                        )}

                      {(group.pocketExpenses > 0 || group.companyExpenses > 0) && (
                        <div className="text-[11px] space-y-1 pt-1 border-t border-slate-100">
                          {group.pocketExpenses > 0 && (
                            <div className="flex justify-between text-amber-800 font-semibold">
                              <span>Próprio Bolso (Reembolsar):</span>
                              <span className="font-mono-num">
                                {formatCurrency(group.pocketExpenses)}
                              </span>
                            </div>
                          )}
                          {group.companyExpenses > 0 && (
                            <div className="flex justify-between text-[#23388F] font-semibold">
                              <span>Caixa da Empresa:</span>
                              <span className="font-mono-num">
                                {formatCurrency(group.companyExpenses)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Cash Closing Panel for Selected Group (Caixa Geral, Motoboy or Balcão) */}
          {selectedClosingGroup && (
            <div className="bg-white border-2 border-[#23388F] rounded-2xl p-5 sm:p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                    <ClipboardCheck className="w-5 h-5 text-[#E11D23]" />
                    {selectedClosingGroup.isGeneral
                      ? `Conferência & Fechamento — ${selectedClosingGroup.motoboyName}`
                      : `Fechar Caixa Individual — ${selectedClosingGroup.motoboyName}`}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Período: <strong>{closingDateFilterLabel}</strong> ·{' '}
                    <strong>{selectedClosingGroup.motoboyName}</strong> ({selectedClosingGroup.openOrders.length} em aberto de {selectedClosingGroup.orders.length} atendidos).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <span className="px-3 py-1.5 rounded-lg bg-blue-50 text-[#23388F] text-xs font-extrabold font-mono-num">
                    {selectedClosingGroup.orders.length} pedido(s) · {selectedClosingGroup.expenses.length} nota(s)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPrintPayload({
                        type: 'closing',
                        title: `Fechamento de Caixa — ${selectedClosingGroup.motoboyName}`,
                        dateLabel: `${closingDateFilterLabel} (${new Date().toLocaleString('pt-BR')})`,
                        closedByName: account.privateInfo?.fullName || account.displayName,
                        motoboyName: selectedClosingGroup.motoboyName,
                        orderNumbers: selectedClosingGroup.orders.map((o) => o.orderNumber),
                        grossSales: selectedClosingSummary.grossSales,
                        deliveryFeesTotal: selectedClosingSummary.deliveryFeesTotal,
                        totalIngredientsCost: selectedClosingSummary.totalIngredientsCost,
                        motoboyCompanyExpenses: selectedClosingSummary.motoboyCompanyExpenses,
                        motoboyPocketExpenses: selectedClosingSummary.motoboyPocketExpenses,
                        manualAdjustmentTotal: selectedClosingSummary.manualAdjustmentTotal,
                        netCashTotal: selectedClosingSummary.netCashTotal,
                        ingredientsConsumed: selectedClosingSummary.ingredientsConsumed,
                        orders: selectedClosingGroup.orders,
                        notes: closingNotes || undefined,
                      })
                    }
                    className="px-3.5 py-1.5 rounded-xl border border-[#23388F] bg-white hover:bg-blue-50 text-[#23388F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Resumo PDF / Imprimir
                  </button>
                </div>
              </div>

              {/* 1. Pedidos Atendidos (Números e Valores) */}
              <div className="space-y-3">
                <h4 className="text-xs font-extrabold text-slate-700 uppercase">
                  Pedidos Atendidos — {selectedClosingGroup.motoboyName} ({selectedClosingGroup.orders.length})
                </h4>
                {selectedClosingGroup.orders.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 px-4 rounded-xl bg-slate-50 border border-slate-200">
                    {selectedClosingGroup.isGeneral
                      ? 'Nenhum pedido finalizado encontrado no período selecionado.'
                      : selectedClosingGroup.isBalcao
                      ? 'O Balcão de Atendimentos não possui pedidos finalizados neste período.'
                      : 'Este motoboy não possui pedidos finalizados neste período.'}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {selectedClosingGroup.orders.map((o) => (
                        <div
                          key={o.id}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-mono-num flex items-center gap-2 ${
                            o.cashClosingId
                              ? 'bg-slate-100 border-slate-200 text-slate-600'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <span className="font-extrabold text-slate-900">
                            #{o.orderNumber}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-bold text-emerald-700">
                            {formatCurrency(o.total)}
                          </span>
                          <span className="text-[10px] uppercase text-slate-500">
                            ({o.paymentMethod})
                          </span>
                          {o.cashClosingId && (
                            <span className="text-[10px] font-bold text-slate-500">
                              [Fechado]
                            </span>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {selectedClosingGroup.orders.map((o) => (
                        <div
                          key={o.id}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-num font-extrabold text-sm text-slate-900">
                              Pedido #{o.orderNumber}
                              {o.tableNumber ? ` · Mesa ${o.tableNumber}` : ''}
                            </span>
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  o.cashClosingId
                                    ? 'bg-slate-200 text-slate-700'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {o.cashClosingId ? 'Caixa Fechado' : 'Em Aberto'}
                              </span>
                              <span className="font-mono-num font-extrabold text-sm text-emerald-700">
                                {formatCurrency(o.total)}
                              </span>
                            </div>
                          </div>
                          <p className="text-xs font-semibold text-slate-800">
                            {o.customerName}
                            {o.motoboyName ? ` · Entregador: ${o.motoboyName}` : ''}
                            {o.attendantName ? ` · Atendente: ${o.attendantName}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-600">{o.deliveryAddress}</p>
                          <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2 pt-1">
                            <span className="uppercase font-semibold shrink-0">
                              {o.paymentMethod}
                            </span>
                            <span className="text-right">
                              {o.items.map((it) => `${it.quantity}x ${it.name}`).join(', ')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-semibold">Pix</span>
                    <p className="text-sm font-extrabold font-mono-num text-slate-900 mt-0.5">
                      {formatCurrency(selectedClosingSummary.pixTotal)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-semibold">Cartão</span>
                    <p className="text-sm font-extrabold font-mono-num text-slate-900 mt-0.5">
                      {formatCurrency(selectedClosingSummary.cardTotal)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-semibold">Dinheiro</span>
                    <p className="text-sm font-extrabold font-mono-num text-slate-900 mt-0.5">
                      {formatCurrency(selectedClosingSummary.cashTotal)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-semibold">Taxas Entrega</span>
                    <p className="text-sm font-extrabold font-mono-num text-slate-900 mt-0.5">
                      {formatCurrency(selectedClosingSummary.deliveryFeesTotal)}
                    </p>
                  </div>
                </div>
              </div>

              {/* 2. O que foi gasto de ingredientes do estoque */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-extrabold text-slate-700 uppercase">
                  O que foi gasto de ingredientes do estoque ({selectedClosingGroup.motoboyName})
                </h4>
                {selectedClosingSummary.ingredientsConsumed.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhum consumo de estoque apurado para os pedidos de {selectedClosingGroup.motoboyName} neste período.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                          <th className="py-2.5 px-3.5">Ingrediente / Insumo</th>
                          <th className="py-2.5 px-3.5 text-right">Qtd Gasta</th>
                          <th className="py-2.5 px-3.5 text-right">Custo Estimado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedClosingSummary.ingredientsConsumed.map((ing) => (
                          <tr key={ing.inventoryItemId}>
                            <td className="py-2 px-3.5 font-semibold text-slate-800">
                              {ing.name}
                            </td>
                            <td className="py-2 px-3.5 text-right font-mono-num text-slate-700">
                              {ing.totalAmount} {ing.unit}
                            </td>
                            <td className="py-2 px-3.5 text-right font-mono-num font-bold text-amber-700">
                              {formatCurrency(ing.totalCost)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 3. Notas / Gastos deste Motoboy ou Geral */}
              {selectedClosingGroup.expenses.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <h4 className="text-xs font-extrabold text-slate-700 uppercase flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5 text-[#E11D23]" />
                    Notas / Gastos ({selectedClosingGroup.expenses.length})
                  </h4>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {selectedClosingGroup.expenses.map((exp) => (
                      <div
                        key={exp.id}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          {exp.receiptPhotoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomReceiptPhotoUrl(exp.receiptPhotoUrl || null)
                              }
                              className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 shrink-0 cursor-pointer"
                              title="Ver foto da nota"
                            >
                              <img
                                src={exp.receiptPhotoUrl}
                                alt={exp.description}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          )}
                          <div>
                            <span className="font-semibold text-slate-900">
                              {exp.description}
                            </span>
                            {selectedClosingGroup.isGeneral && (
                              <span className="ml-1.5 text-[11px] font-bold text-slate-600">
                                ({exp.motoboyName})
                              </span>
                            )}
                            <span
                              className={`ml-2 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                exp.paymentSource === 'proprio_bolso'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-blue-50 text-[#23388F]'
                              }`}
                            >
                              {exp.paymentSource === 'proprio_bolso'
                                ? 'Próprio Bolso (Reembolsar)'
                                : 'Caixa da Empresa'}
                            </span>
                            {exp.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">{exp.notes}</p>
                            )}
                          </div>
                        </div>
                        <span className="font-mono-num font-extrabold text-slate-900">
                          {formatCurrency(exp.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3B. Alterações Manuais no Caixa (Acréscimos, Descontos & Ajustes) */}
              {(isCashAlterationActive || selectedClosingGroup.adjustments.length > 0) && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold text-slate-700 uppercase flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#23388F]" />
                      Alterações no Caixa — {selectedClosingGroup.motoboyName} (
                      {selectedClosingGroup.adjustments.length})
                    </h4>
                    {isCashAlterationActive && (
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {`Sincronização ativa (${
                          [
                            isCashProfitMarginActive ? 'Margem & Lucro' : null,
                            isCashStockActive ? 'Estoque' : null,
                          ]
                            .filter(Boolean)
                            .join(' + ') || 'Somente Caixa'
                        })`}
                      </span>
                    )}
                  </div>

                  {isCashAlterationActive && (
                    <form
                      onSubmit={handleCreateCashAdjustment}
                      className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Tipo
                          </label>
                          <select
                            value={adjType}
                            onChange={(e) => {
                              const next = e.target.value as CashAdjustmentType;
                              setAdjType(next);
                              setAdjStockDirection(next === 'desconto' ? 'saida' : 'entrada');
                            }}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                          >
                            <option value="acrescimo">Acréscimo (+ no Caixa)</option>
                            <option value="desconto">Desconto (- no Caixa)</option>
                          </select>
                        </div>

                        <div className="lg:col-span-2">
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Descrição da Alteração
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={200}
                            value={adjDescription}
                            onChange={(e) => setAdjDescription(e.target.value)}
                            placeholder="Ex: Venda balcão extra, cortesia, ajuste de troco..."
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Valor no Caixa (R$)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={adjAmountInput}
                            onChange={(e) => setAdjAmountInput(e.target.value)}
                            placeholder="0,00"
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Data
                          </label>
                          <input
                            type="date"
                            value={adjDateKey}
                            onChange={(e) => setAdjDateKey(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Custo CMV (R$, opcional)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={adjCostDeltaInput}
                            onChange={(e) => setAdjCostDeltaInput(e.target.value)}
                            placeholder="0,00"
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Insumo Estoque (opcional)
                          </label>
                          <select
                            value={adjInventoryItemId}
                            disabled={!isCashStockActive}
                            onChange={(e) => setAdjInventoryItemId(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs disabled:opacity-50"
                          >
                            <option value="">
                              {isCashStockActive
                                ? 'Sem alteração de estoque'
                                : 'Estoque desativado no botão'}
                            </option>
                            {inventory.map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {inv.name} ({inv.unit})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Qtd Estoque ({adjInventoryItemId ? inventoryMap[adjInventoryItemId]?.unit || '' : 'un/kg'})
                          </label>
                          <div className="flex gap-1.5">
                            <select
                              value={adjStockDirection}
                              disabled={!isCashStockActive || !adjInventoryItemId}
                              onChange={(e) =>
                                setAdjStockDirection(e.target.value as 'saida' | 'entrada')
                              }
                              className="px-2 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold disabled:opacity-50"
                            >
                              <option value="saida">Saída (-)</option>
                              <option value="entrada">Entrada (+)</option>
                            </select>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              disabled={!isCashStockActive || !adjInventoryItemId}
                              value={adjStockQtyInput}
                              onChange={(e) => setAdjStockQtyInput(e.target.value)}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono-num disabled:opacity-50"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={savingCashAdjustment}
                          className="px-4 py-2 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 h-[34px]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {savingCashAdjustment ? 'Salvando...' : 'Lançar Alteração'}
                        </button>
                      </div>
                    </form>
                  )}

                  {selectedClosingGroup.adjustments.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                      {selectedClosingGroup.adjustments.map((adj) => {
                        const signedVal =
                          adj.adjustmentType === 'acrescimo' ? adj.amount : -adj.amount;
                        return (
                          <div
                            key={adj.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                    adj.adjustmentType === 'acrescimo'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-red-50 text-[#E11D23] border border-red-200'
                                  }`}
                                >
                                  {adj.adjustmentType === 'acrescimo'
                                    ? 'Acréscimo (+)'
                                    : 'Desconto (-)'}
                                </span>
                                <span className="font-bold text-slate-900">
                                  {adj.description}
                                </span>
                                {selectedClosingGroup.isGeneral && (
                                  <span className="text-[11px] text-slate-500">
                                    ({adj.targetGroupName})
                                  </span>
                                )}
                                {adj.cashClosingId && (
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                                    Fechado
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                <span className="font-mono-num">{adj.dateKey}</span>
                                {adj.appliedToProfitMargin && isCashProfitMarginActive ? (
                                  <span className="text-emerald-700 font-semibold">
                                    · Conta em Margem &amp; Lucro
                                  </span>
                                ) : (
                                  <span>· Isolado no Caixa (não conta nas outras abas)</span>
                                )}
                                {adj.appliedToStock && adj.inventoryItemName && (
                                  <span className="text-[#23388F] font-semibold">
                                    · Estoque: {adj.inventoryItemName} (
                                    {(adj.stockDelta || 0) > 0 ? '+' : ''}
                                    {adj.stockDelta} {adj.inventoryUnit})
                                  </span>
                                )}
                                {adj.costDelta !== 0 && (
                                  <span className="text-amber-700 font-mono-num">
                                    · CMV {adj.costDelta > 0 ? '+' : ''}
                                    {formatCurrency(adj.costDelta)}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-3 self-end sm:self-center">
                              <span
                                className={`font-mono-num font-extrabold text-sm ${
                                  signedVal >= 0 ? 'text-emerald-700' : 'text-[#E11D23]'
                                }`}
                              >
                                {signedVal >= 0 ? '+' : ''}
                                {formatCurrency(signedVal)}
                              </span>
                              <button
                                type="button"
                                disabled={deletingCashAdjustmentId === adj.id}
                                onClick={() => void handleDeleteCashAdjustment(adj)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#E11D23] hover:bg-red-50 cursor-pointer disabled:opacity-50"
                                title="Excluir alteração"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 4. Valor Total Final & Botão Fechar Caixa */}
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-xs text-slate-600 font-semibold">
                      Total Bruto dos Pedidos
                    </p>
                    <p className="text-xl font-extrabold font-mono-num text-slate-900 mt-1">
                      {formatCurrency(selectedClosingSummary.grossSales)}
                    </p>
                    {selectedClosingSummary.manualAdjustmentTotal !== 0 && (
                      <p
                        className={`text-[10px] mt-0.5 font-mono-num font-bold ${
                          selectedClosingSummary.manualAdjustmentTotal >= 0
                            ? 'text-emerald-700'
                            : 'text-[#E11D23]'
                        }`}
                      >
                        Alterações caixa:{' '}
                        {selectedClosingSummary.manualAdjustmentTotal >= 0 ? '+' : ''}
                        {formatCurrency(selectedClosingSummary.manualAdjustmentTotal)}
                      </p>
                    )}
                  </div>
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                    <p className="text-xs text-amber-900 font-semibold">
                      Custo Ingredientes do Estoque
                    </p>
                    <p className="text-xl font-extrabold font-mono-num text-amber-700 mt-1">
                      - {formatCurrency(selectedClosingSummary.totalIngredientsCost)}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-red-50 border border-red-200">
                    <p className="text-xs text-red-900 font-semibold">
                      Gastos Motoboy (Caixa + Bolso)
                    </p>
                    <p className="text-xl font-extrabold font-mono-num text-[#E11D23] mt-1">
                      -{' '}
                      {formatCurrency(
                        selectedClosingSummary.motoboyCompanyExpenses +
                          selectedClosingSummary.motoboyPocketExpenses
                      )}
                    </p>
                    <p className="text-[10px] text-red-700 mt-0.5 font-mono-num">
                      Caixa: {formatCurrency(selectedClosingSummary.motoboyCompanyExpenses)} · Bolso:{' '}
                      {formatCurrency(selectedClosingSummary.motoboyPocketExpenses)}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300">
                    <p className="text-xs text-emerald-900 font-bold">
                      Valor Total Final do Caixa
                    </p>
                    <p className="text-xl font-extrabold font-mono-num text-emerald-700 mt-1">
                      {formatCurrency(selectedClosingSummary.netCashTotal)}
                    </p>
                    <p className="text-[10px] text-emerald-800 mt-0.5 font-mono-num">
                      Lucro pós-estoque: {formatCurrency(selectedClosingSummary.netProfitAfterStock)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                  <div className="flex-1">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Observações do Fechamento de {selectedClosingGroup.motoboyName} (opcional)
                    </label>
                    <input
                      type="text"
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder={`Ex: Caixa de ${selectedClosingGroup.motoboyName} conferido sem divergências...`}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={
                      closingCash ||
                      (selectedClosingGroup.openOrders.length === 0 &&
                        selectedClosingGroup.openExpenses.length === 0 &&
                        selectedClosingGroup.openAdjustments.length === 0)
                    }
                    onClick={async () => {
                      if (
                        selectedClosingGroup.openOrders.length === 0 &&
                        selectedClosingGroup.openExpenses.length === 0 &&
                        selectedClosingGroup.openAdjustments.length === 0
                      ) {
                        return;
                      }
                      setClosingCash(true);
                      try {
                        let summariesPayload: CashClosingMotoboySummary[];
                        if (selectedClosingGroup.isGeneral) {
                          const subMap = new Map<string, CashClosingMotoboySummary>();
                          for (const o of selectedClosingGroup.openOrders) {
                            const isBalc = o.fulfillmentType === 'balcao' || !o.motoboyId;
                            const k = isBalc ? 'balcao_local' : (o.motoboyId as string);
                            const name = isBalc
                              ? 'Balcão de Atendimentos'
                              : o.motoboyName || 'Motoboy';
                            const cur = subMap.get(k) || {
                              motoboyId: k,
                              motoboyName: name,
                              ordersCount: 0,
                              ordersTotal: 0,
                              companyExpenses: 0,
                              pocketExpenses: 0,
                            };
                            cur.ordersCount += 1;
                            cur.ordersTotal = Number((cur.ordersTotal + o.total).toFixed(2));
                            subMap.set(k, cur);
                          }
                          for (const exp of selectedClosingGroup.openExpenses) {
                            const cur = subMap.get(exp.motoboyId) || {
                              motoboyId: exp.motoboyId,
                              motoboyName: exp.motoboyName,
                              ordersCount: 0,
                              ordersTotal: 0,
                              companyExpenses: 0,
                              pocketExpenses: 0,
                            };
                            if (exp.paymentSource === 'caixa_empresa') {
                              cur.companyExpenses = Number((cur.companyExpenses + exp.amount).toFixed(2));
                            } else {
                              cur.pocketExpenses = Number((cur.pocketExpenses + exp.amount).toFixed(2));
                            }
                            subMap.set(exp.motoboyId, cur);
                          }
                          summariesPayload = Array.from(subMap.values());
                        } else {
                          summariesPayload = [
                            {
                              motoboyId: selectedClosingGroup.motoboyId,
                              motoboyName: selectedClosingGroup.motoboyName,
                              ordersCount: selectedClosingGroup.openOrders.length,
                              ordersTotal: Number(selectedClosingGroup.openOrdersTotal.toFixed(2)),
                              companyExpenses: Number(
                                selectedClosingGroup.openExpenses
                                  .filter((e) => e.paymentSource === 'caixa_empresa')
                                  .reduce((s, e) => s + e.amount, 0)
                                  .toFixed(2)
                              ),
                              pocketExpenses: Number(
                                selectedClosingGroup.openExpenses
                                  .filter((e) => e.paymentSource === 'proprio_bolso')
                                  .reduce((s, e) => s + e.amount, 0)
                                  .toFixed(2)
                              ),
                            },
                          ];
                        }

                        await closeDailyCashRegister({
                          adminUid: account.uid,
                          adminName:
                            account.privateInfo?.fullName || account.displayName,
                          ordersToClose: selectedClosingGroup.openOrders,
                          expensesToClose: selectedClosingGroup.openExpenses,
                          adjustmentsToClose: selectedClosingGroup.openAdjustments,
                          ingredientsConsumed: selectedClosingOpenSummary.ingredientsConsumed,
                          motoboySummaries: summariesPayload,
                          grossSales: selectedClosingOpenSummary.grossSales,
                          deliveryFeesTotal: selectedClosingOpenSummary.deliveryFeesTotal,
                          totalIngredientsCost: selectedClosingOpenSummary.totalIngredientsCost,
                          motoboyCompanyExpenses:
                            selectedClosingOpenSummary.motoboyCompanyExpenses,
                          motoboyPocketExpenses:
                            selectedClosingOpenSummary.motoboyPocketExpenses,
                          manualAdjustmentTotal:
                            selectedClosingOpenSummary.manualAdjustmentTotal,
                          manualAdjustmentCost:
                            selectedClosingOpenSummary.manualAdjustmentCost,
                          appliedToProfitMargin: isCashProfitMarginActive,
                          appliedToStock: isCashStockActive,
                          netCashTotal: selectedClosingOpenSummary.netCashTotal,
                          notes: closingNotes,
                        });
                        setClosingNotes('');
                        onNotifyToast(
                          `${selectedClosingGroup.motoboyName} Fechado!`,
                          `${selectedClosingGroup.openOrders.length} pedido(s) encerrado(s) no caixa.`
                        );
                      } finally {
                        setClosingCash(false);
                      }
                    }}
                    className="px-6 py-3 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Wallet className="w-4 h-4" />
                    {closingCash
                      ? 'Fechando Caixa...'
                      : selectedClosingGroup.openOrders.length === 0 &&
                        selectedClosingGroup.openExpenses.length === 0 &&
                        selectedClosingGroup.openAdjustments.length === 0
                      ? 'Tudo Fechado no Período'
                      : `Fechar Caixa (${selectedClosingGroup.openOrders.length} em aberto)`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Histórico de Caixas Fechados */}
          {sortedCashClosings.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h3 className="text-base font-extrabold text-slate-900">
                Histórico de Fechamentos de Caixa no Período ({sortedCashClosings.length})
              </h3>
              <div className="space-y-3">
                {sortedCashClosings.map((closing) => {
                  const ms = (closing.createdAt as { toMillis?: () => number })?.toMillis?.();
                  const dateLabel = ms
                    ? new Date(ms).toLocaleString('pt-BR')
                    : 'Recente';
                  const closingTargetName =
                    closing.motoboySummaries.length === 1
                      ? closing.motoboySummaries[0].motoboyName
                      : 'Geral';
                  return (
                    <div
                      key={closing.id}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-extrabold text-slate-900">
                            Fechamento · {closingTargetName} · {dateLabel}
                          </p>
                          <p className="text-xs text-slate-600">
                            Por {closing.closedByName} · {closing.totalOrdersCount} pedido(s):{' '}
                            <span className="font-mono-num font-semibold">
                              {closing.orderNumbers.map((n) => `#${n}`).join(', ') || 'Sem pedidos'}
                            </span>
                          </p>
                        </div>
                        <div className="text-left sm:text-right">
                          <p className="text-base font-extrabold text-emerald-700 font-mono-num">
                            Total Final: {formatCurrency(closing.netCashTotal)}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono-num">
                            Bruto: {formatCurrency(closing.grossSales)} · Insumos:{' '}
                            {formatCurrency(closing.totalIngredientsCost)}
                          </p>
                        </div>
                      </div>
                      {closing.motoboySummaries.length > 0 && (
                        <div className="text-xs text-slate-600 flex flex-wrap gap-2 pt-1">
                          {closing.motoboySummaries.map((m) => (
                            <span
                              key={m.motoboyId}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200"
                            >
                              {m.motoboyName}: {m.ordersCount} ped. ({formatCurrency(m.ordersTotal)})
                            </span>
                          ))}
                        </div>
                      )}
                      {closing.notes && (
                        <p className="text-xs text-slate-500 italic">
                          Obs: {closing.notes}
                        </p>
                      )}
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            setPrintPayload({
                              type: 'closing',
                              title: `Fechamento Histórico — ${closingTargetName}`,
                              dateLabel,
                              closedByName: closing.closedByName,
                              motoboyName: closingTargetName,
                              orderNumbers: closing.orderNumbers,
                              grossSales: closing.grossSales,
                              deliveryFeesTotal: closing.deliveryFeesTotal,
                              totalIngredientsCost: closing.totalIngredientsCost,
                              motoboyCompanyExpenses: closing.motoboyCompanyExpenses,
                              motoboyPocketExpenses: closing.motoboyPocketExpenses,
                              manualAdjustmentTotal: closing.manualAdjustmentTotal,
                              netCashTotal: closing.netCashTotal,
                              ingredientsConsumed: closing.ingredientsConsumed,
                              notes: closing.notes,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Resumo PDF / Imprimir
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CADASTRO DE LANCHES E EDIÇÃO DE PREÇOS */}
      {activeTab === 'menu' && (() => {
        const filteredAdminMenu = menuItems.filter(
          (m) => menuCatFilter === 'all' || m.category === menuCatFilter
        );

        return (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">
                  Cardápio &amp; Preços (Lanches, Kids, Tábuas, Porções &amp; Bebidas)
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Gerencie fichas técnicas (gramas/unidades), adicionais e preços de venda em tempo real.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start">
                <button
                  type="button"
                  disabled={syncingOfficialCatalog}
                  onClick={async () => {
                    setSyncingOfficialCatalog(true);
                    try {
                      const res = await syncOfficialMenuCatalog({ forceOverwriteAll: true });
                      onNotifyToast(
                        'Cardápio oficial sincronizado',
                        `${res.addedMenu} itens atualizados com imagens da internet e ${res.addedInventory} insumos conferidos.`
                      );
                    } finally {
                      setSyncingOfficialCatalog(false);
                    }
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${syncingOfficialCatalog ? 'animate-spin' : ''}`} />
                  {syncingOfficialCatalog ? 'Sincronizando...' : 'Aplicar Cardápio Oficial'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingMenu({
                      id: '',
                      name: '',
                      description: '',
                      category: 'lanches',
                      price: 25.0,
                      imageUrl: '',
                      available: true,
                      isSoda: false,
                      recipe: [],
                      extras: [],
                    })
                  }
                  className="px-4 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Cadastrar Novo Item
                </button>
              </div>
            </div>

            <div className="sticky top-[108px] md:top-[146px] xl:top-[108px] z-20 bg-slate-50/95 backdrop-blur-xs py-2.5 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 border-b border-slate-200/80">
              <div className="flex flex-nowrap md:flex-wrap items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-xl w-fit max-w-full overflow-x-auto">
                {MENU_CATEGORY_OPTIONS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setMenuCatFilter(cat.id as 'all' | MenuCategory)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      menuCatFilter === cat.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredAdminMenu.map((item) => {
                const prodCost = calculateMenuItemCost(item, inventoryMap);
                const grossMargin =
                  item.price > 0 ? ((item.price - prodCost) / item.price) * 100 : 0;
                const missingIngredients = getMenuItemMissingIngredients(item, inventoryMap);

                return (
                  <div
                    key={item.id}
                    className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      <div className="h-40 bg-slate-100 relative overflow-hidden">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div
                            className={`w-full h-full flex flex-col items-center justify-center p-4 text-white text-center bg-gradient-to-br ${
                              item.category === 'bebidas'
                                ? 'from-sky-700 to-[#18276B]'
                                : item.category === 'sobremesas' || item.category === 'kids'
                                ? 'from-rose-600 to-purple-800'
                                : item.category === 'porcoes' || item.category === 'tabuas'
                                ? 'from-amber-600 to-orange-800'
                                : 'from-[#23388F] to-[#18276B]'
                            }`}
                          >
                            {item.category === 'bebidas' ? (
                              <Beer className="w-7 h-7 text-amber-300 mb-1.5" />
                            ) : item.category === 'sobremesas' || item.category === 'kids' ? (
                              <Snowflake className="w-7 h-7 text-pink-200 mb-1.5" />
                            ) : item.category === 'porcoes' || item.category === 'tabuas' ? (
                              <Flame className="w-7 h-7 text-amber-300 mb-1.5" />
                            ) : (
                              <UtensilsCrossed className="w-7 h-7 text-amber-300 mb-1.5" />
                            )}
                            <span className="text-xs font-bold leading-snug">{item.name}</span>
                          </div>
                        )}
                        {missingIngredients.length > 0 && (
                          <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-[#E11D23] text-white text-[11px] font-extrabold shadow">
                            Bloqueado (Falta Insumo)
                          </span>
                        )}
                      </div>
                      <div className="p-4 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="font-semibold text-[#23388F]">
                            {MENU_CATEGORY_LABELS[item.category]}
                          </span>
                          <span>{item.available ? 'Ativo' : 'Pausado'}</span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900">{item.name}</h3>
                        {missingIngredients.length > 0 && (
                          <p className="text-[11px] font-bold text-[#E11D23]">
                            Falta: {missingIngredients.map((m) => m.name).join(', ')}
                          </p>
                        )}
                        <div className="text-xs text-slate-600 font-mono-num flex items-center justify-between pt-1">
                          <span>Custo insumos: {formatCurrency(prodCost)}</span>
                          <span className="font-bold text-emerald-700">
                            Margem {grossMargin.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 border-t border-slate-100 bg-slate-50 space-y-3">
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-slate-600 shrink-0">
                          Preço R$
                        </label>
                        <input
                          type="number"
                          step="0.10"
                          value={priceDrafts[item.id] ?? String(item.price)}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }))
                          }
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-mono-num font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => handleQuickPriceSave(item)}
                          className="px-3 py-1.5 rounded-lg bg-[#23388F] text-white text-xs font-semibold hover:bg-[#1a2c73] cursor-pointer"
                        >
                          Salvar
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingMenu({ ...item })}
                          className="flex-1 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Editar Ficha
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteMenuItem(item.id);
                            onNotifyToast('Item removido', `${item.name} excluído do cardápio.`);
                          }}
                          className="p-2 rounded-xl border border-slate-200 bg-white text-slate-400 hover:text-red-600 cursor-pointer"
                          aria-label="Excluir item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* TAB 3: GESTÃO DE ESTOQUE (KG, G E UN) */}
      {activeTab === 'inventory' && (() => {
        const alertCounts = inventory.reduce(
          (acc, item) => {
            const info = getStockAlertInfo(item);
            acc[info.severity] += 1;
            return acc;
          },
          { normal: 0, baixo: 0, critico: 0 }
        );
        const totalStockValueAll = inventory.reduce(
          (sum, item) => sum + clampStockQuantity(item.quantity) * (Number(item.costPerUnit) || 0),
          0
        );
        const legacyGramCount = inventory.filter((i) => i.unit === 'g').length;
        const displayedInventory = inventory.filter((item) => {
          if (stockAlertFilter !== 'all' && getStockAlertInfo(item).severity !== stockAlertFilter) {
            return false;
          }
          if (stockCatFilter !== 'all' && item.category !== stockCatFilter) {
            return false;
          }
          if (stockSearch.trim()) {
            const q = stockSearch.trim().toLowerCase();
            if (!item.name.toLowerCase().includes(q)) return false;
          }
          return true;
        });

        const displayedMovements = sortedStockMovements.filter(
          (m) => movementFilter === 'all' || m.movementType === movementFilter
        );

        const MOVEMENT_LABELS: Record<StockMovementType, { label: string; cls: string }> = {
          baixa_pedido: {
            label: 'Baixa Pedido',
            cls: 'bg-blue-50 text-[#23388F] border-blue-200',
          },
          entrada_compra: {
            label: 'Entrada Compra',
            cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          },
          ajuste_manual: {
            label: 'Ajuste Manual',
            cls: 'bg-amber-50 text-amber-800 border-amber-200',
          },
          perda_quebra: {
            label: 'Perda / Quebra',
            cls: 'bg-red-50 text-[#E11D23] border-red-200',
          },
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">
                  Gestão de Estoque (KG, G e UN)
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Controle em <strong>kg</strong>, <strong>g</strong> e <strong>un</strong> com auditoria completa, alerta por faixa e baixa automática do cardápio.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => openPurchaseModal()}
                  className="px-4 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm"
                >
                  <PackagePlus className="w-4 h-4" />
                  Entrada de Compra / Nota
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportInventoryToExcel(inventory, sortedStockMovements);
                    onNotifyToast(
                      'Excel Gerado!',
                      'Planilha de Estoque, Alertas e Auditoria baixada em .xlsx.'
                    );
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Download Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvDraft({
                      id: '',
                      name: '',
                      category: 'ingrediente',
                      unit: 'kg',
                      quantity: 10,
                      minQuantity: 2,
                      criticalQuantity: 1,
                      normalQuantity: 2,
                      costPerUnit: 25,
                      isSoda: false,
                    });
                    setInvModalOpen(true);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Novo Insumo
                </button>
              </div>
            </div>

            {isCashAlterationActive && (
              <div
                className={`border rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isCashStockActive
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 text-xs">
                  <Power
                    className={`w-4 h-4 shrink-0 ${
                      isCashStockActive ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  />
                  <span className="text-slate-700">
                    <strong>Alteração no Caixa → Estoque:</strong>{' '}
                    {isCashStockActive
                      ? 'ATIVADA (ajustes do caixa vinculam e alteram o saldo aqui).'
                      : 'DESATIVADA (alterações do caixa não afetam o estoque).'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={savingCashToggle}
                  onClick={() =>
                    void handleToggleCashAlterationSettings({
                      cashAffectStock: !cashAffectStockDraft,
                    })
                  }
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 transition-colors disabled:opacity-60 ${
                    isCashStockActive
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  {isCashStockActive ? 'Ativado no Caixa (Desativar)' : 'Ativar p/ Alteração Caixa'}
                </button>
              </div>
            )}

            {legacyGramCount > 0 && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-amber-950">
                  <strong>{legacyGramCount} insumo(s)</strong> estão controlados diretamente em gramas (g). Caso prefira controlar em <strong>Quilos (kg)</strong> com conversão automática, clique ao lado.
                </div>
                <button
                  type="button"
                  disabled={migratingGrams}
                  onClick={async () => {
                    setMigratingGrams(true);
                    try {
                      const count = await migrateLegacyGramsInventoryToKg(inventory);
                      onNotifyToast(
                        'Estoque convertido para Quilos (kg)',
                        `${count} insumo(s) atualizado(s) para kg.`
                      );
                    } finally {
                      setMigratingGrams(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60 shrink-0"
                >
                  {migratingGrams ? 'Convertendo...' : 'Converter (g) → Quilos (kg)'}
                </button>
              </div>
            )}

            {/* 3-Tier Stock Alerts Summary: Click card to filter, click corner pencil to configure */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setStockAlertFilter('all')}
                className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                  stockAlertFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-semibold opacity-80">Todos os Produtos</p>
                <p className="text-2xl font-extrabold font-mono-num mt-1">{inventory.length}</p>
                <p className="text-[11px] opacity-75 mt-0.5">Visualizar todo o estoque</p>
              </button>

              <div
                role="button"
                tabIndex={0}
                onClick={() =>
                  setStockAlertFilter((prev) => (prev === 'normal' ? 'all' : 'normal'))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setStockAlertFilter((prev) => (prev === 'normal' ? 'all' : 'normal'));
                  }
                }}
                className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                  stockAlertFilter === 'normal'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-emerald-50/80 text-emerald-950 border-emerald-200 hover:border-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Quantidade Normal
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openThresholdConfigModal('normal');
                    }}
                    title="Configurar limites de Quantidade Normal"
                    aria-label="Configurar limites de Quantidade Normal"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      stockAlertFilter === 'normal'
                        ? 'bg-white/15 hover:bg-white/25 text-white'
                        : 'bg-white/80 hover:bg-white text-emerald-800 border border-emerald-200'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-2xl font-extrabold font-mono-num mt-1">{alertCounts.normal}</p>
                <p className="text-[11px] font-semibold mt-0.5">
                  Clique no card p/ filtrar · Lápis p/ definir
                </p>
              </div>

              <div
                role="button"
                tabIndex={0}
                onClick={() =>
                  setStockAlertFilter((prev) => (prev === 'baixo' ? 'all' : 'baixo'))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setStockAlertFilter((prev) => (prev === 'baixo' ? 'all' : 'baixo'));
                  }
                }}
                className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                  stockAlertFilter === 'baixo'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50/90 text-amber-950 border-amber-200 hover:border-amber-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Quantidade Média
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openThresholdConfigModal('baixo');
                    }}
                    title="Configurar limites de Quantidade Média"
                    aria-label="Configurar limites de Quantidade Média"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      stockAlertFilter === 'baixo'
                        ? 'bg-white/15 hover:bg-white/25 text-white'
                        : 'bg-white/80 hover:bg-white text-amber-800 border border-amber-200'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-2xl font-extrabold font-mono-num mt-1">{alertCounts.baixo}</p>
                <p className="text-[11px] font-semibold mt-0.5">
                  Clique no card p/ filtrar · Lápis p/ definir
                </p>
              </div>

              <div
                role="button"
                tabIndex={0}
                onClick={() =>
                  setStockAlertFilter((prev) => (prev === 'critico' ? 'all' : 'critico'))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setStockAlertFilter((prev) => (prev === 'critico' ? 'all' : 'critico'));
                  }
                }}
                className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                  stockAlertFilter === 'critico'
                    ? 'bg-[#E11D23] text-white border-[#E11D23]'
                    : 'bg-red-50/90 text-red-950 border-red-200 hover:border-red-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Quantidade Crítica
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openThresholdConfigModal('critico');
                    }}
                    title="Configurar limites de Quantidade Crítica"
                    aria-label="Configurar limites de Quantidade Crítica"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      stockAlertFilter === 'critico'
                        ? 'bg-white/15 hover:bg-white/25 text-white'
                        : 'bg-white/80 hover:bg-white text-[#E11D23] border border-red-200'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-2xl font-extrabold font-mono-num mt-1">{alertCounts.critico}</p>
                <p className="text-[11px] font-semibold mt-0.5">
                  Clique no card p/ filtrar · Lápis p/ definir
                </p>
              </div>
            </div>

            {/* Search, Category Filter & Total Stock Value KPI */}
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="Buscar insumo..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-50 border border-slate-200 rounded-xl self-start sm:self-auto">
                  {[
                    { id: 'all', label: 'Todos' },
                    { id: 'ingrediente', label: 'Ingredientes' },
                    { id: 'pao', label: 'Pães' },
                    { id: 'bebida', label: 'Bebidas' },
                    { id: 'embalagem', label: 'Embalagens' },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setStockCatFilter(cat.id as 'all' | InventoryCategory)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        stockCatFilter === cat.id
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="px-4 py-2 rounded-xl bg-blue-50 border border-blue-200 flex items-center gap-2.5 self-start lg:self-auto shrink-0">
                <DollarSign className="w-4 h-4 text-[#23388F]" />
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-600 block leading-none">
                    Valor Total em Estoque
                  </span>
                  <span className="text-sm font-extrabold text-[#23388F] font-mono-num">
                    {formatCurrency(totalStockValueAll)}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                      <th className="py-3.5 px-4">Insumo</th>
                      <th className="py-3.5 px-4">Alerta de Estoque</th>
                      <th className="py-3.5 px-4 text-center">Quantidade Atual</th>
                      <th className="py-3.5 px-4 text-right">Custo (Unit. &amp; Total)</th>
                      <th className="py-3.5 px-4 text-right">Ações Rápidas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {displayedInventory.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-xs text-slate-500">
                          Nenhum produto encontrado para este filtro de estoque.
                        </td>
                      </tr>
                    ) : (
                      displayedInventory.map((item) => {
                        const alert = getStockAlertInfo(item);
                        const totalStockValue =
                          clampStockQuantity(item.quantity) * (Number(item.costPerUnit) || 0);

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/60">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-slate-900">
                                {item.name}
                              </div>
                              <div className="text-[11px] text-slate-500 capitalize">
                                {item.category}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${alert.badgeClass}`}
                              >
                                {alert.severity === 'normal' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                ) : alert.severity === 'baixo' ? (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                )}
                                {alert.label}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-center font-mono-num font-bold whitespace-nowrap">
                              {(() => {
                                const draftRaw = qtyDrafts[item.id];
                                const parsedDraft =
                                  draftRaw !== undefined
                                    ? parseFloat(draftRaw.replace(',', '.').trim())
                                    : NaN;
                                const hasPendingQtyEdit =
                                  draftRaw !== undefined &&
                                  Number.isFinite(parsedDraft) &&
                                  Math.abs(clampStockQuantity(parsedDraft) - item.quantity) >= 0.0001;
                                const isSavingQty = Boolean(savingQtyIds[item.id]);
                                const quickDelta =
                                  item.unit === 'kg' ? 0.5 : item.unit === 'g' ? 50 : 1;

                                return (
                                  <div className="inline-flex items-center gap-1.5 justify-center">
                                    {savedQtyNoticeId === item.id && !hasPendingQtyEdit && (
                                      <CheckCircle2
                                        className="w-4 h-4 text-emerald-600 shrink-0"
                                        aria-label="Salvo"
                                      />
                                    )}
                                    <button
                                      type="button"
                                      disabled={isSavingQty}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() =>
                                        void handleQuickReplenish(
                                          item,
                                          quickDelta,
                                          'ajuste_manual'
                                        )
                                      }
                                      className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 text-slate-600 hover:text-emerald-700 disabled:opacity-40 cursor-pointer"
                                      title={`Aumentar ${quickDelta} ${item.unit}`}
                                      aria-label={`Aumentar quantidade de ${item.name}`}
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                      <input
                                      type="number"
                                      step={item.unit === 'kg' ? '0.001' : '1'}
                                      min={0}
                                      max={MAX_STOCK_QUANTITY}
                                      disabled={isSavingQty}
                                      value={draftRaw ?? String(item.quantity)}
                                      onChange={(e) =>
                                        setQtyDrafts((prev) => ({
                                          ...prev,
                                          [item.id]: e.target.value,
                                        }))
                                      }
                                      onBlur={(e) =>
                                        void handleUpdateIngredientQuantity(item, e.target.value)
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          void handleUpdateIngredientQuantity(
                                            item,
                                            (e.target as HTMLInputElement).value
                                          );
                                          (e.target as HTMLInputElement).blur();
                                        }
                                      }}
                                      aria-label={`Quantidade atual em estoque de ${item.name}`}
                                      className={`w-20 px-2 py-1 rounded-lg border text-center font-mono-num text-xs font-bold bg-white disabled:opacity-60 ${
                                        alert.severity === 'critico'
                                          ? 'border-red-300 text-[#E11D23]'
                                          : alert.severity === 'baixo'
                                          ? 'border-amber-300 text-amber-700'
                                          : 'border-emerald-300 text-emerald-700'
                                      }`}
                                    />
                                    <button
                                      type="button"
                                      disabled={isSavingQty || item.quantity <= 0}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() =>
                                        void handleQuickReplenish(
                                          item,
                                          -quickDelta,
                                          'ajuste_manual'
                                        )
                                      }
                                      className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-red-50 hover:border-red-200 text-slate-600 hover:text-[#E11D23] disabled:opacity-40 cursor-pointer"
                                      title={`Diminuir ${quickDelta} ${item.unit}`}
                                      aria-label={`Diminuir quantidade de ${item.name}`}
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="text-[11px] text-slate-500 w-6 text-left">
                                      {item.unit}
                                    </span>
                                    {hasPendingQtyEdit && (
                                      <button
                                        type="button"
                                        disabled={isSavingQty}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() =>
                                          void handleUpdateIngredientQuantity(
                                            item,
                                            draftRaw
                                          )
                                        }
                                        className="p-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                                        title="Salvar nova quantidade"
                                        aria-label={`Salvar quantidade de ${item.name}`}
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-1 justify-end">
                                <span className="text-[11px] font-bold text-slate-400">R$</span>
                                <input
                                  key={`${item.id}-${item.costPerUnit}`}
                                  type="number"
                                  step={item.unit === 'g' ? '0.001' : '0.05'}
                                  min={0}
                                  defaultValue={item.costPerUnit}
                                  onBlur={(e) =>
                                    handleUpdateIngredientCost(
                                      item,
                                      parseFloat(e.target.value)
                                    )
                                  }
                                  className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-right font-mono-num text-xs"
                                  aria-label={`Custo unitário de ${item.name}`}
                                />
                                <span className="text-[11px] text-slate-500">/{item.unit}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                                Total: <strong className="text-slate-700">{formatCurrency(totalStockValue)}</strong>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-2 justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const thresholds = getEffectiveStockThresholds(item);
                                    setInvDraft({
                                      ...item,
                                      criticalQuantity: thresholds.criticalMax,
                                      normalQuantity: thresholds.normalMin,
                                    });
                                    setInvModalOpen(true);
                                  }}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                  title="Editar insumo"
                                  aria-label="Editar insumo"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteInventoryItem(item.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-[#E11D23] hover:bg-red-50 cursor-pointer"
                                  title="Excluir insumo"
                                  aria-label="Excluir insumo"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Histórico de Entradas de Compras por Nota / Fornecedor */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <PackagePlus className="w-4 h-4 text-[#E11D23]" />
                    Histórico de Entradas de Compras &amp; Notas ({sortedPurchaseEntries.length})
                  </h3>
                  <p className="text-xs text-slate-600">
                    Cada entrada soma a quantidade no estoque e recalcula o custo médio ponderado do insumo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openPurchaseModal()}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 self-start cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nova Entrada / Nota
                </button>
              </div>

              {sortedPurchaseEntries.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                  Nenhuma entrada de compra por fornecedor registrada ainda.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {sortedPurchaseEntries.slice(0, 12).map((entry) => {
                    const ms = (entry.createdAt as { toMillis?: () => number })?.toMillis?.();
                    const dateStr = ms ? new Date(ms).toLocaleString('pt-BR') : 'Recente';
                    return (
                      <div
                        key={entry.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-slate-900 text-sm">
                              {entry.inventoryItemName}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold font-mono-num">
                              +{formatStockQuantity(entry.quantityAdded, entry.unit)}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                              {entry.supplierName}
                            </span>
                            {entry.invoiceNumber && (
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#23388F] font-mono-num font-bold">
                                NF {entry.invoiceNumber}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-500">
                            {dateStr} · Por {entry.recordedByName} · Estoque:{' '}
                            <span className="font-mono-num font-semibold text-slate-700">
                              {formatStockQuantity(entry.previousQuantity, entry.unit)} →{' '}
                              {formatStockQuantity(entry.newQuantity, entry.unit)}
                            </span>
                          </p>
                        </div>

                        <div className="text-left sm:text-right font-mono-num shrink-0">
                          <p className="text-sm font-extrabold text-slate-900">
                            {formatCurrency(entry.totalCost)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Custo médio: {formatCurrency(entry.previousCostPerUnit)} →{' '}
                            <strong className="text-[#23388F]">
                              {formatCurrency(entry.newAverageCostPerUnit)}/{entry.unit}
                            </strong>
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Histórico de Movimentações do Estoque (Auditoria) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <History className="w-4 h-4 text-[#23388F]" />
                    Histórico de Movimentações do Estoque (Auditoria · {displayedMovements.length})
                  </h3>
                  <p className="text-xs text-slate-600">
                    Registro automático de alterações manuais, entradas de compra, perdas e baixas por pedido com identificação do responsável.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-50 border border-slate-200 rounded-xl self-start lg:self-auto">
                  {[
                    { id: 'all', label: 'Todos' },
                    { id: 'baixa_pedido', label: 'Baixa por Pedido' },
                    { id: 'entrada_compra', label: 'Entrada Compra' },
                    { id: 'ajuste_manual', label: 'Ajuste Manual' },
                    { id: 'perda_quebra', label: 'Perda / Quebra' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMovementFilter(opt.id as 'all' | StockMovementType)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        movementFilter === opt.id
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {displayedMovements.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-xl">
                  Nenhuma movimentação registrada neste filtro ainda.
                </p>
              ) : (
                <div className="overflow-x-auto max-h-96 border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 font-bold text-slate-600 z-10">
                      <tr>
                        <th className="py-2.5 px-3">Data / Hora</th>
                        <th className="py-2.5 px-3">Insumo</th>
                        <th className="py-2.5 px-3">Tipo</th>
                        <th className="py-2.5 px-3 text-right">Variação</th>
                        <th className="py-2.5 px-3 text-right">Saldo (Ant. → Novo)</th>
                        <th className="py-2.5 px-3">Motivo / Referência</th>
                        <th className="py-2.5 px-3">Responsável</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedMovements.slice(0, 60).map((mov) => {
                        const ms = (mov.createdAt as { toMillis?: () => number })?.toMillis?.();
                        const dateStr = ms ? new Date(ms).toLocaleString('pt-BR') : 'Recente';
                        const badge = MOVEMENT_LABELS[mov.movementType];
                        const sign = mov.quantityDelta > 0 ? '+' : '';
                        return (
                          <tr key={mov.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-mono-num text-slate-600 whitespace-nowrap">
                              {dateStr}
                            </td>
                            <td className="py-2.5 px-3 font-bold text-slate-900">
                              {mov.inventoryItemName}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono-num font-extrabold whitespace-nowrap ${
                                mov.quantityDelta >= 0 ? 'text-emerald-700' : 'text-[#E11D23]'
                              }`}
                            >
                              {sign}
                              {formatStockQuantity(mov.quantityDelta, mov.unit)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                              {formatStockQuantity(mov.previousQuantity, mov.unit)} →{' '}
                              <strong className="text-slate-900">
                                {formatStockQuantity(mov.newQuantity, mov.unit)}
                              </strong>
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              {mov.reason}
                              {mov.orderNumber ? ` (#${mov.orderNumber})` : ''}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="font-semibold text-slate-900">{mov.actorName}</span>
                              <span className="ml-1.5 text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-bold">
                                {mov.actorRole}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB 4: RELATÓRIOS DE MARGEM DINÂMICA E DESEMPENHO POR PERÍODO / DIA */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          {/* Period Performance KPIs */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                Margem & Lucro por Período e por Dia
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Período selecionado: <span className="font-bold text-slate-800">{normalizedPeriod.label}</span> ({dailyMarginRows.length} {dailyMarginRows.length === 1 ? 'dia' : 'dias'}).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
              <button
                type="button"
                onClick={() => {
                  setHasCustomReportRange(false);
                  setReportStartDate(todayKey);
                  setReportEndDate(todayKey);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  !hasCustomReportRange ||
                  (reportStartDate === todayKey && reportEndDate === todayKey)
                    ? 'bg-[#23388F] text-white border-[#23388F]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Dia Atual (Hoje)
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const startMonth = `${now.getFullYear()}-${String(
                    now.getMonth() + 1
                  ).padStart(2, '0')}-01`;
                  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
                  const endMonth = `${lastDay.getFullYear()}-${String(
                    lastDay.getMonth() + 1
                  ).padStart(2, '0')}-${String(lastDay.getDate()).padStart(2, '0')}`;
                  setHasCustomReportRange(true);
                  setReportStartDate(startMonth);
                  setReportEndDate(endMonth);
                }}
                className="px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Mês Atual
              </button>
              <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl px-3 py-1.5">
                <span className="text-[11px] font-bold text-slate-500 uppercase">De</span>
                <input
                  type="date"
                  value={reportStartDate}
                  onChange={(e) => {
                    setHasCustomReportRange(true);
                    setReportStartDate(e.target.value);
                  }}
                  className="text-xs sm:text-sm font-mono-num text-slate-900 focus:outline-none cursor-pointer"
                  aria-label="Data inicial"
                />
              </div>
              <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl px-3 py-1.5">
                <span className="text-[11px] font-bold text-slate-500 uppercase">Até</span>
                <input
                  type="date"
                  value={reportEndDate}
                  onChange={(e) => {
                    setHasCustomReportRange(true);
                    setReportEndDate(e.target.value);
                  }}
                  className="text-xs sm:text-sm font-mono-num text-slate-900 focus:outline-none cursor-pointer"
                  aria-label="Data final"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  exportMarginReportToExcel({
                    startDate: normalizedPeriod.startStr,
                    endDate: normalizedPeriod.endStr,
                    periodLabel: normalizedPeriod.label,
                    targetMarginPct,
                    fixedCostPerOrder,
                    totalFixedExpenses,
                    periodFixedExpenses,
                    dailyRows: dailyMarginRows,
                    periodStats,
                    menuItems,
                    inventoryMap,
                    fixedExpenses: fixedExpensesDraft,
                  });
                  onNotifyToast(
                    'Excel Gerado!',
                    `Relatório de Margem & Lucro (${normalizedPeriod.label}) baixado em .xlsx.`
                  );
                }}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Download Excel
              </button>
            </div>
          </div>

          {isCashAlterationActive && (
            <div
              className={`border rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                isCashProfitMarginActive
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center gap-2.5 text-xs">
                <Power
                  className={`w-4 h-4 shrink-0 ${
                    isCashProfitMarginActive ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                />
                <span className="text-slate-700">
                  <strong>Alteração no Caixa → Margem &amp; Lucro:</strong>{' '}
                  {isCashProfitMarginActive
                    ? `ATIVADA (${periodCashAdjustments.length} alteração(ões) somada(s) no período).`
                    : 'DESATIVADA (alterações feitas no Caixa NÃO estão contando nesta aba).'}
                </span>
              </div>
              <button
                type="button"
                disabled={savingCashToggle}
                onClick={() =>
                  void handleToggleCashAlterationSettings({
                    cashAffectProfitMargin: !cashAffectProfitMarginDraft,
                  })
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 transition-colors disabled:opacity-60 ${
                  isCashProfitMarginActive
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-800'
                }`}
              >
                {isCashProfitMarginActive
                  ? 'Ativada no Caixa (Desativar)'
                  : 'Ativar Contagem do Caixa'}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs font-semibold text-slate-500">Faturamento Bruto (Período)</p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono-num mt-1">
                {formatCurrency(periodStats.grossRevenue)}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono-num">
                {periodStats.count} pedidos · Ticket {formatCurrency(periodStats.avgTicket)}
              </p>
              {isCashProfitMarginActive && periodStats.manualAdjustmentTotal !== 0 && (
                <p className="text-[11px] font-bold text-emerald-700 mt-1 font-mono-num">
                  Inclui Caixa: {periodStats.manualAdjustmentTotal >= 0 ? '+' : ''}
                  {formatCurrency(periodStats.manualAdjustmentTotal)}
                </p>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs font-semibold text-slate-500">Custo dos Insumos (CMV)</p>
              <p className="text-2xl font-extrabold text-amber-700 font-mono-num mt-1">
                {formatCurrency(periodStats.totalCmv)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Calculado pelos custos atuais do estoque
              </p>
              {isCashProfitMarginActive && periodStats.manualAdjustmentCost !== 0 && (
                <p className="text-[11px] font-bold text-amber-800 mt-1 font-mono-num">
                  Ajuste CMV Caixa: {periodStats.manualAdjustmentCost >= 0 ? '+' : ''}
                  {formatCurrency(periodStats.manualAdjustmentCost)}
                </p>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs font-semibold text-slate-500">Despesas Fixas no Período</p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono-num mt-1">
                {formatCurrency(periodFixedExpenses)}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono-num">
                Base mensal: {formatCurrency(totalFixedExpenses)} ({formatCurrency(totalFixedExpenses / 30)}/dia)
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs font-semibold text-slate-500">Lucro Líquido Real (Período)</p>
              <p
                className={`text-2xl font-extrabold font-mono-num mt-1 ${
                  periodStats.netProfit >= 0 ? 'text-emerald-700' : 'text-[#E11D23]'
                }`}
              >
                {formatCurrency(periodStats.netProfit)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Receita - Insumos - Despesas Fixas
              </p>
            </div>
          </div>

          {/* Daily Breakdown Table (Dia 1 ao Dia 30 / Período Selecionado) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Margem & Lucro Detalhado por Dia ({normalizedPeriod.label})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Todos os {dailyMarginRows.length} dias do período selecionado com vendas, custo de insumos, rateio fixo diário e lucro líquido.
                </p>
              </div>
              <span className="text-xs font-bold px-3 py-1 rounded-lg bg-slate-100 text-slate-700 self-start sm:self-auto font-mono-num">
                {dailyMarginRows.length} {dailyMarginRows.length === 1 ? 'dia listado' : 'dias listados'}
              </span>
            </div>

            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">Data</th>
                    <th className="py-3 px-4 text-center">Pedidos</th>
                    <th className="py-3 px-4 text-right">Faturamento Bruto</th>
                    <th className="py-3 px-4 text-right">Custo Insumos (CMV)</th>
                    <th className="py-3 px-4 text-right">Despesa Fixa (Dia)</th>
                    <th className="py-3 px-4 text-right">Lucro Líquido do Dia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {dailyMarginRows.map((day) => (
                    <tr
                      key={day.dateKey}
                      className={
                        day.ordersCount > 0
                          ? 'bg-white hover:bg-blue-50/40'
                          : 'bg-slate-50/40 text-slate-500 hover:bg-slate-50'
                      }
                    >
                      <td className="py-2.5 px-4 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {day.dateLabel}{' '}
                        <span className="text-[11px] font-sans font-medium uppercase text-slate-400 ml-1">
                          {day.weekdayLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono-num font-semibold">
                        {day.ordersCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900">
                        {formatCurrency(day.grossRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-amber-700">
                        {formatCurrency(day.totalCmv)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-slate-500">
                        {formatCurrency(day.fixedExpenseProrated)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono-num font-bold ${
                          day.netProfit >= 0 ? 'text-emerald-700' : 'text-[#E11D23]'
                        }`}
                      >
                        {formatCurrency(day.netProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-300 text-xs sm:text-sm font-extrabold text-slate-900">
                    <td className="py-3 px-4">Total do Período</td>
                    <td className="py-3 px-4 text-center font-mono-num">{periodStats.count}</td>
                    <td className="py-3 px-4 text-right font-mono-num">
                      {formatCurrency(periodStats.grossRevenue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-amber-800">
                      {formatCurrency(periodStats.totalCmv)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-slate-700">
                      {formatCurrency(periodFixedExpenses)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono-num ${
                        periodStats.netProfit >= 0 ? 'text-emerald-700' : 'text-[#E11D23]'
                      }`}
                    >
                      {formatCurrency(periodStats.netProfit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Dynamic Margin Report + Price Adjustment */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-[#23388F]" />
                  Margem de Lucro Dinâmica por Item & Ajuste de Preços
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Simule sua margem-alvo líquida e ajuste preços conforme oscilação de insumos e despesas fixas.
                </p>
              </div>
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                <span className="text-xs font-semibold text-slate-700">
                  Margem Líquida Alvo:
                </span>
                <input
                  type="number"
                  min={5}
                  max={85}
                  value={targetMarginPct}
                  onChange={(e) => setTargetMarginPct(Number(e.target.value) || 35)}
                  className="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-num font-bold text-center"
                />
                <span className="text-xs font-bold text-slate-700">%</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">Item</th>
                    <th className="py-3 px-4 text-right">Custo Insumos</th>
                    <th className="py-3 px-4 text-right">Rateio Fixo</th>
                    <th className="py-3 px-4 text-right">Custo Total</th>
                    <th className="py-3 px-4 text-right">Preço Atual</th>
                    <th className="py-3 px-4 text-right">Margem Líq.</th>
                    <th className="py-3 px-4 text-right">Preço Sugerido ({targetMarginPct}%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {menuItems.map((item) => {
                    const ingCost = calculateMenuItemCost(item, inventoryMap);
                    const totalCost = ingCost + fixedCostPerOrder;
                    const netUnitProfit = item.price - totalCost;
                    const netMarginPct =
                      item.price > 0 ? (netUnitProfit / item.price) * 100 : 0;
                    const suggestedPrice =
                      targetMarginPct < 95
                        ? totalCost / (1 - targetMarginPct / 100)
                        : totalCost * 2;

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {item.name}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-700">
                          {formatCurrency(ingCost)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-500">
                          {formatCurrency(fixedCostPerOrder)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num font-semibold text-slate-900">
                          {formatCurrency(totalCost)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900">
                          {formatCurrency(item.price)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono-num font-bold ${
                            netMarginPct >= 25
                              ? 'text-emerald-700'
                              : netMarginPct >= 10
                              ? 'text-amber-700'
                              : 'text-[#E11D23]'
                          }`}
                        >
                          {netMarginPct.toFixed(1)}% ({formatCurrency(netUnitProfit)})
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <span className="font-mono-num font-bold text-[#23388F]">
                              {formatCurrency(suggestedPrice)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleQuickPriceSave(
                                  item,
                                  Number(suggestedPrice.toFixed(2))
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-semibold cursor-pointer"
                            >
                              Aplicar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Monthly Top Selling Chart & Fixed Expenses Editor */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sales Performance Chart */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h3 className="text-base font-extrabold text-slate-900">
                Desempenho por Item ({normalizedPeriod.label})
              </h3>
              {periodStats.topItems.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  Nenhuma venda registrada neste período ainda.
                </p>
              ) : (
                <div className="space-y-3">
                  {periodStats.topItems.map((it) => {
                    const maxRev = periodStats.topItems[0]?.revenue || 1;
                    const pct = Math.max(8, (it.revenue / maxRev) * 100);
                    return (
                      <div key={it.name} className="space-y-1">
                        <div className="flex justify-between text-xs font-semibold">
                          <span className="text-slate-800">
                            {it.name} ({it.qty} un)
                          </span>
                          <span className="font-mono-num text-slate-900">
                            {formatCurrency(it.revenue)} · Lucro bruto{' '}
                            {formatCurrency(it.revenue - it.cost)}
                          </span>
                        </div>
                        <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#23388F] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Fixed Expenses Configurator */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-[#E11D23]" />
                  Despesas Fixas da Operação
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setFixedExpensesDraft((prev) => [
                      ...prev,
                      {
                        id: createSafeId('exp'),
                        name: 'Nova Despesa',
                        monthlyAmount: 0,
                      },
                    ])
                  }
                  className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                >
                  + Adicionar Despesa
                </button>
              </div>

              <div className="space-y-2.5">
                {fixedExpensesDraft.map((exp, idx) => (
                  <div key={exp.id} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={exp.name}
                      onChange={(e) => {
                        const copy = [...fixedExpensesDraft];
                        copy[idx] = { ...exp, name: e.target.value };
                        setFixedExpensesDraft(copy);
                      }}
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="number"
                      step="10"
                      value={exp.monthlyAmount}
                      onChange={(e) => {
                        const copy = [...fixedExpensesDraft];
                        copy[idx] = {
                          ...exp,
                          monthlyAmount: parseFloat(e.target.value) || 0,
                        };
                        setFixedExpensesDraft(copy);
                      }}
                      className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono-num text-right"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFixedExpensesDraft((prev) =>
                          prev.filter((x) => x.id !== exp.id)
                        )
                      }
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Pedidos estimados / mês
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={estOrdersDraft}
                    onChange={(e) => setEstOrdersDraft(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Taxa de Entrega (R$)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={deliveryFeeDraft}
                    onChange={(e) => setDeliveryFeeDraft(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveFinanceSettings}
                className="w-full py-2.5 px-4 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Salvar Despesas Fixas e Taxas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: WHATSAPP DA LOJA */}
      {(activeTab === 'chat' ||
        activeTab === 'chat_cliente' ||
        activeTab === 'chat_motoboy') && (
        <WhatsAppChatHub
          waSession={waSession}
          orders={orders}
          financeSettings={financeSettings}
          collaboratorName={account.privateInfo?.fullName || account.displayName}
          users={users}
          privateInfoMap={privateInfoMap}
          onGoToGerenciaQr={() => onTabChange('gerencia')}
          onNotifyToast={onNotifyToast}
        />
      )}

      {/* TAB 7: ALTERAR TIPO DE CONTA (CLIENTE / MOTOBOY / ADMINISTRADOR) */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                Contas Cadastradas & Alteração de Cargos
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Altere o tipo de conta de qualquer usuário entre Cliente, Motoboy, Atendente Balcão ou Administrador com sincronização em tempo real.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setNewUserFullName('');
                setNewUserPhone('');
                setNewUserCpf('');
                setNewUserAddress('');
                setNewUserRole('cliente');
                setNewUserAccessPassword('');
                setShowNewUserPassword(false);
                setCreateUserError(null);
                setCreateUserModalOpen(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 self-start sm:self-auto shadow-sm cursor-pointer shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              Cadastrar Novo Usuário
            </button>
          </div>

          {/* Search & Role Filters for Accounts */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Buscar por nome, número de celular ou CPF..."
                className="w-full pl-10 pr-8 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
              />
              {userSearch && (
                <button
                  type="button"
                  onClick={() => setUserSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Limpar busca de contas"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'cliente', label: 'Cliente' },
                  { id: 'motoboy', label: 'Motoboy' },
                  { id: 'balcao', label: 'Balcão' },
                  { id: 'admin', label: 'Admin' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setUserRoleFilter(chip.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    userRoleFilter === chip.id
                      ? 'bg-[#23388F] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono-num ${
                      userRoleFilter === chip.id
                        ? 'bg-white/20 text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {userRoleCounts[chip.id]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3.5 px-4">Nome</th>
                    <th className="py-3.5 px-4">Celular / WhatsApp</th>
                    <th className="py-3.5 px-4">CPF</th>
                    <th className="py-3.5 px-4">Cargo Atual</th>
                    <th className="py-3.5 px-4 text-right">Alterar Tipo de Conta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-4 text-center text-slate-500 text-sm">
                        Nenhuma conta encontrada para os filtros atuais.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const pInfo = privateInfoMap[u.uid];
                      const isPrimaryOwnerAdmin =
                        (pInfo?.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL ||
                        normalizePhoneDigits(pInfo?.phone || '') === BOOTSTRAP_ADMIN_PHONE_DIGITS;
                      return (
                        <tr key={u.uid} className="hover:bg-slate-50/60">
                          <td className="py-3.5 px-4 font-semibold text-slate-900">
                            {pInfo?.fullName || u.displayName}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-600">
                            <span className="font-mono-num font-semibold text-slate-700">
                              {pInfo?.phone || 'Sem celular'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-xs font-mono-num text-slate-600">
                            {pInfo?.cpf || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-xs font-bold uppercase text-[#23388F]">
                            {u.role === 'admin'
                              ? 'Administrador'
                              : u.role === 'motoboy'
                              ? 'Motoboy'
                              : u.role === 'balcao'
                              ? 'Atendente Balcão'
                              : 'Cliente'}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <select
                                value={u.role}
                                disabled={isPrimaryOwnerAdmin}
                                title={
                                  isPrimaryOwnerAdmin
                                    ? 'Administrador principal protegido'
                                    : 'Alterar tipo de conta'
                                }
                                onChange={(e) =>
                                  handleChangeUserRole(u, e.target.value as UserRole)
                                }
                                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                              >
                                <option value="cliente">Cliente</option>
                                <option value="motoboy">Motoboy</option>
                                <option value="balcao">Atendente Balcão</option>
                                <option value="admin">Administrador</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmingDeleteUser(false);
                                  setShowEditUserPassword(false);
                                  setEditUserError(null);
                                  setEditingUserDraft({
                                    uid: u.uid,
                                    fullName: pInfo?.fullName || u.displayName || '',
                                    cpf: pInfo?.cpf || '',
                                    hiddenEmail: pInfo?.email || '',
                                    phone: pInfo?.phone || '',
                                    address: pInfo?.address || '',
                                    currentRole: u.role,
                                    newRole: u.role,
                                    hasAccessPassword: Boolean(pInfo?.accessPasswordHash),
                                    newAccessPassword: '',
                                  });
                                }}
                                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#23388F] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Editar
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: GERÊNCIA DA LOJA (STATUS, TEMPO, CHAVE PIX E TAXAS DE ENTREGA) */}
      {activeTab === 'gerencia' && (
        <form onSubmit={handleSaveGerenciaSettings} className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                Gerência &amp; Operação da Loja
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Controle abertura/fechamento em tempo real, Chave Pix de recebimento e regras de frete.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingGerencia}
              className="px-5 py-2.5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer disabled:opacity-60 shadow-sm"
            >
              <Save className="w-4 h-4" />
              {savingGerencia ? 'Salvando...' : 'Salvar Configurações de Gerência'}
            </button>
          </div>

          {/* 1. Status Aberta/Fechada & Horário Automático */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      liveScheduleStatus.isOpen
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-red-50 text-[#E11D23] border border-red-200'
                    }`}
                  >
                    <Store className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-slate-900">
                      Status de Funcionamento da Loja
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {liveScheduleStatus.isOpen
                        ? 'Loja aberta: clientes podem finalizar pedidos normalmente.'
                        : 'Loja fechada: checkout de clientes pausado automaticamente.'}
                    </p>
                    {autoScheduleEnabledDraft && (
                      <p className="text-[11px] font-bold text-[#23388F] mt-1">
                        {liveScheduleStatus.nextTransitionText} · {liveScheduleStatus.todaySummary}
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingGerencia}
                  onClick={() => void handleToggleStoreOpenNow()}
                  title={
                    autoScheduleEnabledDraft
                      ? 'Clique para pausar o automático e alternar manualmente agora'
                      : 'Clique para abrir ou fechar manualmente'
                  }
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                    liveScheduleStatus.isOpen
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-[#E11D23] hover:bg-[#c5161c] text-white'
                  }`}
                >
                  {autoScheduleEnabledDraft
                    ? liveScheduleStatus.isOpen
                      ? 'Aberta (Automático · Pausar)'
                      : 'Fechada (Automático · Abrir)'
                    : storeOpenDraft
                    ? 'Aberta (Clique p/ Fechar)'
                    : 'Fechada (Clique p/ Abrir)'}
                </button>
              </div>

              {/* Abertura e Fechamento Automático */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#23388F]" />
                      Abertura e Fechamento Automático
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {autoScheduleEnabledDraft
                        ? 'Ativado: a loja abre e fecha sozinha conforme os dias e horários abaixo.'
                        : 'Desativado: você controla abertura e fechamento manualmente.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingGerencia}
                    onClick={() => void handleToggleAutoSchedule()}
                    role="switch"
                    aria-checked={autoScheduleEnabledDraft}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer shrink-0 border ${
                      autoScheduleEnabledDraft
                        ? 'bg-[#23388F] text-white border-[#23388F]'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                    }`}
                  >
                    {autoScheduleEnabledDraft ? 'Automático Ativo' : 'Ativar Automático'}
                  </button>
                </div>

                {autoScheduleEnabledDraft && (
                  <div className="space-y-3 pt-2">
                    {/* Aplicador rápido em lote */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-end gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Abertura padrão
                        </label>
                        <input
                          type="time"
                          value={batchOpenTime}
                          onChange={(e) => setBatchOpenTime(e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Fechamento padrão
                        </label>
                        <input
                          type="time"
                          value={batchCloseTime}
                          onChange={(e) => setBatchCloseTime(e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyBatchHoursToActiveDays}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold text-slate-800 cursor-pointer"
                      >
                        Aplicar aos dias ativos
                      </button>
                    </div>

                    {/* Grade semanal Seg–Dom */}
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      <div className="grid grid-cols-12 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <div className="col-span-5">Dia da Semana</div>
                        <div className="col-span-3">Abertura</div>
                        <div className="col-span-4">Fechamento</div>
                      </div>
                      {openingHoursDraft.map((row) => {
                        const overnight =
                          row.enabled && isOvernightShift(row.openTime, row.closeTime);
                        return (
                          <div
                            key={row.day}
                            className={`grid grid-cols-12 items-center gap-2 px-3 py-2 text-xs ${
                              row.enabled ? 'bg-white' : 'bg-slate-50/70'
                            }`}
                          >
                            <div className="col-span-5 flex items-center gap-2">
                              <input
                                id={`schedule-day-${row.day}`}
                                type="checkbox"
                                checked={row.enabled}
                                onChange={(e) =>
                                  handleUpdateScheduleDay(row.day, {
                                    enabled: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 rounded accent-[#23388F] cursor-pointer shrink-0"
                              />
                              <label
                                htmlFor={`schedule-day-${row.day}`}
                                className={`cursor-pointer select-none truncate ${
                                  row.enabled
                                    ? 'font-bold text-slate-900'
                                    : 'font-medium text-slate-400 line-through'
                                }`}
                                title={WEEKDAY_NAMES_FULL[row.day]}
                              >
                                <span className="hidden sm:inline">
                                  {WEEKDAY_NAMES_FULL[row.day]}
                                </span>
                                <span className="sm:hidden">
                                  {WEEKDAY_NAMES_SHORT[row.day]}
                                </span>
                              </label>
                            </div>

                            {row.enabled ? (
                              <>
                                <div className="col-span-3">
                                  <input
                                    type="time"
                                    aria-label={`Horário de abertura ${WEEKDAY_NAMES_FULL[row.day]}`}
                                    value={row.openTime}
                                    onChange={(e) =>
                                      handleUpdateScheduleDay(row.day, {
                                        openTime: e.target.value || '18:00',
                                      })
                                    }
                                    className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                                  />
                                </div>
                                <div className="col-span-4 flex items-center gap-1.5">
                                  <input
                                    type="time"
                                    aria-label={`Horário de fechamento ${WEEKDAY_NAMES_FULL[row.day]}`}
                                    value={row.closeTime}
                                    onChange={(e) =>
                                      handleUpdateScheduleDay(row.day, {
                                        closeTime: e.target.value || '23:30',
                                      })
                                    }
                                    className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                                  />
                                  {overnight && (
                                    <span
                                      className="text-[10px] font-bold text-[#23388F] whitespace-nowrap"
                                      title="Fecha após a meia-noite (madrugada seguinte)"
                                    >
                                      +1d
                                    </span>
                                  )}
                                </div>
                              </>
                            ) : (
                              <div className="col-span-7 text-[11px] font-semibold text-slate-400">
                                Fechado neste dia (folga)
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-slate-500">
                        Horários após 00:00 (ex: 18:00 às 01:00) fecham automaticamente na madrugada.
                      </span>
                      <button
                        type="button"
                        disabled={savingGerencia}
                        onClick={() => void handleSaveGerenciaSettings()}
                        className="px-3.5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingGerencia ? 'Salvando...' : 'Salvar Horários'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Aviso exibido aos clientes quando fechada
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={closedMessageDraft}
                  onChange={(e) => setClosedMessageDraft(e.target.value)}
                  placeholder="Ex: Abrimos hoje às 18h30. Aguardamos seu pedido!"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              {/* Botão de Acionamento — Alteração no Caixa (Margem / Estoque) */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Power className="w-3.5 h-3.5 text-[#23388F]" />
                      Alteração no Caixa (Margem de Lucro / Estoque)
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {isCashAlterationActive
                        ? 'Ativada: alterações no caixa podem atualizar Margem & Lucro e/ou Estoque.'
                        : 'Desativada: o painel de alteração no caixa fica oculto e não conta em Margem & Lucro nem Estoque.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingCashToggle}
                    onClick={() =>
                      void handleToggleCashAlterationSettings({
                        cashAlterationEnabled: !isCashAlterationActive,
                      })
                    }
                    role="switch"
                    aria-checked={isCashAlterationActive}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer shrink-0 border ${
                      isCashAlterationActive
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                    }`}
                  >
                    {isCashAlterationActive ? 'Ativada (Clique p/ Desativar)' : 'Ativar Alteração'}
                  </button>
                </div>

                {isCashAlterationActive && (
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cashAffectProfitMarginDraft}
                        disabled={savingCashToggle}
                        onChange={(e) =>
                          void handleToggleCashAlterationSettings({
                            cashAffectProfitMargin: e.target.checked,
                          })
                        }
                        className="w-4 h-4 accent-[#23388F]"
                      />
                      Contar em Margem &amp; Lucro
                    </label>
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cashAffectStockDraft}
                        disabled={savingCashToggle}
                        onChange={(e) =>
                          void handleToggleCashAlterationSettings({
                            cashAffectStock: e.target.checked,
                          })
                        }
                        className="w-4 h-4 accent-[#23388F]"
                      />
                      Alterar Estoque
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Cadastro da Chave Pix Configurável */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#23388F] border border-blue-200 flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Chave Pix para Recebimento
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Aplicada automaticamente nos QR Codes gerados no Cardápio do Cliente e no Balcão/Mesa.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Chave Pix (CPF, CNPJ, E-mail, Telefone ou Aleatória)
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={pixKeyDraft}
                  onChange={(e) => setPixKeyDraft(e.target.value)}
                  placeholder="Ex: 00.000.000/0001-00 ou email@loja.com"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Recebedor (Pix)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={pixMerchantNameDraft}
                    onChange={(e) => setPixMerchantNameDraft(e.target.value)}
                    placeholder="Ex: NOME DA LANCHONETE"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Cidade do Recebedor
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    value={pixMerchantCityDraft}
                    onChange={(e) => setPixMerchantCityDraft(e.target.value)}
                    placeholder="Ex: SUA CIDADE"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3. Taxa de Entrega: Fixa, por Bairro ou por Distância (km) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Taxa de Entrega (Fixa, por Bairro ou Distância em km)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Escolha o modelo de cobrança aplicado no carrinho do cliente.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
                {[
                  { id: 'fixed', label: 'Taxa Fixa' },
                  { id: 'neighborhood', label: 'Por Bairro' },
                  { id: 'distance', label: 'Por Distância (km)' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDeliveryFeeModeDraft(opt.id as DeliveryFeeMode)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      deliveryFeeModeDraft === opt.id
                        ? 'bg-[#23388F] text-white shadow-xs'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Taxa Padrão / Fallback (R$)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={deliveryFeeDraft}
                  onChange={(e) => setDeliveryFeeDraft(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm font-mono-num"
                />
              </div>
              <p className="text-xs text-slate-600">
                {deliveryFeeModeDraft === 'fixed'
                  ? 'Valor único cobrado em todas as entregas.'
                  : deliveryFeeModeDraft === 'neighborhood'
                  ? 'Usado quando o bairro do cliente não estiver na tabela cadastrada abaixo.'
                  : 'Usado se o cliente ainda não tiver coordenadas resolvidas no checkout.'}
              </p>
            </div>

            {deliveryFeeModeDraft === 'neighborhood' && (() => {
              const presentNorms = new Set(
                neighborhoodFeesDraft.map((r) => normalizeNeighborhoodKey(r.neighborhood))
              );
              const missingDefaultCount = ALL_CRICIUMA_NEIGHBORHOODS.filter(
                (name) => !presentNorms.has(normalizeNeighborhoodKey(name))
              ).length;
              const qNorm = normalizeNeighborhoodKey(neighborhoodSearch);

              const indexedRules = neighborhoodFeesDraft.map((rule, idx) => ({
                rule,
                idx,
                group: getNeighborhoodRegionGroup(rule.neighborhood),
              }));

              const groupedSections = [
                ...CRICIUMA_NEIGHBORHOOD_GROUPS.map((g) => ({
                  regionId: g.regionId,
                  regionLabel: g.regionLabel,
                  items: indexedRules.filter(
                    (entry) =>
                      entry.group?.regionId === g.regionId &&
                      (!qNorm ||
                        normalizeNeighborhoodKey(entry.rule.neighborhood).includes(qNorm) ||
                        normalizeNeighborhoodKey(g.regionLabel).includes(qNorm))
                  ),
                })),
                {
                  regionId: 'custom',
                  regionLabel: 'Outros Bairros Adicionados',
                  items: indexedRules.filter(
                    (entry) =>
                      !entry.group &&
                      (!qNorm ||
                        normalizeNeighborhoodKey(entry.rule.neighborhood).includes(qNorm))
                  ),
                },
              ].filter((sec) => sec.items.length > 0);

              return (
                <div className="space-y-4">
                  {/* Batch Region Pricing + Load Missing + Save */}
                  <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-[#23388F]">
                          Bairros de Criciúma e Taxas ({neighborhoodFeesDraft.length} cadastrados)
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Defina uma taxa por região em lote ou ajuste bairro por bairro abaixo.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {missingDefaultCount > 0 && (
                          <button
                            type="button"
                            onClick={handleLoadMissingCriciumaNeighborhoods}
                            className="px-3 py-1.5 rounded-lg bg-white hover:bg-blue-100 border border-blue-300 text-[#23388F] text-xs font-bold cursor-pointer"
                          >
                            + Completar {missingDefaultCount} Bairros de Criciúma
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={savingGerencia}
                          onClick={() => handleSaveGerenciaSettings()}
                          className="px-3.5 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {savingGerencia ? 'Salvando...' : 'Salvar Taxas por Bairro'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Aplicar Taxa em Lote (Região)
                        </label>
                        <select
                          value={batchRegionId}
                          onChange={(e) => setBatchRegionId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                        >
                          <option value="all">Todas as Regiões</option>
                          {CRICIUMA_NEIGHBORHOOD_GROUPS.map((g) => (
                            <option key={g.regionId} value={g.regionId}>
                              {g.regionLabel}
                            </option>
                          ))}
                          <option value="custom">Outros Bairros Adicionados</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Valor (R$)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={batchRegionFee}
                          onChange={(e) => setBatchRegionFee(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <button
                          type="button"
                          onClick={handleApplyBatchRegionFee}
                          className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                        >
                          Aplicar na Região Selecionada
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Search + Add Custom Neighborhood */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
                    <div className="lg:col-span-5">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Filtrar Bairro
                      </label>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={neighborhoodSearch}
                          onChange={(e) => setNeighborhoodSearch(e.target.value)}
                          placeholder="Buscar por nome do bairro ou região..."
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                    </div>
                    <div className="lg:col-span-4">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Adicionar Outro Bairro
                      </label>
                      <input
                        type="text"
                        value={newNeighborhoodName}
                        onChange={(e) => setNewNeighborhoodName(e.target.value)}
                        placeholder="Ex: Novo Loteamento..."
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div className="lg:col-span-1">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Taxa
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        value={newNeighborhoodFee}
                        onChange={(e) => setNewNeighborhoodFee(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <button
                        type="button"
                        onClick={handleAddNeighborhoodFee}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer h-[38px]"
                      >
                        <Plus className="w-4 h-4" />
                        Adicionar
                      </button>
                    </div>
                  </div>

                  {groupedSections.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                      Nenhum bairro encontrado para a busca atual.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {groupedSections.map((section) => (
                        <div
                          key={section.regionId}
                          className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-extrabold text-[#23388F] uppercase tracking-wide">
                              {section.regionLabel}
                            </h4>
                            <span className="text-[11px] font-bold text-slate-500">
                              {section.items.length} bairro(s)
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {section.items.map(({ rule, idx }) => (
                              <div
                                key={rule.id}
                                className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-white"
                              >
                                <input
                                  type="text"
                                  value={rule.neighborhood}
                                  onChange={(e) => {
                                    const copy = [...neighborhoodFeesDraft];
                                    copy[idx] = { ...rule, neighborhood: e.target.value };
                                    setNeighborhoodFeesDraft(copy);
                                  }}
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                                />
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  value={rule.fee}
                                  onChange={(e) => {
                                    const copy = [...neighborhoodFeesDraft];
                                    copy[idx] = {
                                      ...rule,
                                      fee: Math.max(0, parseFloat(e.target.value) || 0),
                                    };
                                    setNeighborhoodFeesDraft(copy);
                                  }}
                                  className="w-20 px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num text-right"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setNeighborhoodFeesDraft((prev) =>
                                      prev.filter((r) => r.id !== rule.id)
                                    )
                                  }
                                  className="p-1.5 text-slate-400 hover:text-[#E11D23] cursor-pointer"
                                  aria-label={`Remover bairro ${rule.neighborhood}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {deliveryFeeModeDraft === 'distance' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-800 inline-flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[#E11D23]" />
                      Localização de Origem da Loja
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={locatingStoreCoords}
                        onClick={handleResolveStoreGps}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <LocateFixed className="w-3.5 h-3.5" />
                        Usar GPS Atual
                      </button>
                      <button
                        type="button"
                        disabled={locatingStoreCoords}
                        onClick={() => void handleGeocodeStoreAddress()}
                        className="px-3 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Buscar Coordenadas do Endereço
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Endereço da Loja
                    </label>
                    <input
                      type="text"
                      value={storeAddressDraft}
                      onChange={(e) => setStoreAddressDraft(e.target.value)}
                      placeholder="Ex: Rua Exemplo, 100 - Centro - Criciúma/SC"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Latitude da Loja
                      </label>
                      <input
                        type="text"
                        value={storeLatDraft}
                        onChange={(e) => setStoreLatDraft(e.target.value)}
                        placeholder="-28.677500"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Longitude da Loja
                      </label>
                      <input
                        type="text"
                        value={storeLngDraft}
                        onChange={(e) => setStoreLngDraft(e.target.value)}
                        placeholder="-49.369700"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono-num"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Taxa Base (R$)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={distanceBaseFeeDraft}
                      onChange={(e) => setDistanceBaseFeeDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Km Inclusos na Base
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={distanceBaseKmDraft}
                      onChange={(e) => setDistanceBaseKmDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Adicional por Km Extra (R$)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={distanceFeePerKmDraft}
                      onChange={(e) => setDistanceFeePerKmDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Raio Máximo (km, 0 = livre)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min={0}
                      value={maxDeliveryRadiusKmDraft}
                      onChange={(e) => setMaxDeliveryRadiusKmDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#23388F]">Simular distância (km):</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={simDistanceKm}
                      onChange={(e) => setSimDistanceKm(e.target.value)}
                      className="w-20 px-2 py-1 rounded-lg border border-blue-300 bg-white font-mono-num text-right font-bold"
                    />
                  </div>
                  <div className="font-mono-num font-bold text-[#23388F]">
                    {(() => {
                      const d = Math.max(0, parseFloat(simDistanceKm.replace(',', '.')) || 0);
                      const maxR = Math.max(0, parseFloat(maxDeliveryRadiusKmDraft.replace(',', '.')) || 0);
                      if (maxR > 0 && d > maxR) {
                        return `Fora da área máxima (${maxR} km)`;
                      }
                      const bFee = Math.max(0, parseFloat(distanceBaseFeeDraft.replace(',', '.')) || 0);
                      const bKm = Math.max(0, parseFloat(distanceBaseKmDraft.replace(',', '.')) || 0);
                      const pKm = Math.max(0, parseFloat(distanceFeePerKmDraft.replace(',', '.')) || 0);
                      const calc = bFee + Math.max(0, d - bKm) * pKm;
                      return `Frete simulado para ${d} km: ${formatCurrency(calc)}`;
                    })()}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. WhatsApp QR Code (Conexão Direta) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Conexão do WhatsApp (QR Code &amp; Automático)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Leia o QR Code para abrir e responder seu WhatsApp dentro do site e avisar clientes na entrega.
                </p>
              </div>
            </div>

            <WhatsAppQrSection
              waSession={waSession}
              collaboratorName={(() => {
                const connectedDigits = normalizePhoneDigits(
                  waSession.status.connectedUser?.phone || ''
                ).slice(-8);
                if (connectedDigits.length >= 8) {
                  const matched = users.find((u) => {
                    const pDigits = normalizePhoneDigits(
                      privateInfoMap[u.uid]?.phone || ''
                    ).slice(-8);
                    return pDigits === connectedDigits;
                  });
                  if (matched) {
                    return privateInfoMap[matched.uid]?.fullName || matched.displayName;
                  }
                }
                return account.privateInfo?.fullName || account.displayName;
              })()}
              onOpenWhatsAppChat={() => onTabChange('chat')}
              onNotifyToast={onNotifyToast}
              onConnectedPhoneDetected={(phone) => {
                if (!whatsappSenderPhoneDraft.trim()) {
                  const rawDigits = phone.replace(/\D/g, '');
                  const localDigits =
                    rawDigits.startsWith('55') &&
                    (rawDigits.length === 12 || rawDigits.length === 13)
                      ? rawDigits.slice(2)
                      : rawDigits;
                  const formattedLocal = formatPhone(localDigits);
                  if (formattedLocal) {
                    setWhatsappSenderPhoneDraft(formattedLocal);
                  }
                }
              }}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Número do Celular Remetente (WhatsApp da Loja)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    maxLength={24}
                    value={whatsappSenderPhoneDraft}
                    onChange={(e) => setWhatsappSenderPhoneDraft(formatPhone(e.target.value))}
                    placeholder="Ex: (48) 99999-9999"
                    className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Preenchido automaticamente ao conectar pelo QR Code.
                </p>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappNotifyOutDraft}
                  onChange={(e) => setWhatsappNotifyOutDraft(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#23388F] cursor-pointer shrink-0"
                />
                <span className="text-xs font-bold text-slate-800">
                  Enviar mensagem automática ao cliente quando o pedido sair para entrega
                </span>
              </label>
            </div>
          </div>
        </form>
      )}

      {activeTab === 'gerencia' && (
        <div className="space-y-5">
          {/* Mensagens Rápidas do Chat (Criar e Alterar) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Mensagens Rápidas do Chat (WhatsApp)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Crie, altere ou remova os botões de atalho que aparecem acima do campo de mensagem no Chat.
                  </p>
                </div>
              </div>
              {whatsappQuickRepliesDraft.length === 0 && (
                <button
                  type="button"
                  disabled={savingQuickReplies}
                  onClick={() => void handleRestoreDefaultQuickReplies()}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Restaurar Padrões
                </button>
              )}
            </div>

            {/* Formulário para criar nova mensagem rápida */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <p className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                Criar Nova Mensagem Rápida
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Botão (Atalho) *
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={newQuickReplyLabel}
                    onChange={(e) => setNewQuickReplyLabel(e.target.value)}
                    placeholder="Ex: Pedido Pronto"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Texto da Mensagem *
                  </label>
                  <textarea
                    rows={2}
                    maxLength={800}
                    value={newQuickReplyText}
                    onChange={(e) => setNewQuickReplyText(e.target.value)}
                    placeholder="Ex: Olá! Seu pedido já ficou pronto e está aguardando retirada no balcão."
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm resize-y"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  {whatsappQuickRepliesDraft.length}/30 mensagens cadastradas
                  {pixKeyDraft.trim()
                    ? ' · O atalho "Chave Pix" é incluído automaticamente enquanto houver Chave Pix salva.'
                    : ''}
                </span>
                <button
                  type="button"
                  disabled={savingQuickReplies || !newQuickReplyLabel.trim() || !newQuickReplyText.trim()}
                  onClick={() => void handleCreateQuickReply()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  {savingQuickReplies ? 'Salvando...' : 'Criar Mensagem'}
                </button>
              </div>
            </div>

            {/* Lista de mensagens rápidas cadastradas */}
            {whatsappQuickRepliesDraft.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                Nenhuma mensagem rápida cadastrada no momento. Crie uma acima para usar no Chat.
              </div>
            ) : (
              <div className="space-y-2.5">
                {whatsappQuickRepliesDraft.map((item) => {
                  const isEditingThis = editingQuickReplyId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition-colors"
                    >
                      {isEditingThis ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-xs font-bold text-slate-700 mb-1">
                                Nome do Botão
                              </label>
                              <input
                                type="text"
                                maxLength={60}
                                value={editingQuickReplyLabel}
                                onChange={(e) => setEditingQuickReplyLabel(e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                              />
                            </div>
                            <div className="md:col-span-2">
                              <label className="block text-xs font-bold text-slate-700 mb-1">
                                Texto da Mensagem
                              </label>
                              <textarea
                                rows={2}
                                maxLength={800}
                                value={editingQuickReplyText}
                                onChange={(e) => setEditingQuickReplyText(e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm resize-y"
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingQuickReplyId(null);
                                setEditingQuickReplyLabel('');
                                setEditingQuickReplyText('');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={
                                savingQuickReplies ||
                                !editingQuickReplyLabel.trim() ||
                                !editingQuickReplyText.trim()
                              }
                              onClick={() => void handleSaveEditQuickReply()}
                              className="px-3.5 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Salvar Alteração
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <span className="inline-block px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold">
                              {item.label}
                            </span>
                            <p className="text-xs text-slate-600 whitespace-pre-wrap break-words">
                              {item.text}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={savingQuickReplies}
                              onClick={() => handleStartEditQuickReply(item)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#23388F]" />
                              Alterar
                            </button>
                            <button
                              type="button"
                              disabled={savingQuickReplies}
                              onClick={() => void handleDeleteQuickReply(item)}
                              className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-red-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Excluir
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#23388F] border border-blue-200 flex items-center justify-center shrink-0">
                <Printer className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Cadastro de Impressora Padrão
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Cadastre a impressora padrão desta estação, largura do cupom (80mm, 58mm ou A4), vias e impressão automática.
                </p>
              </div>
            </div>
            <PrinterSettingsForm
              onSaved={(cfg) => {
                onNotifyToast(
                  'Impressora Padrão Salva',
                  `${cfg.printerName} (${getPaperSizeLabel(cfg.paperSize)}) definida como padrão.`
                );
              }}
              onTriggerTestPrint={(payload) => setPrintPayload(payload)}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 text-[#E11D23] border border-red-200 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Senha das Abas Administrativas
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Protege o acesso a Fechar Caixa, Margem &amp; Lucro, Cardápio &amp; Preços, Estoque, Gerência e Contas e Cargos.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onLockAdminTabs();
                  setPinInput('');
                  onNotifyToast(
                    'Áreas bloqueadas',
                    'A senha será solicitada ao abrir qualquer aba protegida.'
                  );
                }}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#E11D23]" />
                Bloquear Abas Agora
              </button>
            </div>

            {changePinError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                {changePinError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {adminSecurityConfig && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Senha Atual
                  </label>
                  <input
                    type={showChangePins ? 'text' : 'password'}
                    value={currentPinDraft}
                    onChange={(e) => setCurrentPinDraft(e.target.value)}
                    placeholder="Digite a senha atual"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nova Senha (mín. 4 caracteres)
                </label>
                <input
                  type={showChangePins ? 'text' : 'password'}
                  value={nextPinDraft}
                  onChange={(e) => setNextPinDraft(e.target.value)}
                  placeholder="Nova senha"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Confirmar Nova Senha
                </label>
                <input
                  type={showChangePins ? 'text' : 'password'}
                  value={confirmNextPinDraft}
                  onChange={(e) => setConfirmNextPinDraft(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showChangePins}
                  onChange={(e) => setShowChangePins(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#23388F]"
                />
                Mostrar senhas digitadas
              </label>
              <button
                type="button"
                disabled={savingNewPin}
                onClick={() => void handleChangeAdminPinInGerencia()}
                className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-sm"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {savingNewPin ? 'Salvando...' : 'Atualizar Senha Administrativa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CADASTRAR / EDITAR LANCHE */}
      {editingMenu && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMenuModal}
            className="bg-white w-full max-w-2xl rounded-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-lg font-extrabold text-slate-900">
                {editingMenu.id ? 'Editar Lanche' : 'Cadastrar Novo Lanche'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingMenu(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Item *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingMenu.name}
                    onChange={(e) =>
                      setEditingMenu({ ...editingMenu, name: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Descrição *
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={editingMenu.description}
                    onChange={(e) =>
                      setEditingMenu({ ...editingMenu, description: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Categoria
                  </label>
                  <select
                    value={editingMenu.category}
                    onChange={(e) =>
                      setEditingMenu({
                        ...editingMenu,
                        category: e.target.value as MenuCategory,
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  >
                    {(Object.keys(MENU_CATEGORY_LABELS) as MenuCategory[]).map((catKey) => (
                      <option key={catKey} value={catKey}>
                        {MENU_CATEGORY_LABELS[catKey]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Preço de Venda (R$)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={editingMenu.price}
                    onChange={(e) =>
                      setEditingMenu({
                        ...editingMenu,
                        price: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                  />
                </div>
                <div className="sm:col-span-2 p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5 text-[#23388F]" />
                      Foto do Lanche / Cardápio
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingMenu.available}
                        onChange={(e) =>
                          setEditingMenu({
                            ...editingMenu,
                            available: e.target.checked,
                          })
                        }
                      />
                      Disponível no Cardápio
                    </label>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                    <div className="w-24 h-24 rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center relative">
                      {editingMenu.imageUrl ? (
                        <img
                          src={editingMenu.imageUrl}
                          alt={editingMenu.name || 'Prévia do lanche'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-slate-400 p-2 text-center">
                          <ImageIcon className="w-6 h-6 mb-1" />
                          <span className="text-[10px] leading-tight font-medium">
                            Sem foto
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex-1 w-full space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={menuPhotoInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleMenuPhotoFileChange}
                          className="hidden"
                        />
                        <input
                          ref={menuCameraInputRef}
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={handleMenuPhotoFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingMenuPhoto}
                          onClick={() => void handleOpenMenuCamera()}
                          className="px-3 py-1.5 rounded-lg bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer shadow-xs"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          Abrir Câmera / Bater Foto
                        </button>
                        <button
                          type="button"
                          disabled={uploadingMenuPhoto}
                          onClick={() => menuPhotoInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingMenuPhoto ? 'Processando...' : 'Enviar Foto do Aparelho'}
                        </button>
                        {editingMenu.imageUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingMenu({ ...editingMenu, imageUrl: '' })
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remover Foto
                          </button>
                        )}
                      </div>

                      {menuCameraError && (
                        <p className="text-[11px] font-medium text-amber-700">
                          {menuCameraError}
                        </p>
                      )}

                      {menuCameraOpen && (
                        <div className="p-2.5 rounded-xl bg-slate-900 space-y-2">
                          <video
                            ref={menuVideoRef}
                            playsInline
                            muted
                            className="w-full max-h-56 rounded-lg object-cover bg-black"
                          />
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={stopMenuCameraStream}
                              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={uploadingMenuPhoto}
                              onClick={() => void handleCaptureMenuCameraPhoto()}
                              className="px-3.5 py-1.5 rounded-lg bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              Bater Foto Agora
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="relative">
                          <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={
                              editingMenu.imageUrl.startsWith('data:image/')
                                ? ''
                                : editingMenu.imageUrl
                            }
                            onChange={(e) =>
                              setEditingMenu({ ...editingMenu, imageUrl: e.target.value })
                            }
                            placeholder={
                              editingMenu.imageUrl.startsWith('data:image/')
                                ? 'Foto enviada do aparelho (ou cole URL)'
                                : 'Ex: https://site.com/foto-lanche.jpg'
                            }
                            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                        </div>

                        <select
                          value={
                            PRESET_IMAGES.some((p) => p.url === editingMenu.imageUrl)
                              ? editingMenu.imageUrl
                              : '__custom__'
                          }
                          onChange={(e) => {
                            if (e.target.value === '__custom__') return;
                            setEditingMenu({ ...editingMenu, imageUrl: e.target.value });
                          }}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                        >
                          {!PRESET_IMAGES.some((p) => p.url === editingMenu.imageUrl) && (
                            <option value="__custom__">
                              Foto personalizada / enviada
                            </option>
                          )}
                          {PRESET_IMAGES.map((img) => (
                            <option key={img.url} value={img.url}>
                              Modelo pronto: {img.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Recipe Ingredients */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900">
                    Ficha Técnica (Insumos em g / un)
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      const firstInv = inventory[0];
                      if (!firstInv) return;
                      const recipeUnit: MeasureUnit =
                        firstInv.unit === 'kg' ? 'g' : firstInv.unit;
                      const newIng: RecipeIngredient = {
                        inventoryItemId: firstInv.id,
                        inventoryItemName: firstInv.name,
                        unit: recipeUnit,
                        amount: recipeUnit === 'g' ? 50 : 1,
                        removable: true,
                      };
                      setEditingMenu({
                        ...editingMenu,
                        recipe: [...editingMenu.recipe, newIng],
                      });
                    }}
                    className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                  >
                    + Adicionar Insumo
                  </button>
                </div>

                {editingMenu.recipe.map((r, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2">
                    <select
                      value={r.inventoryItemId}
                      onChange={(e) => {
                        const inv = inventoryMap[e.target.value];
                        if (!inv) return;
                        const recipeUnit: MeasureUnit =
                          inv.unit === 'kg' ? 'g' : inv.unit;
                        const copy = [...editingMenu.recipe];
                        copy[idx] = {
                          ...r,
                          inventoryItemId: inv.id,
                          inventoryItemName: inv.name,
                          unit: recipeUnit,
                        };
                        setEditingMenu({ ...editingMenu, recipe: copy });
                      }}
                      className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                    >
                      {inventory.map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.name} ({inv.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step={r.unit === 'kg' ? '0.01' : '1'}
                      value={r.amount}
                      onChange={(e) => {
                        const copy = [...editingMenu.recipe];
                        copy[idx] = { ...r, amount: Number(e.target.value) || 0 };
                        setEditingMenu({ ...editingMenu, recipe: copy });
                      }}
                      className="w-20 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                    />
                    <span className="text-xs font-mono-num text-slate-500 w-6">
                      {r.unit}
                    </span>
                    <label className="text-xs flex items-center gap-1 text-slate-600">
                      <input
                        type="checkbox"
                        checked={r.removable}
                        onChange={(e) => {
                          const copy = [...editingMenu.recipe];
                          copy[idx] = { ...r, removable: e.target.checked };
                          setEditingMenu({ ...editingMenu, recipe: copy });
                        }}
                      />
                      Removível
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMenu({
                          ...editingMenu,
                          recipe: editingMenu.recipe.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Extras */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900">
                    Adicionais Opcionais
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      const firstInv = inventory[0];
                      if (!firstInv) return;
                      const extUnit: MeasureUnit =
                        firstInv.unit === 'kg' ? 'g' : firstInv.unit;
                      const newExt: MenuExtra = {
                        id: createSafeId('ext'),
                        name: `Extra ${firstInv.name}`,
                        price: 5.0,
                        inventoryItemId: firstInv.id,
                        unit: extUnit,
                        amount: extUnit === 'g' ? 40 : 1,
                      };
                      setEditingMenu({
                        ...editingMenu,
                        extras: [...editingMenu.extras, newExt],
                      });
                    }}
                    className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                  >
                    + Adicionar Extra
                  </button>
                </div>

                {editingMenu.extras.map((ext, idx) => (
                  <div key={ext.id} className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={ext.name}
                      onChange={(e) => {
                        const copy = [...editingMenu.extras];
                        copy[idx] = { ...ext, name: e.target.value };
                        setEditingMenu({ ...editingMenu, extras: copy });
                      }}
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="number"
                      step="0.5"
                      value={ext.price}
                      onChange={(e) => {
                        const copy = [...editingMenu.extras];
                        copy[idx] = { ...ext, price: Number(e.target.value) || 0 };
                        setEditingMenu({ ...editingMenu, extras: copy });
                      }}
                      className="w-20 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                      placeholder="R$"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMenu({
                          ...editingMenu,
                          extras: editingMenu.extras.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditingMenu(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Salvar Lanche
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: INSUMO DE ESTOQUE */}
      {invModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveInventoryModal}
            className="bg-white w-full max-w-lg max-h-[92vh] rounded-3xl overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <h3 className="text-lg font-extrabold text-slate-900">
                {invDraft.id ? 'Editar Insumo' : 'Cadastrar Insumo'}
              </h3>
              <button
                type="button"
                onClick={() => setInvModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Nome do Insumo *
                </label>
                <input
                  type="text"
                  required
                  value={invDraft.name}
                  onChange={(e) =>
                    setInvDraft({ ...invDraft, name: e.target.value })
                  }
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 whitespace-nowrap">
                    Categoria
                  </label>
                  <select
                    value={invDraft.category}
                    onChange={(e) =>
                      setInvDraft({
                        ...invDraft,
                        category: e.target.value as InventoryCategory,
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="ingrediente">Ingrediente</option>
                    <option value="pao">Pão</option>
                    <option value="bebida">Bebida</option>
                    <option value="embalagem">Embalagem</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 whitespace-nowrap">
                    Unidade de Controle
                  </label>
                  <select
                    value={invDraft.unit}
                    onChange={(e) =>
                      setInvDraft({
                        ...invDraft,
                        unit: e.target.value as MeasureUnit,
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="kg">KG — Quilos (desconto em g)</option>
                    <option value="g">G — Gramas</option>
                    <option value="un">UN — Unidades</option>
                  </select>
                </div>
              </div>

              <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                Controle selecionado: <strong className="text-slate-900">{getInventoryUnitUsageLabel(invDraft.unit)}</strong> · Valor total em estoque:{' '}
                <strong className="text-emerald-700 font-mono-num">
                  {formatCurrency((Number(invDraft.quantity) || 0) * (Number(invDraft.costPerUnit) || 0))}
                </strong>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Qtd Atual
                  </label>
                  <input
                    type="number"
                    step={invDraft.unit === 'kg' ? '0.001' : '1'}
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    required
                    value={invDraft.quantity}
                    onChange={(e) =>
                      setInvDraft({
                        ...invDraft,
                        quantity: clampStockQuantity(parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custo / {invDraft.unit} (R$)
                  </label>
                  <input
                    type="number"
                    step={invDraft.unit === 'g' ? '0.001' : '0.05'}
                    min={0}
                    required
                    value={invDraft.costPerUnit}
                    onChange={(e) =>
                      setInvDraft({
                        ...invDraft,
                        costPerUnit: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#E11D23] mb-1">
                    Qtd Crítica (≤ {invDraft.unit})
                  </label>
                  <input
                    type="number"
                    step={invDraft.unit === 'kg' ? '0.001' : '1'}
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    required
                    value={invDraft.criticalQuantity ?? getEffectiveStockThresholds(invDraft).criticalMax}
                    onChange={(e) =>
                      setInvDraft({
                        ...invDraft,
                        criticalQuantity: clampStockQuantity(parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-red-200 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-emerald-700 mb-1">
                    Qtd Normal (≥ {invDraft.unit})
                  </label>
                  <input
                    type="number"
                    step={invDraft.unit === 'kg' ? '0.001' : '1'}
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    required
                    value={invDraft.normalQuantity ?? getEffectiveStockThresholds(invDraft).normalMin}
                    onChange={(e) => {
                      const val = clampStockQuantity(parseFloat(e.target.value) || 0);
                      setInvDraft({
                        ...invDraft,
                        minQuantity: val,
                        normalQuantity: val,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-emerald-200 text-sm font-mono-num"
                  />
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setInvModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-sm font-bold cursor-pointer"
              >
                Salvar Insumo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CONFIGURAR CRITÉRIOS DE QUANTIDADE NORMAL / MÉDIA / CRÍTICA */}
      {thresholdModalTier && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveThresholdsModal}
            className="bg-white w-full max-w-4xl max-h-[90vh] rounded-3xl overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Definir Limites: Normal, Média e Crítica
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Configure a quantidade que define cada faixa de alerta por insumo ou em lote por unidade (KG, G ou UN).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setThresholdModalTier(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Tier Legend Tabs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setThresholdModalTier('normal')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    thresholdModalTier === 'normal'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-emerald-50/70 text-emerald-950 border-emerald-200'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Quantidade Normal
                  </div>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    Saldo Atual ≥ Qtd Normal
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setThresholdModalTier('baixo')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    thresholdModalTier === 'baixo'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50/80 text-amber-950 border-amber-200'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Quantidade Média
                  </div>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    Entre Qtd Crítica e Qtd Normal
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setThresholdModalTier('critico')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    thresholdModalTier === 'critico'
                      ? 'bg-[#E11D23] text-white border-[#E11D23]'
                      : 'bg-red-50/80 text-red-950 border-red-200'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Quantidade Crítica
                  </div>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    Saldo Atual ≤ Qtd Crítica (ou 0)
                  </p>
                </button>
              </div>

              {/* Quick Batch Apply by Unit */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Aplicar em lote na unidade
                  </label>
                  <select
                    value={batchThresholdUnit}
                    onChange={(e) =>
                      setBatchThresholdUnit(e.target.value as 'all' | MeasureUnit)
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  >
                    <option value="kg">Somente KG (Quilos)</option>
                    <option value="g">Somente G (Gramas)</option>
                    <option value="un">Somente UN (Unidades)</option>
                    <option value="all">Todos os Produtos</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#E11D23] mb-1">
                    Crítica até (≤)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    step="0.1"
                    value={batchCriticalInput}
                    onChange={(e) => setBatchCriticalInput(e.target.value)}
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-emerald-700 mb-1">
                    Normal a partir de (≥)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    step="0.1"
                    value={batchNormalInput}
                    onChange={(e) => setBatchNormalInput(e.target.value)}
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-white text-xs font-mono-num"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const cVal = clampStockQuantity(parseFloat(batchCriticalInput) || 0);
                    const nVal = clampStockQuantity(
                      Math.max(parseFloat(batchNormalInput) || 0, cVal)
                    );
                    setThresholdDrafts((prev) => {
                      const next = { ...prev };
                      for (const item of inventory) {
                        if (batchThresholdUnit === 'all' || item.unit === batchThresholdUnit) {
                          next[item.id] = { criticalMax: cVal, normalMin: nVal };
                        }
                      }
                      return next;
                    });
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold cursor-pointer"
                >
                  Aplicar aos Itens
                </button>
              </div>

              {/* Per-item threshold table */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                        <th className="py-2.5 px-3">Insumo</th>
                        <th className="py-2.5 px-3">Unidade</th>
                        <th className="py-2.5 px-3 text-right">Qtd. Atual</th>
                        <th className="py-2.5 px-3 text-right text-[#E11D23]">Crítica (≤)</th>
                        <th className="py-2.5 px-3 text-center text-amber-700">Faixa Média</th>
                        <th className="py-2.5 px-3 text-right text-emerald-700">Normal (≥)</th>
                        <th className="py-2.5 px-3 text-right">Status Resultante</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {inventory.map((item) => {
                        const draft =
                          thresholdDrafts[item.id] ?? getEffectiveStockThresholds(item);
                        const previewAlert = getStockAlertInfo({
                          quantity: item.quantity,
                          minQuantity: draft.normalMin,
                          criticalQuantity: draft.criticalMax,
                          normalQuantity: draft.normalMin,
                        });
                        const matchesSelectedTier =
                          previewAlert.severity === thresholdModalTier;

                        return (
                          <tr
                            key={item.id}
                            className={
                              matchesSelectedTier ? 'bg-slate-50/90' : 'hover:bg-slate-50/50'
                            }
                          >
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              {item.name}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 uppercase font-mono-num">
                              {item.unit}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num font-bold text-slate-900">
                              {formatStockQuantity(item.quantity, item.unit)}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <input
                                type="number"
                                step={item.unit === 'kg' ? '0.01' : '1'}
                                min={0}
                                max={MAX_STOCK_QUANTITY}
                                value={draft.criticalMax}
                                onChange={(e) => {
                                  const nextCrit = clampStockQuantity(
                                    parseFloat(e.target.value) || 0
                                  );
                                  setThresholdDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      criticalMax: nextCrit,
                                      normalMin: Math.max(draft.normalMin, nextCrit),
                                    },
                                  }));
                                }}
                                className="w-20 px-2 py-1 rounded-lg border border-red-200 text-right font-mono-num"
                              />
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono-num text-amber-800 whitespace-nowrap">
                              {draft.normalMin > draft.criticalMax
                                ? `${draft.criticalMax.toLocaleString('pt-BR')} a ${draft.normalMin.toLocaleString('pt-BR')} ${item.unit}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <input
                                type="number"
                                step={item.unit === 'kg' ? '0.01' : '1'}
                                min={0}
                                max={MAX_STOCK_QUANTITY}
                                value={draft.normalMin}
                                onChange={(e) => {
                                  const nextNorm = clampStockQuantity(
                                    parseFloat(e.target.value) || 0
                                  );
                                  setThresholdDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      criticalMax: Math.min(draft.criticalMax, nextNorm),
                                      normalMin: nextNorm,
                                    },
                                  }));
                                }}
                                className="w-20 px-2 py-1 rounded-lg border border-emerald-200 text-right font-mono-num"
                              />
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${previewAlert.badgeClass}`}
                              >
                                {previewAlert.shortLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setThresholdModalTier(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingThresholds}
                className="px-5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {savingThresholds ? 'Salvando...' : 'Salvar Limites no Estoque'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EDITAR DADOS DA CONTA (CLIENTE / MOTOBOY / BALCÃO / ADMINISTRADOR) */}
      {editingUserDraft && (() => {
        const isProtectedAdmin =
          editingUserDraft.uid === account.uid ||
          editingUserDraft.hiddenEmail.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL ||
          normalizePhoneDigits(editingUserDraft.phone) === BOOTSTRAP_ADMIN_PHONE_DIGITS;
        const supportsManualPassword =
          editingUserDraft.newRole === 'admin' ||
          editingUserDraft.newRole === 'motoboy' ||
          editingUserDraft.newRole === 'balcao';

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (savingUserEdit || deletingUser) return;
                setEditUserError(null);
                const phoneDigits = normalizePhoneDigits(editingUserDraft.phone);
                const allowOptionalEmptyBalcaoPhone =
                  editingUserDraft.uid === 'balcao_atendimentos' &&
                  editingUserDraft.newRole === 'balcao' &&
                  phoneDigits.length === 0;
                if (!allowOptionalEmptyBalcaoPhone && phoneDigits.length < 10) {
                  setEditUserError(
                    'Informe um número de celular válido com DDD.'
                  );
                  return;
                }
                if (
                  editingUserDraft.newAccessPassword.trim().length > 0 &&
                  editingUserDraft.newAccessPassword.trim().length < 4
                ) {
                  setEditUserError(
                    'A nova senha manual deve ter pelo menos 4 caracteres.'
                  );
                  return;
                }
                setSavingUserEdit(true);
                try {
                  await updateUserAccountDetails({
                    uid: editingUserDraft.uid,
                    fullName: editingUserDraft.fullName,
                    cpf: formatCPF(editingUserDraft.cpf),
                    phone: phoneDigits.length > 0 ? formatPhone(editingUserDraft.phone) : '',
                    address: editingUserDraft.address,
                    newAccessPassword: editingUserDraft.newAccessPassword,
                    currentRole: editingUserDraft.currentRole,
                    newRole: editingUserDraft.newRole,
                    adminUid: account.uid,
                  });
                  const refreshed = await fetchUserPrivateInfoForAdmin(
                    editingUserDraft.uid
                  );
                  setPrivateInfoMap((prev) => ({
                    ...prev,
                    [editingUserDraft.uid]: refreshed,
                  }));
                  onNotifyToast(
                    'Dados atualizados',
                    editingUserDraft.newAccessPassword.trim()
                      ? `Cadastro e senha manual de ${editingUserDraft.fullName} atualizados com sucesso.`
                      : `Cadastro de ${editingUserDraft.fullName} atualizado com sucesso.`
                  );
                  setEditingUserDraft(null);
                  setConfirmingDeleteUser(false);
                } catch (err) {
                  setEditUserError(
                    err instanceof Error ? err.message : 'Erro ao atualizar cadastro.'
                  );
                } finally {
                  setSavingUserEdit(false);
                }
              }}
              className="bg-white w-full max-w-lg rounded-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <h3 className="text-lg font-extrabold text-slate-900">
                  Editar Dados da Conta
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingUserDraft(null);
                    setConfirmingDeleteUser(false);
                    setEditUserError(null);
                  }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome e Sobrenome *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingUserDraft.fullName}
                    onChange={(e) =>
                      setEditingUserDraft({
                        ...editingUserDraft,
                        fullName: e.target.value,
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      CPF
                    </label>
                    <input
                      type="text"
                      value={editingUserDraft.cpf}
                      onChange={(e) =>
                        setEditingUserDraft({
                          ...editingUserDraft,
                          cpf: formatCPF(e.target.value),
                        })
                      }
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Número do Celular (WhatsApp){' '}
                      {editingUserDraft.uid === 'balcao_atendimentos' &&
                      editingUserDraft.newRole === 'balcao'
                        ? '(opcional)'
                        : '*'}
                    </label>
                    <input
                      type="tel"
                      required={
                        !(
                          editingUserDraft.uid === 'balcao_atendimentos' &&
                          editingUserDraft.newRole === 'balcao'
                        )
                      }
                      value={editingUserDraft.phone}
                      onChange={(e) =>
                        setEditingUserDraft({
                          ...editingUserDraft,
                          phone: formatPhone(e.target.value),
                        })
                      }
                      placeholder="(48) 99999-9999"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Endereço
                  </label>
                  <input
                    type="text"
                    value={editingUserDraft.address}
                    onChange={(e) =>
                      setEditingUserDraft({
                        ...editingUserDraft,
                        address: e.target.value,
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Tipo de Conta / Cargo
                  </label>
                  <select
                    value={editingUserDraft.newRole}
                    disabled={isProtectedAdmin}
                    title={
                      isProtectedAdmin
                        ? 'Administrador principal protegido'
                        : 'Alterar tipo de conta'
                    }
                    onChange={(e) =>
                      setEditingUserDraft({
                        ...editingUserDraft,
                        newRole: e.target.value as UserRole,
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed bg-white"
                  >
                    <option value="cliente">Cliente</option>
                    <option value="motoboy">Motoboy</option>
                    <option value="balcao">Atendente Balcão</option>
                    <option value="admin">Administrador</option>
                  </select>
                </div>

                {editUserError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                    {editUserError}
                  </div>
                )}

                {supportsManualPassword && (
                  <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-extrabold text-[#23388F] flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" />
                        Senha Manual de Acesso (Senha Esquecida)
                      </label>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          editingUserDraft.hasAccessPassword
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {editingUserDraft.hasAccessPassword
                          ? 'Senha definida'
                          : 'Sem senha definida'}
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        type={showEditUserPassword ? 'text' : 'password'}
                        value={editingUserDraft.newAccessPassword}
                        onChange={(e) =>
                          setEditingUserDraft({
                            ...editingUserDraft,
                            newAccessPassword: e.target.value,
                          })
                        }
                        placeholder={
                          editingUserDraft.hasAccessPassword
                            ? 'Digite nova senha para redefinir (ou deixe vazio)'
                            : 'Defina uma senha manual (mín. 4 caracteres)'
                        }
                        className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-blue-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEditUserPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={
                          showEditUserPassword ? 'Ocultar senha' : 'Mostrar senha'
                        }
                      >
                        {showEditUserPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Para contas de <strong>Administrador</strong>,{' '}
                      <strong>Motoboy</strong> e <strong>Atendimento Balcão</strong>. Quando o número de celular for identificado no login, essa senha manual será solicitada (ou redefinida aqui se esquecida).
                    </p>
                  </div>
                )}

                {/* Campo Remover Cadastro Atual (permite novo cadastro com mesmo celular) */}
                <div className="pt-2 border-t border-slate-200">
                  <div className="rounded-2xl border border-red-200 bg-red-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-extrabold text-[#E11D23]">
                        Remover Cadastro Atual
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {isProtectedAdmin
                          ? 'Conta principal do Administrador protegida contra remoção.'
                          : 'Remove o cadastro atual sem bloquear a pessoa. Ela poderá se cadastrar novamente no sistema com o mesmo número de celular quando quiser.'}
                      </p>
                    </div>
                    {!isProtectedAdmin && (
                      confirmingDeleteUser ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={deletingUser}
                            onClick={async () => {
                              if (deletingUser) return;
                              setDeletingUser(true);
                              setEditUserError(null);
                              try {
                                await deleteUserAccount({
                                  uid: editingUserDraft.uid,
                                  email: editingUserDraft.hiddenEmail,
                                  phone: editingUserDraft.phone,
                                  adminUid: account.uid,
                                });
                                setPrivateInfoMap((prev) => {
                                  const next = { ...prev };
                                  delete next[editingUserDraft.uid];
                                  return next;
                                });
                                onNotifyToast(
                                  'Cadastro removido',
                                  `O cadastro atual de ${editingUserDraft.fullName} foi removido. Esta pessoa poderá se cadastrar novamente no sistema com o mesmo número de celular.`
                                );
                                setEditingUserDraft(null);
                                setConfirmingDeleteUser(false);
                              } catch (err) {
                                setEditUserError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Erro ao remover cadastro.'
                                );
                              } finally {
                                setDeletingUser(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                          >
                            {deletingUser ? 'Removendo...' : 'Confirmar Remoção'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingUser}
                            onClick={() => setConfirmingDeleteUser(false)}
                            className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Não
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingDeleteUser(true)}
                          className="px-3.5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer self-start sm:self-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remover Cadastro
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingUserDraft(null);
                    setConfirmingDeleteUser(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingUserEdit || deletingUser}
                  className="px-5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {savingUserEdit ? 'Salvando...' : 'Salvar Dados'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* MODAL: CADASTRAR NOVO USUÁRIO (CONTAS E CARGOS) */}
      {createUserModalOpen && (() => {
        const supportsManualPassword =
          newUserRole === 'admin' ||
          newUserRole === 'motoboy' ||
          newUserRole === 'balcao';

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (creatingUser) return;
                setCreateUserError(null);

                if (newUserFullName.trim().length < 2) {
                  setCreateUserError('Informe o nome completo do usuário.');
                  return;
                }
                if (normalizePhoneDigits(newUserPhone).length < 10) {
                  setCreateUserError('Informe um número de celular válido com DDD.');
                  return;
                }
                const rawCpf = newUserCpf.replace(/\D/g, '');
                if (rawCpf.length > 0 && rawCpf.length !== 11) {
                  setCreateUserError('Informe um CPF válido com 11 dígitos ou deixe em branco.');
                  return;
                }
                if (
                  newUserAccessPassword.trim().length > 0 &&
                  newUserAccessPassword.trim().length < 4
                ) {
                  setCreateUserError('A senha manual de acesso deve ter pelo menos 4 caracteres.');
                  return;
                }

                setCreatingUser(true);
                try {
                  const created = await adminCreateUserAccount({
                    fullName: newUserFullName.trim(),
                    phone: newUserPhone,
                    cpf: newUserCpf,
                    address: newUserAddress.trim(),
                    role: newUserRole,
                    accessPassword: supportsManualPassword ? newUserAccessPassword : '',
                    adminUid: account.uid,
                  });
                  setPrivateInfoMap((prev) => ({
                    ...prev,
                    [created.uid]: created.privateInfo,
                  }));
                  const roleLabel =
                    newUserRole === 'admin'
                      ? 'Administrador'
                      : newUserRole === 'motoboy'
                      ? 'Motoboy'
                      : newUserRole === 'balcao'
                      ? 'Atendente Balcão'
                      : 'Cliente';
                  onNotifyToast(
                    'Usuário cadastrado!',
                    `${created.privateInfo.fullName} foi adicionado como ${roleLabel}.`
                  );
                  setCreateUserModalOpen(false);
                } catch (err) {
                  setCreateUserError(
                    err instanceof Error ? err.message : 'Erro ao cadastrar usuário.'
                  );
                } finally {
                  setCreatingUser(false);
                }
              }}
              className="bg-white w-full max-w-lg rounded-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-red-50 text-[#E11D23] flex items-center justify-center shrink-0">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-slate-900">
                      Cadastrar Novo Usuário
                    </h3>
                    <p className="text-xs text-slate-500">
                      Crie uma conta de Cliente, Motoboy, Balcão ou Administrador pelo celular.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={creatingUser}
                  onClick={() => setCreateUserModalOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome Completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={newUserFullName}
                    onChange={(e) => setNewUserFullName(e.target.value)}
                    placeholder="Ex: João da Silva"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Número do Celular (WhatsApp) *
                    </label>
                    <input
                      type="tel"
                      required
                      value={newUserPhone}
                      onChange={(e) => setNewUserPhone(formatPhone(e.target.value))}
                      placeholder="(48) 99999-9999"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      CPF (opcional)
                    </label>
                    <input
                      type="text"
                      value={newUserCpf}
                      onChange={(e) => setNewUserCpf(formatCPF(e.target.value))}
                      placeholder="000.000.000-00"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Endereço (opcional)
                  </label>
                  <input
                    type="text"
                    value={newUserAddress}
                    onChange={(e) => setNewUserAddress(e.target.value)}
                    placeholder="Nº da Casa, Rua, Bairro, Cidade"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Tipo de Conta / Cargo *
                  </label>
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white"
                  >
                    <option value="cliente">Cliente</option>
                    <option value="motoboy">Motoboy</option>
                    <option value="balcao">Atendente Balcão</option>
                    <option value="admin">Administrador</option>
                  </select>
                </div>

                {supportsManualPassword && (
                  <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2.5">
                    <label className="text-xs font-extrabold text-[#23388F] flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      Senha Manual de Acesso
                    </label>
                    <div className="relative">
                      <input
                        type={showNewUserPassword ? 'text' : 'password'}
                        value={newUserAccessPassword}
                        onChange={(e) => setNewUserAccessPassword(e.target.value)}
                        placeholder="Defina uma senha manual (mín. 4 caracteres)"
                        className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-blue-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewUserPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={showNewUserPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        {showNewUserPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Permite que este usuário acesse sua conta diretamente pelo celular na aba{' '}
                      <strong>Possuo Cadastro</strong> usando esta senha.
                    </p>
                  </div>
                )}

                {createUserError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                    {createUserError}
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
                <button
                  type="button"
                  disabled={creatingUser}
                  onClick={() => setCreateUserModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="px-5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  {creatingUser ? 'Cadastrando...' : 'Cadastrar Usuário'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* MODAL: ENTRADA DE COMPRA POR NOTA / FORNECEDOR */}
      {purchaseModalOpen && (() => {
        const selectedInv = inventoryMap[purchaseItemId];
        const parsedQty = parseFloat(purchaseQty.replace(',', '.')) || 0;
        const parsedTotal = parseFloat(purchaseTotalCost.replace(',', '.')) || 0;
        const previewNewQty = selectedInv
          ? clampStockQuantity(selectedInv.quantity + Math.max(0, parsedQty))
          : 0;
        const previewAvgCost =
          selectedInv && previewNewQty > 0
            ? (selectedInv.quantity * selectedInv.costPerUnit + parsedTotal) / previewNewQty
            : 0;

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <form
              onSubmit={handleSavePurchaseEntry}
              className="bg-white w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Entrada de Compra / Nota Fiscal
                  </h3>
                  <p className="text-xs text-slate-600">
                    Soma a quantidade no estoque e recalcula o custo médio ponderado.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPurchaseModalOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Insumo / Produto *
                  </label>
                  <select
                    required
                    value={purchaseItemId}
                    onChange={(e) => setPurchaseItemId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                  >
                    {inventory.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.name} (Atual: {formatStockQuantity(inv.quantity, inv.unit)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Fornecedor *
                    </label>
                    <input
                      type="text"
                      required
                      value={purchaseSupplier}
                      onChange={(e) => setPurchaseSupplier(e.target.value)}
                      placeholder="Ex: Atacadão, Açougue Silva"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Nº Nota / Cupom (opcional)
                    </label>
                    <input
                      type="text"
                      value={purchaseInvoice}
                      onChange={(e) => setPurchaseInvoice(e.target.value)}
                      placeholder="Ex: 001458"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quantidade Comprada ({selectedInv?.unit || 'un'}) *
                    </label>
                    <input
                      type="number"
                      step={selectedInv?.unit === 'kg' ? '0.01' : '1'}
                      min={0.001}
                      max={MAX_STOCK_QUANTITY}
                      required
                      value={purchaseQty}
                      onChange={(e) => setPurchaseQty(e.target.value)}
                      placeholder="Ex: 10"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Valor Total Pago (R$) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      required
                      value={purchaseTotalCost}
                      onChange={(e) => setPurchaseTotalCost(e.target.value)}
                      placeholder="Ex: 320.00"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Observações (opcional)
                  </label>
                  <input
                    type="text"
                    value={purchaseNotes}
                    onChange={(e) => setPurchaseNotes(e.target.value)}
                    placeholder="Ex: Compra semanal com desconto à vista"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                {selectedInv && parsedQty > 0 && (
                  <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-[#23388F] space-y-1">
                    <p className="font-bold">Prévia do Recálculo Automático:</p>
                    <p className="font-mono-num">
                      Novo Saldo:{' '}
                      <strong>
                        {formatStockQuantity(previewNewQty, selectedInv.unit)}
                      </strong>{' '}
                      (era {formatStockQuantity(selectedInv.quantity, selectedInv.unit)})
                    </p>
                    <p className="font-mono-num">
                      Novo Custo Médio:{' '}
                      <strong>
                        {formatCurrency(previewAvgCost)}/{selectedInv.unit}
                      </strong>{' '}
                      (era {formatCurrency(selectedInv.costPerUnit)}/{selectedInv.unit})
                    </p>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPurchaseModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPurchase}
                  className="px-5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {savingPurchase ? 'Registrando...' : 'Confirmar Entrada no Estoque'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* MODAL ZOOM FOTO DA NOTA DO MOTOBOY */}
      {zoomReceiptPhotoUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomReceiptPhotoUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomReceiptPhotoUrl(null)}
              className="absolute top-3 right-3 p-2 rounded-full bg-slate-900/80 text-white hover:bg-slate-900 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={zoomReceiptPhotoUrl}
              alt="Comprovante ampliado"
              className="w-full max-h-[82vh] object-contain bg-slate-100"
            />
          </div>
        </div>
      )}

      <ReceiptPrintModal
        payload={printPayload}
        onClose={() => setPrintPayload(null)}
      />

      <PrinterSettingsModal
        open={printerSettingsOpen}
        onClose={() => setPrinterSettingsOpen(false)}
        onTriggerTestPrint={(payload) => setPrintPayload(payload)}
      />
        </>
      )}
    </div>
  );
};
