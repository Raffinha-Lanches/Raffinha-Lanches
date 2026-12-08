import {
  findCanonicalCriciumaNeighborhood,
  getNeighborhoodRegionGroup,
  normalizeNeighborhoodKey,
} from '../data/criciumaNeighborhoods';
import { parseStructuredAddress } from '../components/AddressInputWithGps';
import { Order } from '../types';
import { haversineKm, LatLngPoint } from './deliveryPricing';

export interface OrderRouteMeta {
  order: Order;
  street: string;
  streetKey: string;
  neighborhood: string;
  neighborhoodKey: string;
  regionId: string;
  regionLabel: string;
  coords?: LatLngPoint | null;
}

export type RouteMatchType =
  | 'mesma_rua'
  | 'mesmo_bairro'
  | 'distancia_km'
  | 'mesma_regiao'
  | 'isolado';

export interface NearbyRouteCluster {
  id: string;
  title: string;
  subtitle: string;
  matchType: RouteMatchType;
  orders: OrderRouteMeta[];
  neighborhoods: string[];
  maxPairKm: number | null;
  minPairKm: number | null;
  totalValue: number;
  unclaimedCount: number;
  inRouteCount: number;
}

function cleanStreetKey(raw: string): string {
  return normalizeNeighborhoodKey(raw)
    .replace(/^(?:rua|r\.?|avenida|av\.?|travessa|tv\.?|servidao|estrada|rodovia)\s+/i, '')
    .trim();
}

export function extractOrderRouteMeta(
  order: Order,
  coordsMap: Record<string, LatLngPoint> = {}
): OrderRouteMeta {
  const parsed = parseStructuredAddress(order.deliveryAddress || '');
  const canonicalNbh =
    findCanonicalCriciumaNeighborhood(parsed.bairro) || parsed.bairro.trim();
  const nbhKey = normalizeNeighborhoodKey(canonicalNbh);
  const region = getNeighborhoodRegionGroup(canonicalNbh || parsed.bairro);
  const street = parsed.logradouro.trim();
  const streetKey = cleanStreetKey(street);

  return {
    order,
    street,
    streetKey,
    neighborhood: canonicalNbh || 'Bairro não informado',
    neighborhoodKey: nbhKey,
    regionId: region ? region.regionId : nbhKey ? `custom_${nbhKey}` : 'outros',
    regionLabel: region
      ? region.regionLabel
      : canonicalNbh
      ? `Bairro: ${canonicalNbh}`
      : 'Endereço sem bairro definido',
    coords: coordsMap[order.deliveryAddress] || null,
  };
}

export function buildNearbyRouteClusters(params: {
  orders: Order[];
  coordsMap?: Record<string, LatLngPoint>;
  maxDistanceKm?: number;
}): {
  nearbyGroups: NearbyRouteCluster[];
  isolatedOrders: OrderRouteMeta[];
} {
  const { orders, coordsMap = {}, maxDistanceKm = 1.8 } = params;
  const metas = orders.map((o) => extractOrderRouteMeta(o, coordsMap));

  if (metas.length === 0) {
    return { nearbyGroups: [], isolatedOrders: [] };
  }

  // Union-Find to group orders with close routes
  const n = metas.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = metas[i];
      const b = metas[j];

      // 1. Both geocoded -> use physical proximity OR same street/neighborhood
      if (a.coords && b.coords) {
        const km = haversineKm(a.coords, b.coords);
        if (km <= maxDistanceKm) {
          union(i, j);
          continue;
        }
      }

      // 2. Same street (exact match)
      if (a.streetKey && b.streetKey && a.streetKey === b.streetKey) {
        union(i, j);
        continue;
      }

      // 3. Same neighborhood
      if (
        a.neighborhoodKey &&
        b.neighborhoodKey &&
        a.neighborhoodKey === b.neighborhoodKey
      ) {
        union(i, j);
        continue;
      }

      // 4. Same Criciúma geographic region (when not separated by a larger known distance)
      if (
        a.regionId !== 'outros' &&
        !a.regionId.startsWith('custom_') &&
        a.regionId === b.regionId
      ) {
        if (a.coords && b.coords) {
          const km = haversineKm(a.coords, b.coords);
          if (km <= Math.max(maxDistanceKm * 1.8, 3.5)) {
            union(i, j);
          }
        } else {
          union(i, j);
        }
      }
    }
  }

  const buckets = new Map<number, OrderRouteMeta[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = buckets.get(root) || [];
    list.push(metas[i]);
    buckets.set(root, list);
  }

  const nearbyGroups: NearbyRouteCluster[] = [];
  const isolatedOrders: OrderRouteMeta[] = [];

  for (const [, groupMetas] of buckets.entries()) {
    // Sort orders inside cluster by neighborhood then street then orderNumber
    groupMetas.sort((a, b) => {
      const nCmp = a.neighborhood.localeCompare(b.neighborhood, 'pt-BR');
      if (nCmp !== 0) return nCmp;
      const sCmp = a.street.localeCompare(b.street, 'pt-BR');
      if (sCmp !== 0) return sCmp;
      return a.order.orderNumber - b.order.orderNumber;
    });

    if (groupMetas.length === 1) {
      isolatedOrders.push(groupMetas[0]);
      continue;
    }

    const neighborhoods = Array.from(
      new Set(groupMetas.map((m) => m.neighborhood).filter(Boolean))
    );
    const streetKeys = new Set(groupMetas.map((m) => m.streetKey).filter(Boolean));
    const nbhKeys = new Set(groupMetas.map((m) => m.neighborhoodKey).filter(Boolean));
    const regionLabels = Array.from(new Set(groupMetas.map((m) => m.regionLabel)));

    let minPairKm: number | null = null;
    let maxPairKm: number | null = null;
    for (let i = 0; i < groupMetas.length; i++) {
      for (let j = i + 1; j < groupMetas.length; j++) {
        const ca = groupMetas[i].coords;
        const cb = groupMetas[j].coords;
        if (ca && cb) {
          const km = haversineKm(ca, cb);
          minPairKm = minPairKm === null ? km : Math.min(minPairKm, km);
          maxPairKm = maxPairKm === null ? km : Math.max(maxPairKm, km);
        }
      }
    }

    let matchType: RouteMatchType = 'mesma_regiao';
    if (streetKeys.size === 1 && groupMetas[0].streetKey) {
      matchType = 'mesma_rua';
    } else if (nbhKeys.size === 1 && groupMetas[0].neighborhoodKey) {
      matchType = 'mesmo_bairro';
    } else if (maxPairKm !== null && maxPairKm <= maxDistanceKm) {
      matchType = 'distancia_km';
    }

    const title =
      matchType === 'mesma_rua'
        ? `${groupMetas[0].street} · ${neighborhoods[0] || ''}`
        : matchType === 'mesmo_bairro'
        ? `Bairro ${neighborhoods[0]}`
        : regionLabels.length === 1
        ? regionLabels[0]
        : `Rota Próxima · ${neighborhoods.slice(0, 3).join(', ')}`;

    const subtitleParts: string[] = [];
    if (matchType === 'mesma_rua') {
      subtitleParts.push('Pedidos na mesma rua');
    } else if (matchType === 'mesmo_bairro') {
      subtitleParts.push('Pedidos no mesmo bairro');
    } else if (matchType === 'distancia_km') {
      subtitleParts.push(`Pontos próximos (até ${maxDistanceKm.toLocaleString('pt-BR')} km)`);
    } else {
      subtitleParts.push(`Bairros vizinhos: ${neighborhoods.join(', ')}`);
    }

    if (maxPairKm !== null) {
      subtitleParts.push(
        minPairKm === maxPairKm
          ? `~${maxPairKm.toLocaleString('pt-BR')} km entre si`
          : `${minPairKm?.toLocaleString('pt-BR')} a ${maxPairKm.toLocaleString('pt-BR')} km entre os pontos`
      );
    }

    nearbyGroups.push({
      id: `route_grp_${groupMetas.map((m) => m.order.id).join('_')}`,
      title,
      subtitle: subtitleParts.join(' · '),
      matchType,
      orders: groupMetas,
      neighborhoods,
      maxPairKm,
      minPairKm,
      totalValue: groupMetas.reduce((sum, m) => sum + m.order.total, 0),
      unclaimedCount: groupMetas.filter((m) => !m.order.motoboyId).length,
      inRouteCount: groupMetas.filter((m) => m.order.status === 'saiu_para_entrega').length,
    });
  }

  nearbyGroups.sort((a, b) => {
    if (b.orders.length !== a.orders.length) {
      return b.orders.length - a.orders.length;
    }
    return b.unclaimedCount - a.unclaimedCount;
  });

  return { nearbyGroups, isolatedOrders };
}

function formatNavDestinationFromAddress(address: string): string {
  const clean = (address || '')
    .replace(/\s*\/\s*Ref:\s*.*$/i, '')
    .replace(/\s*\(Ref:\s*[^)]*\)\s*$/i, '')
    .trim();
  if (!clean) return '';
  const parsed = parseStructuredAddress(clean);
  const rawNum = parsed.numero.trim();
  const houseNumber = rawNum && !/^s\/?n$/i.test(rawNum) ? rawNum : '';
  const street = parsed.logradouro.trim();
  const neighborhood = parsed.bairro.trim();
  const city = parsed.cidadeUf.trim().replace(/\s*\/\s*/g, ', ');
  const parts = [houseNumber, street, neighborhood, city].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : clean;
}

export function buildMultiStopGoogleMapsUrl(
  orders: Order[],
  storeAddress?: string
): string {
  const destinations = orders
    .map((o) => formatNavDestinationFromAddress(o.deliveryAddress || ''))
    .filter(Boolean);

  if (destinations.length === 0) return 'https://www.google.com/maps';
  if (destinations.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      destinations[0]
    )}`;
  }

  const origin = formatNavDestinationFromAddress(storeAddress || '') || 'Criciúma, SC';
  const destination = destinations[destinations.length - 1];
  const waypoints = destinations.slice(0, -1).join('|');
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('origin', origin);
  url.searchParams.set('destination', destination);
  if (waypoints) {
    url.searchParams.set('waypoints', waypoints);
  }
  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}
