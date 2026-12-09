import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Printer,
  Settings2,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { CashClosingIngredientUsage, Order } from '../types';
import { formatCurrency } from '../data/seedData';
import { formatStockQuantity } from '../utils/inventoryUnits';
import { parseStructuredAddress } from './AddressInputWithGps';
import {
  getPaperSizeLabel,
  getPrinterConfig,
  PRINTER_CONFIG_EVENT,
  PrinterConfig,
} from '../utils/printerConfig';
import { PrinterSettingsForm } from './PrinterSettingsModal';

export type PrintPayload =
  | {
      type: 'order';
      order: Order;
      autoPrint?: boolean;
    }
  | {
      type: 'closing';
      title: string;
      dateLabel: string;
      closedByName: string;
      motoboyName: string;
      orderNumbers: number[];
      grossSales: number;
      deliveryFeesTotal: number;
      totalIngredientsCost: number;
      motoboyCompanyExpenses: number;
      motoboyPocketExpenses: number;
      manualAdjustmentTotal?: number;
      netCashTotal: number;
      ingredientsConsumed: CashClosingIngredientUsage[];
      orders?: Order[];
      notes?: string;
    };

interface ReceiptPrintModalProps {
  payload: PrintPayload | null;
  onClose: () => void;
}

function formatDateTime(ts: unknown): string {
  const ms = (ts as { toMillis?: () => number })?.toMillis?.();
  return ms ? new Date(ms).toLocaleString('pt-BR') : new Date().toLocaleString('pt-BR');
}

function isNavigableDeliveryAddress(order: Order): boolean {
  if (order.fulfillmentType === 'balcao') return false;
  const addr = order.deliveryAddress?.trim() || '';
  if (!addr) return false;
  const lower = addr.toLowerCase();
  if (lower.includes('retirada no balcão') || lower.includes('consumo no local')) {
    return false;
  }
  return true;
}

function stripReferenceForMaps(address: string): string {
  return address
    .replace(/\s*\/\s*Ref:\s*.*$/i, '')
    .replace(/\s*\(Ref:\s*[^)]*\)\s*$/i, '')
    .trim();
}

export function buildMapsDestinationFromAddress(address: string): string {
  const clean = stripReferenceForMaps(address);
  const parsed = parseStructuredAddress(clean);
  const rawNum = parsed.numero.trim();
  const houseNumber = rawNum && !/^s\/?n$/i.test(rawNum) ? rawNum : '';
  const street = parsed.logradouro.trim();
  const neighborhood = parsed.bairro.trim();
  const city = parsed.cidadeUf.trim().replace(/\s*\/\s*/g, ', ');

  const parts = [houseNumber, street, neighborhood, city].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : clean || address.trim();
}

export const ReceiptPrintModal: React.FC<ReceiptPrintModalProps> = ({
  payload,
  onClose,
}) => {
  const [addressQrDataUrl, setAddressQrDataUrl] = useState<string>('');
  const [qrReady, setQrReady] = useState<boolean>(false);
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() =>
    getPrinterConfig()
  );
  const [showPrinterSetup, setShowPrinterSetup] = useState(false);
  const [printBlockedHint, setPrintBlockedHint] = useState(false);
  const [copiedReceiptText, setCopiedReceiptText] = useState(false);
  const lastAutoPrintedKeyRef = useRef<string | null>(null);
  const printSheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncPrinter = () => setPrinterConfig(getPrinterConfig());
    window.addEventListener(PRINTER_CONFIG_EVENT, syncPrinter);
    return () => window.removeEventListener(PRINTER_CONFIG_EVENT, syncPrinter);
  }, []);

  const effectivePrintMode =
    payload?.type === 'order'
      ? printerConfig.paperSize === '58mm'
        ? 'thermal58'
        : printerConfig.paperSize === 'a4'
        ? 'a4'
        : 'thermal80'
      : 'a4';

  const triggerSafePrint = useCallback(() => {
    let didOpenDialog = false;
    const handleBeforePrint = () => {
      didOpenDialog = true;
      setPrintBlockedHint(false);
    };
    window.addEventListener('beforeprint', handleBeforePrint, { once: true });
    try {
      window.print();
    } catch {
      setPrintBlockedHint(true);
    }
    window.setTimeout(() => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      if (!didOpenDialog) {
        setPrintBlockedHint(true);
      }
    }, 450);
  }, []);

  useEffect(() => {
    if (!payload) {
      delete document.body.dataset.printMode;
      lastAutoPrintedKeyRef.current = null;
      setShowPrinterSetup(false);
      setPrintBlockedHint(false);
      setCopiedReceiptText(false);
      return;
    }
    setPrintBlockedHint(false);
    setCopiedReceiptText(false);
    document.body.dataset.printMode = effectivePrintMode;
    return () => {
      delete document.body.dataset.printMode;
    };
  }, [payload, effectivePrintMode]);

  useEffect(() => {
    let active = true;
    if (payload?.type !== 'order' || !isNavigableDeliveryAddress(payload.order)) {
      setAddressQrDataUrl('');
      setQrReady(true);
      return () => {
        active = false;
      };
    }

    setQrReady(false);
    const mapsQuery = buildMapsDestinationFromAddress(payload.order.deliveryAddress);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      mapsQuery
    )}`;

    QRCode.toDataURL(mapsUrl, {
      width: 164,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) {
          setAddressQrDataUrl(url);
          setQrReady(true);
        }
      })
      .catch(() => {
        if (active) {
          setAddressQrDataUrl('');
          setQrReady(true);
        }
      });

    return () => {
      active = false;
    };
  }, [payload]);

  useEffect(() => {
    if (payload?.type !== 'order' || !payload.autoPrint || !qrReady || showPrinterSetup) {
      return;
    }
    const printKey = `${payload.order.id}:${payload.order.status}:${payload.order.total}`;
    if (lastAutoPrintedKeyRef.current === printKey) return;
    lastAutoPrintedKeyRef.current = printKey;

    const timer = window.setTimeout(() => {
      triggerSafePrint();
    }, 150);

    return () => {
      window.clearTimeout(timer);
    };
  }, [payload, qrReady, showPrinterSetup, triggerSafePrint]);

  if (!payload) return null;

  const isCompactThermal = printerConfig.paperSize === '58mm';

  const buildPlainTextSummary = (): string => {
    if (payload.type === 'order') {
      const o = payload.order;
      const lines = [
        'RAFFINHA LANCHES',
        `PEDIDO #${o.orderNumber} (${
          o.fulfillmentType === 'balcao'
            ? o.tableNumber
              ? `Mesa ${o.tableNumber}`
              : 'Balcão'
            : 'Delivery'
        })`,
        `Data: ${formatDateTime(o.createdAt)}`,
        '--------------------------------',
        ...o.items.flatMap((it) => {
          const itemLines = [`${it.quantity}x ${it.name} - ${formatCurrency(it.totalPrice)}`];
          if (it.removedIngredients.length > 0) {
            itemLines.push(`  Sem: ${it.removedIngredients.join(', ')}`);
          }
          if (it.addedExtras.length > 0) {
            itemLines.push(`  + Extras: ${it.addedExtras.map((e) => e.name).join(', ')}`);
          }
          if (it.notes) itemLines.push(`  Obs: ${it.notes}`);
          return itemLines;
        }),
        '--------------------------------',
        `Cliente: ${o.customerName}`,
        o.customerPhone ? `Tel: ${o.customerPhone}` : '',
        `Local: ${o.deliveryAddress}`,
        o.notes ? `Obs Pedido: ${o.notes}` : '',
        `Subtotal: ${formatCurrency(o.subtotal)}`,
        o.deliveryFee > 0 ? `Taxa Entrega: ${formatCurrency(o.deliveryFee)}` : '',
        `TOTAL: ${formatCurrency(o.total)}`,
        `Pagamento: ${o.paymentPending ? 'NO FINAL (BALCÃO)' : o.paymentMethod.toUpperCase()}`,
      ].filter(Boolean);
      return lines.join('\n');
    }

    const c = payload;
    return [
      `RAFFINHA LANCHES - ${c.title}`,
      `Emitido em: ${c.dateLabel} | Resp: ${c.closedByName}`,
      `Entregador/Local: ${c.motoboyName}`,
      `Pedidos (${c.orderNumbers.length}): ${c.orderNumbers.map((n) => `#${n}`).join(', ')}`,
      `Bruto: ${formatCurrency(c.grossSales)}`,
      `Taxas Entrega: ${formatCurrency(c.deliveryFeesTotal)}`,
      `Custo Insumos: ${formatCurrency(c.totalIngredientsCost)}`,
      ...(c.manualAdjustmentTotal
        ? [`Alterações Caixa: ${formatCurrency(c.manualAdjustmentTotal)}`]
        : []),
      `Gastos Motoboy: ${formatCurrency(c.motoboyCompanyExpenses + c.motoboyPocketExpenses)}`,
      `Total Final Caixa: ${formatCurrency(c.netCashTotal)}`,
    ].join('\n');
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainTextSummary());
      setCopiedReceiptText(true);
      window.setTimeout(() => setCopiedReceiptText(false), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadPrintableHtml = () => {
    const sheetHtml = printSheetRef.current?.innerHTML || '';
    const pageRule =
      effectivePrintMode === 'thermal58'
        ? '@page { size: 58mm auto; margin: 2mm; } body { max-width: 56mm; margin: 0 auto; font-family: monospace; font-size: 11px; padding: 3mm 2mm; }'
        : effectivePrintMode === 'thermal80'
        ? '@page { size: 80mm auto; margin: 2mm; } body { max-width: 76mm; margin: 0 auto; font-family: monospace; font-size: 12px; padding: 4mm 3mm; }'
        : '@page { size: A4; margin: 12mm; } body { max-width: 190mm; margin: 0 auto; font-family: system-ui, sans-serif; font-size: 12px; padding: 10mm; }';

    const fullHtml = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>${
      payload.type === 'order' ? `Cupom Pedido #${payload.order.orderNumber}` : payload.title
    }</title>
<style>
${pageRule}
* { box-sizing: border-box; }
table { width: 100%; border-collapse: collapse; margin-top: 6px; }
th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
.flex { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.text-center { text-align: center; }
.text-right { text-align: right; }
.font-bold, .font-extrabold { font-weight: 700; }
.border-b { border-bottom: 1px dashed #64748b; padding-bottom: 6px; margin-bottom: 6px; }
.border-t { border-top: 1px dashed #64748b; padding-top: 6px; margin-top: 6px; }
img { max-width: 140px; height: auto; display: block; margin: 6px auto; }
@media print { .no-print-bar { display: none !important; } }
</style>
</head>
<body>
<div class="no-print-bar" style="margin-bottom:10px;text-align:right;">
  <button onclick="window.print()" style="padding:6px 12px;font-weight:700;cursor:pointer;">Imprimir Agora</button>
</div>
${sheetHtml}
<script>window.addEventListener('load',function(){setTimeout(function(){window.print();},250);});</script>
</body>
</html>`;

    const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      payload.type === 'order'
        ? `cupom_pedido_${payload.order.orderNumber}.html`
        : `fechamento_caixa_rafinha.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderOrderThermalBody = (order: Order, copyIndex = 1, totalCopies = 1) => {
    const isPixPaid =
      Boolean(order.pixPaid) ||
      (order.paymentMethod === 'pix' &&
        order.status !== 'pendente' &&
        order.status !== 'cancelado');

    return (
      <div
        className={`font-mono ${
          isCompactThermal ? 'text-[10px]' : 'text-[11px]'
        } leading-snug text-slate-900 space-y-2`}
      >
        <div className="text-center border-b border-dashed border-slate-400 pb-2">
          <p className="font-extrabold text-sm tracking-wide">RAFFINHA LANCHES</p>
          <p className="text-[10px]">
            Cupom Não Fiscal · {getPaperSizeLabel(printerConfig.paperSize)}
            {totalCopies > 1 ? ` · ${copyIndex}ª Via` : ''}
          </p>
          <p className="text-[10px]">{formatDateTime(order.createdAt)}</p>
        </div>

        <div className="border-b border-dashed border-slate-400 pb-1.5">
          <p className="font-extrabold text-xs">
            PEDIDO #{order.orderNumber}{' '}
            {order.fulfillmentType === 'balcao'
              ? order.tableNumber
                ? `· MESA ${order.tableNumber}`
                : '· BALCÃO'
              : '· DELIVERY'}
          </p>
        </div>

        <div className="border-b border-dashed border-slate-400 pb-2 space-y-1.5">
          <p className="font-bold uppercase text-[10px]">Itens do Pedido</p>
          {order.items.map((it, idx) => (
            <div key={idx} className="space-y-0.5">
              <div className="flex justify-between gap-2 font-bold">
                <span>
                  {it.quantity}x {it.name}
                </span>
                <span className="shrink-0">{formatCurrency(it.totalPrice)}</span>
              </div>
              {it.removedIngredients.length > 0 && (
                <p className="text-[10px] pl-2">
                  - Sem: {it.removedIngredients.join(', ')}
                </p>
              )}
              {it.addedExtras.length > 0 && (
                <p className="text-[10px] pl-2">
                  + Extras: {it.addedExtras.map((e) => e.name).join(', ')}
                </p>
              )}
              {it.notes && <p className="text-[10px] pl-2">Obs: {it.notes}</p>}
            </div>
          ))}
        </div>

        {order.notes && order.notes.trim() && (
          <div className="border-b border-dashed border-slate-400 pb-2">
            <p className="font-bold uppercase text-[10px]">Obs. do Pedido</p>
            <p className="text-[10px] break-words">{order.notes}</p>
          </div>
        )}

        <div className="border-b border-dashed border-slate-400 pb-2 space-y-1">
          <p>Cliente: {order.customerName}</p>
          {order.customerPhone && <p>Tel: {order.customerPhone}</p>}
          <p>Local: {order.deliveryAddress}</p>
          {order.motoboyName && <p>Motoboy: {order.motoboyName}</p>}

          {addressQrDataUrl && (
            <div className="pt-2 flex flex-col items-center text-center">
              <img
                src={addressQrDataUrl}
                alt={`QR Code rota para ${order.deliveryAddress}`}
                className="w-32 h-32 mx-auto border border-slate-300 bg-white p-1.5 object-contain block"
              />
              <p className="text-[9px] text-slate-600 mt-1">
                Escaneie o QR Code para abrir rota no Maps
              </p>
              <p className="text-[9px] font-bold text-slate-800 mt-0.5 break-words max-w-[68mm]">
                {buildMapsDestinationFromAddress(order.deliveryAddress)}
              </p>
            </div>
          )}
        </div>

        <div className="border-b border-dashed border-slate-400 pb-2 space-y-0.5">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatCurrency(order.subtotal)}</span>
          </div>
          {order.deliveryFee > 0 && (
            <div className="flex justify-between">
              <span>Taxa de Entrega</span>
              <span>{formatCurrency(order.deliveryFee)}</span>
            </div>
          )}
          <div className="flex justify-between font-extrabold text-xs pt-1">
            <span>TOTAL</span>
            <span>{formatCurrency(order.total)}</span>
          </div>
        </div>

        <div className="space-y-0.5">
          <p>
            Pagamento:{' '}
            <strong>
              {order.paymentPending
                ? 'NO FINAL (BALCÃO)'
                : order.paymentMethod.toUpperCase()}
            </strong>
            {order.paymentMethod === 'pix' && (
              <span> ({isPixPaid ? 'PAGO' : 'AGUARDANDO'})</span>
            )}
          </p>
          {order.paymentMethod === 'dinheiro' && order.needsChange && (
            <p className="font-bold">
              Troco p/ {formatCurrency(order.changeFor)}: levar{' '}
              {formatCurrency(order.changeAmount)}
            </p>
          )}
        </div>

        <div className="text-center border-t border-dashed border-slate-400 pt-2 text-[10px]">
          <p>Obrigado pela preferência!</p>
        </div>
      </div>
    );
  };

  const renderClosingPdfBody = (
    closing: Extract<PrintPayload, { type: 'closing' }>
  ) => (
    <div className="space-y-4 text-slate-900">
      <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase text-[#23388F]">
            Raffinha Lanches
          </p>
          <h3 className="text-xl font-extrabold">{closing.title}</h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Emitido em {closing.dateLabel} · Responsável: {closing.closedByName}
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs text-slate-500 font-semibold">Entregador</span>
          <p className="text-sm font-extrabold">{closing.motoboyName}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl border border-slate-300 bg-slate-50">
          <span className="text-slate-600 font-semibold">Bruto Pedidos</span>
          <p className="text-base font-extrabold font-mono-num mt-0.5">
            {formatCurrency(closing.grossSales)}
          </p>
        </div>
        <div className="p-3 rounded-xl border border-slate-300 bg-slate-50">
          <span className="text-slate-600 font-semibold">Custo Insumos</span>
          <p className="text-base font-extrabold font-mono-num text-amber-800 mt-0.5">
            - {formatCurrency(closing.totalIngredientsCost)}
          </p>
        </div>
        <div className="p-3 rounded-xl border border-slate-300 bg-slate-50">
          <span className="text-slate-600 font-semibold">Gastos Motoboy</span>
          <p className="text-base font-extrabold font-mono-num text-[#E11D23] mt-0.5">
            -{' '}
            {formatCurrency(
              closing.motoboyCompanyExpenses + closing.motoboyPocketExpenses
            )}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Caixa: {formatCurrency(closing.motoboyCompanyExpenses)} · Bolso:{' '}
            {formatCurrency(closing.motoboyPocketExpenses)}
          </p>
        </div>
        <div className="p-3 rounded-xl border-2 border-emerald-600 bg-emerald-50">
          <span className="text-emerald-900 font-bold">Total Final Caixa</span>
          <p className="text-base font-extrabold font-mono-num text-emerald-700 mt-0.5">
            {formatCurrency(closing.netCashTotal)}
          </p>
          {typeof closing.manualAdjustmentTotal === 'number' &&
            closing.manualAdjustmentTotal !== 0 && (
              <p className="text-[10px] text-emerald-900 mt-0.5">
                Ajustes caixa: {closing.manualAdjustmentTotal > 0 ? '+' : ''}
                {formatCurrency(closing.manualAdjustmentTotal)}
              </p>
            )}
        </div>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-xs font-extrabold uppercase text-slate-700">
          Pedidos Incluídos ({closing.orderNumbers.length})
        </h4>
        <p className="text-xs font-mono-num bg-slate-50 border border-slate-200 rounded-xl p-2.5">
          {closing.orderNumbers.length > 0
            ? closing.orderNumbers.map((n) => `#${n}`).join(', ')
            : 'Nenhum pedido vinculado'}
        </p>
      </div>

      {closing.orders && closing.orders.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-extrabold uppercase text-slate-700">
            Detalhamento dos Pedidos
          </h4>
          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-bold">
                <th className="py-1.5 px-2.5">Pedido</th>
                <th className="py-1.5 px-2.5">Cliente</th>
                <th className="py-1.5 px-2.5">Pagamento</th>
                <th className="py-1.5 px-2.5 text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {closing.orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-1.5 px-2.5 font-mono-num font-bold">
                    #{o.orderNumber}
                  </td>
                  <td className="py-1.5 px-2.5">{o.customerName}</td>
                  <td className="py-1.5 px-2.5 uppercase">{o.paymentMethod}</td>
                  <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                    {formatCurrency(o.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {closing.ingredientsConsumed.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-extrabold uppercase text-slate-700">
            Insumos Gastos do Estoque
          </h4>
          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-bold">
                <th className="py-1.5 px-2.5">Insumo</th>
                <th className="py-1.5 px-2.5 text-right">Qtd Gasta</th>
                <th className="py-1.5 px-2.5 text-right">Custo Estimado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {closing.ingredientsConsumed.map((ing) => (
                <tr key={ing.inventoryItemId}>
                  <td className="py-1.5 px-2.5">{ing.name}</td>
                  <td className="py-1.5 px-2.5 text-right font-mono-num">
                    {formatStockQuantity(ing.totalAmount, ing.unit)}
                  </td>
                  <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                    {formatCurrency(ing.totalCost)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {closing.notes && (
        <div className="text-xs border-t border-slate-200 pt-2">
          <strong>Observações:</strong> {closing.notes}
        </div>
      )}
    </div>
  );

  const renderPrintableContent = () => {
    if (payload.type === 'closing') {
      return renderClosingPdfBody(payload);
    }
    if (printerConfig.copies === 2) {
      return (
        <div className="space-y-5">
          {renderOrderThermalBody(payload.order, 1, 2)}
          <div className="border-t-2 border-dashed border-slate-500 pt-4">
            <p className="text-center font-mono text-[10px] font-bold tracking-widest uppercase text-slate-500 mb-3">
              --- 2ª VIA ---
            </p>
            {renderOrderThermalBody(payload.order, 2, 2)}
          </div>
        </div>
      );
    }
    return renderOrderThermalBody(payload.order, 1, 1);
  };

  const content = renderPrintableContent();

  const pageSizeCss =
    effectivePrintMode === 'thermal58'
      ? '@page { size: 58mm auto; margin: 0; }'
      : effectivePrintMode === 'thermal80'
      ? '@page { size: 80mm auto; margin: 0; }'
      : '@page { size: A4; margin: 10mm; }';

  const printLabel =
    payload.type === 'order'
      ? `Imprimir (${getPaperSizeLabel(printerConfig.paperSize)})`
      : 'Imprimir / Salvar PDF';

  return (
    <>
      {/* On-screen preview modal */}
      <div className="rafinha-no-print fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
        <div
          className={`bg-white rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh] w-full ${
            payload.type === 'order' && !showPrinterSetup
              ? 'max-w-md'
              : 'max-w-3xl'
          }`}
        >
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900 truncate">
                {payload.type === 'order'
                  ? `Pré-visualização — Pedido #${payload.order.orderNumber}`
                  : 'Pré-visualização Resumo PDF / Impressão'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Impressora padrão: <strong className="text-slate-700">{printerConfig.printerName}</strong> ·{' '}
                {getPaperSizeLabel(
                  payload.type === 'order' ? printerConfig.paperSize : 'a4'
                )}
                {payload.type === 'order'
                  ? ` · ${printerConfig.copies} ${printerConfig.copies === 1 ? 'via' : 'vias'}`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto bg-slate-100/70 space-y-4">
            {printBlockedHint && !showPrinterSetup && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-950 space-y-1">
                    <p className="font-extrabold">
                      O painel de pré-visualização bloqueou a janela nativa de impressão
                    </p>
                    <p className="leading-relaxed">
                      Navegadores bloqueiam o comando direto de impressão quando o sistema está aberto dentro de uma janela incorporada (iframe). Use uma das opções abaixo para imprimir normalmente na sua impressora:
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir em Nova Guia para Imprimir
                  </a>
                  <button
                    type="button"
                    onClick={handleDownloadPrintableHtml}
                    className="px-3.5 py-2 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Baixar Cupom (.html)
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="px-3.5 py-2 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedReceiptText ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        Texto Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar Texto
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {showPrinterSetup ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                  <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Settings2 className="w-4 h-4 text-[#23388F]" />
                    Cadastrar / Configurar Impressora Padrão
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowPrinterSetup(false)}
                    className="text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
                  >
                    Voltar ao Cupom
                  </button>
                </div>
                <PrinterSettingsForm
                  compact
                  onSaved={() => {
                    setPrinterConfig(getPrinterConfig());
                    setShowPrinterSetup(false);
                  }}
                />
              </div>
            ) : (
              <div
                className={`bg-white border border-slate-200 rounded-2xl p-5 mx-auto shadow-xs ${
                  payload.type === 'order'
                    ? printerConfig.paperSize === '58mm'
                      ? 'max-w-[58mm]'
                      : printerConfig.paperSize === '80mm'
                      ? 'max-w-[78mm]'
                      : 'w-full'
                    : 'w-full'
                }`}
              >
                {content}
              </div>
            )}
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPrinterSetup((v) => !v)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  showPrinterSetup
                    ? 'bg-[#23388F] text-white border-[#23388F]'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                {showPrinterSetup ? 'Ver Cupom' : 'Configurar Impressora'}
              </button>
              <button
                type="button"
                onClick={handleDownloadPrintableHtml}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                title="Baixar arquivo pronto para abrir e imprimir no navegador"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar .HTML
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={triggerSafePrint}
                className="px-5 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                {printLabel}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated print-only sheet portaled outside .rafinha-no-print */}
      {typeof document !== 'undefined' &&
        createPortal(
          <>
            <style>{pageSizeCss}</style>
            <div ref={printSheetRef} className="rafinha-print-only rafinha-print-sheet">
              {content}
            </div>
          </>,
          document.body
        )}
    </>
  );
};
