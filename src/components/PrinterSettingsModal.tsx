import React, { useEffect, useState } from 'react';
import { CheckCircle2, Printer, Save, Settings2, X } from 'lucide-react';
import {
  DEFAULT_PRINTER_CONFIG,
  getPaperSizeLabel,
  getPrinterConfig,
  PRINTER_CONFIG_EVENT,
  PrinterConfig,
  PrinterPaperSize,
  savePrinterConfig,
} from '../utils/printerConfig';
import { PrintPayload } from './ReceiptPrintModal';
import { Order } from '../types';

const PRESET_PRINTER_NAMES = [
  'Impressora Padrão do Sistema',
  'Elgin i9 / Cupom 80mm',
  'Bematech MP-4200 TH',
  'Epson TM-T20X',
  'Mini Térmica Bluetooth 58mm',
];

function buildTestPrintOrder(): Order {
  return {
    id: 'teste-impressao',
    orderNumber: 999,
    customerId: 'teste',
    customerName: 'Teste de Impressora Padrão',
    customerPhone: '(48) 99995-7755',
    fulfillmentType: 'balcao',
    tableNumber: 'TESTE',
    deliveryAddress: 'Retirada no Balcão — Teste de Impressora',
    items: [
      {
        menuItemId: 'teste-item',
        name: 'Xis Calabresa Prensado (Teste)',
        quantity: 1,
        unitPrice: 30,
        totalPrice: 30,
        isSoda: false,
        removedIngredients: [],
        addedExtras: [],
        recipeSnapshot: [],
        notes: '',
      },
    ],
    subtotal: 30,
    deliveryFee: 0,
    total: 30,
    estimatedProductionCost: 12,
    paymentMethod: 'pix',
    pixPaid: true,
    needsChange: false,
    changeFor: 0,
    changeAmount: 0,
    status: 'confirmado',
    hasSoda: false,
    sodaConfirmedByMotoboy: false,
    stockDeducted: false,
    sodaStockDeducted: false,
    notes: 'Cupom de teste para validar largura do papel e fila da impressora padrão.',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

interface PrinterSettingsFormProps {
  onSaved?: (config: PrinterConfig) => void;
  onTriggerTestPrint?: (payload: PrintPayload) => void;
  compact?: boolean;
}

export const PrinterSettingsForm: React.FC<PrinterSettingsFormProps> = ({
  onSaved,
  onTriggerTestPrint,
  compact = false,
}) => {
  const [config, setConfig] = useState<PrinterConfig>(() => getPrinterConfig());
  const [printerName, setPrinterName] = useState<string>(config.printerName);
  const [paperSize, setPaperSize] = useState<PrinterPaperSize>(config.paperSize);
  const [copies, setCopies] = useState<1 | 2>(config.copies);
  const [autoPrint, setAutoPrint] = useState<boolean>(config.autoPrint);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const sync = () => {
      const latest = getPrinterConfig();
      setConfig(latest);
      setPrinterName(latest.printerName);
      setPaperSize(latest.paperSize);
      setCopies(latest.copies);
      setAutoPrint(latest.autoPrint);
    };
    window.addEventListener(PRINTER_CONFIG_EVENT, sync);
    return () => window.removeEventListener(PRINTER_CONFIG_EVENT, sync);
  }, []);

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const saved = savePrinterConfig({
      printerName: printerName.trim() || DEFAULT_PRINTER_CONFIG.printerName,
      paperSize,
      copies,
      autoPrint,
    });
    setConfig(saved);
    setPrinterName(saved.printerName);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 3000);
    onSaved?.(saved);
  };

  const handleSaveAndTest = () => {
    const saved = savePrinterConfig({
      printerName: printerName.trim() || DEFAULT_PRINTER_CONFIG.printerName,
      paperSize,
      copies,
      autoPrint,
    });
    setConfig(saved);
    setPrinterName(saved.printerName);
    onSaved?.(saved);
    if (onTriggerTestPrint) {
      onTriggerTestPrint({
        type: 'order',
        order: buildTestPrintOrder(),
        autoPrint: true,
      });
    } else {
      window.print();
    }
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="p-3 rounded-xl bg-blue-50/80 border border-blue-200 text-xs text-slate-700 leading-relaxed">
        <p className="font-bold text-[#23388F] flex items-center gap-1.5">
          <Printer className="w-3.5 h-3.5 shrink-0" />
          Impressora Padrão Ativa: {config.printerName} ({getPaperSizeLabel(config.paperSize)} ·{' '}
          {config.copies} {config.copies === 1 ? 'via' : 'vias'})
        </p>
        <p className="mt-1 text-[11px] text-slate-600">
          O navegador envia o cupom direto para a impressora padrão selecionada no seu computador ou tablet na janela de impressão. Configure abaixo o modelo, papel e vias padrão desta estação.
        </p>
      </div>

      <div>
        <label className="block text-xs font-bold text-slate-700 mb-1">
          Nome / Identificação da Impressora Padrão
        </label>
        <input
          type="text"
          value={printerName}
          onChange={(e) => setPrinterName(e.target.value)}
          placeholder="Ex: Elgin i9 / Cupom Térmico Caixa"
          maxLength={80}
          className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#23388F]"
        />
        <div className="flex flex-wrap gap-1.5 mt-2">
          {PRESET_PRINTER_NAMES.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setPrinterName(preset);
                if (preset.includes('58mm')) setPaperSize('58mm');
                else if (preset.includes('80mm')) setPaperSize('80mm');
              }}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                printerName === preset
                  ? 'bg-[#23388F] text-white border-[#23388F]'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Largura do Papel / Formato
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: '80mm', label: '80mm' },
                { id: '58mm', label: '58mm' },
                { id: 'a4', label: 'A4' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPaperSize(opt.id)}
                className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                  paperSize === opt.id
                    ? 'bg-[#23388F] text-white border-[#23388F]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Vias por Cupom
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {([1, 2] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => setCopies(count)}
                className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                  copies === count
                    ? 'bg-[#23388F] text-white border-[#23388F]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {count === 1 ? '1 Via' : '2 Vias'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
        <input
          type="checkbox"
          checked={autoPrint}
          onChange={(e) => setAutoPrint(e.target.checked)}
          className="w-4 h-4 rounded accent-[#23388F]"
        />
        <span className="text-xs font-semibold text-slate-800">
          Imprimir automaticamente ao confirmar pedido ou encerrar mesa
        </span>
      </label>

      {savedNotice && (
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          Impressora padrão salva com sucesso neste dispositivo!
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={handleSaveAndTest}
          className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5 text-[#23388F]" />
          Salvar e Testar Impressão
        </button>
        <button
          type="button"
          onClick={() => handleSave()}
          className="px-4 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
        >
          <Save className="w-3.5 h-3.5" />
          Salvar Impressora Padrão
        </button>
      </div>
    </div>
  );
};

interface PrinterSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onTriggerTestPrint?: (payload: PrintPayload) => void;
}

export const PrinterSettingsModal: React.FC<PrinterSettingsModalProps> = ({
  open,
  onClose,
  onTriggerTestPrint,
}) => {
  if (!open) return null;

  return (
    <div className="rafinha-no-print fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl overflow-hidden shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-[#23388F]" />
            Cadastrar / Configurar Impressora Padrão
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          <PrinterSettingsForm
            onTriggerTestPrint={(payload) => {
              onClose();
              onTriggerTestPrint?.(payload);
            }}
          />
        </div>
      </div>
    </div>
  );
};
