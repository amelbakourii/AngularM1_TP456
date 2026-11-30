/**
 * Avatar sans photo : initiale du nom sur une couleur stable (toujours la même pour un nom donné).
 * Fonctions pures, testées.
 */

/** Première lettre du nom, en majuscule (« léa » → « L ») ; « ? » si le nom est vide. */
export function initialOf(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase('fr') : '?';
}

/**
 * Teinte (0-359) calculée depuis le nom : deux personnes se distinguent d'un coup d'œil,
 * et la couleur d'une personne ne change pas d'une page à l'autre.
 */
export function hueOf(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  return hash;
}
