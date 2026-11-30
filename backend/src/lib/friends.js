/*
 * Amitiés : fonctions de lecture partagées par les routes (amis, partages, activité, accès).
 */
import mongoose from "mongoose";
import { Friendship, pairKeyOf } from "../models/Friendship.js";
import { escapeRegex, normalize } from "./search.js";

/** Relation entre l'utilisateur connecté et un autre utilisateur. */
export const RELATIONS = Object.freeze(["none", "outgoing", "incoming", "friends"]);

/**
 * Relation vue par `me` : aucune, invitation envoyée, invitation reçue ou amis.
 * Fonction pure : prend le document Friendship (ou null).
 */
export function relationOf(friendship, me) {
  if (!friendship) return "none";
  if (friendship.status === "accepted") return "friends";
  return String(friendship.requester) === String(me) ? "outgoing" : "incoming";
}

/** Vrai si a et b sont amis (amitié acceptée). */
export async function areFriends(a, b) {
  if (!mongoose.isValidObjectId(a) || !mongoose.isValidObjectId(b) || String(a) === String(b)) return false;
  return Boolean(await Friendship.exists({ pairKey: pairKeyOf(a, b), status: "accepted" }));
}

/** Identifiants (chaînes) de tous les amis de `userId`. */
export async function friendIdsOf(userId) {
  const me = String(userId);
  const friendships = await Friendship.find({
    status: "accepted",
    $or: [{ requester: me }, { recipient: me }],
  })
    .select("requester recipient")
    .lean();
  return friendships.map((f) => (String(f.requester) === me ? String(f.recipient) : String(f.requester)));
}

/**
 * Variantes accentuées : « lea » trouve « Léa », « francois » trouve « François ».
 * Les majuscules accentuées sont listées explicitement : l'option i de MongoDB ne couvre
 * pas toujours les lettres non ASCII.
 */
const ACCENTS = {
  a: "aàâäáãåÀÂÄÁÃÅ",
  c: "cçÇ",
  e: "eéèêëÉÈÊË",
  i: "iîïíìÎÏÍÌ",
  n: "nñÑ",
  o: "oôöóòõÔÖÓÒÕ",
  u: "uùûüúÙÛÜÚ",
  y: "yÿýŸÝ",
};

/**
 * Texte cherché → motif d'expression régulière insensible aux accents (à utiliser avec l'option i).
 * Le texte est d'abord normalisé (sans accents), puis chaque lettre accentuable devient une classe
 * [eéèêë]. Tout autre caractère est échappé : la saisie ne peut pas injecter de motif.
 */
export function accentInsensitivePattern(text) {
  return [...normalize(text)]
    .map((char) => (ACCENTS[char] ? `[${ACCENTS[char]}]` : escapeRegex(char)))
    .join("");
}
