import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { UNSUPPORTED_FORMAT } from "./middleware/upload.js";
import { authRouter } from "./routes/auth.js";
import { usersRouter } from "./routes/users.js";
import { tracksRouter } from "./routes/tracks.js";
import { discoverRouter } from "./routes/discover.js";
import { friendsRouter } from "./routes/friends.js";
import { sharesRouter } from "./routes/shares.js";
import { removeSharesBetween } from "./lib/shares.js";

/*
 * Organisation du backend :
 *   app.js                 création de l'application, middlewares communs, erreurs
 *   middleware/auth.js     JWT : création du token et protection des routes
 *   middleware/upload.js   Multer : taille, type de fichier, nom de stockage
 *   lib/access.js          règle d'accès aux pistes (fonctions pures, testées)
 *   lib/search.js          normalisation et filtre de recherche (fonctions pures)
 *   lib/track-view.js      format des pistes des autres (avec le nom du propriétaire)
 *   lib/migrations.js      mises à jour de données au démarrage
 *   lib/friends.js         amitiés : relation, amis d'un utilisateur, recherche de noms
 *   lib/shares.js          partages : pistes partagées avec moi, nettoyages
 *   lib/activity.js        activité des amis, calculée à la demande
 *   routes/*.js            une famille de routes par fichier
 *
 * Flux d'une requête : route Express -> middleware -> handler -> Mongoose -> MongoDB.
 */

// Les fichiers audio restent sur le disque du serveur dans ce TP.
// MongoDB ne conserve que leurs métadonnées : titre, nom, taille, etc.
const DEFAULT_UPLOADS = path.resolve("data/uploads");

/**
 * Construit l'application Express sans ouvrir de port.
 * Cette séparation permet au serveur réel et aux tests de créer la même
 * application. Le port est ouvert uniquement dans server.js.
 *
 * @param {object} [options]
 * @param {string} [options.uploadsDir] dossier des fichiers audio (les tests
 *   passent un dossier temporaire pour ne jamais toucher aux vrais uploads)
 */
export function createApp({ uploadsDir = DEFAULT_UPLOADS } = {}) {
  try {
    // mkdirSync est utilisé au démarrage : l'application doit disposer de ce
    // dossier avant de pouvoir accepter le premier upload.
    fs.mkdirSync(uploadsDir, { recursive: true });
    console.log(`[startup] Dossier des uploads prêt : ${uploadsDir}`);
  } catch (error) {
    console.error("[startup] Impossible de créer le dossier des uploads", error);
    throw error;
  }

  const app = express();

  // Journaliser la fin de chaque requête permet de suivre méthode, URL,
  // statut et durée sans exposer les corps contenant des mots de passe.
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      console.log(
        `[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt} ms)`,
      );
    });
    next();
  });

  // CORS est nécessaire pour que le frontend Angular puisse appeler l'API.
  // C'est-à-dire que le navigateur autorise les requêtes cross-origin depuis localhost:4200.
  // Dans un vrai projet, il est recommandé de limiter les origines autorisées.
  app.use(cors());

  // Express ne gère pas nativement le JSON : ce middleware transforme le corps JSON en objet JavaScript
  // accessible via req.body.
  // Il est placé avant les routes pour que toutes les requêtes JSON soient traitées.
  app.use(express.json());

  /** Endpoint public utilisé pour vérifier que l'API répond. */
  app.get("/api/health", (_req, res) => {
    console.log("[health] Vérification de l'API");
    res.json({ status: "ok" });
  });

  app.use("/api", authRouter());
  app.use("/api", usersRouter());
  app.use("/api", tracksRouter({ uploadsDir }));
  app.use("/api", discoverRouter());
  // Retirer un ami arrête tous les partages entre les deux utilisateurs.
  app.use("/api", friendsRouter({ onFriendshipEnded: removeSharesBetween }));
  app.use("/api", sharesRouter());

  /** Gestionnaire central des erreurs connues de l'application. */
  app.use((error, _req, res, next) => {
    console.error("[error] Erreur reçue par le gestionnaire central", error);

    if (error instanceof multer.MulterError || error?.message === UNSUPPORTED_FORMAT) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }

    next(error);
  });

  return app;
}
