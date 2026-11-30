/**
 * Calculs des VU-mètres, sans Angular ni WebAudio : fonctions pures, testables avec de simples tableaux.
 * Tous les niveaux sont en dBFS (0 dB = amplitude maximale numérique).
 */

/** Bas de l'échelle : en dessous, on considère le signal comme silencieux. */
export const MIN_DB = -60;
export const MAX_DB = 0;
/** Seuil du voyant de saturation, mesuré sur le pic d'échantillon (pas sur le RMS). */
export const CLIP_DB = -0.5;
/** Constantes de temps du lissage : montée rapide, descente lente (comportement d'un VU-mètre). */
export const ATTACK_MS = 15;
export const RELEASE_MS = 300;
/** Indicateur de crête : maintenu 1 s, puis redescend de 20 dB par seconde. */
export const PEAK_HOLD_MS = 1000;
export const PEAK_FALL_DB_PER_S = 20;
/** Voyant de saturation allumé 1,5 s après le dernier dépassement. */
export const CLIP_HOLD_MS = 1500;

/** État interne d'un canal entre deux images. */
export interface MeterState {
  level: number;
  peak: number;
  // Instant (ms) jusqu'auquel la crête reste figée.
  peakUntil: number;
  // Instant (ms) jusqu'auquel le voyant de saturation reste allumé.
  clipUntil: number;
}

/** Ce qu'affiche un canal : niveau et crête en dB, voyant de saturation. */
export interface ChannelLevel {
  level: number;
  peak: number;
  clip: boolean;
}

export interface VuLevels {
  left: ChannelLevel;
  right: ChannelLevel;
}

export const SILENT_METER: MeterState = { level: MIN_DB, peak: MIN_DB, peakUntil: 0, clipUntil: 0 };
export const SILENT_CHANNEL: ChannelLevel = { level: MIN_DB, peak: MIN_DB, clip: false };
export const SILENT_LEVELS: VuLevels = { left: SILENT_CHANNEL, right: SILENT_CHANNEL };

/** Moyenne quadratique des échantillons : l'« énergie » perçue, plus stable que le pic. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/** Plus grande amplitude absolue : sert à détecter la saturation. */
export function samplePeak(samples: Float32Array): number {
  let max = 0;
  for (const sample of samples) max = Math.max(max, Math.abs(sample));
  return max;
}

/** Amplitude (0..1) → dBFS = 20·log10(amplitude), borné entre -60 et 0 dB. Silence (0) → -60 dB. */
export function toDb(amplitude: number): number {
  if (!(amplitude > 0)) return MIN_DB;
  return Math.min(MAX_DB, Math.max(MIN_DB, 20 * Math.log10(amplitude)));
}

/**
 * Lissage exponentiel : on parcourt une fraction 1 - e^(-dt/τ) de l'écart à chaque image.
 * τ = ATTACK_MS si le niveau monte, RELEASE_MS s'il descend. Indépendant de la fréquence d'affichage.
 */
export function smoothLevel(previous: number, target: number, dtMs: number): number {
  const tau = target > previous ? ATTACK_MS : RELEASE_MS;
  return previous + (target - previous) * (1 - Math.exp(-Math.max(0, dtMs) / tau));
}

/** Une image : nouveau niveau lissé, crête maintenue puis descendante, voyant de saturation. */
export function stepMeter(state: MeterState, samples: Float32Array, dtMs: number, now: number): MeterState {
  const level = smoothLevel(state.level, toDb(rms(samples)), dtMs);
  let { peak, peakUntil, clipUntil } = state;

  if (level >= peak) {
    // Nouvelle crête : elle reste affichée PEAK_HOLD_MS.
    peak = level;
    peakUntil = now + PEAK_HOLD_MS;
  } else if (now >= peakUntil) {
    // Délai écoulé : la crête redescend doucement, sans passer sous le niveau.
    peak = Math.max(level, peak - (PEAK_FALL_DB_PER_S * dtMs) / 1000);
  }

  if (toDb(samplePeak(samples)) >= CLIP_DB) clipUntil = now + CLIP_HOLD_MS;
  return { level, peak, peakUntil, clipUntil };
}

/** État interne → valeurs affichées à l'instant `now`. */
export function toChannelLevel(state: MeterState, now: number): ChannelLevel {
  return { level: state.level, peak: state.peak, clip: now < state.clipUntil };
}

/** dB → position 0..1 sur l'échelle (linéaire en dB : -30 dB au milieu). */
export function dbToRatio(db: number): number {
  return Math.min(1, Math.max(0, (db - MIN_DB) / (MAX_DB - MIN_DB)));
}
