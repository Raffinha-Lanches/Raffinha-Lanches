import { DeliveryFeeMode, FinanceSettings } from '../types';
import { parseStructuredAddress } from '../components/AddressInputWithGps';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface DeliveryFeeCalculation {
  fee: number;
  modeUsed: DeliveryFeeMode;
  matchedNeighborhood?: string;
  distanceKm?: number;
  outOfRange: boolean;
  note: string;
}

export function normalizeNeighborhoodName(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Number((2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))).toFixed(2));
}

export function extractNeighborhoodFromAddress(address: string): string {
  const parsed = parseStructuredAddress(address);
  return parsed.bairro.trim();
}

export function formatEstimatedDeliveryWindow(
  settings?: Pick<FinanceSettings, 'estimatedMinutesMin' | 'estimatedMinutesMax'>
): string {
  const min = Math.max(5, Number(settings?.estimatedMinutesMin) || 35);
  const max = Math.max(min, Number(settings?.estimatedMinutesMax) || 50);
  return min === max ? `${min} min` : `${min}–${max} min`;
}

export function calculateDeliveryFee(params: {
  settings: FinanceSettings;
  address: string;
  customerCoords?: LatLngPoint | null;
}): DeliveryFeeCalculation {
  const { settings, address, customerCoords } = params;
  const fallbackFee = Math.max(0, Number(settings.deliveryFee) || 0);
  const mode: DeliveryFeeMode = settings.deliveryFeeMode || 'fixed';

  if (mode === 'neighborhood') {
    const rules = settings.neighborhoodFees || [];
    const extracted = extractNeighborhoodFromAddress(address);
    const normExtractedRaw = normalizeNeighborhoodName(extracted);
    const normExtracted =
      normExtractedRaw === 'sao luis' ? 'sao luiz' : normExtractedRaw;
    const normFull = normalizeNeighborhoodName(address);

    const matched =
      rules.find((rule) => {
        const ruleNorm = normalizeNeighborhoodName(rule.neighborhood);
        return Boolean(ruleNorm && normExtracted && normExtracted === ruleNorm);
      }) ||
      rules.find((rule) => {
        const ruleNorm = normalizeNeighborhoodName(rule.neighborhood);
        return Boolean(
          ruleNorm &&
            normExtracted &&
            (normExtracted.includes(ruleNorm) || ruleNorm.includes(normExtracted))
        );
      }) ||
      rules.find((rule) => {
        const ruleNorm = normalizeNeighborhoodName(rule.neighborhood);
        return Boolean(ruleNorm && normFull && normFull.includes(ruleNorm));
      });

    if (matched) {
      return {
        fee: Math.max(0, Number(matched.fee) || 0),
        modeUsed: 'neighborhood',
        matchedNeighborhood: matched.neighborhood,
        outOfRange: false,
        note: `Bairro: ${matched.neighborhood}`,
      };
    }

    return {
      fee: fallbackFee,
      modeUsed: 'neighborhood',
      outOfRange: false,
      note: extracted
        ? `Bairro "${extracted}" sem regra específica (taxa padrão)`
        : 'Taxa padrão (informe o bairro para cálculo específico)',
    };
  }

  if (mode === 'distance') {
    const hasStoreCoords =
      typeof settings.storeLat === 'number' &&
      Number.isFinite(settings.storeLat) &&
      typeof settings.storeLng === 'number' &&
      Number.isFinite(settings.storeLng);

    if (
      hasStoreCoords &&
      customerCoords &&
      Number.isFinite(customerCoords.lat) &&
      Number.isFinite(customerCoords.lng)
    ) {
      const km = haversineKm(
        { lat: settings.storeLat as number, lng: settings.storeLng as number },
        customerCoords
      );
      const maxKm = Math.max(0, Number(settings.maxDeliveryRadiusKm) || 0);
      if (maxKm > 0 && km > maxKm) {
        return {
          fee: fallbackFee,
          modeUsed: 'distance',
          distanceKm: km,
          outOfRange: true,
          note: `Distância de ${km.toLocaleString('pt-BR')} km excede o raio máximo (${maxKm} km)`,
        };
      }

      const baseFee = Math.max(0, Number(settings.distanceBaseFee ?? fallbackFee) || 0);
      const baseKm = Math.max(0, Number(settings.distanceBaseKm ?? 2) || 0);
      const perKm = Math.max(0, Number(settings.distanceFeePerKm ?? 2) || 0);
      const extraKm = Math.max(0, km - baseKm);
      const computed = Number((baseFee + extraKm * perKm).toFixed(2));

      return {
        fee: computed,
        modeUsed: 'distance',
        distanceKm: km,
        outOfRange: false,
        note: `Distância calculada: ${km.toLocaleString('pt-BR')} km`,
      };
    }

    return {
      fee: fallbackFee,
      modeUsed: 'distance',
      outOfRange: false,
      note: hasStoreCoords
        ? 'Use GPS ou preencha o endereço para calcular distância (km)'
        : 'Taxa padrão (defina a localização da loja em Gerência)',
    };
  }

  return {
    fee: fallbackFee,
    modeUsed: 'fixed',
    outOfRange: false,
    note: 'Taxa fixa de entrega',
  };
}
