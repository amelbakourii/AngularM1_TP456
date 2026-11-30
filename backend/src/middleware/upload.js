import multer from "multer";
import path from "node:path";
import crypto from "node:crypto";

// La taille maximale d'un fichier audio est de 25 Mo. Les fichiers plus gros
// sont refusés par Multer avant d'être écrits sur le disque.
export const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** Message d'erreur de fileFilter, reconnu par le gestionnaire central (400). */
export const UNSUPPORTED_FORMAT = "Format audio non accepté";

// Les types MIME autorisés correspondent aux formats demandés dans le sujet.
const allowed = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
]);

/*
 * Multer transforme une requête HTTP multipart/form-data en données exploitables
 * par Express et traite les fichiers envoyés par un formulaire HTML.
 * Documentation officielle : https://github.com/expressjs/multer
 *
 * diskStorage indique que Multer écrit directement le fichier sur disque.
 * Chaque callback doit appeler cb(error, value) : null signifie qu'il n'y a
 * pas d'erreur. Le nom aléatoire évite les collisions entre utilisateurs.
 *
 * Le dossier est un paramètre : le serveur utilise data/uploads, les tests un
 * dossier temporaire (ils n'écrivent jamais dans les vrais uploads).
 */
export function createUpload(uploadsDir) {
  const storage = multer.diskStorage({
    destination: (_request, _file, callback) => {
      console.debug(`[multer] Destination sélectionnée : ${uploadsDir}`);
      callback(null, uploadsDir);
    },
    filename: (_request, file, callback) => {
      const filename =
        crypto.randomUUID() + path.extname(file.originalname).toLowerCase();
      console.log(`[multer] Nom de stockage généré pour ${file.originalname}`);
      callback(null, filename);
    },
  });

  /*
   * limits.fileSize protège le serveur contre les fichiers trop volumineux.
   * fileFilter est appelé avant l'enregistrement : accepter le fichier appelle
   * callback(null, true), le refuser transmet une vraie Error à Express.
   */
  return multer({
    storage,
    // Les navigateurs envoient le nom du fichier en UTF-8. Par défaut, Multer le lit en latin-1 :
    // « Démo.mp3 » devenait « DÃ©mo.mp3 » (bug repéré pendant la vérification de la mission 22).
    defParamCharset: "utf8",
    limits: { fileSize: MAX_FILE_SIZE },
    fileFilter: (_request, file, callback) => {
      // Seuls les types MIME audio demandés dans le sujet sont acceptés.
      if (allowed.has(file.mimetype)) {
        console.log(`[multer] Type accepté : ${file.mimetype}`);
        return callback(null, true);
      }

      const error = new Error(UNSUPPORTED_FORMAT);
      console.error(`[multer] Type refusé : ${file.mimetype}`, error);
      return callback(error);
    },
  });
}
