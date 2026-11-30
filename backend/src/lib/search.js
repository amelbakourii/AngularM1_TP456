/*
 * Recherche de pistes : fonctions pures, testées sans base de données.
 *
 * Principe : chaque piste garde un champ `searchText` (titre + nom de fichier, en minuscules,
 * sans accents). Le texte cherché est normalisé de la même façon, échappé, puis cherché
 * « contient » : « blu » trouve « Blues », « ete » trouve « Été ».
 * Un index texte MongoDB a été écarté : il ne trouve que des mots entiers.
 */
import mongoose from "mongoose";

/** Au-delà, la requête est refusée (400) : personne ne tape 100 caractères pour chercher un morceau. */
export const MAX_QUERY_LENGTH = 100;

/** Périmètres de recherche : tout, mes pistes, pistes publiques, pistes partagées avec moi (mission 20). */
export const SEARCH_SCOPES = Object.freeze(["all", "mine", "public", "shared"]);

/**
 * Texte → forme comparable : minuscules, accents retirés (é → e, ç → c), espaces regroupés.
 * NFD sépare chaque lettre de son accent ; on supprime ensuite les accents (diacritiques).
 */
export function normalize(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Texte cherchable d'une piste : titre et nom du fichier d'origine. */
export function searchTextOf(track) {
  return normalize(`${track.title ?? ""} ${track.originalName ?? ""}`);
}

/**
 * Échappe les caractères spéciaux des expressions régulières : « (live) » ou « a+b » sont
 * cherchés tels quels. Sans cela, une saisie pourrait casser la requête ou la rendre très lente.
 */
export function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Paramètres reçus (req.query) → paramètres validés.
 * @returns {{ q: string, scope: string, page: number, limit: number } | { error: string }}
 */
export function parseSearchQuery(query) {
  const raw = typeof query?.q === "string" ? query.q : "";
  if (raw.length > MAX_QUERY_LENGTH) {
    return { error: `Recherche trop longue (${MAX_QUERY_LENGTH} caractères maximum)` };
  }
  const scope = query?.scope ?? "all";
  if (!SEARCH_SCOPES.includes(scope)) {
    return { error: `Périmètre invalide : attendu ${SEARCH_SCOPES.join(", ")}` };
  }
  const page = Math.max(1, Number(query?.page) || 1);
  const limit = Math.min(20, Math.max(1, Number(query?.limit) || 10));
  return { q: normalize(raw), scope, page, limit };
}

/**
 * Filtre MongoDB d'une recherche, construit à partir de valeurs déjà validées.
 * Une piste privée d'un autre utilisateur n'est incluse que si elle figure dans `sharedIds`
 * (pistes partagées avec moi par un ami, calculées par la route).
 *
 * @param {string} q texte normalisé (vide = tout le périmètre)
 * @param {string} scope un des SEARCH_SCOPES
 * @param {string} userId utilisateur connecté (JWT)
 * @param {Array} [sharedIds] identifiants des pistes partagées avec lui
 */
export function buildSearchFilter(q, scope, userId, sharedIds = []) {
  const ownerId = new mongoose.Types.ObjectId(String(userId));
  const shared = { _id: { $in: sharedIds } };
  const byScope = {
    mine: { ownerId },
    public: { visibility: "public" },
    shared,
    all: { $or: [{ ownerId }, { visibility: "public" }, shared] },
  }[scope];
  if (!byScope) throw new Error(`Périmètre inconnu : ${scope}`);
  if (!q) return byScope;
  return { ...byScope, searchText: { $regex: escapeRegex(q) } };
}
