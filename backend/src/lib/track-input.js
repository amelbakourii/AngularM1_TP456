/*
 * Validation des données envoyées par le navigateur pour créer ou modifier une piste.
 * Fonctions pures : on ne fait jamais confiance à req.body, et ces règles sont testées
 * sans serveur ni base de données.
 */
import { VISIBILITIES } from "./access.js";

/** Longueur maximale d'un titre (au-delà, l'affichage et la recherche n'ont plus de sens). */
export const MAX_TITLE_LENGTH = 120;

/**
 * Visibilité reçue → valeur valide, ou null si absente.
 * @throws {Error} si la valeur est présente mais invalide
 */
export function parseVisibility(value) {
  if (value === undefined || value === null || value === "") return null;
  if (!VISIBILITIES.includes(value)) {
    throw new Error(`Visibilité invalide : attendu ${VISIBILITIES.join(" ou ")}`);
  }
  return value;
}

/**
 * Corps de PATCH /api/tracks/:id → modifications à appliquer.
 * Seuls `title` et `visibility` sont acceptés ; tout autre champ (ownerId, storedName…)
 * est ignoré, pour qu'un client ne puisse jamais changer le propriétaire ou le fichier.
 *
 * @returns {{ update: object } | { error: string }}
 */
export function parseTrackUpdate(body) {
  const data = typeof body === "object" && body !== null ? body : {};
  const update = {};

  if (data.title !== undefined) {
    const title = typeof data.title === "string" ? data.title.trim() : "";
    if (!title) return { error: "Le titre ne peut pas être vide" };
    if (title.length > MAX_TITLE_LENGTH) {
      return { error: `Titre trop long (${MAX_TITLE_LENGTH} caractères maximum)` };
    }
    update.title = title;
  }

  if (data.visibility !== undefined) {
    try {
      update.visibility = parseVisibility(data.visibility);
    } catch (error) {
      return { error: error.message };
    }
    if (update.visibility === null) return { error: "Visibilité invalide : attendu private ou public" };
  }

  if (Object.keys(update).length === 0) {
    return { error: "Rien à modifier : envoyer title et/ou visibility" };
  }
  return { update };
}
