/**
 * Calculs du visualiseur de spectre, sans Angular ni WebAudio : fonctions pures,
 * testables avec de simples tableaux (comme getByteFrequencyData en remplit).
 */

/** Plage affichée : en dessous de 20 Hz rien n'est audible, au-delà de 16 kHz les MP3 sont souvent coupés. */
export const MIN_FREQ = 20;
export const MAX_FREQ = 16_000;
/** Vitesse de retombée des pics : toute la hauteur en ~0,8 s. */
export const PEAK_FALL_PER_S = 1.25;
/** Au-delà (onglet en arrière-plan), l'écart entre deux images est plafonné : pas de saut brutal. */
export const MAX_FRAME_MS = 100;

/** Plage d'indices FFT [start, end[ regroupés dans une barre. */
export interface Band {
  start: number;
  end: number;
}

/**
 * Découpe 20 Hz → 16 kHz en `count` barres sur une échelle logarithmique :
 * chaque barre couvre le même rapport de fréquences (ex. ×1,23 pour 32 barres), comme l'oreille.
 * Sur une échelle linéaire, tout ce qui est sous 500 Hz (basse, grosse caisse, voix) tiendrait dans 1 ou 2 barres.
 *
 * @param binCount nombre de bandes FFT (analyser.frequencyBinCount = fftSize / 2)
 * @param sampleRate fréquence d'échantillonnage du contexte (44 100 ou 48 000 Hz)
 */
export function logBands(
  count: number,
  binCount: number,
  sampleRate: number,
  minFreq = MIN_FREQ,
  maxFreq = MAX_FREQ,
): Band[] {
  if (count <= 0 || binCount <= 0 || sampleRate <= 0) return [];
  // Largeur d'une bande FFT : de 0 Hz à Nyquist (sampleRate / 2) en binCount bandes.
  const binHz = sampleRate / 2 / binCount;
  const top = Math.min(maxFreq, sampleRate / 2);
  const bands: Band[] = [];
  let previousEnd = 0;
  for (let i = 0; i < count; i++) {
    const low = minFreq * (top / minFreq) ** (i / count);
    const high = minFreq * (top / minFreq) ** ((i + 1) / count);
    // Dans les graves, une barre peut être plus étroite qu'une bande FFT : chaque barre prend alors
    // au moins une bande, jamais la même que sa voisine (pas de barres jumelles). Ce petit décalage
    // se résorbe dès que les barres deviennent plus larges que les bandes (~50 Hz avec fftSize 4096).
    const start = Math.min(Math.max(Math.floor(low / binHz), previousEnd), binCount - 1);
    const end = Math.min(Math.max(start + 1, Math.round(high / binHz)), binCount);
    bands.push({ start, end });
    previousEnd = end;
  }
  return bands;
}

/**
 * Hauteur de chaque barre (0..1) : maximum des bandes FFT qu'elle regroupe.
 * Le maximum plutôt que la moyenne : une note isolée reste visible dans une barre large (aigus).
 * Les octets de getByteFrequencyData sont déjà en dB (minDecibels → 0, maxDecibels → 255).
 */
export function computeBars(data: ArrayLike<number>, bands: readonly Band[]): number[] {
  return bands.map(({ start, end }) => {
    let max = 0;
    for (let i = start; i < end && i < data.length; i++) max = Math.max(max, data[i]);
    return max / 255;
  });
}

/**
 * Pics au-dessus des barres : montent instantanément avec la barre, puis redescendent
 * à vitesse constante (PEAK_FALL_PER_S), quelle que soit la fréquence d'images de l'écran.
 *
 * @param dt temps écoulé depuis l'image précédente, en ms
 */
export function stepPeaks(previous: readonly number[], bars: readonly number[], dt: number): number[] {
  const fall = (Math.min(Math.max(dt, 0), MAX_FRAME_MS) / 1000) * PEAK_FALL_PER_S;
  return bars.map((bar, i) => Math.max(bar, (previous[i] ?? 0) - fall));
}
