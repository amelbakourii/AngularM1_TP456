import { Track } from './track.model';

/** Utilisateur vu par un autre : identifiant et nom seulement (jamais l'email). */
export interface UserSummary {
  id: string;
  name: string;
  /** Pseudo unique : distingue deux personnes de même nom (null si pas encore choisi). */
  username?: string | null;
}

/** Ma relation avec un autre utilisateur. */
export type Relation = 'none' | 'outgoing' | 'incoming' | 'friends';

/** Résultat de GET /api/users/search. */
export interface UserResult extends UserSummary {
  relation: Relation;
  /** Invitation en attente entre nous (envoyée ou reçue), s'il y en a une. */
  requestId: string | null;
}

/** Un ami : `id` est l'identifiant de l'utilisateur, `since` la date d'acceptation. */
export interface Friend extends UserSummary {
  since: string;
}

/** Une invitation en attente : `id` est l'identifiant de l'invitation, `user` l'autre personne. */
export interface FriendRequest {
  id: string;
  user: UserSummary;
  createdAt: string;
}

/** Réponse de GET /api/friends. */
export interface FriendsOverview {
  friends: Friend[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
}

/** Élément du fil d'activité des amis (mission 21). */
export interface Activity {
  id: string;
  /** published : l'ami a publié ; shared : l'ami m'a partagé une piste ; friend : nous sommes devenus amis. */
  type: 'published' | 'shared' | 'friend';
  date: string;
  user: { id: string; name: string | null; username?: string | null };
  track: Track | null;
}
