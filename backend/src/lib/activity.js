/*
 * Activité des amis (mission 21), calculée à la demande à partir des données existantes,
 * sans collection « Activity » dédiée :
 *   - published : un ami a publié une piste publique ;
 *   - shared    : un ami a partagé une piste avec moi ;
 *   - friend    : une amitié a été acceptée.
 * Avantage : jamais d'activité périmée. Une piste redevenue privée, un partage arrêté ou un ami
 * retiré disparaissent du fil, puisqu'ils disparaissent des données.
 */
import { Track } from "../models/Track.js";
import { Share } from "../models/Share.js";
import { User } from "../models/User.js";
import { Friendship } from "../models/Friendship.js";
import { friendIdsOf } from "./friends.js";
import { toTrackView } from "./track-view.js";

export const ACTIVITY_TYPES = Object.freeze(["published", "shared", "friend"]);
export const MAX_ACTIVITY = 50;

/**
 * Fusionne plusieurs listes d'activités, les trie de la plus récente à la plus ancienne
 * et garde les `limit` premières. Fonction pure.
 */
export function mergeActivity(lists, limit) {
  return lists
    .flat()
    .filter((item) => item.date)
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, limit);
}

/** Activité des amis de `userId`, la plus récente d'abord. */
export async function activityFor(userId, limit = 20) {
  const me = String(userId);
  const friendIds = await friendIdsOf(me);
  if (friendIds.length === 0) return [];

  const [published, shares, friendships, friends] = await Promise.all([
    Track.find({ ownerId: { $in: friendIds }, visibility: "public" }).sort({ createdAt: -1 }).limit(limit).lean(),
    Share.find({ recipientId: me, ownerId: { $in: friendIds } }).sort({ createdAt: -1 }).limit(limit).lean(),
    Friendship.find({ status: "accepted", $or: [{ requester: me }, { recipient: me }] })
      .sort({ acceptedAt: -1 })
      .limit(limit)
      .lean(),
    User.find({ _id: { $in: friendIds } }).select("name username").lean(),
  ]);

  const names = new Map(friends.map((f) => [String(f._id), f.name]));
  const usernames = new Map(friends.map((f) => [String(f._id), f.username ?? null]));
  const userOf = (id) => ({ id: String(id), name: names.get(String(id)) ?? null, username: usernames.get(String(id)) ?? null });

  // Pistes des partages, en une requête.
  const sharedTracks = await Track.find({ _id: { $in: shares.map((s) => s.trackId) } }).lean();
  const sharedById = new Map(sharedTracks.map((t) => [String(t._id), t]));

  const items = mergeActivity(
    [
      published.map((track) => ({
        id: `published:${track._id}`,
        type: "published",
        date: track.createdAt,
        user: userOf(track.ownerId),
        track: toTrackView(track, names.get(String(track.ownerId)) ?? null, me),
      })),
      shares
        .filter((share) => sharedById.has(String(share.trackId)))
        .map((share) => {
          const track = sharedById.get(String(share.trackId));
          return {
            id: `shared:${share._id}`,
            type: "shared",
            date: share.createdAt,
            user: userOf(share.ownerId),
            track: toTrackView(track, names.get(String(track.ownerId)) ?? null, me),
          };
        }),
      friendships.map((f) => {
        const other = String(f.requester) === me ? f.recipient : f.requester;
        return { id: `friend:${f._id}`, type: "friend", date: f.acceptedAt ?? f.updatedAt, user: userOf(other), track: null };
      }),
    ],
    limit,
  );
  return items;
}
