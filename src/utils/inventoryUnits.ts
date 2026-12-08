import { InventoryItem, MeasureUnit, MenuItem } from '../types';

export const MIN_STOCK_QUANTITY = 0;
export const MAX_STOCK_QUANTITY = 99999;

export function clampStockQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.min(MAX_STOCK_QUANTITY, Math.max(MIN_STOCK_QUANTITY, value));
  return Math.round(clamped * 1000) / 1000;
}

/**
 * Converte a quantidade consumida pela receita (ex.: gramas 'g') para a unidade do estoque (ex.: quilos 'kg').
 * Produtos gastos em gramas são descontados dos quilos: 280g -> 0.28kg.
 */
export function getInventoryDeductionAmount(
  recipeAmount: number,
  recipeUnit: MeasureUnit,
  inventoryUnit: MeasureUnit
): number {
  if (!Number.isFinite(recipeAmount) || recipeAmount <= 0) return 0;
  if (inventoryUnit === 'kg' && recipeUnit === 'g') {
    return recipeAmount / 1000;
  }
  if (inventoryUnit === 'g' && recipeUnit === 'kg') {
    return recipeAmount * 1000;
  }
  return recipeAmount;
}

/**
 * Calcula o custo de um ingrediente da receita respeitando conversão g -> kg.
 */
export function getRecipeIngredientCost(
  amount: number,
  recipeUnit: MeasureUnit,
  inv?: Pick<InventoryItem, 'unit' | 'costPerUnit'>
): number {
  if (!inv) return 0;
  const deducted = getInventoryDeductionAmount(amount, recipeUnit, inv.unit);
  return deducted * inv.costPerUnit;
}

export function formatStockQuantity(quantity: number, unit: MeasureUnit): string {
  const safe = clampStockQuantity(quantity);
  if (unit === 'kg') {
    return `${safe.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`;
  }
  if (unit === 'g') {
    return `${safe.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} g`;
  }
  return `${safe.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} un`;
}

export type StockAlertSeverity = 'normal' | 'baixo' | 'critico';

export interface StockAlertInfo {
  severity: StockAlertSeverity;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

export function getInventoryUnitUsageLabel(unit: MeasureUnit): string {
  if (unit === 'kg') return 'KG (desconto em g)';
  if (unit === 'g') return 'G (gramas)';
  return 'UN (unidades)';
}

export function getDefaultCriticalQuantity(minQuantity: number): number {
  return clampStockQuantity((Number(minQuantity) || 0) * 0.5);
}

export function getEffectiveStockThresholds(
  item: Pick<InventoryItem, 'minQuantity' | 'criticalQuantity' | 'normalQuantity'>
): { criticalMax: number; normalMin: number } {
  const min = clampStockQuantity(Number(item.minQuantity) || 0);
  const criticalMax =
    item.criticalQuantity !== undefined && Number.isFinite(item.criticalQuantity)
      ? clampStockQuantity(item.criticalQuantity)
      : getDefaultCriticalQuantity(min);
  const normalMin =
    item.normalQuantity !== undefined && Number.isFinite(item.normalQuantity)
      ? clampStockQuantity(Math.max(item.normalQuantity, criticalMax))
      : clampStockQuantity(Math.max(min, criticalMax));
  return { criticalMax, normalMin };
}

export function getStockAlertInfo(
  item: Pick<InventoryItem, 'quantity' | 'minQuantity' | 'criticalQuantity' | 'normalQuantity'>
): StockAlertInfo {
  const qty = Number(item.quantity) || 0;
  const { criticalMax, normalMin } = getEffectiveStockThresholds(item);

  if (qty <= 0 || qty <= criticalMax) {
    return {
      severity: 'critico',
      label: 'Estoque Crítico',
      shortLabel: 'Crítico',
      badgeClass: 'bg-red-50 text-[#E11D23] border-red-200',
    };
  }

  if (qty < normalMin) {
    return {
      severity: 'baixo',
      label: 'Quantidade Média',
      shortLabel: 'Quantidade Média',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }

  return {
    severity: 'normal',
    label: 'Estoque Normal',
    shortLabel: 'Normal',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  };
}

export function convertLegacyGramItemToKg(
  item: InventoryItem
): Omit<InventoryItem, 'updatedAt'> {
  const { criticalMax, normalMin } = getEffectiveStockThresholds(item);
  if (item.unit !== 'g') {
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantity: clampStockQuantity(item.quantity),
      minQuantity: clampStockQuantity(item.minQuantity),
      criticalQuantity: criticalMax,
      normalQuantity: normalMin,
      costPerUnit: item.costPerUnit,
      isSoda: item.isSoda,
    };
  }

  return {
    id: item.id,
    name: item.name,
    category: item.category,
    unit: 'kg',
    quantity: clampStockQuantity(item.quantity / 1000),
    minQuantity: clampStockQuantity(item.minQuantity / 1000),
    criticalQuantity: clampStockQuantity(criticalMax / 1000),
    normalQuantity: clampStockQuantity(normalMin / 1000),
    costPerUnit: Number((item.costPerUnit * 1000).toFixed(2)),
    isSoda: item.isSoda,
  };
}

export interface MissingIngredientInfo {
  inventoryItemId: string;
  name: string;
  unit: MeasureUnit;
  neededInInvUnit: number;
  availableInInvUnit: number;
}

export function getMenuItemMissingIngredients(
  menuItem: Pick<MenuItem, 'recipe'>,
  inventoryMap: Record<string, InventoryItem>
): MissingIngredientInfo[] {
  if (!menuItem.recipe || menuItem.recipe.length === 0) return [];
  if (Object.keys(inventoryMap).length === 0) return [];

  const requiredByInvId = new Map<string, number>();
  const nameByInvId = new Map<string, string>();

  for (const ing of menuItem.recipe) {
    const inv = inventoryMap[ing.inventoryItemId];
    if (!inv) continue;
    const needed = getInventoryDeductionAmount(ing.amount, ing.unit, inv.unit);
    requiredByInvId.set(inv.id, (requiredByInvId.get(inv.id) || 0) + needed);
    nameByInvId.set(inv.id, inv.name || ing.inventoryItemName);
  }

  const missing: MissingIngredientInfo[] = [];
  for (const [invId, totalNeeded] of requiredByInvId.entries()) {
    const inv = inventoryMap[invId];
    if (!inv) continue;
    const available = clampStockQuantity(inv.quantity);
    if (available <= 0 || available + 0.0001 < totalNeeded) {
      missing.push({
        inventoryItemId: invId,
        name: nameByInvId.get(invId) || inv.name,
        unit: inv.unit,
        neededInInvUnit: clampStockQuantity(totalNeeded),
        availableInInvUnit: available,
      });
    }
  }

  return missing;
}
