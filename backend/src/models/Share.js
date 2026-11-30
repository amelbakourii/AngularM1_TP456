import mongoose from "mongoose";

/*
 * Partage d'une piste privée avec un ami (mission 20).
 * Un document = « ownerId partage trackId avec recipientId ». Arrêter le partage supprime le document.
 * Le partage ne donne accès que tant que les deux utilisateurs restent amis (voir lib/access.js) ;
 * retirer un ami ou supprimer la piste supprime aussi les partages correspondants.
 */
const schema = new mongoose.Schema(
  {
    trackId: { type: mongoose.Schema.Types.ObjectId, ref: "Track", required: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

// Une piste n'est partagée qu'une fois avec la même personne.
schema.index({ trackId: 1, recipientId: 1 }, { unique: true });
// « Partagés avec moi », les plus récents d'abord.
schema.index({ recipientId: 1, createdAt: -1 });
// Arrêt des partages entre deux personnes quand l'amitié est rompue.
schema.index({ ownerId: 1, recipientId: 1 });

export const Share = mongoose.model("Share", schema);
