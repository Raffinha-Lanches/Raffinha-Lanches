import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Beer,
  Briefcase,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Flame,
  Home,
  MapPin,
  Minus,
  Phone,
  Plus,
  QrCode,
  Save,
  Search,
  ShoppingBag,
  Snowflake,
  Star,
  Store,
  Trash2,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  CartItem,
  ChatChannel,
  ChatMessage,
  CustomerTab,
  FinanceSettings,
  FulfillmentType,
  FullUserAccount,
  InventoryItem,
  MenuCategory,
  MenuExtra,
  MenuItem,
  Order,
  OrderItemSnapshot,
  OrderReview,
  OrderStatus,
  PaymentMethod,
  SavedAddressEntry,
} from '../types';
import {
  calculateMenuItemCost,
  createSafeId,
  formatCPF,
  formatCurrency,
  formatPhone,
  MENU_CATEGORY_LABELS,
  MENU_CATEGORY_OPTIONS,
} from '../data/seedData';
import {
  normalizePhoneDigits,
  placeCustomerOrder,
  saveMissingCustomerPhone,
  submitOrderReview,
  updateCustomerSavedAddresses,
  updateUserAccountDetails,
} from '../services/firestoreService';
import { generatePixPayload, generatePixQrDataUrl } from '../utils/pixGenerator';
import { getMenuItemMissingIngredients } from '../utils/inventoryUnits';
import {
  calculateDeliveryFee,
  LatLngPoint,
} from '../utils/deliveryPricing';
import {
  evaluateStoreOpenStatus,
  formatWeeklyScheduleSummary,
} from '../utils/storeHours';
import {
  AddressInputWithGps,
  hasRequiredAddressParts,
} from './AddressInputWithGps';
import { ChatPanel } from './ChatPanel';

interface CustomerViewProps {
  account: FullUserAccount;
  menuItems: MenuItem[];
  inventoryMap: Record<string, InventoryItem>;
  orders: Order[];
  reviews?: OrderReview[];
  messages: ChatMessage[];
  financeSettings: FinanceSettings;
  activeTab: CustomerTab;
  onTabChange: (tab: CustomerTab) => void;
  homeResetKey?: number;
  defaultFulfillmentType?: FulfillmentType;
  compactContainer?: boolean;
  onNotifyToast: (title: string, body: string) => void;
  isGuest?: boolean;
  onRequireAuth?: (mode: 'existing' | 'new', notice?: string) => void;
  externalCart?: CartItem[];
  onExternalCartChange?: React.Dispatch<React.SetStateAction<CartItem[]>>;
  externalOrderNotes?: string;
  onExternalOrderNotesChange?: (val: string) => void;
  openCartSignal?: number;
  onMarkChatThreadRead?: (
    channel: ChatChannel,
    threadUserId: string,
    upToMs: number
  ) => void;
}

const STATUS_STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'pendente', label: 'Enviado' },
  { key: 'confirmado', label: 'Confirmado' },
  { key: 'preparo', label: 'Na Chapa' },
  { key: 'pronto', label: 'Pronto' },
  { key: 'saiu_para_entrega', label: 'Em Rota' },
  { key: 'entregue', label: 'Entregue' },
];

export const CustomerView: React.FC<CustomerViewProps> = ({
  account,
  menuItems,
  inventoryMap,
  orders,
  reviews = [],
  messages,
  financeSettings,
  activeTab,
  onTabChange,
  homeResetKey = 0,
  defaultFulfillmentType = 'entrega',
  compactContainer = false,
  onNotifyToast,
  isGuest = false,
  onRequireAuth,
  externalCart,
  onExternalCartChange,
  externalOrderNotes,
  onExternalOrderNotesChange,
  openCartSignal = 0,
  onMarkChatThreadRead,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | MenuCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [removedIngredients, setRemovedIngredients] = useState<string[]>([]);
  const [selectedExtras, setSelectedExtras] = useState<MenuExtra[]>([]);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemNotes, setItemNotes] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [reviewRatingMap, setReviewRatingMap] = useState<Record<string, number>>({});
  const [reviewCommentMap, setReviewCommentMap] = useState<Record<string, string>>({});
  const [editingReviewOrderId, setEditingReviewOrderId] = useState<string | null>(null);
  const [submittingReviewOrderId, setSubmittingReviewOrderId] = useState<string | null>(null);

  const reviewsByOrderId = useMemo(() => {
    const map: Record<string, OrderReview> = {};
    for (const r of reviews) {
      map[r.orderId] = r;
    }
    return map;
  }, [reviews]);

  const sortedSiteReviews = useMemo(() => {
    return [...reviews].sort((a, b) => {
      const ta =
        (a.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
        (a.createdAt as { toMillis?: () => number })?.toMillis?.() ||
        0;
      const tb =
        (b.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
        (b.createdAt as { toMillis?: () => number })?.toMillis?.() ||
        0;
      return tb - ta;
    });
  }, [reviews]);

  const averageRatingInfo = useMemo(() => {
    if (sortedSiteReviews.length === 0) {
      return { average: 0, count: 0 };
    }
    const sum = sortedSiteReviews.reduce((acc, r) => acc + r.rating, 0);
    return {
      average: Number((sum / sortedSiteReviews.length).toFixed(1)),
      count: sortedSiteReviews.length,
    };
  }, [sortedSiteReviews]);

  // Cart & Checkout
  const [internalCart, setInternalCart] = useState<CartItem[]>([]);
  const [internalOrderNotes, setInternalOrderNotes] = useState('');
  const cart = externalCart ?? internalCart;
  const setCart = onExternalCartChange ?? setInternalCart;
  const orderNotes = externalOrderNotes ?? internalOrderNotes;
  const setOrderNotes = onExternalOrderNotesChange ?? setInternalOrderNotes;

  const [cartOpen, setCartOpen] = useState(false);
  const [fulfillmentType, setFulfillmentType] =
    useState<FulfillmentType>(defaultFulfillmentType);
  const [deliveryAddress, setDeliveryAddress] = useState(
    account.privateInfo?.address || ''
  );
  const [checkoutPhone, setCheckoutPhone] = useState(
    account.privateInfo?.phone || ''
  );

  useEffect(() => {
    if (openCartSignal > 0) {
      setCartOpen(true);
    }
  }, [openCartSignal]);

  // Customer Profile Edit State
  const [profName, setProfName] = useState(
    account.privateInfo?.fullName || account.displayName || ''
  );
  const [profCpf, setProfCpf] = useState(account.privateInfo?.cpf || '');
  const [profPhone, setProfPhone] = useState(account.privateInfo?.phone || '');
  const [profAddress, setProfAddress] = useState(account.privateInfo?.address || '');
  const [savedAddressesDraft, setSavedAddressesDraft] = useState<SavedAddressEntry[]>(() => {
    const existing = account.privateInfo?.savedAddresses || [];
    if (existing.length > 0) return existing;
    if (account.privateInfo?.address?.trim()) {
      return [
        {
          id: 'addr_default',
          label: 'Casa',
          address: account.privateInfo.address.trim(),
        },
      ];
    }
    return [];
  });
  const [addingNewAddress, setAddingNewAddress] = useState(false);
  const [newAddrLabelPreset, setNewAddrLabelPreset] = useState<'Casa' | 'Trabalho' | 'Outro'>('Trabalho');
  const [newAddrCustomLabel, setNewAddrCustomLabel] = useState('');
  const [newAddrValue, setNewAddrValue] = useState('');
  const [savingSavedAddresses, setSavingSavedAddresses] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    if (account.privateInfo) {
      setProfName(account.privateInfo.fullName || account.displayName || '');
      setProfCpf(account.privateInfo.cpf || '');
      setProfPhone(account.privateInfo.phone || '');
      setProfAddress(account.privateInfo.address || '');
      setDeliveryAddress(account.privateInfo.address || '');
      setCheckoutPhone(account.privateInfo.phone || '');
      const list = account.privateInfo.savedAddresses || [];
      if (list.length > 0) {
        setSavedAddressesDraft(list);
      } else if (account.privateInfo.address?.trim()) {
        setSavedAddressesDraft([
          {
            id: 'addr_default',
            label: 'Casa',
            address: account.privateInfo.address.trim(),
          },
        ]);
      } else {
        setSavedAddressesDraft([]);
      }
    } else {
      setProfName(account.displayName || '');
      setProfCpf('');
      setProfPhone('');
      setProfAddress('');
      setDeliveryAddress('');
      setCheckoutPhone('');
      setSavedAddressesDraft([]);
    }
  }, [account.privateInfo, account.displayName]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [needsChange, setNeedsChange] = useState(false);
  const [changeForInput, setChangeForInput] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Pix Payment Modal State
  const [activePixOrder, setActivePixOrder] = useState<Order | null>(null);
  const [pixQrDataUrl, setPixQrDataUrl] = useState<string>('');
  const [pixCopied, setPixCopied] = useState(false);

  const [customerCoords, setCustomerCoords] = useState<LatLngPoint | null>(null);
  const [geocodingAddress, setGeocodingAddress] = useState(false);

  useEffect(() => {
    if (homeResetKey > 0) {
      setSelectedItem(null);
      setCartOpen(false);
      setActivePixOrder(null);
    }
  }, [homeResetKey]);

  useEffect(() => {
    if (
      financeSettings.deliveryFeeMode !== 'distance' ||
      fulfillmentType !== 'entrega' ||
      !cartOpen ||
      customerCoords ||
      deliveryAddress.trim().length < 8
    ) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setGeocodingAddress(true);
      try {
        const res = await fetch(
          `/api/geocode?address=${encodeURIComponent(deliveryAddress.trim())}`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = (await res.json()) as { lat?: number; lng?: number };
          if (typeof data.lat === 'number' && typeof data.lng === 'number') {
            setCustomerCoords({ lat: data.lat, lng: data.lng });
          }
        }
      } catch {
        // Fallback silently to standard fee if offline or quota exceeded
      } finally {
        setGeocodingAddress(false);
      }
    }, 650);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    financeSettings.deliveryFeeMode,
    fulfillmentType,
    cartOpen,
    customerCoords,
    deliveryAddress,
  ]);

  const renderCategoryFallback = (item: MenuItem) => {
    const isDrink = item.category === 'bebidas';
    const isDessert = item.category === 'sobremesas' || item.category === 'kids';
    const isPortion = item.category === 'porcoes' || item.category === 'tabuas';
    const bgClass = isDrink
      ? 'from-sky-700 to-[#18276B]'
      : isDessert
      ? 'from-rose-600 to-purple-800'
      : isPortion
      ? 'from-amber-600 to-orange-800'
      : 'from-[#23388F] to-[#18276B]';

    return (
      <div
        className={`w-full h-full bg-gradient-to-br ${bgClass} flex flex-col items-center justify-center p-5 text-white text-center`}
      >
        {isDrink ? (
          <Beer className="w-9 h-9 text-amber-300 mb-2" />
        ) : isDessert ? (
          <Snowflake className="w-9 h-9 text-pink-200 mb-2" />
        ) : isPortion ? (
          <Flame className="w-9 h-9 text-amber-300 mb-2" />
        ) : (
          <UtensilsCrossed className="w-9 h-9 text-amber-300 mb-2" />
        )}
        <span className="text-[11px] uppercase tracking-wider font-bold text-white/80 mb-0.5">
          {MENU_CATEGORY_LABELS[item.category]}
        </span>
        <span className="text-sm font-extrabold leading-snug max-w-xs">{item.name}</span>
      </div>
    );
  };

  const configuredPixKey = financeSettings.pixKey?.trim() || '';
  const configuredPixMerchant =
    financeSettings.pixMerchantName?.trim() || 'ESTABELECIMENTO';
  const configuredPixCity = financeSettings.pixMerchantCity?.trim() || 'BRASIL';

  const openPixPaymentModal = async (order: Order) => {
    if (!order.pixCode && !configuredPixKey) {
      onNotifyToast(
        'Chave Pix não configurada',
        'O administrador ainda não cadastrou a chave Pix de recebimento.'
      );
      return;
    }
    const code =
      order.pixCode ||
      generatePixPayload({
        pixKey: configuredPixKey,
        merchantName: configuredPixMerchant,
        merchantCity: configuredPixCity,
        amount: order.total,
        txid: `RAF${order.orderNumber}`,
      });
    const orderWithPix: Order = { ...order, pixCode: code };
    setActivePixOrder(orderWithPix);
    setPixCopied(false);
    try {
      const qr = await generatePixQrDataUrl(code);
      setPixQrDataUrl(qr);
    } catch {
      setPixQrDataUrl('');
    }
  };

  const handleSaveCustomerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const cleanCpf = profCpf.replace(/\D/g, '');
    const cleanPhone = normalizePhoneDigits(profPhone);

    if (profName.trim().length < 2) {
      setProfileError('Informe seu nome completo.');
      return;
    }
    if (cleanCpf.length !== 11) {
      setProfileError('Informe um CPF válido com 11 dígitos.');
      return;
    }
    if (cleanPhone.length < 10) {
      setProfileError('Informe um número de celular válido com DDD.');
      return;
    }
    const addressCheck = hasRequiredAddressParts(profAddress);
    if (!addressCheck.valid) {
      setProfileError(
        `Preencha os campos obrigatórios do endereço: ${addressCheck.missing.join(', ')}. (CEP e Ponto de referência são opcionais.)`
      );
      return;
    }

    setSavingProfile(true);
    try {
      const cleanProfAddress = profAddress.trim();
      const alreadyInList = savedAddressesDraft.some(
        (a) => a.address.trim().toLowerCase() === cleanProfAddress.toLowerCase()
      );
      const nextSavedList = alreadyInList
        ? savedAddressesDraft
        : [
            {
              id: createSafeId('addr'),
              label: savedAddressesDraft.length === 0 ? 'Casa' : 'Principal',
              address: cleanProfAddress,
            },
            ...savedAddressesDraft,
          ].slice(0, BLUEPRINT_LIMITS.savedAddressesMax);

      await updateUserAccountDetails({
        uid: account.uid,
        fullName: profName.trim(),
        cpf: formatCPF(cleanCpf),
        phone: formatPhone(cleanPhone),
        address: cleanProfAddress,
        savedAddresses: nextSavedList,
      });
      setSavedAddressesDraft(nextSavedList);
      if (cleanProfAddress) {
        setDeliveryAddress(cleanProfAddress);
      }
      onNotifyToast(
        'Dados atualizados!',
        'Suas informações cadastrais foram salvas com sucesso.'
      );
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Erro ao atualizar seus dados.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddSavedAddress = async (
    rawAddress: string,
    label: string,
    clearFormOnSuccess = false
  ) => {
    const cleanAddr = rawAddress.trim();
    const addrCheck = hasRequiredAddressParts(cleanAddr);
    if (!addrCheck.valid) {
      onNotifyToast(
        'Endereço incompleto',
        `Preencha ${addrCheck.missing.join(', ')} antes de salvar.`
      );
      return;
    }
    if (savedAddressesDraft.length >= BLUEPRINT_LIMITS.savedAddressesMax) {
      onNotifyToast(
        'Limite atingido',
        `Você pode salvar no máximo ${BLUEPRINT_LIMITS.savedAddressesMax} endereços.`
      );
      return;
    }
    const cleanLabel = label.trim().slice(0, BLUEPRINT_LIMITS.addressLabelMax) || 'Outro';
    const nextList: SavedAddressEntry[] = [
      ...savedAddressesDraft.filter(
        (a) => a.address.trim().toLowerCase() !== cleanAddr.toLowerCase()
      ),
      {
        id: createSafeId('addr'),
        label: cleanLabel,
        address: cleanAddr,
      },
    ].slice(0, BLUEPRINT_LIMITS.savedAddressesMax);

    setSavingSavedAddresses(true);
    try {
      const saved = await updateCustomerSavedAddresses({
        uid: account.uid,
        savedAddresses: nextList,
        primaryAddress: profAddress.trim() || cleanAddr,
      });
      setSavedAddressesDraft(saved);
      if (!profAddress.trim()) {
        setProfAddress(cleanAddr);
      }
      if (clearFormOnSuccess) {
        setNewAddrValue('');
        setNewAddrCustomLabel('');
        setAddingNewAddress(false);
      }
      onNotifyToast(
        'Endereço salvo!',
        `"${cleanLabel}" foi adicionado à sua lista para seleção rápida.`
      );
    } catch (err) {
      onNotifyToast(
        'Erro ao salvar endereço',
        err instanceof Error ? err.message : 'Tente novamente.'
      );
    } finally {
      setSavingSavedAddresses(false);
    }
  };

  const handleSetPrimarySavedAddress = async (entry: SavedAddressEntry) => {
    setSavingSavedAddresses(true);
    try {
      await updateCustomerSavedAddresses({
        uid: account.uid,
        savedAddresses: savedAddressesDraft,
        primaryAddress: entry.address,
      });
      setProfAddress(entry.address);
      setDeliveryAddress(entry.address);
      setCustomerCoords(null);
      onNotifyToast(
        'Endereço padrão alterado',
        `"${entry.label}" agora é seu endereço principal de entrega.`
      );
    } finally {
      setSavingSavedAddresses(false);
    }
  };

  const handleRemoveSavedAddress = async (entryId: string) => {
    const target = savedAddressesDraft.find((a) => a.id === entryId);
    const nextList = savedAddressesDraft.filter((a) => a.id !== entryId);
    const nextPrimary =
      target && target.address.trim() === profAddress.trim()
        ? nextList[0]?.address || ''
        : undefined;

    setSavingSavedAddresses(true);
    try {
      const saved = await updateCustomerSavedAddresses({
        uid: account.uid,
        savedAddresses: nextList,
        ...(nextPrimary !== undefined ? { primaryAddress: nextPrimary } : {}),
      });
      setSavedAddressesDraft(saved);
      if (nextPrimary !== undefined) {
        setProfAddress(nextPrimary);
      }
      onNotifyToast('Endereço removido', 'Sua lista de endereços foi atualizada.');
    } finally {
      setSavingSavedAddresses(false);
    }
  };

  const myOrders = useMemo(
    () =>
      orders
        .filter((o) => o.customerId === account.uid)
        .sort((a, b) => {
          const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
          const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
          return tb - ta;
        }),
    [orders, account.uid]
  );

  const filteredMenu = useMemo(() => {
    return menuItems.filter((item) => {
      if (!item.available) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, categoryFilter, searchQuery]);

  const openDetailModal = (item: MenuItem) => {
    const missing = getMenuItemMissingIngredients(item, inventoryMap);
    if (missing.length > 0) {
      onNotifyToast(
        'Item esgotado no momento',
        `${item.name} está temporariamente indisponível por falta de ${missing.map((m) => m.name).join(', ')}.`
      );
      return;
    }
    setSelectedItem(item);
    setRemovedIngredients([]);
    setSelectedExtras([]);
    setItemQuantity(1);
    setItemNotes('');
  };

  const toggleRemoveIngredient = (name: string) => {
    setRemovedIngredients((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  const toggleExtra = (extra: MenuExtra) => {
    setSelectedExtras((prev) =>
      prev.some((e) => e.id === extra.id)
        ? prev.filter((e) => e.id !== extra.id)
        : [...prev, extra]
    );
  };

  const modalUnitPrice = selectedItem
    ? selectedItem.price + selectedExtras.reduce((acc, e) => acc + e.price, 0)
    : 0;

  const handleAddToCart = () => {
    if (!selectedItem) return;
    setCart((prev) => [
      ...prev,
      {
        cartItemId: createSafeId('cart'),
        menuItem: selectedItem,
        quantity: itemQuantity,
        removedIngredients,
        addedExtras: selectedExtras,
        notes: itemNotes.trim(),
      },
    ]);
    setSelectedItem(null);
    setCartOpen(true);
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.cartItemId === cartItemId
            ? { ...c, quantity: Math.max(0, c.quantity + delta) }
            : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const cartSubtotal = cart.reduce((sum, c) => {
    const unit =
      c.menuItem.price + c.addedExtras.reduce((s, e) => s + e.price, 0);
    return sum + unit * c.quantity;
  }, 0);

  const [scheduleNowMs, setScheduleNowMs] = useState<number>(() => Date.now());
  const [showWeeklyHours, setShowWeeklyHours] = useState(false);

  useEffect(() => {
    const syncClock = () => setScheduleNowMs(Date.now());
    const id = window.setInterval(syncClock, 30000);
    window.addEventListener('focus', syncClock);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', syncClock);
    };
  }, []);

  const storeScheduleEval = useMemo(
    () => evaluateStoreOpenStatus(financeSettings, new Date(scheduleNowMs)),
    [financeSettings, scheduleNowMs]
  );
  const weeklyScheduleList = useMemo(
    () => formatWeeklyScheduleSummary(financeSettings.openingHours),
    [financeSettings.openingHours]
  );
  const isStoreOpen = storeScheduleEval.isOpen;
  const deliveryCalc = useMemo(
    () =>
      calculateDeliveryFee({
        settings: financeSettings,
        address: deliveryAddress,
        customerCoords,
      }),
    [financeSettings, deliveryAddress, customerCoords]
  );

  const deliveryFee =
    cart.length > 0 && fulfillmentType === 'entrega' ? deliveryCalc.fee : 0;
  const cartTotal = cartSubtotal + deliveryFee;
  const parsedChangeFor = parseFloat(changeForInput.replace(',', '.')) || 0;
  const calculatedChange =
    paymentMethod === 'dinheiro' && needsChange && parsedChangeFor > cartTotal
      ? Number((parsedChangeFor - cartTotal).toFixed(2))
      : 0;

  const totalCartItems = cart.reduce((s, c) => s + c.quantity, 0);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0 || submittingOrder) return;
    if (isGuest) {
      setCartOpen(false);
      onRequireAuth?.(
        'existing',
        'Entre com seu número de celular ou cadastre-se para finalizar o pedido. Seus itens e observações continuam salvos no carrinho!'
      );
      return;
    }
    if (!isStoreOpen) {
      onNotifyToast(
        'Loja fechada no momento',
        financeSettings.closedMessage?.trim() ||
          'Estamos fechados no momento. Tente novamente em nosso horário de atendimento.'
      );
      return;
    }
    for (const c of cart) {
      const missing = getMenuItemMissingIngredients(c.menuItem, inventoryMap);
      if (missing.length > 0) {
        onNotifyToast(
          'Item sem estoque no carrinho',
          `${c.menuItem.name} ficou sem estoque (${missing.map((m) => m.name).join(', ')}). Remova-o para continuar.`
        );
        return;
      }
    }
    const checkoutPhoneDigits = normalizePhoneDigits(checkoutPhone);
    if (checkoutPhoneDigits.length < 10) {
      onNotifyToast(
        'WhatsApp / Telefone obrigatório',
        'Informe seu número de WhatsApp com DDD (10 ou 11 dígitos) para avisarmos quando o motoboy sair para entrega.'
      );
      return;
    }
    if (fulfillmentType === 'entrega') {
      const addrCheck = hasRequiredAddressParts(deliveryAddress);
      if (deliveryAddress.trim().length < 5 || !addrCheck.valid) {
        onNotifyToast(
          'Endereço obrigatório incompleto',
          `Preencha ${addrCheck.missing.length > 0 ? addrCheck.missing.join(', ') : 'o endereço completo'} para entrega.`
        );
        return;
      }
    }
    if (fulfillmentType === 'entrega' && deliveryCalc.outOfRange) {
      onNotifyToast(
        'Fora da área de entrega',
        deliveryCalc.note
      );
      return;
    }
    if (paymentMethod === 'pix' && !configuredPixKey) {
      onNotifyToast(
        'Pix ainda não configurado',
        'O administrador ainda não cadastrou uma chave Pix. Escolha Cartão ou Dinheiro.'
      );
      return;
    }
    if (paymentMethod === 'dinheiro' && needsChange && parsedChangeFor < cartTotal) {
      onNotifyToast(
        'Valor do troco inválido',
        `O valor informado para troco deve ser maior ou igual a ${formatCurrency(cartTotal)}.`
      );
      return;
    }

    setSubmittingOrder(true);
    try {
      const orderItems: OrderItemSnapshot[] = cart.map((c) => {
        const unitPrice =
          c.menuItem.price + c.addedExtras.reduce((s, e) => s + e.price, 0);
        return {
          menuItemId: c.menuItem.id,
          name: c.menuItem.name,
          quantity: c.quantity,
          unitPrice: Number(unitPrice.toFixed(2)),
          totalPrice: Number((unitPrice * c.quantity).toFixed(2)),
          isSoda: c.menuItem.category === 'bebidas' || c.menuItem.isSoda,
          removedIngredients: c.removedIngredients,
          addedExtras: c.addedExtras,
          recipeSnapshot: c.menuItem.recipe.map((r) => ({
            inventoryItemId: r.inventoryItemId,
            name: r.inventoryItemName,
            unit: r.unit,
            amount: r.amount,
          })),
          notes: c.notes,
        };
      });

      const estimatedProductionCost = cart.reduce((sum, c) => {
        const unitCost = calculateMenuItemCost(
          c.menuItem,
          inventoryMap,
          c.removedIngredients,
          c.addedExtras
        );
        return sum + unitCost * c.quantity;
      }, 0);

      const hasSoda = orderItems.some((i) => i.isSoda);
      const nextOrderNumber =
        orders.reduce((max, o) => Math.max(max, o.orderNumber || 100), 100) + 1;
      const totalRounded = Number(cartTotal.toFixed(2));
      const generatedPixCode =
        paymentMethod === 'pix'
          ? generatePixPayload({
              pixKey: configuredPixKey,
              merchantName: configuredPixMerchant,
              merchantCity: configuredPixCity,
              amount: totalRounded,
              txid: `RAF${nextOrderNumber}`,
            })
          : undefined;

      const trimmedOrderNotes = orderNotes
        .trim()
        .slice(0, BLUEPRINT_LIMITS.orderNotesMax);
      const formattedCheckoutPhone =
        formatPhone(checkoutPhoneDigits) || checkoutPhone.trim();
      const customerDisplayName = account.privateInfo?.fullName || account.displayName;
      const draftOrderPayload: Omit<Order, 'id' | 'createdAt' | 'updatedAt'> = {
        orderNumber: nextOrderNumber,
        customerId: account.uid,
        customerName: customerDisplayName,
        customerPhone: formattedCheckoutPhone,
        deliveryAddress:
          fulfillmentType === 'balcao'
            ? 'Retirar no Balcão - Raffinha Lanches'
            : deliveryAddress.trim(),
        fulfillmentType,
        items: orderItems,
        subtotal: Number(cartSubtotal.toFixed(2)),
        deliveryFee: Number(deliveryFee.toFixed(2)),
        total: totalRounded,
        estimatedProductionCost: Number(estimatedProductionCost.toFixed(2)),
        paymentMethod,
        needsChange: paymentMethod === 'dinheiro' ? needsChange : false,
        changeFor: paymentMethod === 'dinheiro' && needsChange ? parsedChangeFor : 0,
        changeAmount: calculatedChange,
        hasSoda,
        sodaConfirmedByMotoboy: false,
        stockDeducted: false,
        sodaStockDeducted: false,
        status: 'pendente',
        ...(trimmedOrderNotes ? { notes: trimmedOrderNotes } : {}),
        ...(generatedPixCode ? { pixCode: generatedPixCode, pixPaid: false } : {}),
      };

      const createdOrderId = await placeCustomerOrder(draftOrderPayload);
      if (normalizePhoneDigits(account.privateInfo?.phone || '').length < 10) {
        void saveMissingCustomerPhone(account.uid, formattedCheckoutPhone, customerDisplayName);
      }

      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setNeedsChange(false);
      setChangeForInput('');
      onTabChange('orders');

      if (paymentMethod === 'pix' && generatedPixCode) {
        await openPixPaymentModal({
          ...draftOrderPayload,
          id: createdOrderId,
        });
      } else {
        onNotifyToast(
          `Pedido #${nextOrderNumber} enviado!`,
          'Acompanhe o preparo e a entrega em tempo real.'
        );
      }
    } finally {
      setSubmittingOrder(false);
    }
  };

  return (
    <div
      className={
        compactContainer
          ? 'space-y-6'
          : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6'
      }
    >
      {/* Compact Header Action Bar with Cart Trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900">
            {activeTab === 'menu'
              ? 'Cardápio Raffinha Lanches'
              : activeTab === 'orders'
              ? 'Meus Pedidos em Tempo Real'
              : activeTab === 'chat'
              ? 'Atendimento ao Cliente'
              : 'Meus Dados Cadastrais'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            {activeTab === 'menu'
              ? 'Escolha seu lanche, personalize ingredientes e peça para entrega ou retirada.'
              : activeTab === 'orders'
              ? 'Acompanhe cada etapa do preparo e entrega do seu pedido.'
              : activeTab === 'chat'
              ? 'Converse direto com o Administrador da loja.'
              : 'Mantenha seus dados e endereço de entrega atualizados.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="px-5 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2.5 shadow-sm whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Carrinho ({totalCartItems})</span>
          <span className="font-mono-num">· {formatCurrency(cartTotal)}</span>
        </button>
      </div>

      {!isStoreOpen && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#E11D23] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-extrabold text-red-900">
                Loja fechada no momento
              </p>
              <p className="text-xs text-red-800 mt-0.5">
                {financeSettings.closedMessage?.trim() ||
                  'Estamos fechados no momento. Você pode consultar o cardápio e voltar em breve.'}
              </p>
              {financeSettings.autoScheduleEnabled && (
                <p className="text-xs font-bold text-red-900 mt-1">
                  {storeScheduleEval.nextTransitionText} · {storeScheduleEval.todaySummary}
                </p>
              )}
            </div>
          </div>
          {financeSettings.autoScheduleEnabled && (
            <button
              type="button"
              onClick={() => setShowWeeklyHours((prev) => !prev)}
              className="px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-bold text-red-900 hover:bg-red-100/60 cursor-pointer shrink-0"
            >
              {showWeeklyHours ? 'Ocultar Horários' : 'Ver Horários da Semana'}
            </button>
          )}
        </div>
      )}

      {showWeeklyHours && financeSettings.autoScheduleEnabled && (
        <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              Horário de Funcionamento Semanal
            </h3>
            <button
              type="button"
              onClick={() => setShowWeeklyHours(false)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Fechar
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {weeklyScheduleList.map((row) => (
              <div
                key={row.day}
                className={`px-3 py-2 rounded-xl border text-xs ${
                  row.enabled
                    ? 'bg-slate-50 border-slate-200 text-slate-800'
                    : 'bg-slate-50/50 border-slate-100 text-slate-400'
                }`}
              >
                <div className="font-bold">{row.shortLabel}</div>
                <div className="font-mono-num text-[11px] mt-0.5">{row.hoursText}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'menu' && (
        <div className="space-y-8">
          {/* Hero Showcase */}
          <section className="grid grid-cols-1 lg:grid-cols-12 rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-sm items-stretch">
            <div className="lg:col-span-6 halftone-blue text-white p-6 sm:p-10 flex flex-col justify-center">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase tracking-wide ${
                    isStoreOpen
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                      : 'bg-red-500/25 text-red-100 border border-red-400/40'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isStoreOpen ? 'bg-emerald-400' : 'bg-red-400'
                    }`}
                  />
                  {isStoreOpen ? 'Loja Aberta' : 'Loja Fechada'}
                </span>
                {financeSettings.autoScheduleEnabled && (
                  <button
                    type="button"
                    onClick={() => setShowWeeklyHours((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-blue-100 text-[11px] font-bold cursor-pointer"
                  >
                    {storeScheduleEval.nextTransitionText}
                  </button>
                )}
              </div>
              <p className="text-xs font-semibold tracking-wider text-amber-300 uppercase mb-2">
                Na chapa agora · Lanches, Kids, Tábuas &amp; Porções
              </p>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight [text-wrap:balance] mb-3">
                Xis, Lanches, Tábuas completas e Porções na hora
              </h2>
              <p className="text-sm sm:text-base text-blue-100 leading-relaxed mb-6 max-w-lg">
                Cardápio completo com lanches na chapa, linha Lanche Kids, tábuas para compartilhar, porções P e G e bebidas bem geladas com entrega rápida ou balcão.
              </p>
              <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm text-blue-100">
                <span>Lanches &amp; Maionese Caseira</span>
                <span aria-hidden="true">·</span>
                <span>Tábuas &amp; Porções P/G</span>
                <span aria-hidden="true">·</span>
                <span>
                  {financeSettings.deliveryFeeMode === 'neighborhood'
                    ? 'Entrega por bairro'
                    : financeSettings.deliveryFeeMode === 'distance'
                    ? 'Entrega por distância (km)'
                    : `Taxa fixa ${formatCurrency(financeSettings.deliveryFee)}`}
                </span>
              </div>
            </div>
            <div className="lg:col-span-6 min-h-[220px] sm:min-h-[280px] bg-slate-900">
              <img
                src="https://images.unsplash.com/photo-1606131731446-5568d87113aa?auto=format&fit=crop&w=1200&q=80"
                alt="Lanches, Tábuas e Porções Raffinha Lanches"
                referrerPolicy="no-referrer"
                className="w-full h-full lg:h-full object-cover"
              />
            </div>
          </section>

          {/* Search & Category Filters */}
          <div
            className={`flex flex-col md:flex-row md:items-center justify-between gap-3 sticky ${
              compactContainer
                ? 'top-0 -mx-2 px-2 py-2.5'
                : 'top-[108px] -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 py-2.5'
            } z-20 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200/80`}
          >
            <div className="flex flex-nowrap md:flex-wrap items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-xl self-start md:self-auto max-w-full overflow-x-auto">
              {MENU_CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id as 'all' | MenuCategory)}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === cat.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar lanche, xis, kids, tábua, porção ou bebida..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
              />
            </div>
          </div>

          {/* Menu Grid */}
          {filteredMenu.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
              <p className="text-slate-600 font-medium">
                Nenhum item encontrado para sua busca.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredMenu.map((item) => {
                const imgBroken = failedImages[item.id] || !item.imageUrl;
                const missingIngredients = getMenuItemMissingIngredients(item, inventoryMap);
                const isOutOfStock = missingIngredients.length > 0;
                return (
                  <article
                    key={item.id}
                    className={`bg-white border rounded-2xl overflow-hidden flex flex-col transition-shadow ${
                      isOutOfStock
                        ? 'border-red-200 opacity-85'
                        : 'border-slate-200 hover:shadow-md'
                    }`}
                  >
                    <div className="aspect-[4/3] bg-slate-100 relative overflow-hidden">
                      {!imgBroken ? (
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [item.id]: true }))
                          }
                          className={`w-full h-full object-cover ${
                            isOutOfStock ? 'grayscale opacity-65' : ''
                          }`}
                        />
                      ) : (
                        renderCategoryFallback(item)
                      )}
                      {isOutOfStock && (
                        <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-[#E11D23] text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Esgotado (Falta Insumo)
                        </div>
                      )}
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500 mb-1.5">
                          <span className="font-semibold text-[#23388F]">
                            {MENU_CATEGORY_LABELS[item.category]}
                          </span>
                          {item.recipe.length > 0 && !isOutOfStock && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Personalizável</span>
                            </>
                          )}
                        </div>
                        <h3 className="text-lg font-bold text-slate-900 leading-snug">
                          {item.name}
                        </h3>
                        <p className="text-sm text-slate-600 mt-1.5 line-clamp-2">
                          {item.description}
                        </p>
                        {isOutOfStock && (
                          <p className="text-xs font-semibold text-[#E11D23] mt-1.5">
                            Indisponível — falta:{' '}
                            {missingIngredients.map((m) => m.name).join(', ')}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                        <span className="text-lg font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(item.price)}
                        </span>
                        <button
                          type="button"
                          disabled={isOutOfStock}
                          onClick={() => openDetailModal(item)}
                          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                            isOutOfStock
                              ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                              : 'bg-[#E11D23] hover:bg-[#c5161c] text-white cursor-pointer'
                          }`}
                        >
                          {isOutOfStock ? 'Esgotado no Momento' : 'Personalizar e Pedir'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Avaliações Públicas dos Clientes */}
          <section className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-7 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
                  <Star className="w-5 h-5 fill-amber-400 text-amber-500" />
                  Avaliações dos Clientes
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Opiniões reais de quem já recebeu seu lanche da Raffinha Lanches.
                </p>
              </div>
              {averageRatingInfo.count > 0 && (
                <div className="flex items-center gap-2.5 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2 self-start sm:self-auto">
                  <span className="text-xl font-extrabold font-mono-num text-amber-900">
                    {averageRatingInfo.average.toFixed(1).replace('.', ',')}
                  </span>
                  <div>
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`w-3.5 h-3.5 ${
                            s <= Math.round(averageRatingInfo.average)
                              ? 'fill-amber-400 text-amber-500'
                              : 'text-slate-300'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] font-semibold text-amber-900">
                      {averageRatingInfo.count} avaliação(ões)
                    </p>
                  </div>
                </div>
              )}
            </div>

            {sortedSiteReviews.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 py-2">
                Ainda não há avaliações publicadas. Após receber seu pedido em &ldquo;Meus Pedidos&rdquo;, você pode dar sua nota e deixar uma observação!
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {sortedSiteReviews.slice(0, 6).map((rev) => {
                  const ms =
                    (rev.updatedAt as { toMillis?: () => number })?.toMillis?.() ||
                    (rev.createdAt as { toMillis?: () => number })?.toMillis?.();
                  const dateLabel = ms
                    ? new Date(ms).toLocaleDateString('pt-BR')
                    : 'Recente';
                  return (
                    <div
                      key={rev.id}
                      className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold text-slate-900 truncate">
                            {rev.customerName}
                          </span>
                          <span className="inline-flex items-center gap-0.5 shrink-0">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`w-3.5 h-3.5 ${
                                  s <= rev.rating
                                    ? 'fill-amber-400 text-amber-500'
                                    : 'text-slate-300'
                                }`}
                              />
                            ))}
                          </span>
                        </div>
                        {rev.itemNames.length > 0 && (
                          <p className="text-[11px] font-semibold text-[#23388F] line-clamp-1">
                            {rev.itemNames.join(', ')}
                          </p>
                        )}
                        {rev.comment ? (
                          <p className="text-xs text-slate-700 leading-relaxed">
                            &ldquo;{rev.comment}&rdquo;
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400 italic">
                            Avaliado com {rev.rating} estrela(s).
                          </p>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center justify-between pt-2 border-t border-slate-200/70">
                        <span className="font-mono-num">Pedido #{rev.orderNumber}</span>
                        <span>{dateLabel}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-slate-900">
              Acompanhamento de Pedidos em Tempo Real
            </h2>
          </div>

          {myOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-slate-600">Você ainda não realizou nenhum pedido.</p>
              <button
                type="button"
                onClick={() => onTabChange('menu')}
                className="px-5 py-2.5 rounded-xl bg-[#23388F] text-white text-sm font-semibold hover:bg-[#1a2c73] transition-colors cursor-pointer"
              >
                Ver Cardápio
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {myOrders.map((order) => {
                const currentIdx = STATUS_STEPS.findIndex(
                  (s) => s.key === order.status
                );
                return (
                  <div
                    key={order.id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500 mb-1 flex-wrap">
                          <span className="font-mono-num font-bold text-slate-900">
                            Pedido #{order.orderNumber}
                          </span>
                          <span>·</span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-bold ${
                              order.fulfillmentType === 'balcao'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-blue-50 text-[#23388F]'
                            }`}
                          >
                            {order.fulfillmentType === 'balcao'
                              ? 'Retirar no Balcão'
                              : 'Entrega'}
                          </span>
                          <span>·</span>
                          <span className="uppercase">{order.paymentMethod}</span>
                          {order.paymentMethod === 'pix' && (
                            <span
                              className={`font-semibold ${
                                order.pixPaid ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              · {order.pixPaid ? 'Pix Pago' : 'Aguardando Pix'}
                            </span>
                          )}
                          {order.needsChange && (
                            <>
                              <span>·</span>
                              <span>Troco p/ {formatCurrency(order.changeFor)}</span>
                            </>
                          )}
                        </div>
                        <p className="text-sm text-slate-700 font-medium">
                          {order.fulfillmentType === 'balcao'
                            ? 'Retirada no Balcão — Raffinha Lanches'
                            : `Entrega em: ${order.deliveryAddress}`}
                        </p>
                      </div>

                      <div className="text-left sm:text-right">
                        <span className="text-lg font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(order.total)}
                        </span>
                        {order.paymentMethod === 'pix' &&
                          order.status === 'pendente' &&
                          !order.pixPaid && (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => openPixPaymentModal(order)}
                                className="px-3 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                Pagar com Pix (QR Code)
                              </button>
                            </div>
                          )}
                        {order.motoboyName && (
                          <p className="text-xs text-[#23388F] font-semibold mt-0.5 flex items-center sm:justify-end gap-1">
                            <Truck className="w-3.5 h-3.5" />
                            Motoboy: {order.motoboyName}
                          </p>
                        )}
                      </div>
                    </div>

                    {order.status === 'cancelado' ? (
                      <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-semibold">
                        Pedido Cancelado
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {STATUS_STEPS.map((step, idx) => {
                          const completed = currentIdx >= idx;
                          const isCurrent = currentIdx === idx;
                          return (
                            <div
                              key={step.key}
                              className={`p-2.5 rounded-xl border text-center transition-colors ${
                                isCurrent
                                  ? 'bg-[#23388F] border-[#23388F] text-white'
                                  : completed
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-slate-50 border-slate-200 text-slate-400'
                              }`}
                            >
                              <div className="flex items-center justify-center mb-1">
                                <CheckCircle2 className="w-4 h-4" />
                              </div>
                              <span className="text-[11px] font-semibold block leading-tight">
                                {step.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="space-y-2 pt-2">
                      {order.items.map((it, idx) => (
                        <div
                          key={idx}
                          className="text-sm flex items-start justify-between gap-4 text-slate-700"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">
                              {it.quantity}x {it.name}
                            </span>
                            {it.removedIngredients.length > 0 && (
                              <p className="text-xs text-red-600">
                                Sem: {it.removedIngredients.join(', ')}
                              </p>
                            )}
                            {it.addedExtras.length > 0 && (
                              <p className="text-xs text-emerald-700">
                                Adicionais: {it.addedExtras.map((e) => e.name).join(', ')}
                              </p>
                            )}
                            {it.notes && (
                              <p className="text-xs text-slate-500">Obs: {it.notes}</p>
                            )}
                          </div>
                          <span className="font-mono-num font-semibold text-slate-900 shrink-0">
                            {formatCurrency(it.totalPrice)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {order.notes && order.notes.trim() && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                        <strong className="font-bold">Observação do pedido:</strong>{' '}
                        {order.notes}
                      </div>
                    )}

                    {order.status === 'entregue' && !isGuest && (() => {
                      const existingReview = reviewsByOrderId[order.id];
                      const isEditing = !existingReview || editingReviewOrderId === order.id;
                      const draftRating = reviewRatingMap[order.id] ?? existingReview?.rating ?? 5;
                      const draftComment = reviewCommentMap[order.id] ?? existingReview?.comment ?? '';
                      const isSaving = submittingReviewOrderId === order.id;

                      if (!isEditing && existingReview) {
                        return (
                          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-extrabold text-emerald-900 uppercase">
                                  Sua Avaliação Enviada
                                </span>
                                <span className="inline-flex items-center gap-0.5">
                                  {[1, 2, 3, 4, 5].map((s) => (
                                    <Star
                                      key={s}
                                      className={`w-4 h-4 ${
                                        s <= existingReview.rating
                                          ? 'fill-amber-400 text-amber-500'
                                          : 'text-slate-300'
                                      }`}
                                    />
                                  ))}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewRatingMap((prev) => ({
                                    ...prev,
                                    [order.id]: existingReview.rating,
                                  }));
                                  setReviewCommentMap((prev) => ({
                                    ...prev,
                                    [order.id]: existingReview.comment,
                                  }));
                                  setEditingReviewOrderId(order.id);
                                }}
                                className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                              >
                                Editar Avaliação
                              </button>
                            </div>
                            {existingReview.comment && (
                              <p className="text-xs text-slate-700 italic">
                                &ldquo;{existingReview.comment}&rdquo;
                              </p>
                            )}
                          </div>
                        );
                      }

                      return (
                        <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200 space-y-3">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                                {existingReview
                                  ? 'Editar Avaliação do Pedido'
                                  : 'Pedido Entregue! Avalie seu Lanche'}
                              </p>
                              <p className="text-[11px] text-slate-600">
                                Escolha de 1 a 5 estrelas e deixe uma observação sobre seu pedido.
                              </p>
                            </div>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() =>
                                    setReviewRatingMap((prev) => ({
                                      ...prev,
                                      [order.id]: s,
                                    }))
                                  }
                                  className="p-1 cursor-pointer transition-transform hover:scale-110"
                                  aria-label={`Avaliar com ${s} estrela${s > 1 ? 's' : ''}`}
                                >
                                  <Star
                                    className={`w-6 h-6 ${
                                      s <= draftRating
                                        ? 'fill-amber-400 text-amber-500'
                                        : 'text-slate-300'
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>

                          <textarea
                            rows={2}
                            maxLength={400}
                            value={draftComment}
                            onChange={(e) =>
                              setReviewCommentMap((prev) => ({
                                ...prev,
                                [order.id]: e.target.value,
                              }))
                            }
                            placeholder="Deixe sua observação (ex: Lanche quentinho, entrega rápida, sabor excelente...)"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                          />

                          <div className="flex items-center justify-end gap-2">
                            {existingReview && (
                              <button
                                type="button"
                                onClick={() => setEditingReviewOrderId(null)}
                                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                              >
                                Cancelar
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={async () => {
                                setSubmittingReviewOrderId(order.id);
                                try {
                                  await submitOrderReview({
                                    order,
                                    customerId: account.uid,
                                    customerName:
                                      account.privateInfo?.fullName ||
                                      account.displayName ||
                                      order.customerName,
                                    rating: draftRating,
                                    comment: draftComment,
                                  });
                                  setEditingReviewOrderId(null);
                                  onNotifyToast(
                                    'Avaliação enviada!',
                                    `Obrigado por avaliar o Pedido #${order.orderNumber} com ${draftRating}★.`
                                  );
                                } catch (err) {
                                  const msg =
                                    err instanceof Error
                                      ? err.message
                                      : 'Não foi possível enviar a avaliação.';
                                  onNotifyToast('Erro ao avaliar', msg);
                                } finally {
                                  setSubmittingReviewOrderId(null);
                                }
                              }}
                              className="px-4 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                              {isSaving
                                ? 'Salvando...'
                                : existingReview
                                ? 'Salvar Avaliação'
                                : 'Enviar Avaliação'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'chat' && (
        <ChatPanel
          title="Atendimento Raffinha Lanches"
          subtitle="Converse em tempo real com o Administrador sobre seu pedido"
          channel="admin_cliente"
          threadUserId={account.uid}
          threadUserName={account.privateInfo?.fullName || account.displayName}
          currentUserId={account.uid}
          currentUserName={account.privateInfo?.fullName || account.displayName}
          currentUserRole="cliente"
          messages={messages}
          onMarkThreadRead={onMarkChatThreadRead}
        />
      )}

      {activeTab === 'profile' && (
        <div className="max-w-2xl bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-6">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">
              Alterar Meus Dados Cadastrais
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              Mantenha seu número de celular e endereço de entrega atualizados em tempo real.
            </p>
          </div>

          {profileError && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium">
              {profileError}
            </div>
          )}

          <form onSubmit={handleSaveCustomerProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Nome e Sobrenome *
                </label>
                <input
                  type="text"
                  required
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  placeholder="Ex: João da Silva"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  CPF *
                </label>
                <input
                  type="text"
                  required
                  value={profCpf}
                  onChange={(e) => setProfCpf(formatCPF(e.target.value))}
                  placeholder="Ex: 000.000.000-00"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Número do Celular (WhatsApp) *
                </label>
                <input
                  type="tel"
                  required
                  value={profPhone}
                  onChange={(e) => setProfPhone(formatPhone(e.target.value))}
                  placeholder="Ex: (48) 99999-9999"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
              </div>

              <div className="sm:col-span-2">
                <AddressInputWithGps
                  label="Endereço padrão de entrega *"
                  value={profAddress}
                  onChange={setProfAddress}
                  required
                  placeholder="Ex: Av. Santos Dumont, 120 - São Luiz - Criciúma/SC"
                  neighborhoodFees={financeSettings.neighborhoodFees}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="px-6 py-3 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-sm font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingProfile ? 'Salvando...' : 'Salvar Alterações'}
            </button>
          </form>

          {/* Múltiplos Endereços Salvos (Casa / Trabalho / Outros) */}
          <div className="pt-6 border-t border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Endereços Salvos (Casa / Trabalho)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Salve mais de um endereço para alternar com 1 clique na hora de fechar seu pedido.
                </p>
              </div>
              {!addingNewAddress && (
                <button
                  type="button"
                  onClick={() => setAddingNewAddress(true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar Endereço
                </button>
              )}
            </div>

            {savedAddressesDraft.length === 0 ? (
              <p className="text-xs text-slate-500 p-4 rounded-2xl border border-dashed border-slate-200 text-center">
                Nenhum endereço salvo além do cadastro principal. Adicione Casa, Trabalho ou outro endereço acima.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5">
                {savedAddressesDraft.map((entry) => {
                  const isPrimary =
                    profAddress.trim().toLowerCase() === entry.address.trim().toLowerCase();
                  const lowerLabel = entry.label.toLowerCase();
                  const AddrIcon =
                    lowerLabel.includes('casa')
                      ? Home
                      : lowerLabel.includes('trabalho') || lowerLabel.includes('servi')
                      ? Briefcase
                      : MapPin;
                  return (
                    <div
                      key={entry.id}
                      className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isPrimary
                          ? 'bg-blue-50/70 border-blue-200'
                          : 'bg-slate-50/60 border-slate-200'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#23388F] text-white text-[11px] font-bold">
                            <AddrIcon className="w-3 h-3" />
                            {entry.label}
                          </span>
                          {isPrimary && (
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              Padrão
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-800 font-medium break-words">
                          {entry.address}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!isPrimary && (
                          <button
                            type="button"
                            disabled={savingSavedAddresses}
                            onClick={() => handleSetPrimarySavedAddress(entry)}
                            className="px-3 py-1.5 rounded-xl bg-white hover:bg-blue-50 border border-slate-300 text-xs font-bold text-[#23388F] cursor-pointer disabled:opacity-60"
                          >
                            Definir Padrão
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={savingSavedAddresses}
                          onClick={() => handleRemoveSavedAddress(entry.id)}
                          aria-label={`Remover endereço ${entry.label}`}
                          className="p-2 rounded-xl bg-white hover:bg-red-50 border border-slate-200 text-slate-400 hover:text-[#E11D23] cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {addingNewAddress && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Novo Endereço Salvo
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingNewAddress(false);
                      setNewAddrValue('');
                      setNewAddrCustomLabel('');
                    }}
                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Identificação do endereço
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {(['Casa', 'Trabalho', 'Outro'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setNewAddrLabelPreset(preset)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                          newAddrLabelPreset === preset
                            ? 'bg-[#23388F] border-[#23388F] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  {newAddrLabelPreset === 'Outro' && (
                    <input
                      type="text"
                      value={newAddrCustomLabel}
                      onChange={(e) => setNewAddrCustomLabel(e.target.value)}
                      placeholder="Ex: Casa da Mãe, Faculdade, Sítio..."
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm"
                    />
                  )}
                </div>

                <AddressInputWithGps
                  label="Endereço completo *"
                  value={newAddrValue}
                  onChange={setNewAddrValue}
                  required
                  placeholder="Ex: Rua Coronel Pedro Benedet, 450 - Centro - Criciúma/SC"
                  neighborhoodFees={financeSettings.neighborhoodFees}
                />

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingNewAddress(false);
                      setNewAddrValue('');
                      setNewAddrCustomLabel('');
                    }}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={savingSavedAddresses}
                    onClick={() =>
                      handleAddSavedAddress(
                        newAddrValue,
                        newAddrLabelPreset === 'Outro'
                          ? newAddrCustomLabel.trim() || 'Outro'
                          : newAddrLabelPreset,
                        true
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingSavedAddresses ? 'Salvando...' : 'Salvar Endereço na Lista'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Detalhe e Personalização de Lanche */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="relative h-48 sm:h-56 bg-slate-900 shrink-0">
              {!failedImages[selectedItem.id] && selectedItem.imageUrl ? (
                <img
                  src={selectedItem.imageUrl}
                  alt={selectedItem.name}
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setFailedImages((prev) => ({ ...prev, [selectedItem.id]: true }))
                  }
                  className="w-full h-full object-cover"
                />
              ) : (
                renderCategoryFallback(selectedItem)
              )}
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="absolute top-4 right-4 p-2 rounded-full bg-white/95 text-slate-900 hover:bg-white shadow cursor-pointer"
                aria-label="Fechar detalhes"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">
                  {selectedItem.name}
                </h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                  {selectedItem.description}
                </p>
              </div>

              {/* Remover Ingredientes */}
              {selectedItem.recipe.some((r) => r.removable) && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2.5">
                    Personalizar ingredientes (clique para remover)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectedItem.recipe
                      .filter((r) => r.removable)
                      .map((ing) => {
                        const isRemoved = removedIngredients.includes(
                          ing.inventoryItemName
                        );
                        return (
                          <button
                            key={ing.inventoryItemId}
                            type="button"
                            onClick={() =>
                              toggleRemoveIngredient(ing.inventoryItemName)
                            }
                            className={`px-3.5 py-2.5 rounded-xl border text-left text-xs sm:text-sm font-medium transition-colors flex items-center justify-between cursor-pointer ${
                              isRemoved
                                ? 'bg-red-50 border-red-300 text-red-700 line-through'
                                : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300'
                            }`}
                          >
                            <span>
                              {ing.inventoryItemName} ({ing.amount}
                              {ing.unit})
                            </span>
                            <span className="text-[11px] font-bold no-underline">
                              {isRemoved ? 'Removido' : 'Incluso'}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Adicionar Extras */}
              {selectedItem.extras.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2.5">
                    Turbine seu lanche (adicionais)
                  </h4>
                  <div className="space-y-2">
                    {selectedItem.extras.map((extra) => {
                      const active = selectedExtras.some((e) => e.id === extra.id);
                      return (
                        <button
                          key={extra.id}
                          type="button"
                          onClick={() => toggleExtra(extra)}
                          className={`w-full px-4 py-3 rounded-xl border flex items-center justify-between text-sm transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-50 border-[#23388F] text-[#23388F] font-semibold'
                              : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          <span>{extra.name}</span>
                          <span className="font-mono-num font-bold">
                            + {formatCurrency(extra.price)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Observações */}
              <div>
                <label className="block text-sm font-bold text-slate-900 mb-1.5">
                  Observações para a cozinha
                </label>
                <textarea
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  rows={2}
                  maxLength={180}
                  placeholder="Ex: Ponto da carne bem passado, cortar ao meio..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                />
              </div>
            </div>

            <div className="p-4 sm:p-5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setItemQuantity((q) => Math.max(1, q - 1))}
                  className="p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-8 text-center font-bold font-mono-num text-sm">
                  {itemQuantity}
                </span>
                <button
                  type="button"
                  onClick={() => setItemQuantity((q) => q + 1)}
                  className="p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleAddToCart}
                className="flex-1 py-3 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-semibold text-sm transition-colors flex items-center justify-between cursor-pointer"
              >
                <span>Adicionar ao Carrinho</span>
                <span className="font-mono-num font-bold">
                  {formatCurrency(modalUnitPrice * itemQuantity)}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cart & Checkout Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setCartOpen(false)}
          />
          <div className="relative w-full max-w-md bg-white h-full flex flex-col shadow-2xl z-10">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-lg font-extrabold text-slate-900">
                Seu Carrinho ({totalCartItems})
              </h3>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <ShoppingBag className="w-12 h-12 text-slate-300 mb-3" />
                <p className="text-slate-600 font-medium">
                  Seu carrinho está vazio.
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Escolha um lanche ou bebida no cardápio para começar.
                </p>
              </div>
            ) : (
              <form
                onSubmit={handlePlaceOrder}
                className="flex-1 flex flex-col overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  {/* Items */}
                  <div className="space-y-3">
                    {cart.map((c) => {
                      const unit =
                        c.menuItem.price +
                        c.addedExtras.reduce((s, e) => s + e.price, 0);
                      return (
                        <div
                          key={c.cartItemId}
                          className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="text-sm font-bold text-slate-900">
                                {c.menuItem.name}
                              </h4>
                              {c.removedIngredients.length > 0 && (
                                <p className="text-xs text-red-600">
                                  Sem: {c.removedIngredients.join(', ')}
                                </p>
                              )}
                              {c.addedExtras.length > 0 && (
                                <p className="text-xs text-emerald-700">
                                  + {c.addedExtras.map((e) => e.name).join(', ')}
                                </p>
                              )}
                              {c.notes && (
                                <p className="text-xs text-slate-500">
                                  Obs: {c.notes}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => updateCartQty(c.cartItemId, -c.quantity)}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between pt-1">
                            <div className="flex items-center gap-2 border border-slate-200 rounded-lg px-1 py-0.5">
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.cartItemId, -1)}
                                className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="text-xs font-bold font-mono-num w-5 text-center">
                                {c.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.cartItemId, 1)}
                                className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <span className="text-sm font-bold font-mono-num text-slate-900">
                              {formatCurrency(unit * c.quantity)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Order-level general notes */}
                  <div>
                    <label
                      htmlFor="customer-order-notes"
                      className="block text-xs font-bold text-slate-700 mb-1.5"
                    >
                      Observações gerais do pedido (opcional)
                    </label>
                    <textarea
                      id="customer-order-notes"
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      rows={2}
                      maxLength={BLUEPRINT_LIMITS.orderNotesMax}
                      placeholder="Ex: Interfone quebrado, ligar ao chegar, mandar sachês de maionese..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                    />
                    <p className="text-[11px] text-slate-400 text-right mt-0.5 font-mono-num">
                      {orderNotes.length}/{BLUEPRINT_LIMITS.orderNotesMax}
                    </p>
                  </div>

                  {!isGuest && (
                    <>
                      {/* Fulfillment Type Selector: Entrega vs Retirar no Balcão */}
                      <div className="space-y-2">
                        <label className="block text-xs font-bold text-slate-700">
                          Como deseja receber? *
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('entrega')}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                              fulfillmentType === 'entrega'
                                ? 'bg-[#23388F] border-[#23388F] text-white'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Truck className="w-4 h-4" />
                            {deliveryCalc.outOfRange
                              ? 'Entrega (Fora da área)'
                              : `Entrega (${formatCurrency(deliveryCalc.fee)})`}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFulfillmentType('balcao');
                            }}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                              fulfillmentType === 'balcao'
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Store className="w-4 h-4" />
                            Retirar no Balcão (Grátis)
                          </button>
                        </div>
                      </div>

                      {/* Delivery Address or Counter Pickup Info */}
                      {fulfillmentType === 'entrega' ? (
                        <div className="space-y-2.5">
                          {!isGuest && savedAddressesDraft.length > 0 && (
                            <div className="space-y-1.5">
                              <span className="block text-[11px] font-bold text-slate-600">
                                Trocar endereço com 1 clique:
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {savedAddressesDraft.map((entry) => {
                                  const isSelected =
                                    deliveryAddress.trim().toLowerCase() ===
                                    entry.address.trim().toLowerCase();
                                  const lowerLabel = entry.label.toLowerCase();
                                  const AddrIcon = lowerLabel.includes('casa')
                                    ? Home
                                    : lowerLabel.includes('trabalho') ||
                                      lowerLabel.includes('servi')
                                    ? Briefcase
                                    : MapPin;
                                  return (
                                    <button
                                      key={entry.id}
                                      type="button"
                                      onClick={() => {
                                        setCustomerCoords(null);
                                        setDeliveryAddress(entry.address);
                                      }}
                                      title={entry.address}
                                      className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors max-w-full ${
                                        isSelected
                                          ? 'bg-[#23388F] border-[#23388F] text-white shadow-xs'
                                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      <AddrIcon className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate">{entry.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <AddressInputWithGps
                            label="Endereço de Entrega *"
                            value={deliveryAddress}
                            onChange={(nextVal) => {
                              setDeliveryAddress(nextVal);
                              setCustomerCoords(null);
                            }}
                            required
                            neighborhoodFees={financeSettings.neighborhoodFees}
                          />
                          <div
                            className={`px-3 py-2 rounded-xl border text-[11px] font-semibold ${
                              deliveryCalc.outOfRange
                                ? 'bg-red-50 border-red-200 text-[#E11D23]'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            {geocodingAddress
                              ? 'Calculando distância do endereço...'
                              : deliveryCalc.note}
                          </div>

                          {!isGuest &&
                            deliveryAddress.trim().length > 5 &&
                            hasRequiredAddressParts(deliveryAddress).valid &&
                            !savedAddressesDraft.some(
                              (a) =>
                                a.address.trim().toLowerCase() ===
                                deliveryAddress.trim().toLowerCase()
                            ) && (
                              <div className="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl bg-blue-50/70 border border-blue-200">
                                <span className="text-[11px] font-bold text-[#23388F] mr-1">
                                  Salvar este endereço como:
                                </span>
                                {(['Casa', 'Trabalho', 'Outro'] as const).map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    disabled={savingSavedAddresses}
                                    onClick={() => handleAddSavedAddress(deliveryAddress, preset)}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-100 border border-blue-300 text-[11px] font-bold text-[#23388F] cursor-pointer disabled:opacity-60"
                                  >
                                    + {preset}
                                  </button>
                                ))}
                              </div>
                            )}
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2.5">
                          <Store className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                          <div className="text-xs text-emerald-900">
                            <p className="font-bold">Retirada no Balcão — Raffinha Lanches</p>
                            <p className="text-emerald-800 mt-0.5">
                              Sem taxa de entrega. Avisaremos em tempo real quando seu pedido estiver pronto para retirada!
                            </p>
                          </div>
                        </div>
                      )}

                      {/* WhatsApp / Telefone para avisos de entrega */}
                      <div className="space-y-1.5">
                        <label
                          htmlFor="customer-checkout-phone"
                          className="block text-xs font-bold text-slate-700"
                        >
                          WhatsApp para aviso de entrega *
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            id="customer-checkout-phone"
                            type="tel"
                            required
                            value={checkoutPhone}
                            onChange={(e) => setCheckoutPhone(formatPhone(e.target.value))}
                            placeholder="(00) 90000-0000"
                            className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                          />
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Avisaremos neste WhatsApp assim que o motoboy sair com seu pedido.
                        </p>
                      </div>

                      {/* Payment Method & Change */}
                      <div className="space-y-3">
                        <label className="block text-xs font-bold text-slate-700">
                          Forma de Pagamento
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { id: 'pix', label: 'Pix' },
                            { id: 'cartao', label: 'Cartão' },
                            { id: 'dinheiro', label: 'Dinheiro' },
                          ].map((pm) => (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => setPaymentMethod(pm.id as PaymentMethod)}
                              className={`py-2.5 px-3 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                                paymentMethod === pm.id
                                  ? 'bg-[#23388F] border-[#23388F] text-white'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              {pm.label}
                            </button>
                          ))}
                        </div>

                        {paymentMethod === 'dinheiro' && (
                          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                            <label className="flex items-center gap-2 text-xs font-bold text-amber-900 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={needsChange}
                                onChange={(e) => setNeedsChange(e.target.checked)}
                                className="rounded border-amber-400"
                              />
                              Preciso de troco na entrega
                            </label>
                            {needsChange && (
                              <div>
                                <label className="block text-xs text-amber-900 mb-1">
                                  Troco para quanto? (R$)
                                </label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min={cartTotal}
                                  required
                                  value={changeForInput}
                                  onChange={(e) => setChangeForInput(e.target.value)}
                                  placeholder={`Ex: 100.00`}
                                  className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-sm font-mono-num"
                                />
                                {calculatedChange > 0 && (
                                  <p className="text-xs font-semibold text-amber-900 mt-1.5">
                                    Motoboy levará {formatCurrency(calculatedChange)} de troco.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {isGuest && (
                    <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-950 space-y-1">
                      <p className="font-bold">Quase lá!</p>
                      <p className="text-blue-900 leading-relaxed">
                        Entre com seu número de celular ou faça um cadastro rápido para informar seu endereço de entrega e finalizar este pedido.
                      </p>
                    </div>
                  )}

                  <div className="p-5 mt-2 -mx-5 -mb-5 border-t border-slate-200 bg-slate-50 space-y-3">
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal</span>
                        <span className="font-mono-num">{formatCurrency(cartSubtotal)}</span>
                      </div>
                      {!isGuest && (
                        <div className="flex justify-between text-slate-600">
                          <span>
                            {fulfillmentType === 'balcao'
                              ? 'Retirada no Balcão'
                              : 'Taxa de entrega'}
                          </span>
                          <span className="font-mono-num">
                            {fulfillmentType === 'balcao'
                              ? 'Grátis'
                              : formatCurrency(deliveryFee)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-base font-extrabold text-slate-900 pt-1 border-t border-slate-200">
                        <span>{isGuest ? 'Subtotal dos Itens' : 'Total'}</span>
                        <span className="font-mono-num">
                          {formatCurrency(isGuest ? cartSubtotal : cartTotal)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCartOpen(false);
                          onTabChange('menu');
                        }}
                        className="w-full py-2.5 px-5 rounded-xl border border-[#23388F] text-[#23388F] hover:bg-blue-50 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        Adicionar mais itens ao pedido
                      </button>

                      {!isStoreOpen && (
                        <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-[#E11D23]">
                          Loja fechada no momento.{' '}
                          {financeSettings.autoScheduleEnabled
                            ? `${storeScheduleEval.nextTransitionText}.`
                            : 'Aguarde a reabertura para finalizar seu pedido.'}
                        </div>
                      )}

                      {isGuest ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCartOpen(false);
                            onRequireAuth?.(
                              'existing',
                              'Entre com seu número de celular ou cadastre-se para finalizar seu pedido. Seus itens e observações continuam salvos!'
                            );
                          }}
                          className="w-full py-3.5 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors cursor-pointer"
                        >
                          Entrar / Cadastrar para Finalizar
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={
                            submittingOrder ||
                            !isStoreOpen ||
                            (fulfillmentType === 'entrega' && deliveryCalc.outOfRange)
                          }
                          className="w-full py-3.5 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          {!isStoreOpen
                            ? 'Loja Fechada no Momento'
                            : submittingOrder
                            ? 'Enviando Pedido...'
                            : 'Finalizar Pedido'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal de Pagamento Pix (QR Code + Copia e Cola — Confirmação pelo Administrador) */}
      {activePixOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl">
            <div className="px-6 py-4 bg-[#23388F] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <QrCode className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="text-base font-extrabold leading-tight">
                    Pagamento via Pix · Pedido #{activePixOrder.orderNumber}
                  </h3>
                  <p className="text-xs text-blue-100">
                    Escaneie o QR Code ou use o Pix Copia e Cola
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivePixOrder(null)}
                className="p-1.5 rounded-lg text-blue-100 hover:text-white cursor-pointer"
                aria-label="Fechar janela Pix"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-center">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Valor a Pagar
                </p>
                <p className="text-3xl font-extrabold text-slate-900 font-mono-num mt-0.5">
                  {formatCurrency(activePixOrder.total)}
                </p>
              </div>

              {pixQrDataUrl && (
                <div className="inline-flex p-3 rounded-2xl border border-slate-200 bg-white shadow-xs">
                  <img
                    src={pixQrDataUrl}
                    alt="QR Code Pix Raffinha Lanches"
                    className="w-52 h-52 object-contain"
                  />
                </div>
              )}

              <div className="text-left space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Pix Copia e Cola
                </label>
                <div className="flex items-stretch gap-2">
                  <input
                    type="text"
                    readOnly
                    value={activePixOrder.pixCode || ''}
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-mono-num text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!activePixOrder.pixCode) return;
                      try {
                        await navigator.clipboard.writeText(activePixOrder.pixCode);
                      } catch {
                        // Clipboard fallback ignored
                      }
                      setPixCopied(true);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
                      pixCopied
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#23388F] hover:bg-[#1a2c73] text-white'
                    }`}
                  >
                    {pixCopied ? (
                      <>
                        <Check className="w-4 h-4" />
                        Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        Copiar Pix
                      </>
                    )}
                  </button>
                </div>
              </div>

              {pixCopied && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-[#23388F]">
                  Código Pix copiado! Após realizar o pagamento, aguarde a confirmação do Administrador.
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setActivePixOrder(null);
                  onTabChange('orders');
                }}
                className="w-full py-3 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm transition-colors cursor-pointer"
              >
                Fechar e Acompanhar Pedido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
