/*
 * Partages : lectures et nettoyages communs aux routes (écoute, recherche, amis, pistes).
 */
import mongoose from "mongoose";
import { Share } from "../models/Share.js";
import { friendIdsOf } from "./friends.js";

/**
 * Identifiants des pistes partagées avec `userId` par des personnes qui sont TOUJOURS ses amies.
 * Un partage d'un ancien ami est ignoré, même s'il existait encore.
 */
export async function sharedTrackIdsFor(userId) {
  const friendIds = await friendIdsOf(userId);
  if (friendIds.length === 0) return [];
  const shares = await Share.find({ recipientId: userId, ownerId: { $in: friendIds } })
    .select("trackId")
    .lean();
  return shares.map((share) => share.trackId);
}

/** Vrai si la piste est partagée avec cet utilisateur (sans vérifier l'amitié : voir canRead). */
export async function isSharedWith(trackId, userId) {
  if (!mongoose.isValidObjectId(trackId) || !mongoose.isValidObjectId(userId)) return false;
  return Boolean(await Share.exists({ trackId, recipientId: userId }));
}

/** Amitié rompue : plus aucun partage entre ces deux personnes, dans un sens comme dans l'autre. */
export async function removeSharesBetween(a, b) {
  const { deletedCount } = await Share.deleteMany({
    $or: [
      { ownerId: a, recipientId: b },
      { ownerId: b, recipientId: a },
    ],
  });
  console.log(`[shares] ${deletedCount} partage(s) arrêté(s) entre ${a} et ${b}`);
  return deletedCount;
}

/** Piste supprimée : ses partages disparaissent avec elle. */
export async function removeSharesOfTrack(trackId) {
  const { deletedCount } = await Share.deleteMany({ trackId });
  if (deletedCount) console.log(`[shares] ${deletedCount} partage(s) supprimé(s) avec la piste ${trackId}`);
  return deletedCount;
}

/** Nombre de partages de chaque piste (pour le badge « Partagé avec N » de mes pistes). */
export async function shareCountsOf(trackIds) {
  if (trackIds.length === 0) return new Map();
  const counts = await Share.aggregate([
    { $match: { trackId: { $in: trackIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
    { $group: { _id: "$trackId", count: { $sum: 1 } } },
  ]);
  return new Map(counts.map((c) => [String(c._id), c.count]));
}
