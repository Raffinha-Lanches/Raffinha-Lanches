import { FinanceSettings, StoreDaySchedule, WeekdayIndex } from '../types';

export const UI_WEEKDAY_ORDER: WeekdayIndex[] = [1, 2, 3, 4, 5, 6, 0];

export const WEEKDAY_NAMES_FULL: Record<WeekdayIndex, string> = {
  0: 'Domingo',
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
};

export const WEEKDAY_NAMES_SHORT: Record<WeekdayIndex, string> = {
  0: 'Dom',
  1: 'Seg',
  2: 'Ter',
  3: 'Qua',
  4: 'Qui',
  5: 'Sex',
  6: 'Sáb',
};

export const DEFAULT_OPENING_HOURS: StoreDaySchedule[] = UI_WEEKDAY_ORDER.map((day) => ({
  day,
  enabled: true,
  openTime: '18:00',
  closeTime: day === 5 || day === 6 ? '00:30' : '23:30',
}));

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeHHMM(value: string): boolean {
  return TIME_RE.test(value.trim());
}

export function sanitizeTimeHHMM(value: unknown, fallback: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (TIME_RE.test(trimmed)) return trimmed;
  }
  return fallback;
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = TIME_RE.exec(hhmm.trim());
  if (!match) return 0;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

export function isOvernightShift(openTime: string, closeTime: string): boolean {
  const openMin = parseTimeToMinutes(openTime);
  const closeMin = parseTimeToMinutes(closeTime);
  return closeMin < openMin;
}

export function normalizeOpeningHours(raw?: StoreDaySchedule[]): StoreDaySchedule[] {
  const byDay = new Map<WeekdayIndex, StoreDaySchedule>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry.day !== 'number') continue;
      const dayNum = entry.day as WeekdayIndex;
      if (dayNum < 0 || dayNum > 6 || !Number.isInteger(dayNum)) continue;
      const defaultEntry = DEFAULT_OPENING_HOURS.find((d) => d.day === dayNum)!;
      byDay.set(dayNum, {
        day: dayNum,
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : defaultEntry.enabled,
        openTime: sanitizeTimeHHMM(entry.openTime, defaultEntry.openTime),
        closeTime: sanitizeTimeHHMM(entry.closeTime, defaultEntry.closeTime),
      });
    }
  }

  return UI_WEEKDAY_ORDER.map((day) => {
    const found = byDay.get(day);
    if (found) return found;
    const def = DEFAULT_OPENING_HOURS.find((d) => d.day === day)!;
    return { ...def };
  });
}

export interface StoreOpenEvaluation {
  isOpen: boolean;
  mode: 'auto' | 'manual';
  statusHeadline: string;
  nextTransitionText: string;
  todaySummary: string;
  activeDay: StoreDaySchedule | null;
}

function findNextOpeningLabel(
  scheduleByDay: Map<WeekdayIndex, StoreDaySchedule>,
  currentDay: WeekdayIndex,
  currentMinutes: number
): string {
  for (let offset = 0; offset <= 7; offset++) {
    const checkDay = ((currentDay + offset) % 7) as WeekdayIndex;
    const entry = scheduleByDay.get(checkDay);
    if (!entry || !entry.enabled) continue;
    const openMin = parseTimeToMinutes(entry.openTime);

    if (offset === 0) {
      if (currentMinutes < openMin) {
        return `Abre hoje às ${entry.openTime}`;
      }
      continue;
    }

    if (offset === 1) {
      return `Abre amanhã às ${entry.openTime}`;
    }

    return `Abre ${WEEKDAY_NAMES_FULL[checkDay]} às ${entry.openTime}`;
  }

  return 'Nenhum dia ativo configurado na agenda';
}

export function evaluateStoreOpenStatus(
  settings: Pick<FinanceSettings, 'storeOpen' | 'autoScheduleEnabled' | 'openingHours'>,
  now: Date = new Date()
): StoreOpenEvaluation {
  const manualOpen = settings.storeOpen !== false;
  if (!settings.autoScheduleEnabled) {
    return {
      isOpen: manualOpen,
      mode: 'manual',
      statusHeadline: manualOpen
        ? 'Loja aberta (controle manual)'
        : 'Loja fechada (controle manual)',
      nextTransitionText: manualOpen
        ? 'Aceitando pedidos normalmente'
        : 'Pausada manualmente pelo administrador',
      todaySummary: manualOpen ? 'Modo manual ativo' : 'Fechada manualmente',
      activeDay: null,
    };
  }

  const normalized = normalizeOpeningHours(settings.openingHours);
  const scheduleByDay = new Map<WeekdayIndex, StoreDaySchedule>();
  for (const item of normalized) {
    scheduleByDay.set(item.day, item);
  }

  const currentDay = now.getDay() as WeekdayIndex;
  const yesterdayDay = ((currentDay + 6) % 7) as WeekdayIndex;
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const todayEntry = scheduleByDay.get(currentDay)!;
  const yesterdayEntry = scheduleByDay.get(yesterdayDay)!;

  const todaySummary = todayEntry.enabled
    ? `Hoje (${WEEKDAY_NAMES_SHORT[currentDay]}): ${todayEntry.openTime} às ${todayEntry.closeTime}`
    : `Hoje (${WEEKDAY_NAMES_SHORT[currentDay]}): Fechado`;

  // 1. Check if still inside yesterday's overnight shift (e.g., 18:00 -> 01:00)
  if (yesterdayEntry.enabled) {
    const yOpen = parseTimeToMinutes(yesterdayEntry.openTime);
    const yClose = parseTimeToMinutes(yesterdayEntry.closeTime);
    if (yClose < yOpen && currentMinutes < yClose) {
      return {
        isOpen: true,
        mode: 'auto',
        statusHeadline: 'Loja aberta (horário automático)',
        nextTransitionText: `Fecha às ${yesterdayEntry.closeTime} (madrugada)`,
        todaySummary,
        activeDay: yesterdayEntry,
      };
    }
  }

  // 2. Check today's schedule window
  if (todayEntry.enabled) {
    const tOpen = parseTimeToMinutes(todayEntry.openTime);
    const tClose = parseTimeToMinutes(todayEntry.closeTime);

    const isOpenNow =
      tOpen === tClose
        ? true
        : tClose > tOpen
        ? currentMinutes >= tOpen && currentMinutes < tClose
        : currentMinutes >= tOpen;

    if (isOpenNow) {
      return {
        isOpen: true,
        mode: 'auto',
        statusHeadline: 'Loja aberta (horário automático)',
        nextTransitionText:
          tOpen === tClose
            ? 'Atendimento 24h hoje'
            : tClose < tOpen
            ? `Fecha às ${todayEntry.closeTime} (madrugada)`
            : `Fecha hoje às ${todayEntry.closeTime}`,
        todaySummary,
        activeDay: todayEntry,
      };
    }
  }

  // 3. Closed right now -> find next opening window
  const nextOpening = findNextOpeningLabel(scheduleByDay, currentDay, currentMinutes);
  return {
    isOpen: false,
    mode: 'auto',
    statusHeadline: 'Loja fechada (horário automático)',
    nextTransitionText: nextOpening,
    todaySummary,
    activeDay: todayEntry.enabled ? todayEntry : null,
  };
}

export function formatWeeklyScheduleSummary(openingHours?: StoreDaySchedule[]): Array<{
  day: WeekdayIndex;
  shortLabel: string;
  fullLabel: string;
  enabled: boolean;
  hoursText: string;
}> {
  return normalizeOpeningHours(openingHours).map((entry) => ({
    day: entry.day,
    shortLabel: WEEKDAY_NAMES_SHORT[entry.day],
    fullLabel: WEEKDAY_NAMES_FULL[entry.day],
    enabled: entry.enabled,
    hoursText: entry.enabled ? `${entry.openTime} – ${entry.closeTime}` : 'Fechado',
  }));
}
