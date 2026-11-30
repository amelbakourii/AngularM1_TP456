/**
 * Calculs de la balance et de l'égaliseur, sans Angular ni WebAudio : fonctions pures,
 * testables avec de simples tableaux.
 */
import { defaultEffects, EffectsSettings, sanitizeEffects } from './effects';

/** Gain de chaque bande : ±12 dB, plage habituelle d'un égaliseur grand public. */
export const MIN_GAIN = -12;
export const MAX_GAIN = 12;

export interface EqBand {
  /** Fréquence centrale (cloche) ou de coupure (plateau), en Hz. */
  frequency: number;
  type: BiquadFilterType;
  /** Libellé sous le slider, lu aussi par les lecteurs d'écran (« 1 kHz » plutôt que « 1k »). */
  label: string;
}

/**
 * Bandes d'octave normalisées (ISO 266) de 63 Hz à 16 kHz : chaque bande est une octave
 * au-dessus de la précédente. Elles sont donc régulièrement espacées sur une échelle logarithmique,
 * comme l'oreille perçoit les hauteurs, et couvrent tout le spectre musical utile en 9 sliders
 * (assez peu pour tenir sur un écran de téléphone).
 * Première bande en plateau grave (lowshelf), dernière en plateau aigu (highshelf) : elles agissent
 * sur tout ce qui est en dessous / au-dessus, au lieu de laisser retomber l'extrême grave et l'air.
 */
export const EQ_BANDS: readonly EqBand[] = [
  { frequency: 63, type: 'lowshelf', label: '63 Hz' },
  { frequency: 125, type: 'peaking', label: '125 Hz' },
  { frequency: 250, type: 'peaking', label: '250 Hz' },
  { frequency: 500, type: 'peaking', label: '500 Hz' },
  { frequency: 1000, type: 'peaking', label: '1 kHz' },
  { frequency: 2000, type: 'peaking', label: '2 kHz' },
  { frequency: 4000, type: 'peaking', label: '4 kHz' },
  { frequency: 8000, type: 'peaking', label: '8 kHz' },
  { frequency: 16_000, type: 'highshelf', label: '16 kHz' },
];

/**
 * Facteur Q des bandes en cloche, pour une largeur d'une octave : Q = √2 / (2 − 1) ≈ 1,41.
 * Deux bandes voisines se croisent alors vers -3 dB : en montant deux sliders voisins, la courbe
 * reste lisse (pas de creux entre eux) sans que chaque bande déborde trop sur ses voisines.
 * Pour les plateaux (lowshelf/highshelf), la WebAudio API ignore Q.
 */
export const EQ_Q = Math.SQRT2;

export type PresetId = 'flat' | 'bass' | 'vocal' | 'treble' | 'loudness';

export interface EqPreset {
  id: PresetId;
  label: string;
  gains: readonly number[];
}

/** Un gain par bande, dans l'ordre de EQ_BANDS. */
export const EQ_PRESETS: readonly EqPreset[] = [
  { id: 'flat', label: 'Plat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // Graves renforcés, médiums intacts.
  { id: 'bass', label: 'Basses +', gains: [6, 5, 3, 1, 0, 0, 0, 0, 0] },
  // Présence de la voix (1-4 kHz) mise en avant, graves un peu allégés.
  { id: 'vocal', label: 'Voix', gains: [-2, -1, 0, 2, 4, 4, 2, 0, -1] },
  { id: 'treble', label: 'Aigus +', gains: [0, 0, 0, 0, 0, 1, 3, 5, 6] },
  // Courbe en V : compense la perte de graves et d'aigus de l'oreille à faible volume.
  { id: 'loudness', label: 'Loudness', gains: [5, 3, 0, -1, -2, -1, 0, 3, 5] },
];

export const FLAT_GAINS: readonly number[] = EQ_PRESETS[0].gains;

/** Preset dont les gains correspondent exactement, ou null (réglage personnalisé). */
export function matchPreset(gains: readonly number[]): PresetId | null {
  const preset = EQ_PRESETS.find((p) => p.gains.length === gains.length && p.gains.every((g, i) => g === gains[i]));
  return preset?.id ?? null;
}

export function presetGains(id: PresetId): number[] {
  return [...(EQ_PRESETS.find((p) => p.id === id) ?? EQ_PRESETS[0]).gains];
}

/**
 * Réponse globale de filtres en série : les amplitudes (linéaires) se multiplient,
 * donc les gains en dB s'additionnent. Renvoie un gain en dB par fréquence.
 *
 * @param magnitudes une réponse par filtre (getFrequencyResponse : 1 = inchangé, 2 ≈ +6 dB)
 */
export function combineResponses(magnitudes: readonly ArrayLike<number>[]): Float32Array<ArrayBuffer> {
  const length = magnitudes[0]?.length ?? 0;
  const total = new Float32Array(length).fill(1);
  for (const magnitude of magnitudes) {
    for (let i = 0; i < length; i++) total[i] *= magnitude[i];
  }
  // Amplitude → dB ; un zéro (ne devrait pas arriver avec ces filtres) donnerait -Infinity.
  return total.map((m) => (m > 0 ? 20 * Math.log10(m) : MIN_GAIN * 2));
}

/** Fréquences réparties sur une échelle logarithmique (axe horizontal de la courbe). */
export function logFrequencies(count: number, min = 20, max = 20_000): Float32Array<ArrayBuffer> {
  const frequencies = new Float32Array(count);
  for (let i = 0; i < count; i++) frequencies[i] = min * (max / min) ** (count > 1 ? i / (count - 1) : 0);
  return frequencies;
}

/** Balance -1..1 → « L 30 », « C », « R 30 » (pourcentage arrondi). */
export function formatBalance(pan: number): string {
  const percent = Math.round(pan * 100);
  if (percent === 0) return 'C';
  return percent < 0 ? `L ${-percent}` : `R ${percent}`;
}

/** Gain → « +3 dB », « 0 dB », « -4,5 dB » (signe explicite : on voit tout de suite boost ou coupure). */
export function formatGain(gain: number): string {
  const text = String(Math.abs(gain)).replace('.', ',');
  return `${gain > 0 ? '+' : gain < 0 ? '-' : ''}${text} dB`;
}

export interface AudioSettings {
  /** StereoPannerNode.pan : -1 = tout à gauche, 0 = centre, 1 = tout à droite. */
  balance: number;
  /** Un gain (dB) par bande de EQ_BANDS. */
  gains: number[];
  /** Égaliseur contourné : gains ramenés à 0 dB pour comparer avec le son d'origine. */
  bypass: boolean;
  /** Filtre, distorsion, delay et reverb (voir effects.ts). */
  effects: EffectsSettings;
  /** Fond animé WebGL qui réagit à la musique (sinon dégradé statique). */
  animatedBackground: boolean;
}

/** Réglages par défaut, dans un nouvel objet à chaque appel (jamais de tableau partagé modifié par erreur). */
export function defaultSettings(): AudioSettings {
  return { balance: 0, gains: [...FLAT_GAINS], bypass: false, effects: defaultEffects(), animatedBackground: true };
}

/**
 * Réglages lus dans le localStorage → réglages valides. Les données peuvent être corrompues,
 * modifiées à la main ou issues d'une ancienne version (autre nombre de bandes) : on garde
 * ce qui est valide, on remplace le reste par la valeur par défaut.
 */
export function sanitizeSettings(raw: unknown): AudioSettings {
  const data = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const balance = typeof data['balance'] === 'number' && Number.isFinite(data['balance']) ? data['balance'] : 0;
  const rawGains = data['gains'];
  const gains =
    Array.isArray(rawGains) && rawGains.length === EQ_BANDS.length
      ? rawGains.map((g) => (typeof g === 'number' && Number.isFinite(g) ? clampGain(g) : 0))
      : [...FLAT_GAINS];
  return {
    balance: Math.min(1, Math.max(-1, balance)),
    gains,
    bypass: data['bypass'] === true,
    // Sauvegarde d'avant la mission 13 (sans effets) : effets par défaut, tous éteints.
    effects: sanitizeEffects(data['effects']),
    // Activé sauf refus explicite : une ancienne sauvegarde (sans ce champ) a le fond animé.
    animatedBackground: data['animatedBackground'] !== false,
  };
}

export function clampGain(gain: number): number {
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, gain));
}
