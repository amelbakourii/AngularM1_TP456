/** Données de l'utilisateur connecté renvoyées par l'API. */
export interface User {
  id: string;
  name: string;
  /** Pseudo unique (null pour un compte créé avant son ajout : à choisir dans le profil). */
  username: string | null;
  email: string;
  createdAt: string;
}
