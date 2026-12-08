const SOUND_PREF_KEY = 'rafinha_sound_alerts_enabled';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {
      // Ignore autoplay blocks until user gesture
    });
  }
  return sharedAudioCtx;
}

export function isSoundAlertsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_PREF_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setSoundAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage error
  }
  if (enabled) {
    getAudioContext();
  }
}

function playToneSequence(notes: { freq: number; delay: number; duration: number; type?: OscillatorType }[]): void {
  if (!isSoundAlertsEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  for (const n of notes) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);

      gain.gain.setValueAtTime(0.0001, now + n.delay);
      gain.gain.exponentialRampToValueAtTime(0.16, now + n.delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.delay);
      osc.stop(now + n.delay + n.duration + 0.02);
    } catch {
      // Ignore WebAudio scheduling errors
    }
  }
}

export function playOrderAlertSound(): void {
  playToneSequence([
    { freq: 659.25, delay: 0, duration: 0.14, type: 'triangle' },
    { freq: 880.0, delay: 0.15, duration: 0.16, type: 'triangle' },
    { freq: 1046.5, delay: 0.32, duration: 0.24, type: 'triangle' },
  ]);
}

export function playMessageAlertSound(): void {
  playToneSequence([
    { freq: 523.25, delay: 0, duration: 0.11, type: 'sine' },
    { freq: 659.25, delay: 0.12, duration: 0.18, type: 'sine' },
  ]);
}

export function playNotificationChime(): void {
  playToneSequence([
    { freq: 587.33, delay: 0, duration: 0.12, type: 'sine' },
    { freq: 783.99, delay: 0.13, duration: 0.18, type: 'sine' },
  ]);
}
