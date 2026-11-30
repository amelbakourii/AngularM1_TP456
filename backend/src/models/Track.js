import mongoose from "mongoose";
import { VISIBILITIES } from "../lib/access.js";
import { searchTextOf } from "../lib/search.js";

/*
 * Ce schéma conserve les métadonnées d'une piste. Le fichier audio lui-même
 * reste sur le disque ; storedName contient le nom technique utilisé côté
 * serveur et n'est jamais exposé par toPublic().
 */
const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    // Privé par défaut : un fichier n'est visible par les autres que si son
    // propriétaire le rend public (ou, plus tard, le partage avec un ami).
    visibility: { type: String, enum: VISIBILITIES, default: "private" },
    // Titre + nom de fichier normalisés (minuscules, sans accents) pour la recherche.
    // Calculé automatiquement (hook ci-dessous), jamais envoyé au frontend.
    searchText: { type: String, default: "", select: false },
  },
  { timestamps: true },
);

// Cet index accélère la liste des pistes d'un utilisateur triées par date.
schema.index({ ownerId: 1, createdAt: -1 });
// Celui-ci accélère « récemment ajoutés » (pistes publiques triées par date).
schema.index({ visibility: 1, createdAt: -1 });

/**
 * Avant chaque validation (création, save()) : searchText suit le titre et le nom de fichier.
 * Les modifications doivent donc passer par save(), pas par findOneAndUpdate.
 */
schema.pre("validate", function () {
  if (this.isNew || this.isModified("title") || this.isModified("originalName") || !this.searchText) {
    this.searchText = searchTextOf(this);
  }
});

/**
 * Convertit un document Mongoose en objet sûr pour le frontend.
 * L'identifiant MongoDB devient la propriété simple `id` attendue par Angular.
 */
schema.methods.toPublic = function () {
  console.debug(`[track-model] Préparation de la piste publique ${this.id}`);
  return {
    id: this.id,
    ownerId: String(this.ownerId),
    title: this.title,
    originalName: this.originalName,
    mimeType: this.mimeType,
    size: this.size,
    visibility: this.visibility ?? "private",
    createdAt: this.createdAt,
  };
};

export const Track = mongoose.model("Track", schema);
