const MUTE_KEY = 'outpost_sfx_muted';

let ctx: AudioContext | null = null;
let muted = typeof window !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined' || muted) return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

export function isSfxMuted(): boolean {
  return muted;
}

export function setSfxMuted(next: boolean): void {
  muted = next;
  if (typeof window !== 'undefined') {
    localStorage.setItem(MUTE_KEY, next ? '1' : '0');
  }
}

function tone(
  audio: AudioContext,
  freq: number,
  duration: number,
  opts: {
    type?: OscillatorType;
    gain?: number;
    delay?: number;
    slideTo?: number;
    filterHz?: number;
  } = {},
) {
  const start = audio.currentTime + (opts.delay ?? 0);
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  const filter = audio.createBiquadFilter();

  osc.type = opts.type ?? 'triangle';
  osc.frequency.setValueAtTime(freq, start);
  if (opts.slideTo) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slideTo), start + duration);
  }

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(opts.filterHz ?? 3200, start);

  const peak = opts.gain ?? 0.08;
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.linearRampToValueAtTime(peak, start + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(filter);
  filter.connect(amp);
  amp.connect(audio.destination);

  osc.start(start);
  osc.stop(start + duration + 0.01);
}

/** Crisp tactile UI button / tab click */
export function playClick() {
  const audio = getCtx();
  if (!audio) return;
  tone(audio, 640, 0.045, { type: 'triangle', gain: 0.06, slideTo: 420, filterHz: 2400 });
}

/** Classic retro two-tone coin / x402 / Hedera chime */
export function playCoin() {
  const audio = getCtx();
  if (!audio) return;
  tone(audio, 987.77, 0.07, { type: 'square', gain: 0.045, filterHz: 2800 });
  tone(audio, 1318.51, 0.18, { type: 'square', gain: 0.045, delay: 0.065, filterHz: 3000 });
}

/** Rising 3-note triumph arpeggio (hex capture, mission settled, agent created) */
export function playSuccess() {
  const audio = getCtx();
  if (!audio) return;
  tone(audio, 523.25, 0.09, { type: 'triangle', gain: 0.08, delay: 0 });
  tone(audio, 659.25, 0.09, { type: 'triangle', gain: 0.08, delay: 0.075 });
  tone(audio, 783.99, 0.12, { type: 'triangle', gain: 0.09, delay: 0.15 });
  tone(audio, 1046.5, 0.22, { type: 'square', gain: 0.045, delay: 0.22, filterHz: 3200 });
}

/** Subtle telemetry ping (agent decision, epoch tick, mission posted) */
export function playNotify() {
  const audio = getCtx();
  if (!audio) return;
  tone(audio, 587.33, 0.06, { type: 'sine', gain: 0.055 });
  tone(audio, 880, 0.1, { type: 'triangle', gain: 0.05, delay: 0.055 });
}

/** Descending tactical warning tone (raid, contested, policy block, LLM error) */
export function playAlert() {
  const audio = getCtx();
  if (!audio) return;
  tone(audio, 330, 0.11, { type: 'sawtooth', gain: 0.055, slideTo: 240, filterHz: 1400 });
  tone(audio, 220, 0.18, { type: 'sawtooth', gain: 0.06, delay: 0.1, slideTo: 140, filterHz: 1200 });
}
