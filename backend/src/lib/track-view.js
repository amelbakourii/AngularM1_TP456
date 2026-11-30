/*
 * Pistes des autres utilisateurs (recherche, récemment ajoutés, partages, activité) :
 * format de réponse commun, avec le nom du propriétaire.
 */
import { User } from "../models/User.js";

/**
 * Pourquoi l'utilisateur voit cette piste : il en est propriétaire, elle est publique,
 * ou elle lui a été partagée. Les routes ne renvoient que des pistes lisibles : une piste
 * privée d'un autre utilisateur est donc forcément partagée avec lui.
 */
export function accessOf(track, viewerId) {
  if (viewerId && String(track.ownerId) === String(viewerId)) return "owner";
  return track.visibility === "public" ? "public" : "shared";
}

/**
 * Piste lue avec .lean() → objet sûr pour le frontend. Liste blanche de champs :
 * storedName (nom sur le disque) et searchText ne sortent jamais.
 */
export function toTrackView(track, ownerName = null, viewerId = null) {
  return {
    id: String(track._id),
    ownerId: String(track.ownerId),
    ownerName,
    title: track.title,
    originalName: track.originalName,
    mimeType: track.mimeType,
    size: track.size,
    visibility: track.visibility ?? "private",
    access: accessOf(track, viewerId),
    createdAt: track.createdAt,
  };
}

/**
 * Ajoute le nom de chaque propriétaire, en une seule requête pour toute la liste.
 * Seul le nom est lu : l'email d'un autre utilisateur n'est jamais exposé.
 */
export async function withOwnerNames(tracks, viewerId = null) {
  const ids = [...new Set(tracks.map((track) => String(track.ownerId)))];
  const owners = await User.find({ _id: { $in: ids } }).select("name").lean();
  const names = new Map(owners.map((owner) => [String(owner._id), owner.name]));
  return tracks.map((track) => toTrackView(track, names.get(String(track.ownerId)) ?? null, viewerId));
}
