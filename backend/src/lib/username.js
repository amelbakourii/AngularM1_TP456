/*
 * Pseudo unique d'un utilisateur (ex. « lea_guitare ») : il permet de trouver la bonne personne
 * quand plusieurs ont le même nom. Fonctions pures, testées sans base de données.
 *
 * Règles : 3 à 20 caractères, lettres minuscules, chiffres, « _ » et « . », commence par une lettre.
 * Enregistré en minuscules : « Lea » et « lea » sont le même pseudo (pas de doublon par la casse).
 * L'unicité est garantie par un index unique MongoDB (voir models/User.js).
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_PATTERN = /^[a-z][a-z0-9_.]{2,19}$/;
export const USERNAME_RULE = "3 à 20 caractères : lettres minuscules, chiffres, « _ » ou « . », en commençant par une lettre";

/** Saisie → forme enregistrée : espaces retirés, « @ » initial retiré, minuscules. */
export function normalizeUsername(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
}

/**
 * Pseudo reçu → pseudo valide ou message d'erreur.
 * @returns {{ username: string } | { error: string }}
 */
export function parseUsername(raw) {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Le pseudo est obligatoire" };
  const username = normalizeUsername(raw);
  if (!USERNAME_PATTERN.test(username)) return { error: `Pseudo invalide : ${USERNAME_RULE}` };
  return { username };
}

/** Erreur MongoDB de doublon (index unique) → champ concerné, ou null. */
export function duplicateField(error) {
  if (error?.code !== 11000) return null;
  const keys = Object.keys(error.keyPattern ?? error.keyValue ?? {});
  return keys[0] ?? "inconnu";
}
