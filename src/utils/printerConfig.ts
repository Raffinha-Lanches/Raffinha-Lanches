export type PrinterPaperSize = '80mm' | '58mm' | 'a4';

export interface PrinterConfig {
  printerName: string;
  paperSize: PrinterPaperSize;
  copies: 1 | 2;
  autoPrint: boolean;
  configuredAt?: string;
}

const PRINTER_CONFIG_KEY = 'rafinha_printer_config_v1';
const AUTO_PRINT_KEY = 'rafinha_auto_print_receipt';
export const PRINTER_CONFIG_EVENT = 'rafinha-printer-config-changed';

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  printerName: 'Impressora Padrão do Sistema',
  paperSize: '80mm',
  copies: 1,
  autoPrint: false,
};

export function getPrinterConfig(): PrinterConfig {
  let legacyAutoPrint = false;
  try {
    legacyAutoPrint = localStorage.getItem(AUTO_PRINT_KEY) === 'true';
  } catch {
    legacyAutoPrint = false;
  }

  try {
    const raw = localStorage.getItem(PRINTER_CONFIG_KEY);
    if (!raw) {
      return {
        ...DEFAULT_PRINTER_CONFIG,
        autoPrint: legacyAutoPrint,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PrinterConfig>;
    const paperSize: PrinterPaperSize =
      parsed.paperSize === '58mm' || parsed.paperSize === 'a4' || parsed.paperSize === '80mm'
        ? parsed.paperSize
        : '80mm';
    const copies: 1 | 2 = parsed.copies === 2 ? 2 : 1;
    const printerName =
      typeof parsed.printerName === 'string' && parsed.printerName.trim()
        ? parsed.printerName.trim()
        : DEFAULT_PRINTER_CONFIG.printerName;
    const autoPrint =
      typeof parsed.autoPrint === 'boolean' ? parsed.autoPrint : legacyAutoPrint;

    return {
      printerName,
      paperSize,
      copies,
      autoPrint,
      configuredAt: typeof parsed.configuredAt === 'string' ? parsed.configuredAt : undefined,
    };
  } catch {
    return {
      ...DEFAULT_PRINTER_CONFIG,
      autoPrint: legacyAutoPrint,
    };
  }
}

export function savePrinterConfig(partial: Partial<PrinterConfig>): PrinterConfig {
  const current = getPrinterConfig();
  const next: PrinterConfig = {
    printerName:
      partial.printerName !== undefined
        ? partial.printerName.trim() || DEFAULT_PRINTER_CONFIG.printerName
        : current.printerName,
    paperSize: partial.paperSize ?? current.paperSize,
    copies: partial.copies === 2 ? 2 : partial.copies === 1 ? 1 : current.copies,
    autoPrint: partial.autoPrint !== undefined ? partial.autoPrint : current.autoPrint,
    configuredAt: partial.configuredAt ?? new Date().toISOString(),
  };

  try {
    localStorage.setItem(PRINTER_CONFIG_KEY, JSON.stringify(next));
    localStorage.setItem(AUTO_PRINT_KEY, next.autoPrint ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRINTER_CONFIG_EVENT, { detail: next }));
  }
  return next;
}

export function isAutoPrintEnabled(): boolean {
  return getPrinterConfig().autoPrint;
}

export function setAutoPrintEnabled(enabled: boolean): void {
  savePrinterConfig({ autoPrint: enabled });
}

export function getPaperSizeLabel(paperSize: PrinterPaperSize): string {
  if (paperSize === '58mm') return 'Térmica 58mm';
  if (paperSize === 'a4') return 'Folha A4';
  return 'Cupom 80mm';
}
