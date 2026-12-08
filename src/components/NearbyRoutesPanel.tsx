import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Compass,
  ExternalLink,
  Hand,
  Loader2,
  MapPin,
  Navigation,
  Route,
  Truck,
  X,
} from 'lucide-react';
import { FinanceSettings, FullUserAccount, Order } from '../types';
import { formatCurrency } from '../data/seedData';
import {
  claimOrderForMotoboy,
  motoboyMarkDelivered,
} from '../services/firestoreService';
import { LatLngPoint } from '../utils/deliveryPricing';
import {
  buildMultiStopGoogleMapsUrl,
  buildNearbyRouteClusters,
  OrderRouteMeta,
  RouteMatchType,
} from '../utils/routeGrouping';
import { buildMapsDestinationFromAddress } from './ReceiptPrintModal';

interface NearbyRoutesPanelProps {
  mode: 'motoboy' | 'admin';
  account: FullUserAccount;
  orders: Order[];
  financeSettings: FinanceSettings;
  onNotifyToast: (title: string, body: string) => void;
}

const MATCH_TYPE_BADGE: Record<
  RouteMatchType,
  { label: string; className: string }
> = {
  mesma_rua: {
    label: 'Mesma Rua',
    className: 'bg-red-50 text-[#E11D23] border border-red-200',
  },
  mesmo_bairro: {
    label: 'Mesmo Bairro',
    className: 'bg-blue-50 text-[#23388F] border border-blue-200',
  },
  distancia_km: {
    label: 'Perto por Distância (km)',
    className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  },
  mesma_regiao: {
    label: 'Bairros na Mesma Região',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  isolado: {
    label: 'Rota Isolada',
    className: 'bg-slate-100 text-slate-600 border border-slate-200',
  },
};

function getOrderStatusText(status: Order['status']): string {
  switch (status) {
    case 'pendente':
      return 'Aguardando Confirmação';
    case 'confirmado':
      return 'Confirmado';
    case 'preparo':
      return 'Na Chapa';
    case 'pronto':
      return 'Pronto';
    case 'saiu_para_entrega':
      return 'Pronto e Em Rota';
    case 'entregue':
      return 'Entregue';
    case 'cancelado':
      return 'Cancelado';
    default:
      return status;
  }
}

export const NearbyRoutesPanel: React.FC<NearbyRoutesPanelProps> = ({
  mode,
  account,
  orders,
  financeSettings,
  onNotifyToast,
}) => {
  const [scopeFilter, setScopeFilter] = useState<'all_active' | 'available' | 'in_route'>(
    'all_active'
  );
  const [radiusKm, setRadiusKm] = useState<number>(1.8);
  const [coordsMap, setCoordsMap] = useState<Record<string, LatLngPoint>>({});
  const [geocodingBusy, setGeocodingBusy] = useState(false);
  const [geocodeStatusNote, setGeocodeStatusNote] = useState<string | null>(null);
  const failedAddressesRef = useRef<Set<string>>(new Set());

  const [sodaChecks, setSodaChecks] = useState<Record<string, boolean>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [batchProcessingGroupId, setBatchProcessingGroupId] = useState<string | null>(
    null
  );
  const [pendingSodaCollect, setPendingSodaCollect] = useState<
    | { type: 'single'; order: Order }
    | { type: 'group'; groupId: string; orders: Order[] }
    | null
  >(null);

  const activeDeliveryOrders = useMemo(() => {
    return orders.filter((o) => {
      if (o.fulfillmentType === 'balcao') return false;
      if (['entregue', 'cancelado', 'pendente'].includes(o.status)) return false;
      if (scopeFilter === 'available') {
        return !o.motoboyId && ['confirmado', 'preparo', 'pronto'].includes(o.status);
      }
      if (scopeFilter === 'in_route') {
        return o.status === 'saiu_para_entrega';
      }
      return true;
    });
  }, [orders, scopeFilter]);

  const { nearbyGroups, isolatedOrders } = useMemo(() => {
    return buildNearbyRouteClusters({
      orders: activeDeliveryOrders,
      coordsMap,
      maxDistanceKm: radiusKm,
    });
  }, [activeDeliveryOrders, coordsMap, radiusKm]);

  const handleGeocodeActiveOrders = async () => {
    const uniqueAddresses = Array.from(
      new Set(
        activeDeliveryOrders
          .map((o) => o.deliveryAddress.trim())
          .filter(
            (addr) =>
              addr.length >= 5 &&
              !coordsMap[addr] &&
              !failedAddressesRef.current.has(addr)
          )
      )
    );

    if (uniqueAddresses.length === 0) {
      setGeocodeStatusNote(
        Object.keys(coordsMap).length > 0
          ? 'Coordenadas já calculadas para os pedidos ativos.'
          : 'Nenhum endereço ativo pendente de cálculo.'
      );
      return;
    }

    setGeocodingBusy(true);
    setGeocodeStatusNote(null);
    let resolvedCount = 0;
    let quotaHit = false;
    const newCoords: Record<string, LatLngPoint> = {};

    try {
      for (const addr of uniqueAddresses) {
        try {
          const res = await fetch(
            `/api/geocode?address=${encodeURIComponent(addr)}`
          );
          const data = (await res.json()) as {
            lat?: number;
            lng?: number;
            quotaExceeded?: boolean;
            error?: string;
          };
          if (res.status === 429 || data.quotaExceeded) {
            quotaHit = true;
            break;
          }
          if (
            res.ok &&
            typeof data.lat === 'number' &&
            typeof data.lng === 'number'
          ) {
            newCoords[addr] = { lat: data.lat, lng: data.lng };
            resolvedCount += 1;
          } else {
            failedAddressesRef.current.add(addr);
          }
        } catch {
          failedAddressesRef.current.add(addr);
        }
      }

      if (resolvedCount > 0) {
        setCoordsMap((prev) => ({ ...prev, ...newCoords }));
        setGeocodeStatusNote(
          `${resolvedCount} endereço(s) localizados por distância exata (km).`
        );
        onNotifyToast(
          'Distâncias atualizadas',
          `Proximidade exata em km calculada para ${resolvedCount} pedido(s).`
        );
      } else if (quotaHit) {
        setGeocodeStatusNote(
          'Cota do mapa temporariamente indisponível — mantendo agrupamento por rua, bairro e região.'
        );
      } else {
        setGeocodeStatusNote(
          'Agrupamento por rua, bairro e região ativo (coordenadas exatas indisponíveis para estes endereços).'
        );
      }
    } finally {
      setGeocodingBusy(false);
    }
  };

  const executeCollectSingleOrder = async (order: Order) => {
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
    } finally {
      setProcessingId(null);
    }
  };

  const handleCollectSingleOrder = async (order: Order) => {
    if (order.hasSoda && !sodaChecks[order.id]) {
      setPendingSodaCollect({ type: 'single', order });
      return;
    }
    await executeCollectSingleOrder(order);
  };

  const executeCollectGroupOrders = async (
    groupId: string,
    claimableOrders: Order[]
  ) => {
    setBatchProcessingGroupId(groupId);
    try {
      let collected = 0;
      let waSentCount = 0;
      let lastWaReason = '';
      for (const ord of claimableOrders) {
        const res = await claimOrderForMotoboy({
          order: ord,
          motoboyUid: account.uid,
          motoboyName: account.privateInfo?.fullName || account.displayName,
          sodaConfirmed: true,
        });
        collected += 1;
        if (res.whatsappSent) {
          waSentCount += 1;
        } else if (res.whatsappReason) {
          lastWaReason = res.whatsappReason;
        }
      }
      if (collected > 0) {
        onNotifyToast(
          `${collected} pedido(s) coletado(s) em rota!`,
          waSentCount === collected
            ? `Todos marcados em rota e ${waSentCount} mensagem(ns) enviada(s) no WhatsApp dos clientes!`
            : waSentCount > 0
            ? `${waSentCount} de ${collected} avisado(s) no WhatsApp.${lastWaReason ? ` Demais: ${lastWaReason}` : ''}`
            : `Pedidos em rota e avisados no chat do app.${lastWaReason ? ` WhatsApp: ${lastWaReason}` : ''}`
        );
      }
    } finally {
      setBatchProcessingGroupId(null);
    }
  };

  const handleCollectGroupOrders = async (
    groupId: string,
    claimableOrders: Order[]
  ) => {
    const missingSoda = claimableOrders.find(
      (o) => o.hasSoda && !sodaChecks[o.id]
    );
    if (missingSoda) {
      setPendingSodaCollect({
        type: 'group',
        groupId,
        orders: claimableOrders,
      });
      return;
    }

    await executeCollectGroupOrders(groupId, claimableOrders);
  };

  const handleDeliverOrder = async (order: Order) => {
    setProcessingId(order.id);
    try {
      await motoboyMarkDelivered(order);
      onNotifyToast(
        `Pedido #${order.orderNumber} finalizado`,
        'Entrega concluída com sucesso.'
      );
    } finally {
      setProcessingId(null);
    }
  };

  const renderOrderRow = (meta: OrderRouteMeta) => {
    const { order } = meta;
    const isClaimed = Boolean(order.motoboyId);
    const isMine = order.motoboyId === account.uid;
    const canCollect =
      mode === 'motoboy' &&
      !isClaimed &&
      ['confirmado', 'preparo', 'pronto'].includes(order.status);
    const canDeliver =
      mode === 'motoboy' &&
      isMine &&
      order.status === 'saiu_para_entrega';

    return (
      <div
        key={order.id}
        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-mono-num text-sm font-extrabold text-slate-900">
                #{order.orderNumber}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md font-bold ${
                  order.status === 'saiu_para_entrega'
                    ? 'bg-emerald-100 text-emerald-800'
                    : order.status === 'preparo'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-blue-100 text-[#23388F]'
                }`}
              >
                {getOrderStatusText(order.status)}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-semibold">
                {meta.neighborhood}
              </span>
              {order.motoboyName && (
                <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1">
                  <Truck className="w-3 h-3" />
                  {order.motoboyName}
                </span>
              )}
            </div>
            <p className="text-sm font-bold text-slate-900">{order.customerName}</p>
            <p className="text-xs text-slate-700 flex items-start gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#E11D23] shrink-0 mt-0.5" />
              <span>{order.deliveryAddress}</span>
            </p>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <p className="text-sm font-extrabold text-slate-900 font-mono-num">
              {formatCurrency(order.total)}
            </p>
            <p className="text-[11px] text-slate-500 uppercase font-semibold">
              {order.paymentMethod}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {order.hasSoda && (
            <span className="px-2 py-1 rounded-lg bg-red-50 border border-red-200 text-[11px] font-bold text-red-800 inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 text-[#E11D23]" />
              Contém Refrigerante
            </span>
          )}
          {order.paymentMethod === 'dinheiro' && order.needsChange && (
            <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900 inline-flex items-center gap-1">
              <Banknote className="w-3.5 h-3.5 text-amber-700" />
              Troco: {formatCurrency(order.changeAmount)} (p/ {formatCurrency(order.changeFor)})
            </span>
          )}
        </div>

        {canCollect && order.hasSoda && (
          <label className="flex items-center gap-2 text-xs font-bold text-red-900 bg-red-50 p-2 rounded-lg border border-red-200 cursor-pointer">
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
            Confirmo que peguei a(s) bebida(s) para coletar
          </label>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
              buildMapsDestinationFromAddress(order.deliveryAddress)
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[#23388F] text-xs font-bold inline-flex items-center gap-1"
          >
            <Navigation className="w-3.5 h-3.5" />
            Maps Individual
            <ExternalLink className="w-3 h-3" />
          </a>

          <a
            href={`https://waze.com/ul?q=${encodeURIComponent(
              buildMapsDestinationFromAddress(order.deliveryAddress)
            )}&navigate=yes`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1.5 rounded-lg bg-cyan-50 border border-cyan-200 hover:bg-cyan-100 text-cyan-800 text-xs font-bold inline-flex items-center gap-1"
          >
            <Navigation className="w-3.5 h-3.5" />
            Waze
            <ExternalLink className="w-3 h-3" />
          </a>

          {canCollect && (
            <button
              type="button"
              disabled={processingId === order.id || batchProcessingGroupId !== null}
              onClick={() => void handleCollectSingleOrder(order)}
              className="px-3.5 py-1.5 rounded-lg bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Hand className="w-3.5 h-3.5" />
              {processingId === order.id
                ? 'Coletando...'
                : 'Coletar Pedido (Pronto e Em Rota)'}
            </button>
          )}

          {canDeliver && (
            <button
              type="button"
              disabled={processingId === order.id}
              onClick={() => void handleDeliverOrder(order)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Marcar Entregue
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
              <Route className="w-5 h-5 text-[#E11D23]" />
              Rotas Próximas (Pedidos Perto Um do Outro)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Agrupa automaticamente entregas na mesma rua, mesmo bairro ou mesma região de Criciúma para sair com mais de um pedido na mesma viagem.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              aria-label="Raio de proximidade em km"
            >
              <option value={1}>Raio GPS: até 1,0 km</option>
              <option value={1.8}>Raio GPS: até 1,8 km</option>
              <option value={3}>Raio GPS: até 3,0 km</option>
            </select>

            <button
              type="button"
              disabled={geocodingBusy || activeDeliveryOrders.length === 0}
              onClick={() => void handleGeocodeActiveOrders()}
              className="px-3.5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {geocodingBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Compass className="w-3.5 h-3.5" />
              )}
              {geocodingBusy ? 'Calculando km...' : 'Calcular Distância Exata (km)'}
            </button>
          </div>
        </div>

        {/* Summary Counters + Filter Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-bold">
              {activeDeliveryOrders.length} entrega(s) ativa(s)
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-red-50 text-[#E11D23] font-bold border border-red-200">
              {nearbyGroups.length} grupo(s) com rota próxima
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-600 font-semibold border border-slate-200">
              {isolatedOrders.length} isolada(s)
            </span>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
            {[
              { id: 'all_active' as const, label: 'Todos Ativos' },
              { id: 'available' as const, label: 'Disponíveis p/ Coletar' },
              { id: 'in_route' as const, label: 'Já Em Rota' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  scopeFilter === tab.id
                    ? 'bg-white text-[#23388F] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {geocodeStatusNote && (
          <p className="text-xs text-[#23388F] bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 font-medium">
            {geocodeStatusNote}
          </p>
        )}
      </div>

      {activeDeliveryOrders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
          <Route className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-600 font-medium">
            Nenhum pedido de entrega ativo neste filtro no momento.
          </p>
        </div>
      ) : (
        <>
          {/* Nearby Route Clusters (2+ orders) */}
          <div className="space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900 uppercase tracking-wide">
              Grupos com Rota Perto Uma da Outra ({nearbyGroups.length})
            </h3>

            {nearbyGroups.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-600">
                No momento não há 2 ou mais entregas na mesma rua, bairro ou região próxima.
              </div>
            ) : (
              nearbyGroups.map((group) => {
                const badge = MATCH_TYPE_BADGE[group.matchType];
                const claimableInGroup = group.orders
                  .map((m) => m.order)
                  .filter(
                    (o) =>
                      !o.motoboyId &&
                      ['confirmado', 'preparo', 'pronto'].includes(o.status)
                  );
                const multiMapsUrl = buildMultiStopGoogleMapsUrl(
                  group.orders.map((m) => m.order),
                  financeSettings.storeAddress
                );

                return (
                  <section
                    key={group.id}
                    className="bg-white border-2 border-[#23388F]/25 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-md bg-[#E11D23] text-white text-xs font-extrabold">
                            {group.orders.length} pedidos próximos
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-md text-xs font-bold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {group.unclaimedCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#23388F] text-xs font-bold">
                              {group.unclaimedCount} disponível(is) p/ coleta
                            </span>
                          )}
                        </div>
                        <h4 className="text-base font-extrabold text-slate-900">
                          {group.title}
                        </h4>
                        <p className="text-xs text-slate-600">{group.subtitle}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="text-left md:text-right mr-2">
                          <span className="text-[11px] text-slate-500 block">
                            Total do grupo
                          </span>
                          <span className="text-base font-extrabold text-slate-900 font-mono-num">
                            {formatCurrency(group.totalValue)}
                          </span>
                        </div>

                        <a
                          href={multiMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#23388F] text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Navigation className="w-4 h-4" />
                          Rota Completa no Maps
                          <ExternalLink className="w-3 h-3" />
                        </a>

                        {mode === 'motoboy' && claimableInGroup.length >= 2 && (
                          <button
                            type="button"
                            disabled={batchProcessingGroupId === group.id}
                            onClick={() =>
                              void handleCollectGroupOrders(
                                group.id,
                                claimableInGroup
                              )
                            }
                            className="px-4 py-2 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                          >
                            <Hand className="w-4 h-4" />
                            {batchProcessingGroupId === group.id
                              ? 'Coletando grupo...'
                              : `Coletar ${claimableInGroup.length} Pedidos (Pronto e Em Rota)`}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {group.orders.map((meta) => renderOrderRow(meta))}
                    </div>
                  </section>
                );
              })
            )}
          </div>

          {/* Isolated Orders */}
          {isolatedOrders.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-extrabold text-slate-700 uppercase tracking-wide">
                Entregas em Regiões Separadas ({isolatedOrders.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {isolatedOrders.map((meta) => (
                  <div
                    key={meta.order.id}
                    className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2"
                  >
                    <p className="text-[11px] font-bold text-slate-500 uppercase">
                      {meta.regionLabel}
                    </p>
                    {renderOrderRow(meta)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {pendingSodaCollect && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setPendingSodaCollect(null)}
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
                    {pendingSodaCollect.type === 'single'
                      ? `Pedido #${pendingSodaCollect.order.orderNumber} · ${pendingSodaCollect.order.customerName}`
                      : `${pendingSodaCollect.orders.filter((o) => o.hasSoda && !sodaChecks[o.id]).length} pedido(s) com bebida na rota`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingSodaCollect(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 space-y-2.5 max-h-60 overflow-y-auto">
                <p className="text-xs font-extrabold uppercase tracking-wide text-[#E11D23]">
                  Bebida(s) para pegar na geladeira:
                </p>
                {(pendingSodaCollect.type === 'single'
                  ? [pendingSodaCollect.order]
                  : pendingSodaCollect.orders.filter(
                      (o) => o.hasSoda && !sodaChecks[o.id]
                    )
                ).map((ord) => (
                  <div key={ord.id} className="space-y-1">
                    {pendingSodaCollect.type === 'group' && (
                      <p className="text-xs font-bold text-slate-700">
                        Pedido #{ord.orderNumber} · {ord.customerName}
                      </p>
                    )}
                    <ul className="space-y-1">
                      {ord.items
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
                ))}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Confirme abaixo que já pegou a(s) bebida(s) para marcar como{' '}
                <strong>Pronto e Em Rota</strong> e iniciar sua entrega.
              </p>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const pending = pendingSodaCollect;
                    setPendingSodaCollect(null);
                    if (pending.type === 'single') {
                      setSodaChecks((prev) => ({
                        ...prev,
                        [pending.order.id]: true,
                      }));
                      void executeCollectSingleOrder(pending.order);
                    } else {
                      const nextChecks: Record<string, boolean> = {};
                      pending.orders.forEach((o) => {
                        if (o.hasSoda) nextChecks[o.id] = true;
                      });
                      setSodaChecks((prev) => ({ ...prev, ...nextChecks }));
                      void executeCollectGroupOrders(pending.groupId, pending.orders);
                    }
                  }}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmar Coleta da Bebida e Iniciar Minha Entrega
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSodaCollect(null)}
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
