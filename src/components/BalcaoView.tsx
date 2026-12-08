import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Beer,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  CreditCard,
  Edit3,
  Flame,
  MapPin,
  Minus,
  Phone,
  Plus,
  Printer,
  QrCode,
  Search,
  Settings2,
  Snowflake,
  Store,
  Trash2,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  BalcaoTab,
  BLUEPRINT_LIMITS,
  CartItem,
  FinanceSettings,
  FullUserAccount,
  InventoryItem,
  MenuCategory,
  MenuExtra,
  MenuItem,
  Order,
  OrderItemSnapshot,
  OrderStatus,
  PaymentMethod,
} from '../types';
import {
  calculateMenuItemCost,
  createSafeId,
  formatCurrency,
  MENU_CATEGORY_OPTIONS,
} from '../data/seedData';
import {
  confirmOrderAndDeductStock,
  finalizeBalcaoOrderPayment,
  placeBalcaoOrder,
  updateBalcaoOrderItems,
  updateOrderStatus,
} from '../services/firestoreService';
import { isAutoPrintEnabled, setAutoPrintEnabled } from '../utils/autoPrint';
import {
  getPaperSizeLabel,
  getPrinterConfig,
  PRINTER_CONFIG_EVENT,
  PrinterConfig,
} from '../utils/printerConfig';
import { generatePixPayload, generatePixQrDataUrl } from '../utils/pixGenerator';
import { getMenuItemMissingIngredients } from '../utils/inventoryUnits';
import { PrintPayload, ReceiptPrintModal } from './ReceiptPrintModal';
import { PrinterSettingsModal } from './PrinterSettingsModal';

interface BalcaoViewProps {
  account: FullUserAccount;
  menuItems: MenuItem[];
  inventoryMap: Record<string, InventoryItem>;
  orders: Order[];
  financeSettings?: FinanceSettings;
  activeTab: BalcaoTab;
  onTabChange: (tab: BalcaoTab) => void;
  onNotifyToast: (title: string, body: string) => void;
}

const QUICK_TABLES = ['01', '02', '03', '04', '05', '06', '07', '08', 'Balcão'];
const BALCAO_DRAFTS_STORAGE_KEY = 'rafinha_balcao_table_drafts_v1';

interface TableDraft {
  tableLabel: string;
  customerLabel: string;
  orderNotes?: string;
  items: CartItem[];
}

const normalizeTableKey = (raw: string): string => {
  const trimmed = raw.trim();
  return trimmed ? trimmed.toLowerCase() : '01';
};

export const BalcaoView: React.FC<BalcaoViewProps> = ({
  account,
  menuItems,
  inventoryMap,
  orders,
  financeSettings,
  activeTab,
  onTabChange,
  onNotifyToast,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | MenuCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [removedIngredients, setRemovedIngredients] = useState<string[]>([]);
  const [selectedExtras, setSelectedExtras] = useState<MenuExtra[]>([]);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemNotes, setItemNotes] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  // Balcão Comanda State — rascunhos salvos separadamente por número de mesa
  const [tableNumber, setTableNumber] = useState('01');
  const [tableDrafts, setTableDrafts] = useState<Record<string, TableDraft>>(() => {
    try {
      const raw = localStorage.getItem(BALCAO_DRAFTS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, TableDraft>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(BALCAO_DRAFTS_STORAGE_KEY, JSON.stringify(tableDrafts));
    } catch {
      // Ignore storage quota errors
    }
  }, [tableDrafts]);

  const currentTableKey = normalizeTableKey(tableNumber);
  const currentDraft = tableDrafts[currentTableKey];
  const cart = currentDraft?.items || [];
  const customerLabel = currentDraft?.customerLabel || '';
  const orderNotes = currentDraft?.orderNotes || '';

  // Final Payment Modal (Receber no Final)
  const [payingOrder, setPayingOrder] = useState<Order | null>(null);
  const [payMethod, setPayMethod] = useState<Exclude<PaymentMethod, 'a_combinar'>>('pix');
  const [payNeedsChange, setPayNeedsChange] = useState(false);
  const [payChangeFor, setPayChangeFor] = useState('');
  const [payPixCode, setPayPixCode] = useState('');
  const [payPixQrUrl, setPayPixQrUrl] = useState('');
  const [pixCopied, setPixCopied] = useState(false);
  const [finalizingPay, setFinalizingPay] = useState(false);

  // Edit Open Order Modal (Editar Pedido)
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editTableNumber, setEditTableNumber] = useState('01');
  const [editCustomerLabel, setEditCustomerLabel] = useState('');
  const [editOrderNotes, setEditOrderNotes] = useState('');
  const [editItems, setEditItems] = useState<OrderItemSnapshot[]>([]);
  const [editAddMenuId, setEditAddMenuId] = useState<string>('');
  const [savingOrderEdit, setSavingOrderEdit] = useState(false);
  const [orderFilter, setOrderFilter] = useState<'active' | 'pending' | 'finished_today' | 'all'>('active');
  const [orderSearch, setOrderSearch] = useState('');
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

  const todayKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  }, []);

  const filteredBalcaoAllOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders
      .filter((o) => {
        if (orderFilter === 'pending') {
          if (o.status !== 'pendente') return false;
        } else if (orderFilter === 'active') {
          if (o.status === 'entregue' || o.status === 'cancelado') return false;
        } else if (orderFilter === 'finished_today') {
          if (o.status !== 'entregue') return false;
          const ts =
            (o.deliveredAt as { toDate?: () => Date })?.toDate?.() ||
            (o.createdAt as { toDate?: () => Date })?.toDate?.();
          if (ts) {
            const key = `${ts.getFullYear()}-${String(ts.getMonth() + 1).padStart(
              2,
              '0'
            )}-${String(ts.getDate()).padStart(2, '0')}`;
            if (key !== todayKey) return false;
          }
        }
        if (!q) return true;
        return (
          String(o.orderNumber).includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          (o.tableNumber || '').toLowerCase().includes(q) ||
          (o.deliveryAddress || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.status === 'pendente' && b.status !== 'pendente') return -1;
        if (b.status === 'pendente' && a.status !== 'pendente') return 1;
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        return tb - ta;
      });
  }, [orders, orderFilter, orderSearch, todayKey]);

  const handleConfirmPendingOrder = async (order: Order) => {
    if (processingId) return;
    setProcessingId(order.id);
    try {
      await confirmOrderAndDeductStock(order, {
        pixPaid: order.paymentMethod === 'pix',
        actor: {
          uid: account.uid,
          name: account.privateInfo?.fullName || account.displayName,
          role: account.role,
        },
      });
      onNotifyToast(
        `Pedido #${order.orderNumber} Na Chapa`,
        'Estoque atualizado e enviado direto para preparo na chapa.'
      );
      if (autoPrintEnabled) {
        setPrintPayload({
          type: 'order',
          order: {
            ...order,
            status: 'preparo',
            stockDeducted: true,
          },
          autoPrint: true,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao confirmar pedido.';
      onNotifyToast('Erro ao confirmar pedido', msg);
    } finally {
      setProcessingId(null);
    }
  };

  const handleAdvanceGeneralOrderStatus = async (
    order: Order,
    nextStatus: OrderStatus
  ) => {
    if (processingId) return;
    setProcessingId(order.id);
    try {
      const waRes = await updateOrderStatus(order, nextStatus, {
        uid: account.uid,
        name: account.privateInfo?.fullName || account.displayName,
        role: account.role,
      });
      onNotifyToast(
        `Pedido #${order.orderNumber} atualizado`,
        nextStatus === 'preparo'
          ? 'Pedido em preparo na chapa.'
          : nextStatus === 'pronto'
          ? 'Pedido marcado como pronto.'
          : nextStatus === 'saiu_para_entrega'
          ? waRes?.sent
            ? 'Saiu para entrega e mensagem enviada no WhatsApp do cliente!'
            : `Saiu para entrega.${waRes?.reason ? ` WhatsApp: ${waRes.reason}` : ''}`
          : nextStatus === 'entregue'
          ? 'Pedido finalizado como entregue/retirado.'
          : 'Pedido cancelado.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao atualizar status do pedido.';
      onNotifyToast('Erro ao atualizar pedido', msg);
    } finally {
      setProcessingId(null);
    }
  };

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

  const openBalcaoOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.fulfillmentType === 'balcao' &&
          o.status !== 'cancelado' &&
          (o.paymentPending || o.status !== 'entregue')
      )
      .sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
        return tb - ta;
      });
  }, [orders]);

  const finishedBalcaoOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.fulfillmentType === 'balcao' &&
          o.status === 'entregue' &&
          !o.paymentPending
      )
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

  const cartSubtotal = cart.reduce((sum, c) => {
    const unit = c.menuItem.price + c.addedExtras.reduce((s, e) => s + e.price, 0);
    return sum + unit * c.quantity;
  }, 0);

  const savedDraftEntries = useMemo(() => {
    return Object.entries(tableDrafts).filter(([, draft]) => draft.items.length > 0);
  }, [tableDrafts]);

  const setCustomerLabelForTable = (nextCustomerLabel: string) => {
    const label = tableNumber.trim() || '01';
    const key = normalizeTableKey(label);
    setTableDrafts((prev) => {
      const existing = prev[key];
      const existingItems = existing?.items || [];
      const existingNotes = existing?.orderNotes || '';
      if (!nextCustomerLabel.trim() && !existingNotes.trim() && existingItems.length === 0) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return {
        ...prev,
        [key]: {
          tableLabel: label,
          customerLabel: nextCustomerLabel,
          orderNotes: existingNotes,
          items: existingItems,
        },
      };
    });
  };

  const setOrderNotesForTable = (nextOrderNotes: string) => {
    const label = tableNumber.trim() || '01';
    const key = normalizeTableKey(label);
    const clamped = nextOrderNotes.slice(0, BLUEPRINT_LIMITS.orderNotesMax);
    setTableDrafts((prev) => {
      const existing = prev[key];
      const existingItems = existing?.items || [];
      const existingCustomer = existing?.customerLabel || '';
      if (!clamped.trim() && !existingCustomer.trim() && existingItems.length === 0) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return {
        ...prev,
        [key]: {
          tableLabel: label,
          customerLabel: existingCustomer,
          orderNotes: clamped,
          items: existingItems,
        },
      };
    });
  };

  const openDetailModal = (item: MenuItem) => {
    const missing = getMenuItemMissingIngredients(item, inventoryMap);
    if (missing.length > 0) {
      onNotifyToast(
        'Item esgotado',
        `${item.name} indisponível por falta de ${missing.map((m) => m.name).join(', ')}.`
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

  const handleAddToComanda = () => {
    if (!selectedItem) return;
    const label = tableNumber.trim() || '01';
    const key = normalizeTableKey(label);
    const newCartItem: CartItem = {
      cartItemId: createSafeId('bcart'),
      menuItem: selectedItem,
      quantity: itemQuantity,
      removedIngredients,
      addedExtras: selectedExtras,
      notes: itemNotes.trim(),
    };
    setTableDrafts((prev) => {
      const existing = prev[key];
      return {
        ...prev,
        [key]: {
          tableLabel: label,
          customerLabel: existing?.customerLabel || '',
          orderNotes: existing?.orderNotes || '',
          items: [...(existing?.items || []), newCartItem],
        },
      };
    });
    setSelectedItem(null);
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    const label = tableNumber.trim() || '01';
    const key = normalizeTableKey(label);
    setTableDrafts((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      const updatedItems = existing.items
        .map((c) =>
          c.cartItemId === cartItemId
            ? { ...c, quantity: Math.max(0, c.quantity + delta) }
            : c
        )
        .filter((c) => c.quantity > 0);
      if (
        updatedItems.length === 0 &&
        !existing.customerLabel.trim() &&
        !(existing.orderNotes || '').trim()
      ) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return {
        ...prev,
        [key]: {
          ...existing,
          items: updatedItems,
        },
      };
    });
  };

  const handleLaunchBalcaoOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0 || submitting) return;
    for (const c of cart) {
      const missing = getMenuItemMissingIngredients(c.menuItem, inventoryMap);
      if (missing.length > 0) {
        onNotifyToast(
          'Item sem estoque na comanda',
          `${c.menuItem.name} sem estoque (${missing.map((m) => m.name).join(', ')}).`
        );
        return;
      }
    }
    const cleanTable = tableNumber.trim();
    if (!cleanTable) {
      onNotifyToast('Mesa obrigatória', 'Informe o número da mesa antes de enviar.');
      return;
    }

    setSubmitting(true);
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

      const nextOrderNumber =
        orders.reduce((max, o) => Math.max(max, o.orderNumber || 100), 100) + 1;

      const attendantName = account.privateInfo?.fullName || account.displayName;
      const customerName = customerLabel.trim() || `Mesa ${cleanTable}`;
      const subtotalRounded = Number(cartSubtotal.toFixed(2));
      const estCostRounded = Number(estimatedProductionCost.toFixed(2));

      const cleanOrderNotes = orderNotes
        .trim()
        .slice(0, BLUEPRINT_LIMITS.orderNotesMax);

      const createdOrderId = await placeBalcaoOrder({
        orderNumber: nextOrderNumber,
        attendantId: account.uid,
        attendantName,
        attendantRole: account.role,
        tableNumber: cleanTable,
        customerLabel: customerName,
        items: orderItems,
        subtotal: subtotalRounded,
        estimatedProductionCost: estCostRounded,
        notes: cleanOrderNotes || undefined,
      });

      // Limpa apenas o rascunho da mesa recém-confirmada, mantendo as demais mesas salvas
      const confirmedKey = normalizeTableKey(cleanTable);
      setTableDrafts((prev) => {
        const next = { ...prev };
        delete next[confirmedKey];
        return next;
      });
      onTabChange('open_tables');
      onNotifyToast(
        `Mesa ${cleanTable} · Pedido #${nextOrderNumber} Na Chapa!`,
        'Enviado direto para Na Chapa. Pagamento será recebido no final.'
      );

      if (autoPrintEnabled) {
        const launchedOrder: Order = {
          id: createdOrderId,
          orderNumber: nextOrderNumber,
          customerId: account.uid,
          customerName,
          customerPhone: `Mesa ${cleanTable}`,
          deliveryAddress: `Mesa ${cleanTable} · Consumo no Balcão`,
          fulfillmentType: 'balcao',
          tableNumber: cleanTable,
          paymentPending: true,
          attendantId: account.uid,
          attendantName,
          items: orderItems,
          subtotal: subtotalRounded,
          deliveryFee: 0,
          total: subtotalRounded,
          estimatedProductionCost: estCostRounded,
          paymentMethod: 'a_combinar',
          needsChange: false,
          changeFor: 0,
          changeAmount: 0,
          hasSoda: orderItems.some((i) => i.isSoda),
          sodaConfirmedByMotoboy: false,
          stockDeducted: true,
          sodaStockDeducted: false,
          status: 'preparo',
          ...(cleanOrderNotes ? { notes: cleanOrderNotes } : {}),
          createdAt: null,
          updatedAt: null,
        };
        setPrintPayload({ type: 'order', order: launchedOrder, autoPrint: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openPaymentModal = async (order: Order) => {
    setPayingOrder(order);
    setPayMethod('pix');
    setPayNeedsChange(false);
    setPayChangeFor('');
    setPixCopied(false);

    const pixKey = financeSettings?.pixKey?.trim() || '';
    if (!pixKey) {
      setPayPixCode('');
      setPayPixQrUrl('');
      onNotifyToast(
        'Chave Pix não configurada',
        'Cadastre uma chave Pix na aba Gerência do Administrador antes de gerar QR Code.'
      );
      return;
    }

    const code = generatePixPayload({
      pixKey,
      merchantName: financeSettings?.pixMerchantName?.trim() || 'ESTABELECIMENTO',
      merchantCity: financeSettings?.pixMerchantCity?.trim() || 'BRASIL',
      amount: order.total,
      txid: `RAF${order.orderNumber}`,
    });
    setPayPixCode(code);
    try {
      const qr = await generatePixQrDataUrl(code);
      setPayPixQrUrl(qr);
    } catch {
      setPayPixQrUrl('');
    }
  };

  const parsedPayChangeFor = parseFloat(payChangeFor.replace(',', '.')) || 0;
  const computedPayChange =
    payingOrder && payMethod === 'dinheiro' && payNeedsChange && parsedPayChangeFor > payingOrder.total
      ? Number((parsedPayChangeFor - payingOrder.total).toFixed(2))
      : 0;

  const handleFinalizePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingOrder || finalizingPay) return;
    if (payMethod === 'dinheiro' && payNeedsChange && parsedPayChangeFor < payingOrder.total) {
      onNotifyToast(
        'Valor inválido',
        `Informe um valor maior ou igual a ${formatCurrency(payingOrder.total)}.`
      );
      return;
    }

    setFinalizingPay(true);
    try {
      await finalizeBalcaoOrderPayment({
        order: payingOrder,
        paymentMethod: payMethod,
        attendantId: account.uid,
        attendantName: account.privateInfo?.fullName || account.displayName,
        needsChange: payMethod === 'dinheiro' ? payNeedsChange : false,
        changeFor: payMethod === 'dinheiro' && payNeedsChange ? parsedPayChangeFor : 0,
        changeAmount: computedPayChange,
        pixCode: payMethod === 'pix' ? payPixCode : undefined,
      });
      onNotifyToast(
        `Pagamento Recebido · Pedido #${payingOrder.orderNumber}`,
        `Mesa ${payingOrder.tableNumber || 'Balcão'} encerrada no ${payMethod.toUpperCase()}.`
      );
      if (autoPrintEnabled) {
        setPrintPayload({
          type: 'order',
          order: {
            ...payingOrder,
            status: 'entregue',
            paymentPending: false,
            paymentMethod: payMethod,
            needsChange: payMethod === 'dinheiro' ? payNeedsChange : false,
            changeFor: payMethod === 'dinheiro' && payNeedsChange ? parsedPayChangeFor : 0,
            changeAmount: computedPayChange,
            ...(payMethod === 'pix' ? { pixPaid: true, pixCode: payPixCode } : {}),
          },
          autoPrint: true,
        });
      }
      setPayingOrder(null);
    } finally {
      setFinalizingPay(false);
    }
  };

  const openEditOrderModal = (order: Order) => {
    setEditingOrder(order);
    setEditTableNumber(order.tableNumber || '01');
    setEditCustomerLabel(order.customerName || '');
    setEditOrderNotes(order.notes || '');
    setEditItems(
      order.items.map((it) => ({
        ...it,
        removedIngredients: [...it.removedIngredients],
        addedExtras: [...it.addedExtras],
        recipeSnapshot: [...it.recipeSnapshot],
      }))
    );
    const firstAvailable = menuItems.find((m) => m.available) || menuItems[0];
    setEditAddMenuId(firstAvailable?.id || '');
  };

  const updateEditItemQty = (index: number, delta: number) => {
    setEditItems((prev) =>
      prev
        .map((it, idx) => {
          if (idx !== index) return it;
          const nextQty = Math.max(0, it.quantity + delta);
          return {
            ...it,
            quantity: nextQty,
            totalPrice: Number((it.unitPrice * nextQty).toFixed(2)),
          };
        })
        .filter((it) => it.quantity > 0)
    );
  };

  const handleAddItemToEditOrder = () => {
    const menuRef = menuItems.find((m) => m.id === editAddMenuId);
    if (!menuRef) return;
    setEditItems((prev) => {
      const existingIdx = prev.findIndex(
        (it) =>
          it.menuItemId === menuRef.id &&
          it.removedIngredients.length === 0 &&
          it.addedExtras.length === 0 &&
          !it.notes
      );
      if (existingIdx >= 0) {
        return prev.map((it, idx) =>
          idx === existingIdx
            ? {
                ...it,
                quantity: it.quantity + 1,
                totalPrice: Number((it.unitPrice * (it.quantity + 1)).toFixed(2)),
              }
            : it
        );
      }
      const newSnapshot: OrderItemSnapshot = {
        menuItemId: menuRef.id,
        name: menuRef.name,
        quantity: 1,
        unitPrice: Number(menuRef.price.toFixed(2)),
        totalPrice: Number(menuRef.price.toFixed(2)),
        isSoda: menuRef.category === 'bebidas' || menuRef.isSoda,
        removedIngredients: [],
        addedExtras: [],
        recipeSnapshot: menuRef.recipe.map((r) => ({
          inventoryItemId: r.inventoryItemId,
          name: r.inventoryItemName,
          unit: r.unit,
          amount: r.amount,
        })),
        notes: '',
      };
      return [...prev, newSnapshot];
    });
  };

  const editSubtotal = useMemo(
    () => editItems.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0),
    [editItems]
  );

  const handleSaveEditedOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder || savingOrderEdit) return;
    const cleanTable = editTableNumber.trim();
    if (!cleanTable) {
      onNotifyToast('Mesa obrigatória', 'Informe o número da mesa.');
      return;
    }
    if (editItems.length === 0) {
      onNotifyToast('Pedido vazio', 'Adicione pelo menos 1 item antes de salvar.');
      return;
    }

    setSavingOrderEdit(true);
    try {
      const estCost = editItems.reduce((sum, it) => {
        const menuRef = menuItems.find((m) => m.id === it.menuItemId);
        if (!menuRef) return sum;
        return (
          sum +
          calculateMenuItemCost(
            menuRef,
            inventoryMap,
            it.removedIngredients,
            it.addedExtras
          ) *
            it.quantity
        );
      }, 0);

      await updateBalcaoOrderItems({
        order: editingOrder,
        tableNumber: cleanTable,
        customerLabel: editCustomerLabel.trim() || `Mesa ${cleanTable}`,
        items: editItems,
        subtotal: editSubtotal,
        estimatedProductionCost: estCost,
        attendantId: account.uid,
        attendantName: account.privateInfo?.fullName || account.displayName,
        attendantRole: account.role,
        notes: editOrderNotes.trim().slice(0, BLUEPRINT_LIMITS.orderNotesMax),
      });

      onNotifyToast(
        `Pedido #${editingOrder.orderNumber} atualizado`,
        `Mesa ${cleanTable} · Novo total ${formatCurrency(editSubtotal)}.`
      );
      setEditingOrder(null);
    } finally {
      setSavingOrderEdit(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2.5">
            <Store className="w-6 h-6 text-[#23388F]" />
            Atendimento no Balcão & Mesas
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Pedidos do balcão entram direto para Na Chapa com número da mesa e pagamento recebido somente no final.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setPrinterSettingsOpen(true)}
            className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            title={`Impressora padrão: ${printerConfig.printerName}`}
          >
            <Settings2 className="w-4 h-4 text-[#23388F]" />
            <span>Impressora ({getPaperSizeLabel(printerConfig.paperSize)})</span>
          </button>
          <button
            type="button"
            onClick={handleToggleAutoPrint}
            className={`px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              autoPrintEnabled
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
            title="Ativar ou desativar a abertura automática do cupom ao confirmar mesa ou pagamento"
          >
            <Printer className="w-4 h-4" />
            <span>Impressão Automática: {autoPrintEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      {/* TAB 0: PEDIDOS GERAIS (DELIVERY, RETIRADA & MESA) */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-xl self-start">
              {[
                {
                  id: 'active' as const,
                  label: `Em Andamento (${orders.filter((o) => o.status !== 'entregue' && o.status !== 'cancelado').length})`,
                },
                {
                  id: 'pending' as const,
                  label: `Pendentes (${orders.filter((o) => o.status === 'pendente').length})`,
                },
                { id: 'finished_today' as const, label: 'Finalizados Hoje' },
                { id: 'all' as const, label: `Todos (${orders.length})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOrderFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    orderFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Buscar por #pedido, cliente ou mesa..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm"
              />
            </div>
          </div>

          {filteredBalcaoAllOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-2">
              <ClipboardList className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-500">
                Nenhum pedido encontrado nesta aba.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredBalcaoAllOrders.map((order) => {
                const isBalcao = order.fulfillmentType === 'balcao';
                const isTable = isBalcao && Boolean(order.tableNumber);
                const isPickup = isBalcao && !order.tableNumber;
                const statusBadge =
                  order.status === 'pendente'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : order.status === 'confirmado'
                    ? 'bg-blue-50 text-[#23388F] border-blue-200'
                    : order.status === 'preparo'
                    ? 'bg-orange-50 text-orange-800 border-orange-200'
                    : order.status === 'pronto'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : order.status === 'saiu_para_entrega'
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : order.status === 'entregue'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-red-50 text-[#E11D23] border-red-200';
                const statusLabel =
                  order.status === 'pendente'
                    ? 'Aguardando Confirmação'
                    : order.status === 'confirmado'
                    ? 'Confirmado'
                    : order.status === 'preparo'
                    ? 'Na Chapa / Preparo'
                    : order.status === 'pronto'
                    ? isPickup || isTable
                      ? 'Pronto p/ Retirada'
                      : 'Pronto p/ Motoboy'
                    : order.status === 'saiu_para_entrega'
                    ? 'Saiu p/ Entrega'
                    : order.status === 'entregue'
                    ? 'Finalizado'
                    : 'Cancelado';

                return (
                  <article
                    key={order.id}
                    className={`bg-white border rounded-2xl p-5 space-y-4 flex flex-col justify-between ${
                      order.status === 'pendente'
                        ? 'border-amber-300 shadow-sm'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-mono-num font-extrabold text-slate-900">
                              #{order.orderNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold inline-flex items-center gap-1 ${
                                isTable
                                  ? 'bg-[#23388F] text-white'
                                  : isPickup
                                  ? 'bg-slate-800 text-white'
                                  : 'bg-red-50 text-[#E11D23]'
                              }`}
                            >
                              {isTable ? (
                                <>
                                  <Store className="w-3 h-3" />
                                  Mesa {order.tableNumber}
                                </>
                              ) : isPickup ? (
                                <>
                                  <Store className="w-3 h-3" />
                                  Retirar no Balcão
                                </>
                              ) : (
                                <>
                                  <Truck className="w-3 h-3" />
                                  Entrega
                                </>
                              )}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border font-bold ${statusBadge}`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {order.customerName}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                            {order.customerPhone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="w-3 h-3" />
                                {order.customerPhone}
                              </span>
                            )}
                            {order.deliveryAddress && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="line-clamp-1">{order.deliveryAddress}</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="text-lg font-extrabold text-slate-900 font-mono-num">
                            {formatCurrency(order.total)}
                          </p>
                          <p className="text-[11px] font-bold uppercase text-slate-500">
                            {order.paymentPending
                              ? 'Pgto no Final'
                              : `${order.paymentMethod}${order.pixPaid ? ' · Pago' : ''}`}
                          </p>
                        </div>
                      </div>

                      <div className="text-xs text-slate-700 space-y-1">
                        {order.items.map((it, idx) => (
                          <div key={idx} className="flex justify-between gap-2">
                            <span>
                              <strong className="text-slate-900">
                                {it.quantity}x {it.name}
                              </strong>
                              {it.removedIngredients.length > 0 && (
                                <span className="text-red-600 ml-1">
                                  (Sem {it.removedIngredients.join(', ')})
                                </span>
                              )}
                              {it.addedExtras.length > 0 && (
                                <span className="text-emerald-700 ml-1">
                                  (+ {it.addedExtras.map((e) => e.name).join(', ')})
                                </span>
                              )}
                              {it.notes && (
                                <span className="text-slate-500 ml-1">· Obs: "{it.notes}"</span>
                              )}
                            </span>
                            <span className="font-mono-num font-semibold text-slate-600 shrink-0">
                              {formatCurrency(it.totalPrice)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {order.notes && order.notes.trim() && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                          <strong>Obs. do pedido:</strong> {order.notes}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setPrintPayload({ type: 'order', order })}
                        className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Cupom 80mm
                      </button>

                      {order.fulfillmentType === 'balcao' &&
                        order.status !== 'entregue' &&
                        order.status !== 'cancelado' && (
                          <button
                            type="button"
                            onClick={() => openEditOrderModal(order)}
                            className="px-3 py-2 rounded-xl border border-[#23388F] bg-blue-50/70 hover:bg-blue-100 text-[#23388F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar
                          </button>
                        )}

                      {order.status === 'pendente' && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() => void handleConfirmPendingOrder(order)}
                          className="flex-1 py-2 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {order.paymentMethod === 'pix'
                            ? 'Confirmar Pix → Na Chapa'
                            : 'Confirmar → Na Chapa'}
                        </button>
                      )}

                      {order.status === 'confirmado' && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() =>
                            void handleAdvanceGeneralOrderStatus(order, 'preparo')
                          }
                          className="flex-1 py-2 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Flame className="w-4 h-4" />
                          Iniciar Preparo
                        </button>
                      )}

                      {order.status === 'preparo' && isBalcao && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() =>
                            void handleAdvanceGeneralOrderStatus(order, 'pronto')
                          }
                          className="flex-1 py-2 px-3.5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Clock className="w-4 h-4" />
                          Marcar Pronto
                        </button>
                      )}
                      {order.status === 'preparo' && !isBalcao && (
                        <span className="px-3 py-1.5 rounded-xl bg-blue-50 text-[#23388F] text-xs font-semibold">
                          Aguardando coleta do motoboy
                        </span>
                      )}

                      {order.fulfillmentType === 'balcao' &&
                        order.paymentPending &&
                        order.status !== 'cancelado' && (
                          <button
                            type="button"
                            onClick={() => void openPaymentModal(order)}
                            className="flex-1 py-2 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CreditCard className="w-4 h-4" />
                            Receber ({formatCurrency(order.total)})
                          </button>
                        )}

                      {order.status === 'pronto' && !order.paymentPending && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() =>
                            void handleAdvanceGeneralOrderStatus(
                              order,
                              !isBalcao ? 'saiu_para_entrega' : 'entregue'
                            )
                          }
                          className="flex-1 py-2 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {!isBalcao ? (
                            <>
                              <Truck className="w-4 h-4" />
                              Saiu p/ Entrega
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-4 h-4" />
                              Entregue / Retirado
                            </>
                          )}
                        </button>
                      )}

                      {order.status === 'saiu_para_entrega' && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() =>
                            void handleAdvanceGeneralOrderStatus(order, 'entregue')
                          }
                          className="flex-1 py-2 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Confirmar Entrega
                        </button>
                      )}

                      {order.status !== 'entregue' && order.status !== 'cancelado' && (
                        <button
                          type="button"
                          disabled={processingId === order.id}
                          onClick={() =>
                            void handleAdvanceGeneralOrderStatus(order, 'cancelado')
                          }
                          className="px-3 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#E11D23] text-xs font-bold cursor-pointer"
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 1: LANÇAR PEDIDO DE MESA / BALCÃO */}
      {activeTab === 'new_order' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Cardápio */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sticky top-[108px] z-20 bg-slate-50/95 backdrop-blur-xs py-2.5 -mx-2 px-2 border-b border-slate-200/80">
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-xl self-start sm:self-auto max-w-full overflow-x-auto">
                {MENU_CATEGORY_OPTIONS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id as 'all' | MenuCategory)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === cat.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar item..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {filteredMenu.map((item) => {
                const imgBroken = failedImages[item.id] || !item.imageUrl;
                const missingIngredients = getMenuItemMissingIngredients(item, inventoryMap);
                const isOutOfStock = missingIngredients.length > 0;
                return (
                  <article
                    key={item.id}
                    className={`bg-white border rounded-2xl overflow-hidden flex flex-col justify-between transition-shadow ${
                      isOutOfStock ? 'border-red-200 opacity-85' : 'border-slate-200 hover:shadow-sm'
                    }`}
                  >
                    <div className="flex items-stretch gap-3 p-3.5">
                      <div className="w-20 h-20 rounded-xl overflow-hidden bg-slate-100 shrink-0">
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
                          <div
                            className={`w-full h-full flex items-center justify-center text-white ${
                              item.category === 'bebidas'
                                ? 'bg-sky-700'
                                : item.category === 'sobremesas' || item.category === 'kids'
                                ? 'bg-rose-600'
                                : item.category === 'porcoes' || item.category === 'tabuas'
                                ? 'bg-amber-600'
                                : 'bg-[#23388F]'
                            }`}
                          >
                            {item.category === 'bebidas' ? (
                              <Beer className="w-5 h-5" />
                            ) : item.category === 'sobremesas' || item.category === 'kids' ? (
                              <Snowflake className="w-5 h-5" />
                            ) : item.category === 'porcoes' || item.category === 'tabuas' ? (
                              <Flame className="w-5 h-5" />
                            ) : (
                              <UtensilsCrossed className="w-5 h-5" />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-bold text-slate-900 truncate">
                            {item.name}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 line-clamp-2 mt-0.5">
                          {item.description}
                        </p>
                        {isOutOfStock ? (
                          <p className="text-[11px] font-bold text-[#E11D23] mt-1 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            Esgotado: {missingIngredients.map((m) => m.name).join(', ')}
                          </p>
                        ) : (
                          <p className="text-sm font-extrabold text-slate-900 font-mono-num mt-1.5">
                            {formatCurrency(item.price)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="px-3.5 pb-3.5">
                      <button
                        type="button"
                        disabled={isOutOfStock}
                        onClick={() => openDetailModal(item)}
                        className={`w-full py-2 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                          isOutOfStock
                            ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                            : 'bg-[#23388F] hover:bg-[#1a2c73] text-white cursor-pointer'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {isOutOfStock ? 'Esgotado (Falta Insumo)' : 'Adicionar à Mesa'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          {/* Right: Comanda da Mesa */}
          <form
            onSubmit={handleLaunchBalcaoOrder}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 lg:sticky lg:top-[120px]"
          >
            <div className="pb-3 border-b border-slate-100">
              <h3 className="text-base font-extrabold text-slate-900">
                Comanda do Balcão
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Informe o número da mesa. Pagamento será feito ao final.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                Número da Mesa *
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_TABLES.map((tb) => {
                  const tbKey = normalizeTableKey(tb);
                  const isSelected = currentTableKey === tbKey;
                  const draftCount = (tableDrafts[tbKey]?.items || []).reduce(
                    (acc, item) => acc + item.quantity,
                    0
                  );
                  return (
                    <button
                      key={tb}
                      type="button"
                      onClick={() => setTableNumber(tb)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        isSelected
                          ? 'bg-[#23388F] text-white'
                          : draftCount > 0
                          ? 'bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <span>{tb === 'Balcão' ? 'Balcão' : `M${tb}`}</span>
                      {draftCount > 0 && (
                        <span
                          className={`px-1 py-0.2 rounded text-[10px] font-mono-num font-extrabold ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-200 text-amber-950'
                          }`}
                        >
                          {draftCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                required
                maxLength={20}
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                placeholder="Ex: 01, 12 ou Balcão"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-bold"
              />
            </div>

            {savedDraftEntries.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1.5">
                <p className="text-[11px] font-bold text-amber-900">
                  Mesas com comanda salva (não confirmada):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {savedDraftEntries.map(([key, draft]) => {
                    const draftQty = draft.items.reduce((s, c) => s + c.quantity, 0);
                    const draftTotal = draft.items.reduce(
                      (s, c) =>
                        s +
                        (c.menuItem.price +
                          c.addedExtras.reduce((ex, e) => ex + e.price, 0)) *
                          c.quantity,
                      0
                    );
                    const active = key === currentTableKey;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTableNumber(draft.tableLabel)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold font-mono-num transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#23388F] text-white'
                            : 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        {draft.tableLabel === 'Balcão' ? 'Balcão' : `Mesa ${draft.tableLabel}`}: {draftQty}x ({formatCurrency(draftTotal)})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nome do Cliente na Mesa (opcional)
              </label>
              <input
                type="text"
                value={customerLabel}
                onChange={(e) => setCustomerLabelForTable(e.target.value)}
                placeholder={`Ex: Carlos (padrão: Mesa ${tableNumber || '01'})`}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
              />
            </div>

            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                Nenhum item adicionado à {tableNumber.trim() === 'Balcão' ? 'comanda do Balcão' : `Mesa ${tableNumber.trim() || '01'}`} ainda.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {cart.map((c) => {
                  const unit =
                    c.menuItem.price +
                    c.addedExtras.reduce((s, e) => s + e.price, 0);
                  return (
                    <div
                      key={c.cartItemId}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs">
                          <p className="font-bold text-slate-900">{c.menuItem.name}</p>
                          {c.removedIngredients.length > 0 && (
                            <p className="text-red-600">
                              Sem: {c.removedIngredients.join(', ')}
                            </p>
                          )}
                          {c.addedExtras.length > 0 && (
                            <p className="text-emerald-700">
                              + {c.addedExtras.map((e) => e.name).join(', ')}
                            </p>
                          )}
                          {c.notes && (
                            <p className="text-slate-600 italic">Obs: {c.notes}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => updateCartQty(c.cartItemId, -c.quantity)}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-1">
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.cartItemId, -1)}
                            className="p-1 text-slate-600 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-bold font-mono-num w-4 text-center">
                            {c.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.cartItemId, 1)}
                            className="p-1 text-slate-600 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <span className="text-xs font-extrabold font-mono-num text-slate-900">
                          {formatCurrency(unit * c.quantity)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Observações do Pedido / Mesa (opcional)
              </label>
              <textarea
                rows={2}
                maxLength={BLUEPRINT_LIMITS.orderNotesMax}
                value={orderNotes}
                onChange={(e) => setOrderNotesForTable(e.target.value)}
                placeholder="Ex: Enviar tudo junto, dividir conta em 2, maionese à parte..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#23388F]"
              />
            </div>

            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-[#23388F] font-semibold">
              Vai direto para <strong>Na Chapa</strong> (baixa de insumos automática). Pagamento fica em aberto para o final!
            </div>

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-base font-extrabold text-slate-900">
              <span>Total da Mesa</span>
              <span className="font-mono-num">{formatCurrency(cartSubtotal)}</span>
            </div>

            <button
              type="submit"
              disabled={cart.length === 0 || submitting}
              className="w-full py-3.5 px-4 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Enviando para Na Chapa...'
                : 'Enviar para Na Chapa'}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: MESAS ABERTAS / RECEBER PAGAMENTO NO FINAL */}
      {activeTab === 'open_tables' && (
        <div className="space-y-4">
          {openBalcaoOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
              <Store className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-slate-600 font-medium">
                Nenhuma mesa ou pedido de balcão em aberto no momento.
              </p>
              <button
                type="button"
                onClick={() => onTabChange('new_order')}
                className="px-4 py-2 rounded-xl bg-[#23388F] text-white text-xs font-bold cursor-pointer"
              >
                Lançar Novo Pedido de Mesa
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {openBalcaoOrders.map((order) => (
                <article
                  key={order.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2.5 py-1 rounded-lg bg-[#23388F] text-white font-extrabold">
                            {order.tableNumber
                              ? `Mesa ${order.tableNumber}`
                              : 'Retirar no Balcão'}
                          </span>
                          <span className="font-mono-num font-bold text-slate-900">
                            Pedido #{order.orderNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-bold ${
                              order.status === 'pronto'
                                ? 'bg-emerald-50 text-emerald-700'
                                : order.status === 'preparo'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-blue-50 text-[#23388F]'
                            }`}
                          >
                            {order.status === 'confirmado'
                              ? 'Pedido Confirmado'
                              : order.status === 'preparo'
                              ? 'Na Chapa'
                              : order.status === 'pronto'
                              ? 'Pronto / Servido'
                              : order.status}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                          {order.customerName}
                        </h3>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-lg font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(order.total)}
                        </p>
                        <p
                          className={`text-[11px] font-bold ${
                            order.paymentPending
                              ? 'text-[#E11D23]'
                              : 'text-emerald-700'
                          }`}
                        >
                          {order.paymentPending
                            ? 'Pagamento no Final'
                            : `Pago (${order.paymentMethod.toUpperCase()})`}
                        </p>
                      </div>
                    </div>

                    <div className="text-xs sm:text-sm text-slate-700 space-y-1">
                      {order.items.map((it, idx) => (
                        <div key={idx} className="flex justify-between gap-2">
                          <span>
                            <strong className="text-slate-900">
                              {it.quantity}x {it.name}
                            </strong>
                            {it.removedIngredients.length > 0 && (
                              <span className="text-red-600 text-xs ml-1">
                                (Sem {it.removedIngredients.join(', ')})
                              </span>
                            )}
                            {it.addedExtras.length > 0 && (
                              <span className="text-emerald-700 text-xs ml-1">
                                (+ {it.addedExtras.map((e) => e.name).join(', ')})
                              </span>
                            )}
                            {it.notes && (
                              <span className="text-slate-500 text-xs ml-1">
                                · Obs: "{it.notes}"
                              </span>
                            )}
                          </span>
                          <span className="font-mono-num text-xs font-semibold text-slate-600">
                            {formatCurrency(it.totalPrice)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {order.notes && order.notes.trim() && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                        <strong>Obs. do pedido:</strong> {order.notes}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setPrintPayload({ type: 'order', order })}
                      className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Cupom 80mm
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditOrderModal(order)}
                      className="px-3.5 py-2.5 rounded-xl border border-[#23388F] bg-blue-50/70 hover:bg-blue-100 text-[#23388F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar Pedido
                    </button>

                    {order.paymentPending ? (
                      <button
                        type="button"
                        onClick={() => openPaymentModal(order)}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <CreditCard className="w-4 h-4" />
                        Receber Pagamento no Final ({formatCurrency(order.total)})
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={processingId === order.id}
                        onClick={async () => {
                          setProcessingId(order.id);
                          try {
                            await finalizeBalcaoOrderPayment({
                              order,
                              paymentMethod:
                                order.paymentMethod === 'a_combinar'
                                  ? 'dinheiro'
                                  : order.paymentMethod,
                              attendantId: account.uid,
                              attendantName:
                                account.privateInfo?.fullName || account.displayName,
                            });
                            if (autoPrintEnabled) {
                              setPrintPayload({
                                type: 'order',
                                order: {
                                  ...order,
                                  status: 'entregue',
                                  paymentPending: false,
                                },
                                autoPrint: true,
                              });
                            }
                          } finally {
                            setProcessingId(null);
                          }
                        }}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Confirmar Retirada no Balcão
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: FINALIZADOS NO BALCÃO */}
      {activeTab === 'finished' && (
        <div className="space-y-4">
          {finishedBalcaoOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-500 text-sm">
              Nenhum pedido de balcão finalizado ainda.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {finishedBalcaoOrders.map((o) => (
                <div
                  key={o.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold">
                        {o.tableNumber ? `Mesa ${o.tableNumber}` : 'Retirada Balcão'}
                      </span>
                      <span className="font-mono-num font-extrabold text-slate-900">
                        #{o.orderNumber}
                      </span>
                      <span className="uppercase text-slate-500 font-semibold">
                        · {o.paymentMethod}
                      </span>
                    </div>
                    <span className="font-mono-num font-extrabold text-emerald-700">
                      {formatCurrency(o.total)}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-800">{o.customerName}</p>
                  <p className="text-xs text-slate-500">
                    {o.items.map((it) => `${it.quantity}x ${it.name}`).join(', ')}
                  </p>
                  {o.notes && o.notes.trim() && (
                    <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      <strong>Obs:</strong> {o.notes}
                    </p>
                  )}
                  <div className="pt-2 border-t border-slate-100 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setPrintPayload({ type: 'order', order: o })}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Cupom 80mm
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL PERSONALIZAR ITEM PARA MESA */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-base font-extrabold text-slate-900">
                {selectedItem.name}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {selectedItem.recipe.some((r) => r.removable) && (
                <div>
                  <p className="text-xs font-bold text-slate-700 mb-2">
                    Remover ingredientes (opcional)
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {selectedItem.recipe
                      .filter((r) => r.removable)
                      .map((ing) => {
                        const isRem = removedIngredients.includes(ing.inventoryItemName);
                        return (
                          <button
                            key={ing.inventoryItemId}
                            type="button"
                            onClick={() => toggleRemoveIngredient(ing.inventoryItemName)}
                            className={`px-3 py-2 rounded-xl border text-xs font-semibold flex justify-between cursor-pointer ${
                              isRem
                                ? 'bg-red-50 border-red-300 text-red-700 line-through'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <span>{ing.inventoryItemName}</span>
                            <span>{isRem ? 'Sem' : 'Ok'}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {selectedItem.extras.length > 0 && (
                <div>
                  <p className="text-xs font-bold text-slate-700 mb-2">Adicionais</p>
                  <div className="space-y-1.5">
                    {selectedItem.extras.map((ext) => {
                      const active = selectedExtras.some((e) => e.id === ext.id);
                      return (
                        <button
                          key={ext.id}
                          type="button"
                          onClick={() => toggleExtra(ext)}
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs flex justify-between cursor-pointer ${
                            active
                              ? 'bg-blue-50 border-[#23388F] text-[#23388F] font-bold'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <span>{ext.name}</span>
                          <span className="font-mono-num">+ {formatCurrency(ext.price)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Observação
                </label>
                <input
                  type="text"
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  placeholder="Ex: Sem cebola, cortar ao meio..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setItemQuantity((q) => Math.max(1, q - 1))}
                  className="p-1.5 cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-6 text-center text-sm font-bold font-mono-num">
                  {itemQuantity}
                </span>
                <button
                  type="button"
                  onClick={() => setItemQuantity((q) => q + 1)}
                  className="p-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={handleAddToComanda}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold flex items-center justify-between cursor-pointer"
              >
                <span>Adicionar</span>
                <span className="font-mono-num">
                  {formatCurrency(modalUnitPrice * itemQuantity)}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL RECEBER PAGAMENTO NO FINAL (MESA / BALCÃO) */}
      {payingOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleFinalizePayment}
            className="bg-white w-full max-w-md rounded-3xl overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 bg-emerald-700 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold">
                  Receber Pagamento · {payingOrder.tableNumber ? `Mesa ${payingOrder.tableNumber}` : 'Balcão'}
                </h3>
                <p className="text-xs text-emerald-100">
                  Pedido #{payingOrder.orderNumber} · {payingOrder.customerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingOrder(null)}
                className="p-1 text-emerald-100 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="text-center">
                <span className="text-xs font-semibold text-slate-500 uppercase">
                  Total a Receber
                </span>
                <p className="text-3xl font-extrabold text-slate-900 font-mono-num mt-0.5">
                  {formatCurrency(payingOrder.total)}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'pix', label: 'Pix', icon: <QrCode className="w-4 h-4" /> },
                  { id: 'cartao', label: 'Cartão', icon: <CreditCard className="w-4 h-4" /> },
                  { id: 'dinheiro', label: 'Dinheiro', icon: <Banknote className="w-4 h-4" /> },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setPayMethod(opt.id as Exclude<PaymentMethod, 'a_combinar'>)
                    }
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      payMethod === opt.id
                        ? 'bg-[#23388F] border-[#23388F] text-white'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    {opt.icon}
                    {opt.label}
                  </button>
                ))}
              </div>

              {payMethod === 'pix' && (
                <div className="space-y-3 text-center">
                  {payPixQrUrl && (
                    <div className="inline-flex p-2.5 rounded-2xl border border-slate-200 bg-white">
                      <img
                        src={payPixQrUrl}
                        alt="QR Code Pix Balcão"
                        className="w-40 h-40 object-contain"
                      />
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={payPixCode}
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-mono-num"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(payPixCode);
                        } catch {
                          // Ignore clipboard errors
                        }
                        setPixCopied(true);
                      }}
                      className="px-3 py-2 rounded-xl bg-[#23388F] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {pixCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {pixCopied ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                </div>
              )}

              {payMethod === 'dinheiro' && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payNeedsChange}
                      onChange={(e) => setPayNeedsChange(e.target.checked)}
                    />
                    Cliente precisa de troco
                  </label>
                  {payNeedsChange && (
                    <div>
                      <input
                        type="number"
                        step="0.01"
                        min={payingOrder.total}
                        required
                        value={payChangeFor}
                        onChange={(e) => setPayChangeFor(e.target.value)}
                        placeholder="Valor pago em dinheiro (R$)"
                        className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-sm font-mono-num"
                      />
                      {computedPayChange > 0 && (
                        <p className="text-xs font-bold text-amber-900 mt-1">
                          Troco a devolver: {formatCurrency(computedPayChange)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setPayingOrder(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={finalizingPay}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {finalizingPay ? 'Finalizando...' : 'Confirmar Pagamento e Fechar Mesa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL EDITAR PEDIDO DE MESA / BALCÃO */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveEditedOrder}
            className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 bg-[#23388F] text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold">
                  Editar Pedido #{editingOrder.orderNumber}
                </h3>
                <p className="text-xs text-blue-100">
                  Altere a mesa, nome ou ajuste os itens do pedido em aberto.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="p-1 text-blue-100 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Número da Mesa *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={editTableNumber}
                    onChange={(e) => setEditTableNumber(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Cliente / Mesa
                  </label>
                  <input
                    type="text"
                    value={editCustomerLabel}
                    onChange={(e) => setEditCustomerLabel(e.target.value)}
                    placeholder={`Mesa ${editTableNumber || '01'}`}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Observações gerais do pedido (opcional)
                </label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.orderNotesMax}
                  value={editOrderNotes}
                  onChange={(e) => setEditOrderNotes(e.target.value)}
                  placeholder="Ex: Cortar lanches ao meio, mandar catchup e maionese..."
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
                />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">
                  Itens do Pedido ({editItems.length})
                </p>
                {editItems.length === 0 ? (
                  <p className="text-xs text-red-600 p-3 rounded-xl bg-red-50 border border-red-200">
                    Nenhum item no pedido. Adicione pelo menos um item abaixo.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {editItems.map((it, idx) => (
                      <div
                        key={`${it.menuItemId}_${idx}`}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {it.name}
                          </p>
                          {it.removedIngredients.length > 0 && (
                            <p className="text-[11px] text-red-600">
                              Sem: {it.removedIngredients.join(', ')}
                            </p>
                          )}
                          {it.addedExtras.length > 0 && (
                            <p className="text-[11px] text-emerald-700">
                              + {it.addedExtras.map((ex) => ex.name).join(', ')}
                            </p>
                          )}
                          {it.notes && (
                            <p className="text-[11px] text-slate-600 italic">
                              Obs: {it.notes}
                            </p>
                          )}
                          <p className="text-xs font-mono-num font-bold text-slate-700 mt-0.5">
                            {formatCurrency(it.unitPrice)} / un · Sub:{' '}
                            {formatCurrency(it.unitPrice * it.quantity)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-1">
                            <button
                              type="button"
                              onClick={() => updateEditItemQty(idx, -1)}
                              className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-xs font-bold font-mono-num w-5 text-center">
                              {it.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateEditItemQty(idx, 1)}
                              className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => updateEditItemQty(idx, -it.quantity)}
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Remover item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Adicionar Item do Cardápio ao Pedido
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={editAddMenuId}
                    onChange={(e) => setEditAddMenuId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm"
                  >
                    {menuItems
                      .filter((m) => m.available)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} — {formatCurrency(m.price)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddItemToEditOrder}
                    className="px-3.5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar
                  </button>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 uppercase">
                  Novo Total
                </span>
                <p className="text-lg font-extrabold font-mono-num text-slate-900">
                  {formatCurrency(editSubtotal)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingOrderEdit || editItems.length === 0}
                  className="px-5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {savingOrderEdit ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              </div>
            </div>
          </form>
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
    </div>
  );
};
