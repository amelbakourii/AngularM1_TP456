import { Router } from "express";
import mongoose from "mongoose";
import { Track } from "../models/Track.js";
import { User } from "../models/User.js";
import { Share } from "../models/Share.js";
import { auth } from "../middleware/auth.js";
import { areFriends, friendIdsOf } from "../lib/friends.js";
import { withOwnerNames } from "../lib/track-view.js";

/** Partage de pistes privées avec des amis (montées sous /api). */
export function sharesRouter() {
  const router = Router();

  /** Piste dont l'utilisateur connecté est propriétaire, ou null (404 pour tout le reste). */
  async function ownedTrack(req) {
    if (!mongoose.isValidObjectId(req.params.id)) return null;
    return Track.findOne({ _id: req.params.id, ownerId: req.auth.sub }).select("_id title").lean();
  }

  /** GET /api/tracks/:id/shares : avec qui ma piste est partagée (propriétaire seulement). */
  router.get("/tracks/:id/shares", auth, async (req, res, next) => {
    try {
      const track = await ownedTrack(req);
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      const shares = await Share.find({ trackId: track._id })
        .populate("recipientId", "name")
        .sort({ createdAt: 1 })
        .lean();
      res.json(
        shares
          .filter((share) => share.recipientId)
          .map((share) => ({ id: String(share.recipientId._id), name: share.recipientId.name, sharedAt: share.createdAt })),
      );
    } catch (error) {
      console.error("[shares] Erreur de lecture des partages", error);
      next(error);
    }
  });

  /**
   * POST /api/tracks/:id/shares { userId } : partager ma piste avec un ami.
   * 201 si le partage est créé, 200 s'il existait déjà (on peut renvoyer la demande sans erreur).
   */
  router.post("/tracks/:id/shares", auth, async (req, res, next) => {
    try {
      const track = await ownedTrack(req);
      if (!track) return res.status(404).json({ message: "Piste inconnue" });

      const userId = req.body?.userId;
      if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: "userId invalide" });
      }
      // On ne partage qu'avec un ami (règle du sujet) ; jamais avec soi-même.
      if (!(await areFriends(req.auth.sub, userId))) {
        console.warn(`[shares] Partage refusé : ${userId} n'est pas ami avec ${req.auth.sub}`);
        return res.status(400).json({ message: "Vous ne pouvez partager qu'avec vos amis" });
      }

      const existing = await Share.findOne({ trackId: track._id, recipientId: userId }).lean();
      const friend = await User.findById(userId).select("name").lean();
      if (existing) {
        return res.json({ id: userId, name: friend?.name ?? null, sharedAt: existing.createdAt });
      }
      const share = await Share.create({ trackId: track._id, ownerId: req.auth.sub, recipientId: userId });
      console.log(`[shares] Piste ${track._id} partagée avec ${userId}`);
      res.status(201).json({ id: userId, name: friend?.name ?? null, sharedAt: share.createdAt });
    } catch (error) {
      // Deux demandes simultanées : l'index unique refuse la seconde, le partage existe bien.
      if (error?.code === 11000) {
        return res.json({ id: req.body?.userId, name: null, sharedAt: null });
      }
      console.error("[shares] Erreur de partage", error);
      next(error);
    }
  });

  /** DELETE /api/tracks/:id/shares/:userId : arrêter un partage (propriétaire seulement). */
  router.delete("/tracks/:id/shares/:userId", auth, async (req, res, next) => {
    try {
      const track = await ownedTrack(req);
      if (!track || !mongoose.isValidObjectId(req.params.userId)) {
        return res.status(404).json({ message: "Partage inconnu" });
      }
      const deleted = await Share.findOneAndDelete({ trackId: track._id, recipientId: req.params.userId });
      if (!deleted) return res.status(404).json({ message: "Partage inconnu" });
      console.log(`[shares] Partage arrêté : piste ${track._id}, utilisateur ${req.params.userId}`);
      res.status(204).end();
    } catch (error) {
      console.error("[shares] Erreur d'arrêt de partage", error);
      next(error);
    }
  });

  /**
   * GET /api/shared-with-me?page=&limit= : pistes que mes amis ont partagées avec moi,
   * les plus récemment partagées d'abord. Un partage d'un ancien ami n'apparaît pas.
   */
  router.get("/shared-with-me", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
      const friendIds = await friendIdsOf(req.auth.sub);
      const filter = { recipientId: req.auth.sub, ownerId: { $in: friendIds } };

      const [shares, total] = await Promise.all([
        Share.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Share.countDocuments(filter),
      ]);
      const tracks = await Track.find({ _id: { $in: shares.map((s) => s.trackId) } }).lean();
      const byId = new Map(tracks.map((t) => [String(t._id), t]));
      const ordered = shares.map((s) => byId.get(String(s.trackId))).filter(Boolean);
      const sharedAt = new Map(shares.map((s) => [String(s.trackId), s.createdAt]));
      const items = (await withOwnerNames(ordered, req.auth.sub)).map((view) => ({
        ...view,
        sharedAt: sharedAt.get(view.id),
      }));

      console.log(`[shares] ${items.length} piste(s) partagée(s) avec ${req.auth.sub} sur ${total}`);
      res.json({ items, page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
    } catch (error) {
      console.error("[shares] Erreur de lecture des pistes partagées avec moi", error);
      next(error);
    }
  });

  return router;
}
