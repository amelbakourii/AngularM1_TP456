/**
 * Énergie des graves, médiums et aigus, et détection des coups, pour le fond animé.
 * Sans Angular ni WebAudio : fonctions pures, testables avec de simples tableaux
 * (comme getByteFrequencyData en remplit).
 */

export interface Energies {
  /** Grosse caisse, basse : font « pulser » le fond. */
  bass: number;
  /** Voix, guitare, claviers : accélèrent le mouvement des nappes. */
  mid: number;
  /** Cymbales, souffle : font scintiller le fond. */
  treble: number;
  /** Moyenne des trois : luminosité générale. */
  level: number;
}

export const SILENT_ENERGIES: Energies = { bass: 0, mid: 0, treble: 0, level: 0 };

/** Bandes en Hz [début, fin[. Les graves s'arrêtent à 150 Hz pour ne garder que l'impact du kick et de la basse. */
export const ENERGY_BANDS = {
  bass: [20, 150],
  mid: [150, 2000],
  treble: [2000, 12_000],
} as const satisfies Record<string, readonly [number, number]>;

/**
 * En dessous de ce niveau (0..1), on considère qu'il n'y a « rien » : sans ce seuil, le bruit de fond
 * et le grave continu d'un morceau masterisé fort garderaient le fond toujours allumé, sans pulsation.
 */
export const ENERGY_FLOOR = 0.3;
/** Lissage : montée rapide (on voit le coup de batterie), descente plus lente (pas de clignotement). */
export const ENERGY_ATTACK_MS = 50;
export const ENERGY_RELEASE_MS = 350;

/**
 * Moyenne (0..1) des bandes FFT entre minHz et maxHz. Au moins une bande, même si la plage
 * est plus étroite qu'une bande FFT.
 *
 * @param data octets 0..255 (getByteFrequencyData : déjà en dB, minDecibels → 0, maxDecibels → 255)
 */
export function bandEnergy(data: ArrayLike<number>, sampleRate: number, minHz: number, maxHz: number): number {
  if (data.length === 0 || sampleRate <= 0) return 0;
  const binHz = sampleRate / 2 / data.length;
  const start = Math.min(data.length - 1, Math.max(0, Math.floor(minHz / binHz)));
  const end = Math.min(data.length, Math.max(start + 1, Math.ceil(maxHz / binHz)));
  let sum = 0;
  for (let i = start; i < end; i++) sum += data[i];
  return sum / (end - start) / 255;
}

/** Niveau brut → 0..1 au-dessus du seuil : 0 tant qu'on est sous ENERGY_FLOOR. */
export function aboveFloor(value: number, floor = ENERGY_FLOOR): number {
  return Math.min(1, Math.max(0, (value - floor) / (1 - floor)));
}

/** Spectre d'une image → énergies des trois bandes et niveau général. */
export function computeEnergies(data: ArrayLike<number>, sampleRate: number): Energies {
  const band = ([min, max]: readonly [number, number]) => aboveFloor(bandEnergy(data, sampleRate, min, max));
  const bass = band(ENERGY_BANDS.bass);
  const mid = band(ENERGY_BANDS.mid);
  const treble = band(ENERGY_BANDS.treble);
  return { bass, mid, treble, level: (bass + mid + treble) / 3 };
}

/**
 * Détection des coups : un morceau moderne est mixé fort et presque constant (les graves restent
 * vers 80 % en permanence). Le niveau seul varie donc peu ; ce qui se voit, c'est l'écart entre
 * l'instant et la moyenne récente : un kick fait monter les graves au-dessus de leur moyenne.
 */
/** Moyenne glissante des graves sur ~0,6 s : la référence « normale » du morceau. */
export const BEAT_AVERAGE_MS = 600;
/** Écart (sur 0..1) au-dessus de la moyenne qui donne un coup maximal (beat = 1). */
export const BEAT_RANGE = 0.1;
/**
 * Retombée d'un coup : mesurée sur un vrai kick à 120 BPM, 180 ms laissait encore 0,3 entre deux kicks
 * (contraste faible) ; avec 110 ms, le fond retombe presque à zéro avant le coup suivant.
 */
export const BEAT_RELEASE_MS = 110;
/**
 * Écart minimal entre deux coups : 350 ms, soit au plus 2,9 flashs par seconde. Au-delà de 3 flashs
 * par seconde, un flash sur une grande surface peut déclencher une crise d'épilepsie photosensible
 * (WCAG 2.3.1). Une double grosse caisse ou un morceau à 200 BPM ne dépassent donc jamais ce seuil.
 */
export const BEAT_MIN_INTERVAL_MS = 350;
/** Un kick monte sur 2 ou 3 images : pendant ce temps, c'est le même coup qui continue de monter. */
export const BEAT_RISE_MS = 80;
/**
 * Intensité minimale d'un nouveau coup. Sans ce seuil, les infimes variations d'un passage stable
 * comptaient comme des coups et relançaient le délai de 350 ms, ce qui pouvait bloquer le vrai kick suivant.
 */
export const BEAT_TRIGGER = 0.3;

export interface Reaction {
  /** Niveaux lissés des trois bandes. */
  energies: Energies;
  /** Moyenne glissante des graves bruts (0..1). */
  bassAverage: number;
  /** Coup en cours : 1 au moment du kick, puis retombe à 0. */
  beat: number;
  /** Temps écoulé depuis le début du dernier coup accepté (ms). */
  sinceBeat: number;
}

export const SILENT_REACTION: Reaction = {
  energies: SILENT_ENERGIES,
  bassAverage: 0,
  beat: 0,
  sinceBeat: Number.POSITIVE_INFINITY,
};

/**
 * Une image : niveaux lissés, moyenne des graves mise à jour, coup détecté ou en train de retomber.
 *
 * @param data spectre de l'image, ou null (pas de morceau branché : tout retombe doucement)
 */
export function stepReaction(
  previous: Reaction,
  data: ArrayLike<number> | null,
  sampleRate: number,
  dtMs: number,
): Reaction {
  const dt = Math.max(0, dtMs);
  const target = data ? computeEnergies(data, sampleRate) : SILENT_ENERGIES;
  const bass = data ? bandEnergy(data, sampleRate, ENERGY_BANDS.bass[0], ENERGY_BANDS.bass[1]) : 0;
  // Comparé à la moyenne d'AVANT cette image : le coup n'est pas « dilué » par lui-même.
  const hit = Math.min(1, Math.max(0, (bass - previous.bassAverage) / BEAT_RANGE));
  const decayed = previous.beat * Math.exp(-dt / BEAT_RELEASE_MS);
  const since = previous.sinceBeat + dt;
  // Nouveau coup seulement 350 ms après le précédent ; juste après, c'est le même coup qui monte encore.
  const fresh = since >= BEAT_MIN_INTERVAL_MS;
  const rising = since < BEAT_RISE_MS;
  const accepted = hit > decayed && ((fresh && hit >= BEAT_TRIGGER) || rising);
  return {
    energies: smoothEnergies(previous.energies, target, dt),
    bassAverage: previous.bassAverage + (bass - previous.bassAverage) * (1 - Math.exp(-dt / BEAT_AVERAGE_MS)),
    beat: accepted ? hit : decayed,
    sinceBeat: accepted && fresh ? 0 : since,
  };
}

/**
 * Lissage exponentiel de chaque énergie, indépendant de la fréquence d'images :
 * on parcourt une fraction 1 - e^(-dt/τ) de l'écart (τ = attaque si ça monte, relâchement sinon).
 */
export function smoothEnergies(previous: Energies, target: Energies, dtMs: number): Energies {
  const step = (from: number, to: number) => {
    const tau = to > from ? ENERGY_ATTACK_MS : ENERGY_RELEASE_MS;
    return from + (to - from) * (1 - Math.exp(-Math.max(0, dtMs) / tau));
  };
  return {
    bass: step(previous.bass, target.bass),
    mid: step(previous.mid, target.mid),
    treble: step(previous.treble, target.treble),
    level: step(previous.level, target.level),
  };
}
