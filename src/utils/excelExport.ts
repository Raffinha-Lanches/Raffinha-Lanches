import * as XLSX from 'xlsx';
import {
  CashAdjustment,
  CashClosing,
  CashClosingIngredientUsage,
  FixedExpenseItem,
  InventoryItem,
  MenuItem,
  MotoboyExpense,
  Order,
  StockMovement,
} from '../types';
import { calculateMenuItemCost } from '../data/seedData';
import {
  clampStockQuantity,
  getEffectiveStockThresholds,
  getInventoryUnitUsageLabel,
  getStockAlertInfo,
} from './inventoryUnits';

interface SheetSpec {
  name: string;
  rows: Record<string, string | number>[];
}

function downloadWorkbook(sheets: SheetSpec[], filename: string): void {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const safeRows =
      sheet.rows.length > 0 ? sheet.rows : [{ Informacao: 'Sem registros disponíveis' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    const safeSheetName = sheet.name.slice(0, 31).replace(/[\\/*?:[\]]/g, ' ');
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
  }
  XLSX.writeFile(wb, filename);
}

function formatDateBr(ts: unknown): string {
  const ms = (ts as { toMillis?: () => number })?.toMillis?.();
  if (!ms) return '-';
  return new Date(ms).toLocaleString('pt-BR');
}

export function exportCashClosingToExcel(params: {
  selectedMotoboyName: string;
  orders: Order[];
  expenses: MotoboyExpense[];
  adjustments?: CashAdjustment[];
  ingredientsConsumed: CashClosingIngredientUsage[];
  summary: {
    grossSales: number;
    deliveryFeesTotal: number;
    pixTotal: number;
    cardTotal: number;
    cashTotal: number;
    totalIngredientsCost: number;
    motoboyCompanyExpenses: number;
    motoboyPocketExpenses: number;
    manualAdjustmentTotal?: number;
    manualAdjustmentCost?: number;
    netCashTotal: number;
    netProfitAfterStock: number;
  };
  cashClosings: CashClosing[];
}): void {
  const dateTag = new Date().toISOString().slice(0, 10);
  const slug = params.selectedMotoboyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'geral';

  const manualAdjTotal = params.summary.manualAdjustmentTotal ?? 0;

  const summaryRows: Record<string, string | number>[] = [
    { Indicador: 'Motoboy / Caixa Selecionado', Valor: params.selectedMotoboyName },
    { Indicador: 'Qtd Pedidos no Período', Valor: params.orders.length },
    { Indicador: 'Total Bruto dos Pedidos (R$)', Valor: Number(params.summary.grossSales.toFixed(2)) },
    { Indicador: 'Pagamentos Pix (R$)', Valor: Number(params.summary.pixTotal.toFixed(2)) },
    { Indicador: 'Pagamentos Cartão (R$)', Valor: Number(params.summary.cardTotal.toFixed(2)) },
    { Indicador: 'Pagamentos Dinheiro (R$)', Valor: Number(params.summary.cashTotal.toFixed(2)) },
    { Indicador: 'Taxas de Entrega (R$)', Valor: Number(params.summary.deliveryFeesTotal.toFixed(2)) },
    { Indicador: 'Alterações Manuais no Caixa (R$)', Valor: Number(manualAdjTotal.toFixed(2)) },
    { Indicador: 'Custo Ingredientes Estoque (R$)', Valor: Number(params.summary.totalIngredientsCost.toFixed(2)) },
    { Indicador: 'Gastos Caixa da Empresa (R$)', Valor: Number(params.summary.motoboyCompanyExpenses.toFixed(2)) },
    { Indicador: 'Gastos Próprio Bolso Reembolsar (R$)', Valor: Number(params.summary.motoboyPocketExpenses.toFixed(2)) },
    { Indicador: 'Valor Total Final do Caixa (R$)', Valor: Number(params.summary.netCashTotal.toFixed(2)) },
    { Indicador: 'Lucro Pós-Estoque (R$)', Valor: Number(params.summary.netProfitAfterStock.toFixed(2)) },
  ];

  const orderRows: Record<string, string | number>[] = params.orders.map((o) => ({
    Pedido: `#${o.orderNumber}`,
    Cliente: o.customerName,
    Endereco_ou_Mesa: o.tableNumber ? `Mesa ${o.tableNumber}` : o.deliveryAddress,
    Pagamento: o.paymentMethod.toUpperCase(),
    Taxa_Entrega_RS: Number(o.deliveryFee.toFixed(2)),
    Total_RS: Number(o.total.toFixed(2)),
    Custo_Producao_RS: Number(o.estimatedProductionCost.toFixed(2)),
    Itens: o.items.map((it) => `${it.quantity}x ${it.name}`).join('; '),
    Entregue_Em: formatDateBr(o.deliveredAt || o.updatedAt),
  }));

  const ingRows: Record<string, string | number>[] = params.ingredientsConsumed.map((ing) => ({
    Insumo: ing.name,
    Quantidade_Gasta: Number(ing.totalAmount.toFixed(3)),
    Unidade: ing.unit,
    Custo_Estimado_RS: Number(ing.totalCost.toFixed(2)),
  }));

  const expenseRows: Record<string, string | number>[] = params.expenses.map((exp) => ({
    Motoboy: exp.motoboyName,
    Categoria: exp.category,
    Descricao: exp.description,
    Origem: exp.paymentSource === 'proprio_bolso' ? 'Próprio Bolso' : 'Caixa da Empresa',
    Valor_RS: Number(exp.amount.toFixed(2)),
    Observacoes: exp.notes || '',
    Data: formatDateBr(exp.createdAt),
  }));

  const adjustmentRows: Record<string, string | number>[] = (params.adjustments || []).map((adj) => ({
    Data: adj.dateKey,
    Caixa: adj.targetGroupName,
    Tipo: adj.adjustmentType === 'acrescimo' ? 'Acréscimo (+)' : 'Desconto (-)',
    Descricao: adj.description,
    Valor_RS: Number(
      (adj.adjustmentType === 'acrescimo' ? adj.amount : -adj.amount).toFixed(2)
    ),
    Custo_CMV_RS: Number(adj.costDelta.toFixed(2)),
    Conta_Margem_Lucro: adj.appliedToProfitMargin ? 'Sim' : 'Não',
    Alterou_Estoque: adj.appliedToStock ? 'Sim' : 'Não',
    Responsavel: adj.createdByName,
  }));

  const historyRows: Record<string, string | number>[] = params.cashClosings.map((c) => ({
    Data: formatDateBr(c.createdAt),
    Responsavel: c.closedByName,
    Motoboy:
      c.motoboySummaries.length === 1 ? c.motoboySummaries[0].motoboyName : 'Geral',
    Qtd_Pedidos: c.totalOrdersCount,
    Pedidos: c.orderNumbers.map((n) => `#${n}`).join(', '),
    Bruto_RS: Number(c.grossSales.toFixed(2)),
    Alteracoes_Caixa_RS: Number((c.manualAdjustmentTotal ?? 0).toFixed(2)),
    Custo_Insumos_RS: Number(c.totalIngredientsCost.toFixed(2)),
    Gastos_Empresa_RS: Number(c.motoboyCompanyExpenses.toFixed(2)),
    Gastos_Bolso_RS: Number(c.motoboyPocketExpenses.toFixed(2)),
    Total_Final_RS: Number(c.netCashTotal.toFixed(2)),
    Observacoes: c.notes || '',
  }));

  downloadWorkbook(
    [
      { name: 'Resumo Caixa', rows: summaryRows },
      { name: 'Pedidos Motoboy', rows: orderRows },
      { name: 'Alteracoes Caixa', rows: adjustmentRows },
      { name: 'Ingredientes Gastos', rows: ingRows },
      { name: 'Notas Motoboy', rows: expenseRows },
      { name: 'Historico Caixas', rows: historyRows },
    ],
    `fechamento-caixa-${slug}-${dateTag}.xlsx`
  );
}

export function exportInventoryToExcel(
  inventory: InventoryItem[],
  movements: StockMovement[] = []
): void {
  const dateTag = new Date().toISOString().slice(0, 10);

  let normalCount = 0;
  let baixoCount = 0;
  let criticoCount = 0;
  let totalStockValue = 0;

  const itemRows: Record<string, string | number>[] = inventory.map((item) => {
    const alert = getStockAlertInfo(item);
    if (alert.severity === 'normal') normalCount += 1;
    else if (alert.severity === 'baixo') baixoCount += 1;
    else criticoCount += 1;

    const qty = clampStockQuantity(item.quantity);
    const minQty = clampStockQuantity(item.minQuantity);
    const { criticalMax, normalMin } = getEffectiveStockThresholds(item);
    const stockValue = Number((qty * item.costPerUnit).toFixed(2));
    totalStockValue += stockValue;

    return {
      Insumo: item.name,
      Categoria: item.category,
      Unidade_Controle: getInventoryUnitUsageLabel(item.unit),
      Saldo_Atual: qty,
      Critico_Ate: criticalMax,
      Normal_A_Partir_De: normalMin,
      Estoque_Minimo_Ref: minQty,
      Status_Alerta: alert.label,
      Custo_Unitario_RS: Number(item.costPerUnit.toFixed(4)),
      Valor_Total_Estoque_RS: stockValue,
    };
  });

  const summaryRows: Record<string, string | number>[] = [
    { Status: 'Produto Estoque Normal', Quantidade_Itens: normalCount },
    { Status: 'Comprar Produto Estoque Baixo', Quantidade_Itens: baixoCount },
    { Status: 'Alertar: Produto Estoque Acabando', Quantidade_Itens: criticoCount },
    { Status: 'Total de Insumos Cadastrados', Quantidade_Itens: inventory.length },
    { Status: 'Valor Total em Estoque (R$)', Quantidade_Itens: Number(totalStockValue.toFixed(2)) },
  ];

  const movementTypeLabels: Record<StockMovement['movementType'], string> = {
    entrada_compra: 'Entrada de Compra',
    baixa_pedido: 'Baixa por Pedido',
    ajuste_manual: 'Ajuste Manual',
    perda_quebra: 'Perda / Quebra',
  };

  const auditRows: Record<string, string | number>[] = movements.map((m) => ({
    Data_Hora: formatDateBr(m.createdAt),
    Insumo: m.inventoryItemName,
    Tipo_Movimentacao: movementTypeLabels[m.movementType] || m.movementType,
    Variacao: Number(m.quantityDelta.toFixed(3)),
    Unidade: m.unit,
    Saldo_Anterior: Number(m.previousQuantity.toFixed(3)),
    Saldo_Novo: Number(m.newQuantity.toFixed(3)),
    Motivo: m.reason,
    Responsavel: m.actorName,
    Cargo: m.actorRole,
    Pedido: m.orderNumber ? `#${m.orderNumber}` : '-',
  }));

  downloadWorkbook(
    [
      { name: 'Estoque Atual', rows: itemRows },
      { name: 'Resumo Alertas', rows: summaryRows },
      { name: 'Auditoria Estoque', rows: auditRows },
    ],
    `estoque-rafinha-${dateTag}.xlsx`
  );
}

export interface DailyMarginRow {
  dateKey: string;
  dateLabel: string;
  weekdayLabel: string;
  ordersCount: number;
  grossRevenue: number;
  totalCmv: number;
  fixedExpenseProrated: number;
  netProfit: number;
}

export function exportMarginReportToExcel(params: {
  startDate: string;
  endDate: string;
  periodLabel: string;
  targetMarginPct: number;
  fixedCostPerOrder: number;
  totalFixedExpenses: number;
  periodFixedExpenses: number;
  dailyRows: DailyMarginRow[];
  periodStats: {
    grossRevenue: number;
    totalCmv: number;
    netProfit: number;
    avgTicket: number;
    count: number;
    topItems: { name: string; qty: number; revenue: number; cost: number }[];
  };
  menuItems: MenuItem[];
  inventoryMap: Record<string, InventoryItem>;
  fixedExpenses: FixedExpenseItem[];
}): void {
  const kpiRows: Record<string, string | number>[] = [
    { Indicador: 'Período Analisado', Valor: params.periodLabel },
    { Indicador: 'Total de Dias no Período', Valor: params.dailyRows.length },
    { Indicador: 'Total de Pedidos', Valor: params.periodStats.count },
    { Indicador: 'Ticket Médio (R$)', Valor: Number(params.periodStats.avgTicket.toFixed(2)) },
    { Indicador: 'Faturamento Bruto (R$)', Valor: Number(params.periodStats.grossRevenue.toFixed(2)) },
    { Indicador: 'Custo dos Insumos - CMV (R$)', Valor: Number(params.periodStats.totalCmv.toFixed(2)) },
    { Indicador: 'Despesas Fixas Mensais (R$)', Valor: Number(params.totalFixedExpenses.toFixed(2)) },
    { Indicador: 'Despesas Fixas no Período (R$)', Valor: Number(params.periodFixedExpenses.toFixed(2)) },
    { Indicador: 'Rateio Fixo por Pedido (R$)', Valor: Number(params.fixedCostPerOrder.toFixed(2)) },
    { Indicador: 'Lucro Líquido Real (R$)', Valor: Number(params.periodStats.netProfit.toFixed(2)) },
    { Indicador: 'Margem Líquida Alvo (%)', Valor: params.targetMarginPct },
  ];

  const dailyExcelRows: Record<string, string | number>[] = params.dailyRows.map((d) => ({
    Data: d.dateLabel,
    Dia: d.weekdayLabel,
    Pedidos: d.ordersCount,
    Faturamento_Bruto_RS: Number(d.grossRevenue.toFixed(2)),
    Custo_Insumos_CMV_RS: Number(d.totalCmv.toFixed(2)),
    Despesa_Fixa_Dia_RS: Number(d.fixedExpenseProrated.toFixed(2)),
    Lucro_Liquido_Dia_RS: Number(d.netProfit.toFixed(2)),
  }));

  const marginRows: Record<string, string | number>[] = params.menuItems.map((item) => {
    const ingCost = calculateMenuItemCost(item, params.inventoryMap);
    const totalCost = ingCost + params.fixedCostPerOrder;
    const netUnitProfit = item.price - totalCost;
    const netMarginPct = item.price > 0 ? (netUnitProfit / item.price) * 100 : 0;
    const suggestedPrice =
      params.targetMarginPct < 95
        ? totalCost / (1 - params.targetMarginPct / 100)
        : totalCost * 2;

    return {
      Item: item.name,
      Categoria: item.category,
      Disponivel: item.available ? 'Sim' : 'Não',
      Custo_Insumos_RS: Number(ingCost.toFixed(2)),
      Rateio_Fixo_RS: Number(params.fixedCostPerOrder.toFixed(2)),
      Custo_Total_RS: Number(totalCost.toFixed(2)),
      Preco_Atual_RS: Number(item.price.toFixed(2)),
      Lucro_Unitario_RS: Number(netUnitProfit.toFixed(2)),
      Margem_Liquida_Pct: Number(netMarginPct.toFixed(1)),
      Preco_Sugerido_RS: Number(suggestedPrice.toFixed(2)),
    };
  });

  const salesRows: Record<string, string | number>[] = params.periodStats.topItems.map((it) => ({
    Item: it.name,
    Quantidade_Vendida: it.qty,
    Receita_RS: Number(it.revenue.toFixed(2)),
    Custo_Estimado_RS: Number(it.cost.toFixed(2)),
    Lucro_Bruto_RS: Number((it.revenue - it.cost).toFixed(2)),
  }));

  const expenseRows: Record<string, string | number>[] = params.fixedExpenses.map((e) => ({
    Despesa_Fixa: e.name,
    Valor_Mensal_RS: Number(e.monthlyAmount.toFixed(2)),
  }));

  downloadWorkbook(
    [
      { name: 'Resumo Periodo', rows: kpiRows },
      { name: 'Margem Por Dia', rows: dailyExcelRows },
      { name: 'Margem por Item', rows: marginRows },
      { name: 'Vendas no Periodo', rows: salesRows },
      { name: 'Despesas Fixas', rows: expenseRows },
    ],
    `margem-relatorio-${params.startDate}-a-${params.endDate}.xlsx`
  );
}
