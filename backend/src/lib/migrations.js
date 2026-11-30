/*
 * Migrations de données exécutées au démarrage du serveur.
 * Idempotentes : relancées à chaque démarrage, elles ne font rien si tout est déjà à jour.
 */
import { Track } from "../models/Track.js";
import { searchTextOf } from "./search.js";

/**
 * Pistes créées avant la recherche (mission 18) : pas de searchText, donc introuvables.
 * On le calcule une fois pour chacune. Renvoie le nombre de pistes mises à jour.
 */
export async function ensureSearchText() {
  const missing = await Track.find({ $or: [{ searchText: { $exists: false } }, { searchText: "" }] })
    .select("title originalName")
    .lean();
  if (missing.length === 0) return 0;

  await Track.bulkWrite(
    missing.map((track) => ({
      updateOne: { filter: { _id: track._id }, update: { $set: { searchText: searchTextOf(track) } } },
    })),
  );
  console.log(`[migration] searchText calculé pour ${missing.length} piste(s)`);
  return missing.length;
}
