import { NeighborhoodFeeRule } from '../types';

export interface NeighborhoodRegionGroup {
  regionId: string;
  regionLabel: string;
  neighborhoods: string[];
}

export const CRICIUMA_NEIGHBORHOOD_GROUPS: NeighborhoodRegionGroup[] = [
  {
    regionId: 'central',
    regionLabel: 'Região Central e Adjacências',
    neighborhoods: [
      'Centro',
      'Comerciário',
      'Cruzeiro do Sul',
      'Jardim Maristela',
      'Michel',
      'Pio Corrêa',
      'Santa Bárbara',
      'Santo Antônio',
      'São Cristóvão',
      'São Luiz',
      'Vera Cruz',
    ],
  },
  {
    regionId: 'prospera',
    regionLabel: 'Grande Próspera (Zona Leste)',
    neighborhoods: [
      'Brasília',
      'Ceará',
      'Cidade Mineira Nova',
      'Cidade Mineira Velha',
      'Colonial',
      'Cristo Redentor',
      'Imigrantes',
      'Jardim Angélica',
      'Linha Anta',
      'Linha Batista',
      'Nossa Senhora da Salete',
      'Pedro Zanivan',
      'Próspera',
      'São Simão',
    ],
  },
  {
    regionId: 'rio_maina',
    regionLabel: 'Grande Rio Maina (Zona Oeste)',
    neighborhoods: [
      'Vila Francesa',
      'Vila Isabel',
      'Vila Macarini',
      'Vila Miguel',
      'Vila Rica',
      'Vila Visconde',
      'Vila Zuleima',
      'Laranjinha',
      'Metropol',
      'Rio Maina',
      'São Marcos',
      'Wosocris',
    ],
  },
  {
    regionId: 'santa_luzia',
    regionLabel: 'Grande Santa Luzia (Zona Sul / Sudoeste)',
    neighborhoods: [
      'Boa Vista',
      'Mãe Luzia',
      'Mina do Mato',
      'Mina do Toco',
      'Mina União',
      'Monte Castelo',
      'Moradas do Sol',
      'Nova Esperança',
      'Paraíso',
      'Progresso',
      'Promorar Vila Vitória',
      'Santa Augusta',
      'Santa Luzia',
      'São Defende',
      'São Francisco',
      'São João',
      'São Sebastião',
      'Universitário',
    ],
  },
  {
    regionId: 'pinheirinho_quarta_linha',
    regionLabel: 'Grande Pinheirinho e Quarta Linha (Zona Sul / Sudeste)',
    neighborhoods: [
      'Ana Maria',
      'Argentina',
      'Dagostin',
      'Demboski',
      'Fábio Silva',
      'Jardim das Paineiras',
      'Jardim União',
      'Loteamento Milanese',
      'Maria Céu',
      'Milanese',
      'Morro Estevão',
      'Naspolini',
      'Operária Nova',
      'Pinheirinho',
      'Primeira Linha',
      'Quarta Linha',
      'Recanto Verde',
      'Renascer',
      'Sangão',
      'Santa Catarina',
      'Segunda Linha',
      'Tereza Cristina',
      'Verdinho',
    ],
  },
  {
    regionId: 'rurais_loteamentos',
    regionLabel: 'Localidades Rurais e Outros Loteamentos Conhecidos',
    neighborhoods: [
      'Capão Bonito',
      'Linha Cabral',
      'Linha Rio Bonito',
      'Linha Torrens',
      'Morro Albino',
      'Morro Cechinel',
      'Poço Um',
      'Rio Cedro Médio',
      'São Domingos',
      'São Roque',
    ],
  },
];

export const ALL_CRICIUMA_NEIGHBORHOODS: string[] =
  CRICIUMA_NEIGHBORHOOD_GROUPS.flatMap((g) => g.neighborhoods);

export function normalizeNeighborhoodKey(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const REGION_BY_NORM_NAME: Record<string, NeighborhoodRegionGroup> = (() => {
  const map: Record<string, NeighborhoodRegionGroup> = {};
  for (const group of CRICIUMA_NEIGHBORHOOD_GROUPS) {
    for (const name of group.neighborhoods) {
      map[normalizeNeighborhoodKey(name)] = group;
    }
  }
  return map;
})();

export function getNeighborhoodRegionGroup(
  neighborhoodName: string
): NeighborhoodRegionGroup | null {
  return REGION_BY_NORM_NAME[normalizeNeighborhoodKey(neighborhoodName)] || null;
}

export function findCanonicalCriciumaNeighborhood(raw: string): string | null {
  const norm = normalizeNeighborhoodKey(raw);
  if (!norm) return null;
  if (norm === 'sao luis') return 'São Luiz';
  for (const name of ALL_CRICIUMA_NEIGHBORHOODS) {
    if (normalizeNeighborhoodKey(name) === norm) {
      return name;
    }
  }
  return null;
}

export function buildDefaultNeighborhoodFeeRules(
  defaultFee = 6.0
): NeighborhoodFeeRule[] {
  const safeFee = Math.max(0, Number(defaultFee) || 0);
  return ALL_CRICIUMA_NEIGHBORHOODS.map((neighborhood, idx) => ({
    id: `nbh_cri_${String(idx + 1).padStart(3, '0')}`,
    neighborhood,
    fee: safeFee,
  }));
}

export function mergeNeighborhoodFeeRules(
  existingRules: NeighborhoodFeeRule[] = [],
  defaultFee = 6.0
): NeighborhoodFeeRule[] {
  const safeFee = Math.max(0, Number(defaultFee) || 0);
  const byNorm = new Map<string, NeighborhoodFeeRule>();
  const customRules: NeighborhoodFeeRule[] = [];

  for (const rule of existingRules) {
    if (!rule || typeof rule.neighborhood !== 'string' || !rule.neighborhood.trim()) {
      continue;
    }
    const cleanName = rule.neighborhood.trim();
    const norm = normalizeNeighborhoodKey(cleanName);
    const canonical = findCanonicalCriciumaNeighborhood(cleanName);
    const normalizedRule: NeighborhoodFeeRule = {
      id: rule.id || `nbh_custom_${byNorm.size + 1}`,
      neighborhood: canonical || cleanName,
      fee: Math.max(0, Number(rule.fee) || 0),
    };
    if (canonical) {
      const canonNorm = normalizeNeighborhoodKey(canonical);
      if (!byNorm.has(canonNorm)) {
        byNorm.set(canonNorm, normalizedRule);
      }
    } else if (!byNorm.has(norm)) {
      byNorm.set(norm, normalizedRule);
      customRules.push(normalizedRule);
    }
  }

  const mergedCanonical = ALL_CRICIUMA_NEIGHBORHOODS.map((name, idx) => {
    const existing = byNorm.get(normalizeNeighborhoodKey(name));
    if (existing) return existing;
    return {
      id: `nbh_cri_${String(idx + 1).padStart(3, '0')}`,
      neighborhood: name,
      fee: safeFee,
    };
  });

  return [...mergedCanonical, ...customRules];
}
