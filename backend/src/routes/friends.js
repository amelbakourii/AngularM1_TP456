import { Router } from "express";
import mongoose from "mongoose";
import { User } from "../models/User.js";
import { Friendship, pairKeyOf } from "../models/Friendship.js";
import { auth } from "../middleware/auth.js";
import { accentInsensitivePattern, relationOf } from "../lib/friends.js";
import { escapeRegex, MAX_QUERY_LENGTH } from "../lib/search.js";
import { normalizeUsername } from "../lib/username.js";
import { activityFor, MAX_ACTIVITY } from "../lib/activity.js";

/** Nombre maximal d'utilisateurs renvoyés par la recherche. */
const MAX_USER_RESULTS = 10;
/** En dessous, la recherche ne renvoie rien : on ne liste pas tous les inscrits. */
export const MIN_USER_QUERY = 2;

/** Utilisateur vu par un autre : identifiant, nom et pseudo, jamais l'email. */
function summary(user) {
  return { id: String(user._id), name: user.name, username: user.username ?? null };
}

/**
 * Amis, invitations et recherche d'utilisateurs (montées sous /api).
 * @param {object} [options]
 * @param {(a: string, b: string) => Promise<unknown>} [options.onFriendshipEnded] appelé quand une
 *   amitié est rompue (createApp y branche l'arrêt des partages entre les deux utilisateurs)
 */
export function friendsRouter({ onFriendshipEnded = async () => {} } = {}) {
  const router = Router();

  /**
   * GET /api/users/search?q= : utilisateurs dont le nom ou le pseudo contient q (sans casse ni
   * accents), sans moi, avec ma relation avec chacun. « @lea » cherche seulement dans les pseudos.
   */
  router.get("/users/search", auth, async (req, res, next) => {
    try {
      const raw = typeof req.query.q === "string" ? req.query.q.trim() : "";
      if (raw.length > MAX_QUERY_LENGTH) {
        return res.status(400).json({ message: `Recherche trop longue (${MAX_QUERY_LENGTH} caractères maximum)` });
      }
      if (raw.length < MIN_USER_QUERY) return res.json([]);

      const me = req.auth.sub;
      const byUsername = { username: { $regex: escapeRegex(normalizeUsername(raw)) } };
      const byName = { name: { $regex: accentInsensitivePattern(raw), $options: "i" } };
      const users = await User.find({
        _id: { $ne: me },
        // « @… » : pseudo seulement (recherche exacte d'une personne) ; sinon nom ou pseudo.
        ...(raw.startsWith("@") ? byUsername : { $or: [byName, byUsername] }),
      })
        .select("name username")
        .sort({ name: 1 })
        .limit(MAX_USER_RESULTS)
        .lean();

      // Une seule requête pour connaître ma relation avec chacun des résultats.
      const friendships = await Friendship.find({ pairKey: { $in: users.map((u) => pairKeyOf(me, u._id)) } }).lean();
      const byPair = new Map(friendships.map((f) => [f.pairKey, f]));

      console.log(`[friends] Recherche d'utilisateurs : ${users.length} résultat(s) pour ${me}`);
      res.json(
        users.map((user) => {
          const friendship = byPair.get(pairKeyOf(me, user._id));
          return {
            ...summary(user),
            relation: relationOf(friendship, me),
            requestId: friendship?.status === "pending" ? String(friendship._id) : null,
          };
        }),
      );
    } catch (error) {
      console.error("[friends] Erreur de recherche d'utilisateurs", error);
      next(error);
    }
  });

  /** GET /api/friends : mes amis, les invitations reçues et envoyées. */
  router.get("/friends", auth, async (req, res, next) => {
    try {
      const me = String(req.auth.sub);
      const friendships = await Friendship.find({ $or: [{ requester: me }, { recipient: me }] })
        .populate("requester", "name username")
        .populate("recipient", "name username")
        .sort({ updatedAt: -1 })
        .lean();

      const friends = [];
      const incoming = [];
      const outgoing = [];
      for (const f of friendships) {
        // Compte supprimé entre-temps : relation ignorée.
        if (!f.requester || !f.recipient) continue;
        const iAmRequester = String(f.requester._id) === me;
        const other = summary(iAmRequester ? f.recipient : f.requester);
        if (f.status === "accepted") {
          friends.push({ ...other, since: f.acceptedAt ?? f.updatedAt });
        } else {
          (iAmRequester ? outgoing : incoming).push({ id: String(f._id), user: other, createdAt: f.createdAt });
        }
      }
      friends.sort((a, b) => a.name.localeCompare(b.name, "fr"));

      console.log(`[friends] ${friends.length} ami(s), ${incoming.length} reçue(s), ${outgoing.length} envoyée(s) pour ${me}`);
      res.json({ friends, incoming, outgoing });
    } catch (error) {
      console.error("[friends] Erreur de lecture des amis", error);
      next(error);
    }
  });

  /**
   * POST /api/friends/requests { userId } : inviter un utilisateur.
   * S'il m'avait déjà invité, l'invitation devient directement une amitié (pas de doublon).
   */
  router.post("/friends/requests", auth, async (req, res, next) => {
    try {
      const me = String(req.auth.sub);
      const userId = req.body?.userId;
      if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: "userId invalide" });
      }
      if (userId === me) {
        return res.status(400).json({ message: "Vous ne pouvez pas vous inviter vous-même" });
      }
      const other = await User.findById(userId).select("name username").lean();
      if (!other) {
        console.warn(`[friends] Invitation vers un utilisateur inconnu : ${userId}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      const pairKey = pairKeyOf(me, userId);
      const existing = await Friendship.findOne({ pairKey });
      if (existing) {
        const relation = relationOf(existing, me);
        if (relation === "incoming") {
          // Invitation croisée : l'autre m'avait invité, on accepte la sienne.
          existing.status = "accepted";
          existing.acceptedAt = new Date();
          await existing.save();
          console.log(`[friends] Invitation croisée acceptée : ${existing.id}`);
          return res.status(201).json({ id: existing.id, status: "accepted", user: summary(other) });
        }
        console.warn(`[friends] Relation déjà existante (${relation}) entre ${me} et ${userId}`);
        return res.status(409).json({
          message: relation === "friends" ? "Vous êtes déjà amis" : "Invitation déjà envoyée",
        });
      }

      const request = await Friendship.create({ requester: me, recipient: userId, pairKey });
      console.log(`[friends] Invitation envoyée : ${request.id}`);
      res.status(201).json({ id: request.id, status: "pending", user: summary(other) });
    } catch (error) {
      // Deux invitations simultanées : l'index unique sur pairKey refuse la seconde.
      if (error?.code === 11000) {
        console.warn("[friends] Invitation en double refusée par l'index unique");
        return res.status(409).json({ message: "Invitation déjà envoyée" });
      }
      console.error("[friends] Erreur d'invitation", error);
      next(error);
    }
  });

  /** POST /api/friends/requests/:id/accept : seul le destinataire d'une invitation en attente peut l'accepter. */
  router.post("/friends/requests/:id/accept", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Invitation inconnue" });
      const request = await Friendship.findOneAndUpdate(
        { _id: req.params.id, recipient: req.auth.sub, status: "pending" },
        { $set: { status: "accepted", acceptedAt: new Date() } },
        { new: true },
      ).populate("requester", "name username");

      if (!request) {
        console.warn(`[friends] Acceptation impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Invitation inconnue" });
      }
      console.log(`[friends] Invitation acceptée : ${request.id}`);
      res.json({ ...summary(request.requester), since: request.acceptedAt });
    } catch (error) {
      console.error("[friends] Erreur d'acceptation", error);
      next(error);
    }
  });

  /** DELETE /api/friends/requests/:id : refuser (destinataire) ou annuler (auteur) une invitation en attente. */
  router.delete("/friends/requests/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Invitation inconnue" });
      const me = req.auth.sub;
      const deleted = await Friendship.findOneAndDelete({
        _id: req.params.id,
        status: "pending",
        $or: [{ requester: me }, { recipient: me }],
      });
      if (!deleted) {
        console.warn(`[friends] Invitation introuvable : ${req.params.id}`);
        return res.status(404).json({ message: "Invitation inconnue" });
      }
      console.log(`[friends] Invitation ${String(deleted.requester) === String(me) ? "annulée" : "refusée"} : ${deleted.id}`);
      res.status(204).end();
    } catch (error) {
      console.error("[friends] Erreur de suppression d'invitation", error);
      next(error);
    }
  });

  /** GET /api/activity?limit=20 : activité de mes amis, la plus récente d'abord (mission 21). */
  router.get("/activity", auth, async (req, res, next) => {
    try {
      const limit = Math.min(MAX_ACTIVITY, Math.max(1, Number(req.query.limit) || 20));
      const items = await activityFor(req.auth.sub, limit);
      console.log(`[activity] ${items.length} élément(s) d'activité pour ${req.auth.sub}`);
      res.json(items);
    } catch (error) {
      console.error("[activity] Erreur de lecture de l'activité", error);
      next(error);
    }
  });

  /** DELETE /api/friends/:userId : retirer un ami. */
  router.delete("/friends/:userId", auth, async (req, res, next) => {
    try {
      const me = String(req.auth.sub);
      const { userId } = req.params;
      if (!mongoose.isValidObjectId(userId)) return res.status(404).json({ message: "Ami inconnu" });
      const deleted = await Friendship.findOneAndDelete({ pairKey: pairKeyOf(me, userId), status: "accepted" });
      if (!deleted) {
        console.warn(`[friends] Retrait impossible : ${userId} n'est pas ami avec ${me}`);
        return res.status(404).json({ message: "Ami inconnu" });
      }
      await onFriendshipEnded(me, userId);
      console.log(`[friends] Amitié rompue entre ${me} et ${userId}`);
      res.status(204).end();
    } catch (error) {
      console.error("[friends] Erreur de retrait d'ami", error);
      next(error);
    }
  });

  return router;
}
