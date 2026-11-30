/**
 * Logique de valeur des widgets de réglage (knob, slider), sans Angular ni DOM :
 * fonctions pures, testables avec de simples nombres.
 */

/** Échelle de la course : linéaire, ou logarithmique (fréquences : 20 → 200 Hz occupe autant que 2 → 20 kHz). */
export type Scale = 'linear' | 'log';

export interface RangeOptions {
  min: number;
  max: number;
  step: number;
  scale?: Scale;
}

/** PageUp / PageDown : 10 pas d'un coup (recommandation WAI-ARIA pour un slider). */
export const PAGE_STEPS = 10;
/** En échelle log, un « pas » clavier ou molette vaut 1 % de la course (et non `step`, trop petit vers le haut). */
export const LOG_STEP_RATIO = 0.01;

/** Ramène une valeur dans [min, max]. NaN → min ; ±Infinity → la borne correspondante. */
export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Nombre de décimales d'un nombre (0.01 → 2, 5 → 0, 1e-3 → 3) : précision d'arrondi du pas. */
export function decimalsOf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const [mantissa, exponent] = value.toExponential().split('e');
  const digits = (mantissa.split('.')[1] ?? '').length;
  return Math.max(0, digits - Number(exponent));
}

/**
 * Arrondit au pas le plus proche, compté depuis min (min 1, pas 2 → 1, 3, 5…).
 * L'arrondi final à la précision du pas évite les 0.30000000000000004 des flottants.
 */
export function snap(value: number, min: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(value)) return value;
  const snapped = min + Math.round((value - min) / step) * step;
  // + 0 : transforme -0 en 0 (sinon l'affichage donnerait « -0 »).
  return Number(snapped.toFixed(Math.max(decimalsOf(step), decimalsOf(min)))) + 0;
}

/** Valeur valide pour le widget : bornée et arrondie au pas. */
export function normalize(value: number, { min, max, step }: RangeOptions): number {
  // Bornée avant et après l'arrondi : max reste atteignable même si (max - min) n'est pas un multiple du pas.
  return clamp(snap(clamp(value, min, max), min, step), min, max);
}

/** L'échelle log n'a de sens que pour une plage strictement positive (log(0) n'existe pas). */
export function isLog({ min, max, scale }: RangeOptions): boolean {
  return scale === 'log' && min > 0 && max > min;
}

/** Valeur → position sur la course (0 = min, 1 = max). */
export function valueToRatio(value: number, options: RangeOptions): number {
  const { min, max } = options;
  if (!(max > min)) return 0;
  const v = clamp(value, min, max);
  const ratio = isLog(options) ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  return clamp(ratio, 0, 1);
}

/** Position sur la course (0..1) → valeur, non arrondie au pas. */
export function ratioToValue(ratio: number, options: RangeOptions): number {
  const { min, max } = options;
  const r = clamp(ratio, 0, 1);
  return isLog(options) ? min * (max / min) ** r : min + r * (max - min);
}

/**
 * Valeur après `steps` crans (flèches : ±1, PageUp/PageDown : ±10, Home/End : ±Infinity).
 * En log, on avance sur la course plutôt qu'en valeur ; si le pas est plus gros que ce cran,
 * on avance quand même d'un pas, pour qu'une touche ait toujours un effet.
 */
export function nudge(value: number, steps: number, options: RangeOptions): number {
  const current = normalize(value, options);
  if (!isLog(options)) return normalize(current + steps * options.step, options);
  const next = normalize(ratioToValue(valueToRatio(current, options) + steps * LOG_STEP_RATIO, options), options);
  return next !== current ? next : normalize(current + Math.sign(steps) * options.step, options);
}

/** Touche → nombre de crans (clavier WAI-ARIA d'un slider), null si la touche ne règle rien. */
export function keyToSteps(key: string): number | null {
  switch (key) {
    case 'ArrowUp':
    case 'ArrowRight':
      return 1;
    case 'ArrowDown':
    case 'ArrowLeft':
      return -1;
    case 'PageUp':
      return PAGE_STEPS;
    case 'PageDown':
      return -PAGE_STEPS;
    case 'Home':
      return -Infinity;
    case 'End':
      return Infinity;
    default:
      return null;
  }
}

/**
 * Origine du remplissage : 0 pour une plage « bipolaire » (balance -100..100, gain -12..12 dB),
 * pour que l'arc parte du centre ; sinon le minimum.
 */
export function originRatio(options: RangeOptions): number {
  return options.min < 0 && options.max > 0 && !isLog(options) ? valueToRatio(0, options) : 0;
}

/** Course du knob : 270°, de -135° (en bas à gauche) à +135° (en bas à droite) ; 0° = midi. */
export const KNOB_START_ANGLE = -135;
export const KNOB_SWEEP = 270;

/** Position 0..1 → angle en degrés (0° = midi, sens des aiguilles d'une montre). */
export function ratioToAngle(ratio: number, start = KNOB_START_ANGLE, sweep = KNOB_SWEEP): number {
  return start + clamp(ratio, 0, 1) * sweep;
}

/** Point du cercle (cx, cy, r) à l'angle donné (0° = midi). */
export function polar(cx: number, cy: number, r: number, angle: number): { x: number; y: number } {
  const radians = (angle * Math.PI) / 180;
  return { x: cx + r * Math.sin(radians), y: cy - r * Math.cos(radians) };
}

/**
 * Chemin SVG d'un arc de cercle de `from` à `to` (degrés, sens horaire).
 * Chaîne vide si l'arc est nul : rien à dessiner (valeur égale à l'origine).
 */
export function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const [a, b] = from <= to ? [from, to] : [to, from];
  if (b - a < 0.01) return '';
  const start = polar(cx, cy, r, a);
  const end = polar(cx, cy, r, b);
  // large-arc = 1 au-delà d'un demi-tour ; sweep = 1 : sens horaire.
  const large = b - a > 180 ? 1 : 0;
  const round = (n: number) => Number(n.toFixed(2));
  return `M ${round(start.x)} ${round(start.y)} A ${r} ${r} 0 ${large} 1 ${round(end.x)} ${round(end.y)}`;
}

/**
 * Affichage par défaut : « -6 dB », « 0,5 s », « 440 Hz ».
 * Virgule décimale française ; espace insécable pour que l'unité ne passe jamais seule à la ligne.
 */
export function formatValue(value: number, unit = '', decimals = 0): string {
  const text = (Number(value.toFixed(decimals)) + 0).toFixed(decimals).replace('.', ',');
  return unit ? `${text} ${unit}` : text;
}
