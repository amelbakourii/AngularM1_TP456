import { Router } from "express";
import mongoose from "mongoose";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { Track } from "../models/Track.js";
import { auth } from "../middleware/auth.js";
import { createUpload } from "../middleware/upload.js";
import { canRead } from "../lib/access.js";
import { parseTrackUpdate, parseVisibility } from "../lib/track-input.js";
import { areFriends } from "../lib/friends.js";
import { isSharedWith, removeSharesOfTrack, shareCountsOf } from "../lib/shares.js";

/**
 * Routes des pistes (montées sous /api).
 * @param {object} options
 * @param {string} options.uploadsDir dossier où sont stockés les fichiers audio
 */
export function tracksRouter({ uploadsDir }) {
  const router = Router();
  const upload = createUpload(uploadsDir);

  /** Supprime un fichier tout juste écrit par Multer. L'erreur de nettoyage est elle aussi loguée. */
  async function removeUploadedFile(filename) {
    const uploadedPath = path.join(uploadsDir, filename);
    try {
      await fsPromises.unlink(uploadedPath);
      console.log(`[tracks] Fichier temporaire supprimé : ${uploadedPath}`);
    } catch (cleanupError) {
      console.error(`[tracks] Impossible de supprimer le fichier temporaire ${uploadedPath}`, cleanupError);
    }
  }

  /** Retourne une page des pistes appartenant exclusivement à l'utilisateur. */
  router.get("/tracks", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const filter = { ownerId: req.auth.sub };

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

      // La lecture des pistes et le comptage total sont parallélisés pour réduire la latence.
      // on utilise Promise.all pour exécuter les deux opérations en parallèle.
      // Track.find() récupère les pistes de l'utilisateur avec pagination,
      // tandis que Track.countDocuments() compte le nombre total de pistes pour cet utilisateur.
      // Promise.all attend que les deux opérations soient terminées avant de continuer et les résultats
      // sont stockés dans les variables items et total.
      const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-storedName")
          .lean(),
        Track.countDocuments(filter),
      ]);

      // items.map(track) crée un nouveau tableau publicItems en transformant chaque piste pour inclure
      // uniquement les champs nécessaires à l'API.
      // L'identifiant MongoDB (_id) est converti en chaîne de caractères (id) pour être plus lisible
      // côté frontend.
      // Le champ _id (généré par MongoDB) est supprimé pour éviter de l'exposer dans la réponse JSON.
      // .lean() n'applique pas les valeurs par défaut du schéma : une piste créée avant
      // l'ajout de la visibilité n'a pas ce champ, on renvoie donc « private » explicitement.
      // Nombre de partages de chaque piste de la page (badge « Partagé avec N »), en une requête.
      const shareCounts = await shareCountsOf(items.map((track) => track._id));
      const publicItems = items.map((track) => ({
        ...track,
        id: String(track._id),
        _id: undefined,
        visibility: track.visibility ?? "private",
        shareCount: shareCounts.get(String(track._id)) ?? 0,
      }));

      console.log(`[tracks] ${publicItems.length} piste(s) envoyée(s) sur ${total}`);

      // envoi de la réponse JSON avec les pistes publiques, la page actuelle, la limite par page,
      // le nombre total de pistes et le nombre total de pages.
      res.json({
        items: publicItems,
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[tracks] Erreur de pagination", error);
      next(error);
    }
  });

  /**
   * Reçoit le champ multipart audio et le champ texte title.
   * upload.single("audio") traite un seul fichier et le place dans req.file,
   * tandis que req.body.title contient le champ texte associé.
   * C'est ici qu'est fait l'upload de fichiers sur le serveur.
   * Le middleware auth vérifie le JWT avant d'accepter l'upload.
   * Le middleware upload.single("audio") traite le fichier audio envoyé dans le champ "audio" du formulaire
   * ou de l'appel depuis le frontend avec un objet FormData.
   * Si le fichier est accepté, il est stocké sur le disque et ses métadonnées sont enregistrées
   * dans MongoDB.
   */
  router.post("/tracks", auth, upload.single("audio"), async (req, res, next) => {
    try {
      if (!req.file) {
        console.warn(`[tracks] Upload sans fichier par ${req.auth.sub}`);
        return res.status(400).json({ message: "Fichier audio requis" });
      }

      // Champ texte facultatif du formulaire : privé si absent. Multer a déjà écrit le
      // fichier sur le disque : si la visibilité est invalide, on le supprime avant de répondre.
      let visibility;
      try {
        visibility = parseVisibility(req.body.visibility) ?? "private";
      } catch (validationError) {
        console.warn(`[tracks] Upload refusé : ${validationError.message}`);
        await removeUploadedFile(req.file.filename);
        return res.status(400).json({ message: validationError.message });
      }

      const track = await Track.create({
        ownerId: req.auth.sub,
        title: req.body.title || req.file.originalname,
        originalName: req.file.originalname,
        storedName: req.file.filename,
        mimeType: req.file.mimetype,
        size: req.file.size,
        visibility,
      });

      console.log(`[tracks] Upload enregistré : ${track.id} (${visibility})`);
      res.status(201).json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur après l'enregistrement du fichier", error);

      // Si MongoDB échoue après l'écriture sur disque, on tente de nettoyer
      // le fichier orphelin.
      if (req.file) await removeUploadedFile(req.file.filename);
      next(error);
    }
  });

  /**
   * Modifie le titre et/ou la visibilité d'une piste (propriétaire seulement).
   * Corps JSON : { title?, visibility? }. Les autres champs sont ignorés (voir parseTrackUpdate).
   * 404 si la piste n'existe pas ou n'appartient pas à l'utilisateur : on ne révèle pas
   * l'existence d'une piste privée d'un autre utilisateur.
   */
  router.patch("/tracks/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        console.warn(`[tracks] Modification : identifiant invalide ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const parsed = parseTrackUpdate(req.body);
      if (parsed.error) {
        console.warn(`[tracks] Modification refusée : ${parsed.error}`);
        return res.status(400).json({ message: parsed.error });
      }

      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub });

      if (!track) {
        console.warn(`[tracks] Modification impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      // save() plutôt que findOneAndUpdate : le hook du modèle recalcule searchText si le titre change.
      Object.assign(track, parsed.update);
      await track.save();

      console.log(`[tracks] Piste modifiée : ${track.id} (${Object.keys(parsed.update).join(", ")})`);
      res.json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur de modification", error);
      next(error);
    }
  });

  /**
   * Envoie le contenu binaire d'une piste si l'utilisateur a le droit de la lire.
   * La décision est prise par canRead (src/lib/access.js), règle commune à toutes les routes.
   */
  router.get("/tracks/:id/audio", auth, async (req, res, next) => {
    try {
      const track = await Track.findById(req.params.id).select("+storedName");

      // Partage : ne compte que tant que le propriétaire et l'utilisateur sont amis.
      const me = req.auth.sub;
      const needsShare = track && String(track.ownerId) !== String(me) && track.visibility !== "public";
      const context = needsShare
        ? { sharedWithUser: await isSharedWith(track._id, me), areFriends: await areFriends(track.ownerId, me) }
        : {};

      if (!canRead(track, me, context)) {
        console.warn(`[tracks] Audio introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const audioPath = path.join(uploadsDir, track.storedName);
      res.type(track.mimeType);
      // Ce callback permet de loguer le succès ou l'erreur du transfert.
      res.sendFile(audioPath, (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi audio ${track.id}`, error);
          if (!res.headersSent) next(error);
          return;
        }
        console.log(`[tracks] Audio envoyé : ${track.id}`);
      });
    } catch (error) {
      console.error("[tracks] Erreur de préparation du flux audio", error);
      next(error);
    }
  });

  /** Supprime la métadonnée et le fichier physique correspondant (propriétaire seulement). */
  router.delete("/tracks/:id", auth, async (req, res, next) => {
    try {
      const track = await Track.findOneAndDelete({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName");

      if (!track) {
        console.warn(`[tracks] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      // Les partages de cette piste disparaissent avec elle.
      await removeSharesOfTrack(track._id);

      const audioPath = path.join(uploadsDir, track.storedName);
      try {
        await fsPromises.unlink(audioPath);
        console.log(`[tracks] Fichier supprimé : ${audioPath}`);
      } catch (error) {
        // L'exception n'est volontairement pas ignorée : l'administrateur doit
        // voir ce fichier orphelin si sa suppression échoue.
        console.error(`[tracks] Fichier audio non supprimé : ${audioPath}`, error);
        return res.status(500).json({
          message: "Métadonnée supprimée, mais fichier audio non supprimé",
        });
      }

      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

  return router;
}
