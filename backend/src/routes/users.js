import { Router } from "express";
import { User } from "../models/User.js";
import { auth } from "../middleware/auth.js";
import { duplicateField, parseUsername } from "../lib/username.js";
import { conflict } from "./auth.js";

/** Routes du profil de l'utilisateur connecté (montées sous /api). */
export function usersRouter() {
  const router = Router();

  /** Retourne le profil public de l'utilisateur identifié par le JWT.
   * Les paramètres sont :
   * @param auth - Le middleware qui vérifie le JWT et ajoute req.auth.
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
   */
  router.get("/users/me", auth, async (req, res, next) => {
    try {
      // req.auth.sub contient l'identifiant MongoDB de l'utilisateur
      // extrait du JWT par le middleware auth. ici req.auth est un objet ajouté par le middleware
      // auth à la requête, et sub est la propriété qui contient l'identifiant de l'utilisateur.
      const user = await User.findById(req.auth.sub);
      if (!user) {
        console.warn(`[user] Profil introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil envoyé : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de lecture du profil", error);
      next(error);
    }
  });

  /**
   * GET /api/users/username-available?username= : pseudo libre ou déjà pris ?
   * Route publique (utilisée pendant l'inscription, avant d'avoir un compte). Un pseudo est
   * public par nature : indiquer s'il existe ne révèle rien de privé (contrairement à un email).
   */
  router.get("/users/username-available", async (req, res, next) => {
    try {
      const parsed = parseUsername(req.query.username);
      if (parsed.error) return res.json({ username: null, available: false, reason: parsed.error });
      const taken = await User.exists({ username: parsed.username });
      res.json({ username: parsed.username, available: !taken, reason: taken ? "Ce pseudo est déjà pris" : null });
    } catch (error) {
      console.error("[user] Erreur de vérification du pseudo", error);
      next(error);
    }
  });

  /**
   * Modifie le nom et/ou le pseudo de l'utilisateur connecté.
   * Corps JSON : { name?, username? } ; au moins un des deux.
   */
  router.put("/users/me", auth, async (req, res, next) => {
    try {
      const update = {};
      if (req.body?.name !== undefined) update.name = req.body.name;
      if (req.body?.username !== undefined) {
        const parsed = parseUsername(req.body.username);
        if (parsed.error) return res.status(400).json({ message: parsed.error, field: "username" });
        // Pseudo déjà pris par quelqu'un d'autre (garder le sien n'est pas un doublon).
        if (await User.exists({ username: parsed.username, _id: { $ne: req.auth.sub } })) {
          return conflict(res, "username");
        }
        update.username = parsed.username;
      }
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ message: "Rien à modifier : envoyer name et/ou username" });
      }

      const user = await User.findByIdAndUpdate(req.auth.sub, { $set: update }, { new: true, runValidators: true });

      if (!user) {
        console.warn(`[user] Mise à jour impossible : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil mis à jour : ${user.id} (${Object.keys(update).join(", ")})`);
      res.json(user.toPublic());
    } catch (error) {
      if (duplicateField(error)) return conflict(res, duplicateField(error));
      console.error("[user] Erreur de mise à jour du profil", error);
      next(error);
    }
  });

  return router;
}
