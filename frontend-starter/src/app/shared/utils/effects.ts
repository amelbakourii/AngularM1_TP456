/**
 * Calculs des effets audio (filtre, distorsion, delay, reverb), sans Angular ni WebAudio :
 * fonctions pures, testables avec de simples nombres et tableaux.
 */

/** Espace insécable : l'unité ne passe jamais seule à la ligne (comme dans range.ts). */
const NBSP = ' ';

export type FilterType = 'lowpass' | 'highpass' | 'bandpass';
export type EffectName = 'filter' | 'distortion' | 'delay' | 'reverb';

export interface FilterSettings {
  enabled: boolean;
  type: FilterType;
  /** Fréquence de coupure (passe-bas, passe-haut) ou centrale (passe-bande), en Hz. */
  cutoff: number;
  /** BiquadFilterNode.Q : pic de résonance à la coupure (passe-bas/haut), finesse de la bande (passe-bande). */
  resonance: number;
}

export interface DistortionSettings {
  enabled: boolean;
  /** Intensité 0..1 de la saturation. */
  drive: number;
  /** Part du son distordu 0..1 (0 = son d'origine, 1 = 100 % distordu). */
  mix: number;
}

export interface DelaySettings {
  enabled: boolean;
  /** Écart entre deux échos, en secondes. */
  time: number;
  /** Part de chaque écho renvoyée dans le delay 0..MAX_FEEDBACK : nombre d'échos audibles. */
  feedback: number;
  mix: number;
}

export interface ReverbSettings {
  enabled: boolean;
  /** Durée de la queue de reverb (temps pour descendre de 60 dB), en secondes. */
  duration: number;
  mix: number;
}

export interface EffectsSettings {
  filter: FilterSettings;
  distortion: DistortionSettings;
  delay: DelaySettings;
  reverb: ReverbSettings;
}

export interface Range {
  min: number;
  max: number;
  step: number;
}

/**
 * Plages des réglages. Le feedback s'arrête à 0,9 : à 1, chaque écho serait aussi fort que le
 * précédent et le delay ne s'éteindrait jamais (au-delà, le volume monterait sans fin).
 */
export const EFFECT_RANGES = {
  cutoff: { min: 20, max: 20_000, step: 1 },
  resonance: { min: 0.5, max: 20, step: 0.1 },
  drive: { min: 0, max: 1, step: 0.01 },
  mix: { min: 0, max: 1, step: 0.01 },
  delayTime: { min: 0.01, max: 1, step: 0.01 },
  feedback: { min: 0, max: 0.9, step: 0.01 },
  reverbDuration: { min: 0.5, max: 6, step: 0.1 },
} as const satisfies Record<string, Range>;

export const MAX_FEEDBACK = EFFECT_RANGES.feedback.max;

export const FILTER_TYPES: readonly { id: FilterType; label: string }[] = [
  { id: 'lowpass', label: 'Passe-bas' },
  { id: 'highpass', label: 'Passe-haut' },
  { id: 'bandpass', label: 'Passe-bande' },
];

/**
 * Valeurs de départ : tous les effets éteints (son d'origine), mais réglés pour qu'on entende
 * tout de suite la différence en les allumant (passe-bas à 2 kHz, écho de 350 ms…).
 */
export const DEFAULT_EFFECTS: EffectsSettings = {
  filter: { enabled: false, type: 'lowpass', cutoff: 2000, resonance: 1 },
  distortion: { enabled: false, drive: 0.5, mix: 1 },
  delay: { enabled: false, time: 0.35, feedback: 0.4, mix: 0.35 },
  reverb: { enabled: false, duration: 2.5, mix: 0.3 },
};

/** Copie indépendante des valeurs par défaut (jamais d'objet partagé modifié par erreur). */
export function defaultEffects(): EffectsSettings {
  return structuredClone(DEFAULT_EFFECTS);
}

// --- Mix dry/wet

/**
 * Gains des deux voies d'un effet : son d'origine (dry) et son traité (wet).
 * Mélange à puissance constante (dry² + wet² = 1) : à 50 %, le volume perçu ne creuse pas,
 * contrairement à un mélange linéaire (0,5 + 0,5) qui paraît plus faible au milieu.
 * Effet éteint : dry = 1, wet = 0, sans toucher aux nœuds (pas de clic).
 */
export function mixGains(enabled: boolean, mix: number): { dry: number; wet: number } {
  if (!enabled) return { dry: 1, wet: 0 };
  const angle = (clamp(mix, 0, 1) * Math.PI) / 2;
  // cos(π/2) vaut 6e-17 et non 0 : arrondi pour des valeurs exactes aux extrémités.
  const tidy = (n: number) => (Math.abs(n) < 1e-9 ? 0 : n);
  return { dry: tidy(Math.cos(angle)), wet: tidy(Math.sin(angle)) };
}

// --- Distorsion

/** drive 0..1 → raideur k de la courbe (0 = droite, 50 = saturation forte). */
export const MAX_DRIVE_K = 50;
/** Nombre de points de la courbe : assez pour une forme lisse, la WebAudio API interpole entre eux. */
export const CURVE_SAMPLES = 2048;

/** Saturation douce y = (1 + k)·x / (1 + k·|x|) : linéaire à k = 0, toujours entre -1 et 1. */
export function shape(x: number, k: number): number {
  return ((1 + k) * x) / (1 + k * Math.abs(x));
}

/**
 * Courbe du WaveShaperNode : entrée -1..1 → sortie. Saturation douce plutôt qu'un écrêtage
 * dur (min/max) : les crêtes s'arrondissent progressivement, le son est plus chaud et moins agressif.
 * Symétrique (impaire) : pas de décalage continu ajouté au signal.
 */
export function distortionCurve(drive: number, samples = CURVE_SAMPLES): Float32Array<ArrayBuffer> {
  const k = clamp(drive, 0, 1) * MAX_DRIVE_K;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = samples > 1 ? (i * 2) / (samples - 1) - 1 : 0;
    curve[i] = shape(x, k);
  }
  return curve;
}

/** Niveau d'un morceau typique (≈ -12 dBFS) : référence de la compensation de volume. */
const MAKEUP_REFERENCE = 0.25;

/**
 * Gain de compensation de la distorsion : la saturation amplifie fortement les passages calmes
 * (pente 1 + k près de zéro), donc le son distordu serait bien plus fort que l'original.
 * On mesure le RMS d'une sinusoïde de référence avant et après la courbe, et on corrige l'écart :
 * allumer la distorsion change le timbre, pas le volume.
 */
export function distortionMakeup(drive: number): number {
  const k = clamp(drive, 0, 1) * MAX_DRIVE_K;
  const points = 256;
  let input = 0;
  let output = 0;
  for (let i = 0; i < points; i++) {
    const x = MAKEUP_REFERENCE * Math.sin((2 * Math.PI * i) / points);
    input += x * x;
    output += shape(x, k) ** 2;
  }
  return output > 0 ? Math.sqrt(input / output) : 1;
}

// --- Reverb

/** -60 dB = amplitude ÷ 1000 : ln(1000) ≈ 6,91, d'où l'enveloppe e^(-6,91·t / durée). */
const DECAY_60_DB = Math.log(1000);

/**
 * Réponse impulsionnelle d'une salle, générée par le code (pas de fichier à télécharger) :
 * bruit blanc dont l'amplitude décroît exponentiellement jusqu'à -60 dB à `duration`.
 * Un bruit différent par canal (stéréo décorrélée) : la reverb paraît large, pas au centre.
 *
 * @param random source de hasard, remplaçable dans les tests pour un résultat prévisible
 */
export function impulseResponse(
  duration: number,
  sampleRate: number,
  channels = 2,
  random: () => number = Math.random,
): Float32Array<ArrayBuffer>[] {
  const length = Math.max(1, Math.round(clamp(duration, 0, EFFECT_RANGES.reverbDuration.max) * sampleRate));
  return Array.from({ length: channels }, () => {
    const data = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      data[i] = (random() * 2 - 1) * Math.exp((-DECAY_60_DB * i) / length);
    }
    return data;
  });
}

// --- Validation des données sauvegardées

/**
 * Réglages lus dans le localStorage → réglages valides. Une ancienne sauvegarde (sans effets),
 * une valeur absente, hors plage ou d'un mauvais type est remplacée par la valeur par défaut.
 */
export function sanitizeEffects(raw: unknown): EffectsSettings {
  const data = asRecord(raw);
  const filter = asRecord(data['filter']);
  const distortion = asRecord(data['distortion']);
  const delay = asRecord(data['delay']);
  const reverb = asRecord(data['reverb']);
  const d = DEFAULT_EFFECTS;
  const r = EFFECT_RANGES;
  const type = FILTER_TYPES.some((t) => t.id === filter['type']) ? (filter['type'] as FilterType) : d.filter.type;

  return {
    filter: {
      enabled: filter['enabled'] === true,
      type,
      cutoff: number(filter['cutoff'], r.cutoff, d.filter.cutoff),
      resonance: number(filter['resonance'], r.resonance, d.filter.resonance),
    },
    distortion: {
      enabled: distortion['enabled'] === true,
      drive: number(distortion['drive'], r.drive, d.distortion.drive),
      mix: number(distortion['mix'], r.mix, d.distortion.mix),
    },
    delay: {
      enabled: delay['enabled'] === true,
      time: number(delay['time'], r.delayTime, d.delay.time),
      feedback: number(delay['feedback'], r.feedback, d.delay.feedback),
      mix: number(delay['mix'], r.mix, d.delay.mix),
    },
    reverb: {
      enabled: reverb['enabled'] === true,
      duration: number(reverb['duration'], r.reverbDuration, d.reverb.duration),
      mix: number(reverb['mix'], r.mix, d.reverb.mix),
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Nombre valide ramené dans la plage ; sinon la valeur par défaut. */
function number(value: unknown, range: Range, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, range.min, range.max) : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// --- Affichage (texte visible et aria-valuetext)

/** 850 → « 850 Hz », 1000 → « 1 kHz », 12 500 → « 12,5 kHz ». */
export function formatFrequency(hz: number): string {
  if (hz < 1000) return `${Math.round(hz)}${NBSP}Hz`;
  const khz = Math.round(hz / 100) / 10;
  return `${String(khz).replace('.', ',')}${NBSP}kHz`;
}

/** 0,35 → « 35 % ». */
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}${NBSP}%`;
}

/** 0,35 s → « 350 ms ». */
export function formatMs(seconds: number): string {
  return `${Math.round(seconds * 1000)}${NBSP}ms`;
}

/** 2,5 → « 2,5 s ». */
export function formatSeconds(seconds: number): string {
  return `${(Math.round(seconds * 10) / 10).toFixed(1).replace('.', ',')}${NBSP}s`;
}

/** Facteur Q, une décimale : 1 → « 1,0 ». */
export function formatQ(q: number): string {
  return (Math.round(q * 10) / 10).toFixed(1).replace('.', ',');
}
