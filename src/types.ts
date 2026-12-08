export type UserRole = 'cliente' | 'motoboy' | 'balcao' | 'admin';

export type CustomerTab = 'menu' | 'orders' | 'chat' | 'profile';
export type MotoboyTab =
  | 'general'
  | 'nearby_routes'
  | 'deliveries'
  | 'finished'
  | 'expenses'
  | 'chat';
export type BalcaoTab = 'orders' | 'new_order' | 'open_tables' | 'finished';
export type AdminTab =
  | 'orders'
  | 'nearby_routes'
  | 'chat'
  | 'chat_cliente'
  | 'chat_motoboy'
  | 'cash_closing'
  | 'reports'
  | 'menu'
  | 'inventory'
  | 'gerencia'
  | 'users';

export const PROTECTED_ADMIN_TABS: readonly AdminTab[] = [
  'cash_closing',
  'reports',
  'menu',
  'inventory',
  'gerencia',
  'users',
];

export type WaConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error';

export interface WaConnectedUser {
  id: string;
  phone: string;
  name: string;
  profilePicUrl?: string | null;
}

export interface WaChatSummary {
  jid: string;
  phone: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageText: string;
  lastMessageTimestamp: number;
  lastMessageFromMe: boolean;
  profilePicUrl?: string | null;
}

export interface WaChatMessage {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'other';
  timestamp: number;
  status?: 'pending' | 'sent' | 'delivered' | 'read';
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaFileName?: string;
  mediaDurationSec?: number;
  isVoiceNote?: boolean;
  caption?: string;
}

export interface WaSessionStatusPayload {
  status: WaConnectionStatus;
  qr: string | null;
  qrDataUrl: string | null;
  qrGeneratedAt: number | null;
  connectedUser: WaConnectedUser | null;
  lastError: string | null;
  chatsCount: number;
}

export interface AdminSecurityConfig {
  id: string;
  pinHash: string;
  pinSalt: string;
  updatedByUid: string;
  updatedAt?: unknown;
}

export const BOOTSTRAP_ADMIN_EMAIL = 'hiamvitorb@gmail.com';
export const BOOTSTRAP_ADMIN_PHONE = '(48) 99995-7755';
export const BOOTSTRAP_ADMIN_PHONE_DIGITS = '48999957755';
export const LEGACY_REMOVED_ADMIN_EMAILS = ['loginshiam@gmail.com'] as const;

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  displayNameMax: 120,
  fullNameMax: 120,
  cpfMax: 14,
  emailMax: 160,
  phoneMax: 24,
  addressMax: 240,
  itemNameMax: 100,
  descriptionMax: 400,
  imageUrlMax: 350000,
  messageTextMax: 800,
  notifTitleMax: 120,
  notifBodyMax: 400,
  recipeMax: 25,
  extrasMax: 15,
  orderItemsMax: 30,
  orderNotesMax: 300,
  fixedExpensesMax: 30,
  neighborhoodFeesMax: 150,
  savedAddressesMax: 10,
  addressLabelMax: 40,
  whatsappQuickRepliesMax: 30,
  quickReplyLabelMax: 60,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SavedAddressEntry {
  id: string;
  label: string;
  address: string;
}

export interface UserPrivateInfo {
  uid: string;
  fullName: string;
  cpf: string;
  email: string;
  phone: string;
  address?: string;
  savedAddresses?: SavedAddressEntry[];
  accessPasswordHash?: string;
  accessPasswordSalt?: string;
  updatedAt?: unknown;
}

export interface FullUserAccount extends UserProfile {
  privateInfo?: UserPrivateInfo | null;
}

export type MeasureUnit = 'kg' | 'un' | 'g';
export type InventoryCategory = 'ingrediente' | 'pao' | 'bebida' | 'embalagem';

export interface InventoryItem {
  id: string;
  name: string;
  category: InventoryCategory;
  unit: MeasureUnit;
  quantity: number;
  minQuantity: number;
  criticalQuantity?: number;
  normalQuantity?: number;
  costPerUnit: number;
  isSoda: boolean;
  updatedAt?: unknown;
}

export interface RecipeIngredient {
  inventoryItemId: string;
  inventoryItemName: string;
  unit: MeasureUnit;
  amount: number;
  removable: boolean;
}

export interface MenuExtra {
  id: string;
  name: string;
  price: number;
  inventoryItemId: string;
  unit: MeasureUnit;
  amount: number;
}

export type MenuCategory =
  | 'lanches'
  | 'kids'
  | 'tabuas'
  | 'porcoes'
  | 'bebidas'
  | 'xis'
  | 'sobremesas'
  | 'combos';

export interface StructuredAddress {
  logradouro: string;
  numero: string;
  bairro: string;
  cidadeUf: string;
  cep: string;
  referencia: string;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  category: MenuCategory;
  price: number;
  imageUrl: string;
  available: boolean;
  isSoda: boolean;
  recipe: RecipeIngredient[];
  extras: MenuExtra[];
  updatedAt?: unknown;
}

export interface CartItem {
  cartItemId: string;
  menuItem: MenuItem;
  quantity: number;
  removedIngredients: string[];
  addedExtras: MenuExtra[];
  notes: string;
}

export interface OrderItemSnapshot {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  isSoda: boolean;
  removedIngredients: string[];
  addedExtras: MenuExtra[];
  recipeSnapshot: {
    inventoryItemId: string;
    name: string;
    unit: MeasureUnit;
    amount: number;
  }[];
  notes: string;
}

export type PaymentMethod = 'pix' | 'cartao' | 'dinheiro' | 'a_combinar';

export type FulfillmentType = 'entrega' | 'balcao';

export type OrderStatus =
  | 'pendente'
  | 'confirmado'
  | 'preparo'
  | 'pronto'
  | 'saiu_para_entrega'
  | 'entregue'
  | 'cancelado';

export interface Order {
  id: string;
  orderNumber: number;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfillmentType?: FulfillmentType;
  tableNumber?: string;
  paymentPending?: boolean;
  attendantId?: string;
  attendantName?: string;
  items: OrderItemSnapshot[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  estimatedProductionCost: number;
  paymentMethod: PaymentMethod;
  needsChange: boolean;
  changeFor: number;
  changeAmount: number;
  hasSoda: boolean;
  sodaConfirmedByMotoboy: boolean;
  stockDeducted: boolean;
  sodaStockDeducted: boolean;
  status: OrderStatus;
  motoboyId?: string;
  motoboyName?: string;
  pixCode?: string;
  pixPaid?: boolean;
  notes?: string;
  deliveredAt?: unknown;
  cashClosingId?: string;
  whatsappNotificado?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderReview {
  id: string;
  orderId: string;
  orderNumber: number;
  customerId: string;
  customerName: string;
  rating: number;
  comment: string;
  itemNames: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MotoboyExpenseSource = 'proprio_bolso' | 'caixa_empresa';
export type MotoboyExpenseCategory = 'gasolina' | 'compra_loja' | 'manutencao' | 'outro';

export interface MotoboyExpense {
  id: string;
  motoboyId: string;
  motoboyName: string;
  category: MotoboyExpenseCategory;
  description: string;
  amount: number;
  paymentSource: MotoboyExpenseSource;
  notes?: string;
  receiptPhotoUrl?: string;
  cashClosingId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CashClosingIngredientUsage {
  inventoryItemId: string;
  name: string;
  unit: MeasureUnit;
  totalAmount: number;
  totalCost: number;
}

export interface CashClosingMotoboySummary {
  motoboyId: string;
  motoboyName: string;
  ordersCount: number;
  ordersTotal: number;
  companyExpenses: number;
  pocketExpenses: number;
}

export interface CashClosing {
  id: string;
  closedByUid: string;
  closedByName: string;
  orderNumbers: number[];
  orderIds: string[];
  totalOrdersCount: number;
  grossSales: number;
  deliveryFeesTotal: number;
  totalIngredientsCost: number;
  motoboyCompanyExpenses: number;
  motoboyPocketExpenses: number;
  netCashTotal: number;
  ingredientsConsumed: CashClosingIngredientUsage[];
  motoboySummaries: CashClosingMotoboySummary[];
  manualAdjustmentTotal?: number;
  manualAdjustmentCost?: number;
  adjustmentsCount?: number;
  appliedToProfitMargin?: boolean;
  appliedToStock?: boolean;
  notes?: string;
  createdAt?: unknown;
}

export type CashAdjustmentType = 'acrescimo' | 'desconto';

export interface CashAdjustment {
  id: string;
  dateKey: string;
  targetGroupId: string;
  targetGroupName: string;
  adjustmentType: CashAdjustmentType;
  description: string;
  amount: number;
  costDelta: number;
  inventoryItemId?: string;
  inventoryItemName?: string;
  inventoryUnit?: MeasureUnit;
  stockDelta?: number;
  appliedToProfitMargin: boolean;
  appliedToStock: boolean;
  cashClosingId?: string;
  createdByUid: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ChatChannel = 'admin_cliente' | 'admin_motoboy';

export interface ChatMessage {
  id: string;
  channel: ChatChannel;
  threadUserId: string;
  threadUserName: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  orderId?: string;
  createdAt?: unknown;
}

export type NotificationType = 'order' | 'delivery' | 'stock' | 'role' | 'message';

export interface AppNotification {
  id: string;
  targetRole: 'all' | UserRole;
  targetUserId?: string;
  title: string;
  body: string;
  type: NotificationType;
  readBy?: string[];
  createdAt?: unknown;
}

export interface FixedExpenseItem {
  id: string;
  name: string;
  monthlyAmount: number;
}

export type DeliveryFeeMode = 'fixed' | 'neighborhood' | 'distance';

export interface NeighborhoodFeeRule {
  id: string;
  neighborhood: string;
  fee: number;
}

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface StoreDaySchedule {
  day: WeekdayIndex;
  enabled: boolean;
  openTime: string;
  closeTime: string;
}

export interface WhatsappQuickReply {
  id: string;
  label: string;
  text: string;
}

export interface FinanceSettings {
  fixedExpenses: FixedExpenseItem[];
  estimatedMonthlyOrders: number;
  deliveryFee: number;
  storeOpen?: boolean;
  autoScheduleEnabled?: boolean;
  openingHours?: StoreDaySchedule[];
  closedMessage?: string;
  estimatedMinutesMin?: number;
  estimatedMinutesMax?: number;
  pixKey?: string;
  pixMerchantName?: string;
  pixMerchantCity?: string;
  deliveryFeeMode?: DeliveryFeeMode;
  neighborhoodFees?: NeighborhoodFeeRule[];
  storeAddress?: string;
  storeLat?: number;
  storeLng?: number;
  distanceBaseFee?: number;
  distanceBaseKm?: number;
  distanceFeePerKm?: number;
  maxDeliveryRadiusKm?: number;
  whatsappProvider?: 'evolution' | 'meta_cloud' | 'disabled';
  whatsappSenderPhone?: string;
  whatsappNotifyOnOutForDelivery?: boolean;
  whatsappQuickReplies?: WhatsappQuickReply[];
  metaPhoneNumberId?: string;
  metaWabaId?: string;
  metaVerifiedName?: string;
  metaTemplateName?: string;
  metaTemplateLanguage?: string;
  metaCloudWorkerUrl?: string;
  cashAlterationEnabled?: boolean;
  cashAffectProfitMargin?: boolean;
  cashAffectStock?: boolean;
  updatedAt?: unknown;
}

export interface PurchaseEntry {
  id: string;
  inventoryItemId: string;
  inventoryItemName: string;
  unit: MeasureUnit;
  supplierName: string;
  invoiceNumber?: string;
  quantityAdded: number;
  totalCost: number;
  unitCost: number;
  previousQuantity: number;
  newQuantity: number;
  previousCostPerUnit: number;
  newAverageCostPerUnit: number;
  recordedByUid: string;
  recordedByName: string;
  notes?: string;
  createdAt?: unknown;
}

export type StockMovementType =
  | 'entrada_compra'
  | 'baixa_pedido'
  | 'ajuste_manual'
  | 'perda_quebra';

export interface StockMovement {
  id: string;
  inventoryItemId: string;
  inventoryItemName: string;
  unit: MeasureUnit;
  movementType: StockMovementType;
  quantityDelta: number;
  previousQuantity: number;
  newQuantity: number;
  reason: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  orderId?: string;
  orderNumber?: number;
  purchaseEntryId?: string;
  createdAt?: unknown;
}
