import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  ExternalLink,
  Fuel,
  Hand,
  ImagePlus,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  Plus,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import {
  ChatChannel,
  ChatMessage,
  FinanceSettings,
  FullUserAccount,
  MotoboyExpense,
  MotoboyExpenseCategory,
  MotoboyExpenseSource,
  MotoboyTab,
  Order,
} from '../types';
import { formatCurrency } from '../data/seedData';
import {
  claimOrderForMotoboy,
  createMotoboyExpense,
  motoboyConfirmPickupAndSend,
  motoboyMarkDelivered,
} from '../services/firestoreService';
import { ChatPanel } from './ChatPanel';
import { NearbyRoutesPanel } from './NearbyRoutesPanel';
import { buildMapsDestinationFromAddress } from './ReceiptPrintModal';

interface MotoboyViewProps {
  account: FullUserAccount;
  orders: Order[];
  messages: ChatMessage[];
  motoboyExpenses: MotoboyExpense[];
  financeSettings: FinanceSettings;
  activeTab: MotoboyTab;
  onTabChange: (tab: MotoboyTab) => void;
  onNotifyToast: (title: string, body: string) => void;
  onMarkChatThreadRead?: (
    channel: ChatChannel,
    threadUserId: string,
    upToMs: number
  ) => void;
}

const CATEGORY_LABELS: Record<MotoboyExpenseCategory, string> = {
  gasolina: 'Gasolina / Combustível',
  compra_loja: 'Compra fora para a loja',
  manutencao: 'Manutenção / Moto',
  outro: 'Outro gasto',
};

async function compressImageSourceToDataUrl(
  source: HTMLVideoElement | File
): Promise<string> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Navegador sem suporte a processamento de imagem.');

  let srcWidth = 0;
  let srcHeight = 0;

  if (source instanceof HTMLVideoElement) {
    srcWidth = source.videoWidth || 640;
    srcHeight = source.videoHeight || 480;
    const maxW = 720;
    const scale = srcWidth > maxW ? maxW / srcWidth : 1;
    canvas.width = Math.round(srcWidth * scale);
    canvas.height = Math.round(srcHeight * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  } else {
    const imgUrl = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
        el.src = imgUrl;
      });
      srcWidth = img.width;
      srcHeight = img.height;
      const maxW = 720;
      const scale = srcWidth > maxW ? maxW / srcWidth : 1;
      canvas.width = Math.round(srcWidth * scale);
      canvas.height = Math.round(srcHeight * scale);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  let quality = 0.65;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 320000 && quality > 0.2) {
    quality -= 0.15;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

export const MotoboyView: React.FC<MotoboyViewProps> = ({
  account,
  orders,
  messages,
  motoboyExpenses,
  financeSettings,
  activeTab,
  onTabChange,
  onNotifyToast,
  onMarkChatThreadRead,
}) => {
  const [sodaChecks, setSodaChecks] = useState<Record<string, boolean>>({});
  const [generalSodaChecks, setGeneralSodaChecks] = useState<Record<string, boolean>>({});
  const [changeChecks, setChangeChecks] = useState<Record<string, boolean>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [pendingSodaConfirmOrder, setPendingSodaConfirmOrder] = useState<Order | null>(
    null
  );

  // Expense Note Modal / Form + Camera Receipt Photo
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState<MotoboyExpenseCategory>('gasolina');
  const [expDescription, setExpDescription] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expSource, setExpSource] = useState<MotoboyExpenseSource>('proprio_bolso');
  const [expNotes, setExpNotes] = useState('');
  const [expPhotoUrl, setExpPhotoUrl] = useState<string>('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);

  // Live Camera Refs & State
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (!expenseModalOpen) {
      stopCameraStream();
      setCameraError(null);
    }
  }, [expenseModalOpen]);

  const handleOpenCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraFallbackInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setCameraError(
        'Não foi possível abrir a câmera ao vivo aqui. Abrindo seletor de foto do dispositivo...'
      );
      cameraFallbackInputRef.current?.click();
    }
  };

  const handleCaptureCameraPhoto = async () => {
    if (!videoRef.current) return;
    try {
      const dataUrl = await compressImageSourceToDataUrl(videoRef.current);
      setExpPhotoUrl(dataUrl);
      stopCameraStream();
      onNotifyToast('Foto capturada!', 'Comprovante anexado à nota de gasto.');
    } catch {
      setCameraError('Erro ao capturar foto da câmera.');
    }
  };

  const handleSelectImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageSourceToDataUrl(file);
      setExpPhotoUrl(dataUrl);
      setCameraError(null);
    } catch {
      setCameraError('Não foi possível processar a imagem selecionada.');
    }
  };

  // Pedidos Gerais disponíveis para qualquer motoboy puxar
  const generalAvailableOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.fulfillmentType !== 'balcao' &&
          !o.motoboyId &&
          ['confirmado', 'preparo', 'pronto'].includes(o.status)
      )
      .sort((a, b) => {
        const priority: Record<string, number> = {
          pronto: 0,
          preparo: 1,
          confirmado: 2,
        };
        return (priority[a.status] ?? 9) - (priority[b.status] ?? 9);
      });
  }, [orders]);

  // Minhas Entregas (pedidos puxados pelo motoboy logado)
  const myActiveDeliveries = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.fulfillmentType !== 'balcao' &&
          o.motoboyId === account.uid &&
          ['confirmado', 'preparo', 'pronto', 'saiu_para_entrega'].includes(o.status)
      )
      .sort((a, b) => {
        const priority: Record<string, number> = {
          pronto: 0,
          saiu_para_entrega: 1,
          preparo: 2,
          confirmado: 3,
        };
        return (priority[a.status] ?? 9) - (priority[b.status] ?? 9);
      });
  }, [orders, account.uid]);

  // Finished deliveries (entregue)
  const finishedOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.status === 'entregue' &&
          o.fulfillmentType !== 'balcao' &&
          (account.role === 'admin' || o.motoboyId === account.uid)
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
  }, [orders, account.role, account.uid]);

  const myExpenses = useMemo(() => {
    const list =
      account.role === 'admin'
        ? motoboyExpenses
        : motoboyExpenses.filter((e) => e.motoboyId === account.uid);
    return [...list].sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [motoboyExpenses, account.role, account.uid]);

  const openExpenses = useMemo(
    () => myExpenses.filter((e) => !e.cashClosingId),
    [myExpenses]
  );

  const openPocketTotal = useMemo(
    () =>
      openExpenses
        .filter((e) => e.paymentSource === 'proprio_bolso')
        .reduce((s, e) => s + e.amount, 0),
    [openExpenses]
  );

  const openCompanyTotal = useMemo(
    () =>
      openExpenses
        .filter((e) => e.paymentSource === 'caixa_empresa')
        .reduce((s, e) => s + e.amount, 0),
    [openExpenses]
  );

  const readyCount = myActiveDeliveries.filter((o) => o.status === 'pronto').length;
  const activeRouteCount = myActiveDeliveries.filter(
    (o) => o.status === 'saiu_para_entrega'
  ).length;

  const executeClaimOrder = async (order: Order) => {
    setProcessingId(order.id);
    try {
      const res = await claimOrderForMotoboy({
        order,
        motoboyUid: account.uid,
        motoboyName: account.privateInfo?.fullName || account.displayName,
        sodaConfirmed: true,
      });
      onNotifyToast(
        `Pedido #${order.orderNumber} Pronto e Em Rota!`,
        res.whatsappSent
          ? 'Status atualizado para saiu para entrega e mensagem enviada no WhatsApp do cliente!'
          : `Status atualizado e cliente avisado no chat do app.${res.whatsappReason ? ` WhatsApp: ${res.whatsappReason}` : ''}`
      );
      onTabChange('deliveries');
    } finally {
      setProcessingId(null);
    }
  };

  const handleClaimOrder = async (order: Order) => {
    if (order.hasSoda && !generalSodaChecks[order.id]) {
      setPendingSodaConfirmOrder(order);
      return;
    }

    await executeClaimOrder(order);
  };

  const handleConfirmPickup = async (order: Order) => {
    if (order.hasSoda && !sodaChecks[order.id]) {
      onNotifyToast(
        'Confirme a bebida do pedido',
        'Marque a confirmação de que você pegou a(s) bebida(s) / refrigerante(s) antes de sair!'
      );
      return;
    }
    if (order.paymentMethod === 'dinheiro' && order.needsChange && !changeChecks[order.id]) {
      onNotifyToast(
        'Verifique o troco',
        `Confirme que está levando ${formatCurrency(order.changeAmount)} de troco para o cliente.`
      );
      return;
    }

    setProcessingId(order.id);
    try {
      const res = await motoboyConfirmPickupAndSend({
        order,
        motoboyUid: account.uid,
        motoboyName: account.privateInfo?.fullName || account.displayName,
      });
      onNotifyToast(
        `Pedido #${order.orderNumber} em rota!`,
        res.whatsappSent
          ? 'Mensagem automática enviada no WhatsApp do cliente informando que saiu para entrega!'
          : `Cliente avisado no chat do app.${res.whatsappReason ? ` WhatsApp: ${res.whatsappReason}` : ''}`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleMarkDelivered = async (order: Order) => {
    setProcessingId(order.id);
    try {
      await motoboyMarkDelivered(order);
      onNotifyToast(
        `Pedido #${order.orderNumber} finalizado`,
        'Pedido movido para a aba Pedidos Finalizados.'
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleSaveExpenseNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericVal = parseFloat(expAmount.replace(',', '.'));
    if (!expDescription.trim() || isNaN(numericVal) || numericVal <= 0) {
      onNotifyToast(
        'Dados inválidos',
        'Informe a descrição e um valor maior que R$ 0,00.'
      );
      return;
    }
    setSavingExpense(true);
    try {
      await createMotoboyExpense({
        motoboyId: account.uid,
        motoboyName: account.privateInfo?.fullName || account.displayName,
        category: expCategory,
        description: expDescription.trim(),
        amount: numericVal,
        paymentSource: expSource,
        notes: expNotes.trim() || undefined,
        receiptPhotoUrl: expPhotoUrl || undefined,
      });
      onNotifyToast(
        'Nota registrada!',
        `${expDescription.trim()} (${formatCurrency(numericVal)}) enviada para o fechamento de caixa.`
      );
      setExpDescription('');
      setExpAmount('');
      setExpNotes('');
      setExpPhotoUrl('');
      stopCameraStream();
      setExpenseModalOpen(false);
      onTabChange('expenses');
    } finally {
      setSavingExpense(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            Central do Motoboy
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {generalAvailableOrders.length} em pedidos gerais · {readyCount} pronto(s) p/ você · {activeRouteCount} em rota · {finishedOrders.length} finalizado(s)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpenseModalOpen(true)}
          className="px-4 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Adicionar Nota / Gasto
        </button>
      </div>

      {/* TAB 0: PEDIDOS GERAIS (DISPONÍVEIS PARA O MOTOBOY PUXAR) */}
      {activeTab === 'general' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                Pedidos Gerais para Entrega
              </h3>
              <p className="text-xs text-slate-600">
                Clique em &quot;Coletar Pedido&quot; para assumir a entrega: o pedido já muda automaticamente para pronto e em rota.
              </p>
            </div>
            <span className="text-xs font-bold px-3 py-1 rounded-lg bg-blue-50 text-[#23388F] self-start sm:self-auto">
              {generalAvailableOrders.length} disponível(is)
            </span>
          </div>

          {generalAvailableOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
              <ClipboardList className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-600 font-medium">
                Nenhum pedido geral aguardando motoboy no momento.
              </p>
              {myActiveDeliveries.length > 0 && (
                <button
                  type="button"
                  onClick={() => onTabChange('deliveries')}
                  className="mt-3 text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                >
                  Ir para Minhas Entregas ({myActiveDeliveries.length})
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {generalAvailableOrders.map((order) => (
                <article
                  key={order.id}
                  className={`bg-white border rounded-2xl p-5 space-y-4 flex flex-col justify-between ${
                    order.status === 'pronto'
                      ? 'border-[#E11D23] shadow-sm'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <span className="font-mono-num text-base font-extrabold text-slate-900">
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
                            {order.status === 'pronto'
                              ? 'Pronto p/ Retirada'
                              : order.status === 'preparo'
                              ? 'Na Chapa'
                              : 'Confirmado'}
                          </span>
                        </div>
                        <h4 className="text-sm font-bold text-slate-900 mt-1">
                          {order.customerName}
                        </h4>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-base font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(order.total)}
                        </span>
                        <p className="text-[11px] text-slate-500 uppercase font-semibold">
                          {order.paymentMethod}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs text-slate-700">
                      <MapPin className="w-4 h-4 text-[#E11D23] shrink-0 mt-0.5" />
                      <span className="font-medium">{order.deliveryAddress}</span>
                    </div>

                    {order.customerPhone && (
                      <div className="flex items-center gap-2 text-xs text-slate-700 font-mono-num">
                        <Phone className="w-4 h-4 text-[#23388F] shrink-0" />
                        <span>{order.customerPhone}</span>
                      </div>
                    )}

                    {order.hasSoda && (
                      <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-800 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-[#E11D23] shrink-0" />
                        Contém Refrigerante! Lembrar de pegar na geladeira.
                      </div>
                    )}

                    {order.paymentMethod === 'dinheiro' && order.needsChange && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 flex items-center gap-2">
                        <Banknote className="w-4 h-4 text-amber-700 shrink-0" />
                        Troco necessário: {formatCurrency(order.changeAmount)} (p/ {formatCurrency(order.changeFor)})
                      </div>
                    )}

                    <div className="text-xs text-slate-600 space-y-0.5">
                      {order.items.map((it, idx) => (
                        <div key={idx}>
                          <span className="font-semibold text-slate-800">
                            {it.quantity}x {it.name}
                          </span>
                          {it.notes && (
                            <span className="text-slate-500 ml-1">· Obs: "{it.notes}"</span>
                          )}
                        </div>
                      ))}
                    </div>

                    {order.notes && order.notes.trim() && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                        <strong>Obs. do pedido:</strong> {order.notes}
                      </div>
                    )}
                  </div>

                  {order.hasSoda && (
                      <label className="flex items-center gap-2 text-xs font-bold text-red-900 bg-red-50/70 p-2.5 rounded-xl border border-red-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(generalSodaChecks[order.id])}
                          onChange={(e) =>
                            setGeneralSodaChecks((prev) => ({
                              ...prev,
                              [order.id]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#E11D23]"
                        />
                        Confirmo que peguei a(s) bebida(s) para coletar em rota
                      </label>
                    )}

                  <button
                    type="button"
                    disabled={processingId === order.id}
                    onClick={() => handleClaimOrder(order)}
                    className="w-full py-3 px-4 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    <Hand className="w-4 h-4" />
                    {processingId === order.id
                      ? 'Coletando e colocando em rota...'
                      : 'Coletar Pedido (Pronto e Em Rota)'}
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 0B: ROTAS PRÓXIMAS */}
      {activeTab === 'nearby_routes' && (
        <NearbyRoutesPanel
          mode="motoboy"
          account={account}
          orders={orders}
          financeSettings={financeSettings}
          onNotifyToast={onNotifyToast}
        />
      )}

      {/* TAB 1: MINHAS ENTREGAS ATIVAS */}
      {activeTab === 'deliveries' && (
        <div className="space-y-4">
          {myActiveDeliveries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
              <Truck className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-slate-600 font-medium">
                Você ainda não puxou nenhum pedido ativo para entrega.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {generalAvailableOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onTabChange('general')}
                    className="px-4 py-2 rounded-xl bg-[#23388F] text-white text-xs font-bold cursor-pointer"
                  >
                    Ver {generalAvailableOrders.length} pedido(s) em Pedidos Gerais
                  </button>
                )}
                {finishedOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onTabChange('finished')}
                    className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                  >
                    Ver {finishedOrders.length} pedido(s) finalizado(s)
                  </button>
                )}
              </div>
            </div>
          ) : (
            myActiveDeliveries.map((order) => {
              const sodaItems = order.items.filter((i) => i.isSoda);
              const isReady = order.status === 'pronto';
              const isInRoute = order.status === 'saiu_para_entrega';
              const isPreparing =
                order.status === 'preparo' || order.status === 'confirmado';

              return (
                <article
                  key={order.id}
                  className={`bg-white border rounded-2xl p-5 sm:p-6 space-y-4 ${
                    isReady ? 'border-[#23388F] shadow-sm' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                        <span className="font-mono-num text-base font-extrabold text-slate-900">
                          Pedido #{order.orderNumber}
                        </span>
                        <span>·</span>
                        <span
                          className={
                            isReady
                              ? 'text-[#E11D23] font-bold'
                              : isInRoute
                              ? 'text-[#23388F] font-bold'
                              : 'text-amber-700 font-bold'
                          }
                        >
                          {isReady
                            ? 'Pronto para Retirada'
                            : isInRoute
                            ? 'Pronto · Saiu para Entrega (Em Rota)'
                            : order.status === 'confirmado'
                            ? 'Confirmado (Aguardando Chapa)'
                            : 'Em Preparo na Chapa'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mt-1">
                        {order.customerName}
                      </h3>
                    </div>

                    <div className="text-left sm:text-right">
                      <span className="text-lg font-extrabold text-slate-900 font-mono-num">
                        {formatCurrency(order.total)}
                      </span>
                      <p className="text-xs text-slate-500 uppercase font-semibold">
                        Pagamento: {order.paymentMethod}
                      </p>
                    </div>
                  </div>

                  {/* Address & Phone + Google Maps & Waze Links */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div className="space-y-2">
                      <div className="flex items-start gap-2.5 text-slate-700">
                        <MapPin className="w-4 h-4 text-[#E11D23] shrink-0 mt-0.5" />
                        <span className="font-medium">{order.deliveryAddress}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pl-6">
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            buildMapsDestinationFromAddress(order.deliveryAddress)
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#23388F] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          Abrir no Google Maps
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={`https://waze.com/ul?q=${encodeURIComponent(
                            buildMapsDestinationFromAddress(order.deliveryAddress)
                          )}&navigate=yes`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-cyan-50 hover:bg-cyan-100 text-cyan-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          Abrir no Waze
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 text-slate-700 font-mono-num">
                      <div className="flex items-start gap-2.5">
                        <Phone className="w-4 h-4 text-[#23388F] shrink-0 mt-0.5" />
                        <span>{order.customerPhone}</span>
                      </div>
                    </div>
                  </div>

                  {/* Confirmação de Bebida / Refrigerante (apenas quando houver na solicitação do pedido) */}
                  {order.hasSoda && (
                    <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-2.5">
                      <div className="flex items-start gap-2.5 text-red-800">
                        <AlertTriangle className="w-5 h-5 text-[#E11D23] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-extrabold">
                            CONFERIR BEBIDA / REFRIGERANTE DO PEDIDO!
                          </p>
                          <p className="text-xs text-red-700 mt-0.5">
                            {sodaItems
                              .map((s) => `${s.quantity}x ${s.name}`)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>

                      {isReady && (
                        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-bold text-red-900 bg-white/80 p-2.5 rounded-lg border border-red-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(sodaChecks[order.id])}
                            onChange={(e) =>
                              setSodaChecks((prev) => ({
                                ...prev,
                                [order.id]: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-[#E11D23]"
                          />
                          Confirmo que peguei a(s) bebida(s) / refrigerante(s) deste pedido
                        </label>
                      )}
                    </div>
                  )}

                  {/* Verificação de Troco */}
                  <div
                    className={`p-4 rounded-xl border ${
                      order.paymentMethod === 'dinheiro' && order.needsChange
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Banknote
                        className={`w-5 h-5 shrink-0 ${
                          order.paymentMethod === 'dinheiro' && order.needsChange
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }`}
                      />
                      <div className="text-sm">
                        {order.paymentMethod === 'dinheiro' && order.needsChange ? (
                          <p className="font-bold text-amber-950">
                            TROCO NECESSÁRIO: Levar{' '}
                            <span className="font-mono-num">
                              {formatCurrency(order.changeAmount)}
                            </span>{' '}
                            (Cliente paga com {formatCurrency(order.changeFor)})
                          </p>
                        ) : order.paymentMethod === 'dinheiro' ? (
                          <p className="font-semibold text-slate-800">
                            Dinheiro exato — Não precisa levar troco.
                          </p>
                        ) : (
                          <p className="font-semibold text-slate-700">
                            Sem troco — Pagamento via {order.paymentMethod.toUpperCase()}.
                          </p>
                        )}
                      </div>
                    </div>

                    {isReady &&
                      order.paymentMethod === 'dinheiro' &&
                      order.needsChange && (
                        <label className="mt-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-bold text-amber-950 bg-white/80 p-2.5 rounded-lg border border-amber-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(changeChecks[order.id])}
                            onChange={(e) =>
                              setChangeChecks((prev) => ({
                                ...prev,
                                [order.id]: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-amber-600"
                          />
                          Confirmo que conferi o troco de{' '}
                          {formatCurrency(order.changeAmount)}
                        </label>
                      )}
                  </div>

                  {/* Items List */}
                  <div className="text-xs sm:text-sm text-slate-600 space-y-1">
                    {order.items.map((it, idx) => (
                      <div key={idx}>
                        <span className="font-semibold text-slate-800">
                          {it.quantity}x {it.name}
                        </span>
                        {it.removedIngredients.length > 0 && (
                          <span className="text-red-600">
                            {' '}
                            (Sem {it.removedIngredients.join(', ')})
                          </span>
                        )}
                        {it.addedExtras.length > 0 && (
                          <span className="text-emerald-700">
                            {' '}
                            (+ {it.addedExtras.map((e) => e.name).join(', ')})
                          </span>
                        )}
                        {it.notes && (
                          <span className="text-slate-500"> · Obs: "{it.notes}"</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {order.notes && order.notes.trim() && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                      <strong>Observação do pedido:</strong> {order.notes}
                    </div>
                  )}

                  {/* Action Buttons */}
                  {isReady && (
                    <button
                      type="button"
                      disabled={processingId === order.id}
                      onClick={() => handleConfirmPickup(order)}
                      className="w-full py-3.5 px-5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <PackageCheck className="w-5 h-5" />
                      {order.hasSoda
                        ? 'Confirmar Bebida e Sair para Entrega'
                        : 'Confirmar Retirada e Sair para Entrega'}
                    </button>
                  )}

                  {isInRoute && (
                    <button
                      type="button"
                      disabled={processingId === order.id}
                      onClick={() => handleMarkDelivered(order)}
                      className="w-full py-3.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <CheckCircle2 className="w-5 h-5" />
                      Marcar Pedido como Entregue
                    </button>
                  )}

                  {isPreparing && (
                    <p className="text-xs text-slate-500 font-medium">
                      Pedido já vinculado a você! Aguardando a cozinha finalizar o preparo para liberar a retirada.
                    </p>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: PEDIDOS FINALIZADOS */}
      {activeTab === 'finished' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                Pedidos Finalizados / Entregues
              </h3>
              <p className="text-xs text-slate-600">
                Pedidos concluídos pelo motoboy saem da fila de entregas e ficam registrados aqui para conferência.
              </p>
            </div>
            <div className="text-left sm:text-right">
              <span className="text-xs text-slate-500">Total Entregue</span>
              <p className="text-lg font-extrabold text-emerald-700 font-mono-num">
                {formatCurrency(finishedOrders.reduce((sum, o) => sum + o.total, 0))}
              </p>
            </div>
          </div>

          {finishedOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
              <ClipboardCheck className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-600 font-medium">
                Nenhum pedido entregue ainda.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {finishedOrders.map((order) => (
                <article
                  key={order.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono-num text-base font-extrabold text-slate-900">
                          Pedido #{order.orderNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold">
                          Entregue
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-semibold ${
                            order.cashClosingId
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-blue-50 text-[#23388F]'
                          }`}
                        >
                          {order.cashClosingId ? 'Caixa Fechado' : 'No Caixa Atual'}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 mt-1">
                        {order.customerName}
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {order.deliveryAddress}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-extrabold text-slate-900 font-mono-num">
                        {formatCurrency(order.total)}
                      </p>
                      <p className="text-[11px] text-slate-500 uppercase font-semibold">
                        {order.paymentMethod}
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1">
                    {order.items.map((it, idx) => (
                      <div key={idx}>
                        <span className="font-semibold text-slate-800">
                          {it.quantity}x {it.name}
                        </span>
                        {it.notes && (
                          <span className="text-slate-500 ml-1">· Obs: "{it.notes}"</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {order.notes && order.notes.trim() && (
                    <p className="text-xs text-amber-950 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                      <strong>Obs. do pedido:</strong> {order.notes}
                    </p>
                  )}

                  {order.motoboyName && (
                    <p className="text-[11px] text-slate-500 pt-1">
                      Entregue por: <strong className="text-slate-700">{order.motoboyName}</strong>
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: NOTAS / GASTOS DO DIA DO MOTOBOY */}
      {activeTab === 'expenses' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs font-semibold text-slate-500">
                Notas em Aberto no Dia
              </p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono-num mt-1">
                {openExpenses.length}
              </p>
            </div>
            <div className="bg-white border border-amber-200 rounded-2xl p-4">
              <p className="text-xs font-semibold text-amber-800">
                Saiu do Próprio Bolso (Reembolso)
              </p>
              <p className="text-2xl font-extrabold text-amber-700 font-mono-num mt-1">
                {formatCurrency(openPocketTotal)}
              </p>
            </div>
            <div className="bg-white border border-blue-200 rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#23388F]">
                Saiu do Caixa da Empresa
              </p>
              <p className="text-2xl font-extrabold text-[#23388F] font-mono-num mt-1">
                {formatCurrency(openCompanyTotal)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Registro de Gastos e Notas do Dia
                </h3>
                <p className="text-xs text-slate-600">
                  Anote gasolina, compras de emergência ou despesas feitas na rua, tire foto da nota e informe se saiu do seu bolso ou do caixa da empresa.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 self-start cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Nova Nota / Gasto
              </button>
            </div>

            {myExpenses.length === 0 ? (
              <div className="py-10 text-center text-slate-500 text-sm">
                Nenhuma nota de gasto registrada ainda hoje.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {myExpenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      {exp.receiptPhotoUrl && (
                        <button
                          type="button"
                          onClick={() => setZoomPhotoUrl(exp.receiptPhotoUrl || null)}
                          className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 shrink-0 cursor-pointer hover:opacity-90"
                          title="Ampliar foto da nota"
                        >
                          <img
                            src={exp.receiptPhotoUrl}
                            alt={`Foto da nota ${exp.description}`}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">
                            {exp.description}
                          </span>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                            {CATEGORY_LABELS[exp.category]}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                              exp.paymentSource === 'proprio_bolso'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-blue-50 text-[#23388F] border border-blue-200'
                            }`}
                          >
                            {exp.paymentSource === 'proprio_bolso'
                              ? 'Saiu do Próprio Bolso'
                              : 'Saiu do Caixa da Empresa'}
                          </span>
                          {exp.cashClosingId && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                              Fechado no Caixa
                            </span>
                          )}
                        </div>
                        {exp.notes && (
                          <p className="text-xs text-slate-500">{exp.notes}</p>
                        )}
                      </div>
                    </div>
                    <div className="text-left sm:text-right font-mono-num font-extrabold text-slate-900 text-base shrink-0">
                      {formatCurrency(exp.amount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CHAT */}
      {activeTab === 'chat' && (
        <ChatPanel
          title="Comunicação Motoboy ↔ Administrador"
          subtitle="Alinhamento rápido de rotas, troco e entregas em tempo real"
          channel="admin_motoboy"
          threadUserId={account.uid}
          threadUserName={account.privateInfo?.fullName || account.displayName}
          currentUserId={account.uid}
          currentUserName={account.privateInfo?.fullName || account.displayName}
          currentUserRole="motoboy"
          messages={messages}
          onMarkThreadRead={onMarkChatThreadRead}
        />
      )}

      {/* MODAL: ADICIONAR NOTA / GASTO DO MOTOBOY COM CÂMERA */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveExpenseNote}
            className="bg-white w-full max-w-md rounded-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <Fuel className="w-5 h-5 text-[#E11D23]" />
                Adicionar Nota / Gasto do Dia
              </h3>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tipo de Gasto
                </label>
                <select
                  value={expCategory}
                  onChange={(e) => {
                    const cat = e.target.value as MotoboyExpenseCategory;
                    setExpCategory(cat);
                    if (!expDescription.trim()) {
                      if (cat === 'gasolina') setExpDescription('Abastecimento de Gasolina');
                      else if (cat === 'compra_loja') setExpDescription('Compra fora para a loja');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="gasolina">Gasolina / Combustível</option>
                  <option value="compra_loja">Compra fora para a loja</option>
                  <option value="manutencao">Manutenção / Pneu / Óleo</option>
                  <option value="outro">Outro gasto</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  O que foi comprado / gasto? *
                </label>
                <input
                  type="text"
                  required
                  value={expDescription}
                  onChange={(e) => setExpDescription(e.target.value)}
                  placeholder="Ex: Gasolina moto, saco de gelo, maionese..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Valor Gasto (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  De onde saiu o dinheiro? *
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <label
                    className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      expSource === 'proprio_bolso'
                        ? 'border-amber-500 bg-amber-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentSource"
                      checked={expSource === 'proprio_bolso'}
                      onChange={() => setExpSource('proprio_bolso')}
                      className="accent-amber-600"
                    />
                    <Wallet className="w-4 h-4 text-amber-700 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        Saiu do meu próprio bolso
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Registrar para reembolso no fechamento de caixa
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      expSource === 'caixa_empresa'
                        ? 'border-[#23388F] bg-blue-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentSource"
                      checked={expSource === 'caixa_empresa'}
                      onChange={() => setExpSource('caixa_empresa')}
                      className="accent-[#23388F]"
                    />
                    <Banknote className="w-4 h-4 text-[#23388F] shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        Saiu do caixa da empresa
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Pago com dinheiro retirado do caixa da loja
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Foto da Nota / Abrir Câmera */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Foto da Nota / Comprovante (opcional)
                </label>
                <input
                  ref={cameraFallbackInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleSelectImageFile}
                  className="hidden"
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleSelectImageFile}
                  className="hidden"
                />

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleOpenCamera}
                    className="py-2.5 px-3 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    Abrir Câmera
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="py-2.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4" />
                    Escolher Foto
                  </button>
                </div>

                {cameraError && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                    {cameraError}
                  </p>
                )}

                {cameraOpen && (
                  <div className="rounded-2xl overflow-hidden border-2 border-[#23388F] bg-slate-950 space-y-2 p-2">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-48 object-cover rounded-xl bg-black"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCaptureCameraPhoto}
                        className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        Capturar Foto da Nota
                      </button>
                      <button
                        type="button"
                        onClick={stopCameraStream}
                        className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Fechar
                      </button>
                    </div>
                  </div>
                )}

                {expPhotoUrl && !cameraOpen && (
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                    <img
                      src={expPhotoUrl}
                      alt="Prévia da foto da nota"
                      className="w-full max-h-48 object-contain bg-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setExpPhotoUrl('')}
                      className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-bold inline-flex items-center gap-1 shadow cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remover
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Observação adicional (opcional)
                </label>
                <textarea
                  rows={2}
                  value={expNotes}
                  onChange={(e) => setExpNotes(e.target.value)}
                  placeholder="Ex: Posto Shell da Av. Central, nota fiscal entregue..."
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingExpense}
                className="px-5 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {savingExpense ? 'Salvando...' : 'Salvar Nota'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL ZOOM DA FOTO DA NOTA */}
      {zoomPhotoUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomPhotoUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomPhotoUrl(null)}
              className="absolute top-3 right-3 p-2 rounded-full bg-slate-900/80 text-white hover:bg-slate-900 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={zoomPhotoUrl}
              alt="Comprovante ampliado"
              className="w-full max-h-[82vh] object-contain bg-slate-100"
            />
          </div>
        </div>
      )}
      {/* MODAL CENTRAL DE CONFIRMAÇÃO DE BEBIDA AO COLETAR */}
      {pendingSodaConfirmOrder && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setPendingSodaConfirmOrder(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-red-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-2xl bg-red-100 text-[#E11D23] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Atenção: Pedido com Bebida!
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                    Pedido <strong className="font-mono-num">#{pendingSodaConfirmOrder.orderNumber}</strong> · {pendingSodaConfirmOrder.customerName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingSodaConfirmOrder(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wide text-[#E11D23]">
                  Bebida(s) para pegar na geladeira:
                </p>
                <ul className="space-y-1.5">
                  {pendingSodaConfirmOrder.items
                    .filter((item) => item.isSoda)
                    .map((item, idx) => (
                      <li
                        key={idx}
                        className="text-sm font-bold text-slate-900 flex items-center gap-2"
                      >
                        <span className="px-2 py-0.5 rounded-md bg-white border border-red-200 text-xs font-mono-num text-[#E11D23]">
                          {item.quantity}x
                        </span>
                        <span>{item.name}</span>
                      </li>
                    ))}
                </ul>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Confirme abaixo que você já pegou a(s) bebida(s) para mudar o pedido para{' '}
                <strong>Pronto e Em Rota</strong> e iniciar suas entregas.
              </p>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={processingId === pendingSodaConfirmOrder.id}
                  onClick={() => {
                    const targetOrder = pendingSodaConfirmOrder;
                    setGeneralSodaChecks((prev) => ({
                      ...prev,
                      [targetOrder.id]: true,
                    }));
                    setPendingSodaConfirmOrder(null);
                    void executeClaimOrder(targetOrder);
                  }}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmar Coleta da Bebida e Iniciar Minha Entrega
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSodaConfirmOrder(null)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm cursor-pointer"
                >
                  Voltar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
