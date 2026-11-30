/*
 * Règle d'accès aux fichiers, écrite une seule fois et utilisée par toutes les routes.
 * Fonctions pures (aucun accès à MongoDB) : faciles à tester cas par cas.
 *
 * Lire (voir, écouter) un fichier est permis si l'utilisateur :
 *   - en est le propriétaire,
 *   - OU le fichier est public,
 *   - OU le fichier est partagé avec lui ET ils sont toujours amis.
 * Modifier, partager ou supprimer est réservé au propriétaire.
 *
 * Les routes répondent 404 (et non 403) quand l'accès est refusé : on ne révèle
 * pas l'existence d'un fichier privé.
 */

/** Valeurs possibles du champ `visibility` d'une piste. */
export const VISIBILITIES = Object.freeze(["private", "public"]);

/** Identifiant (ObjectId, document ou chaîne) → chaîne comparable. */
function idOf(value) {
  if (value == null) return "";
  return String(value._id ?? value);
}

/** Vrai si `userId` est le propriétaire de la piste. */
export function isOwner(track, userId) {
  return Boolean(track && userId) && idOf(track.ownerId) === idOf(userId);
}

/** Seul le propriétaire peut modifier, partager ou supprimer une piste. */
export function canManage(track, userId) {
  return isOwner(track, userId);
}

/**
 * Vrai si `userId` peut voir et écouter la piste.
 *
 * @param {object} track piste (au moins ownerId et visibility)
 * @param {string} userId identifiant de l'utilisateur connecté (JWT)
 * @param {object} [context] informations calculées par la route :
 *   sharedWithUser : la piste a été partagée avec cet utilisateur ;
 *   areFriends : le propriétaire et l'utilisateur sont toujours amis.
 */
export function canRead(track, userId, { sharedWithUser = false, areFriends = false } = {}) {
  if (!track || !userId) return false;
  if (isOwner(track, userId)) return true;
  if (track.visibility === "public") return true;
  // Un ancien ami perd l'accès même si le partage n'a pas encore été supprimé.
  return sharedWithUser && areFriends;
}
