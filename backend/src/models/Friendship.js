import mongoose from "mongoose";

/*
 * Relation d'amitié entre deux utilisateurs (mission 19).
 * - pending  : `requester` a invité `recipient`, qui n'a pas encore répondu ;
 * - accepted : ils sont amis.
 * Refuser, annuler ou retirer un ami supprime le document.
 *
 * pairKey = les deux identifiants triés et joints : il est le même dans les deux sens (A→B, B→A).
 * L'index unique garantit UNE seule relation par paire, même si A et B s'invitent au même instant.
 */
export const FRIENDSHIP_STATUSES = Object.freeze(["pending", "accepted"]);

const schema = new mongoose.Schema(
  {
    requester: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: { type: String, enum: FRIENDSHIP_STATUSES, default: "pending" },
    pairKey: { type: String, required: true, unique: true },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

/** Clé commune aux deux sens d'une relation. */
export function pairKeyOf(a, b) {
  return [String(a), String(b)].sort().join(":");
}

export const Friendship = mongoose.model("Friendship", schema);
