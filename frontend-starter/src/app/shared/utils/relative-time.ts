/**
 * Date → texte relatif en français : « à l’instant », « il y a 5 minutes », « hier », « il y a 3 semaines ».
 * Intl.RelativeTimeFormat (natif du navigateur) gère les accords et « hier » (numeric: 'auto').
 * Fonction pure : `now` est un paramètre, pour des tests sans horloge.
 */
const FORMAT = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

export function relativeTime(date: string | Date, now: number = Date.now()): string {
  const seconds = Math.round((new Date(date).getTime() - now) / 1000);
  if (!Number.isFinite(seconds)) return '';
  if (Math.abs(seconds) < 45) return 'à l’instant';
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return FORMAT.format(Math.round(seconds / size), unit);
  }
  return FORMAT.format(Math.round(seconds / 60), 'minute');
}
