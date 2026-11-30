/** Privé : visible par son propriétaire seulement. Public : visible et cherchable par tous les utilisateurs. */
export type Visibility = 'private' | 'public';

export type TrackAccess = 'owner' | 'public' | 'shared';

/** Un ami avec qui une piste est partagée. */
export interface SharedWith {
  id: string;
  name: string;
  sharedAt: string;
}

/** Métadonnées d'une piste renvoyées par l'API. */
export interface Track {
  id: string;
  title: string;
  originalName: string;
  mimeType: string;
  size: number;
  visibility: Visibility;
  createdAt: string;
  /** Nom du propriétaire : présent dans la recherche et la découverte (pistes des autres). */
  ownerName?: string | null;
  /** Pourquoi je vois cette piste : la mienne, publique, ou partagée avec moi (recherche, partages). */
  access?: TrackAccess;
  /** Mes pistes : nombre d'amis avec qui elle est partagée (badge « Partagé avec N »). */
  shareCount?: number;
  /** « Partagés avec moi » : date du partage. */
  sharedAt?: string;
}
