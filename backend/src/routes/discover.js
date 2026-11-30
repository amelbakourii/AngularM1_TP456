import { Router } from "express";
import { Track } from "../models/Track.js";
import { auth } from "../middleware/auth.js";
import { buildSearchFilter, parseSearchQuery } from "../lib/search.js";
import { withOwnerNames } from "../lib/track-view.js";
import { sharedTrackIdsFor } from "../lib/shares.js";

/** Nombre maximal de pistes dans « récemment ajoutés ». */
const MAX_RECENT = 20;

/** Recherche et découverte de pistes (montées sous /api). */
export function discoverRouter() {
  const router = Router();

  /**
   * GET /api/search?q=&scope=all|mine|public|shared&page=&limit=
   * Recherche « contient » dans le titre et le nom de fichier, sans tenir compte de la casse
   * ni des accents. Résultats paginés, les plus récents d'abord, avec le nom du propriétaire.
   */
  router.get("/search", auth, async (req, res, next) => {
    try {
      const parsed = parseSearchQuery(req.query);
      if (parsed.error) {
        console.warn(`[search] Recherche refusée : ${parsed.error}`);
        return res.status(400).json({ message: parsed.error });
      }
      const { q, scope, page, limit } = parsed;
      // Pistes partagées avec moi par des amis (seulement si le périmètre peut les inclure).
      const sharedIds = scope === "all" || scope === "shared" ? await sharedTrackIdsFor(req.auth.sub) : [];
      const filter = buildSearchFilter(q, scope, req.auth.sub, sharedIds);
      console.log(`[search] q="${q}" scope=${scope} page=${page} limit=${limit} user=${req.auth.sub}`);

      const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Track.countDocuments(filter),
      ]);

      console.log(`[search] ${items.length} résultat(s) envoyé(s) sur ${total}`);
      res.json({
        items: await withOwnerNames(items, req.auth.sub),
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[search] Erreur de recherche", error);
      next(error);
    }
  });

  /** GET /api/discover/recent?limit=10 : dernières pistes publiques, tous utilisateurs confondus. */
  router.get("/discover/recent", auth, async (req, res, next) => {
    try {
      const limit = Math.min(MAX_RECENT, Math.max(1, Number(req.query.limit) || 10));
      const items = await Track.find({ visibility: "public" }).sort({ createdAt: -1 }).limit(limit).lean();
      console.log(`[discover] ${items.length} piste(s) publique(s) récente(s) envoyée(s)`);
      res.json(await withOwnerNames(items, req.auth.sub));
    } catch (error) {
      console.error("[discover] Erreur de lecture des pistes récentes", error);
      next(error);
    }
  });

  return router;
}
