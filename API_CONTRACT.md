# Contrat HTTP

Base : `/api`. Sauf inscription et connexion, envoyer `Authorization: Bearer <token>`.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées ; les octets des fichiers audio restent sur le disque du serveur.

## Résumé des routes

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,username,email,password}` | `201 {token,user}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` |
| GET | `/users/me` | JWT | `200 User` |
| PUT | `/users/me` | `{name?, username?}` + JWT | `200 User` |
| GET | `/users/username-available?username=` | - | `200 {username, available, reason}` (projet, pseudo) |
| GET | `/tracks?page=1&limit=5` | JWT | `Page<Track>` (mes pistes) |
| POST | `/tracks` | multipart : `audio`, `title`, `visibility` (facultatif) | `201 Track` |
| PATCH | `/tracks/:id` | `{title?, visibility?}` + JWT | `200 Track` (projet, mission 16) |
| GET | `/tracks/:id/audio` | JWT | flux audio |
| DELETE | `/tracks/:id` | JWT | `204` (bonus) |
| GET | `/search?q=&scope=&page=&limit=` | JWT | `Page<TrackView>` (projet, mission 18) |
| GET | `/discover/recent?limit=10` | JWT | `TrackView[]` (projet, mission 18) |
| GET | `/users/search?q=` | JWT | `UserResult[]` (projet, mission 19) |
| GET | `/friends` | JWT | `{friends, incoming, outgoing}` (projet, mission 19) |
| POST | `/friends/requests` | `{userId}` + JWT | `201 {id, status, user}` (projet, mission 19) |
| POST | `/friends/requests/:id/accept` | JWT | `200 Friend` (projet, mission 19) |
| DELETE | `/friends/requests/:id` | JWT | `204` (projet, mission 19) |
| DELETE | `/friends/:userId` | JWT | `204` (projet, mission 19) |
| GET | `/tracks/:id/shares` | JWT | `SharedWith[]` (projet, mission 20) |
| POST | `/tracks/:id/shares` | `{userId}` + JWT | `201 SharedWith` (projet, mission 20) |
| DELETE | `/tracks/:id/shares/:userId` | JWT | `204` (projet, mission 20) |
| GET | `/shared-with-me?page=&limit=` | JWT | `Page<TrackView>` (projet, mission 20) |
| GET | `/activity?limit=20` | JWT | `Activity[]` (projet, mission 21) |

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Formats acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource, `409` email ou pseudo déjà utilisé (le corps contient alors `field` : `email` ou `username`).

## Formats

**User** (utilisateur connecté) : `{ "id", "name", "username", "email", "createdAt" }`. `username` est le **pseudo unique** (voir plus bas) ; il vaut `null` pour un compte créé avant son ajout.

**Track**

```json
{
  "id": "665f…",
  "ownerId": "665e…",
  "title": "Blues en La",
  "originalName": "blues.mp3",
  "mimeType": "audio/mpeg",
  "size": 4194304,
  "visibility": "private",
  "createdAt": "2026-11-30T18:00:00.000Z"
}
```

Dans `GET /tracks` (mes pistes), chaque piste contient aussi **`shareCount`** : le nombre d'amis avec qui elle est partagée (mission 20).

**TrackView** : piste éventuellement d'un autre utilisateur (recherche, découverte, partages). Mêmes champs que `Track`, plus `ownerName` (nom du propriétaire, jamais son email) et **`access`** : pourquoi l'utilisateur la voit (`owner`, `public` ou `shared`). Dans `GET /shared-with-me`, chaque élément contient aussi `sharedAt`.

```json
{ "id": "665f…", "ownerId": "665e…", "ownerName": "Léa", "title": "Blues en La", "originalName": "blues.mp3",
  "mimeType": "audio/mpeg", "size": 4194304, "visibility": "public", "access": "public",
  "createdAt": "2026-11-30T18:00:00.000Z" }
```

**SharedWith** : `{ "id", "name", "sharedAt" }` : un ami avec qui la piste est partagée (`id` = identifiant de l'ami).

**Activity** : `{ "id", "type", "date", "user": { "id", "name" }, "track": TrackView | null }`, avec `type` :
`published` (l'ami a publié une piste publique), `shared` (l'ami a partagé une piste avec moi), `friend` (nous sommes devenus amis ; `track` vaut `null`).

**Utilisateurs vus par les autres** : seulement `id`, `name` et `username` (pseudo, ou `null`), jamais l'email.

- `UserResult` : `{ "id", "name", "relation": "none" | "outgoing" | "incoming" | "friends", "requestId": "…" | null }` (`requestId` : invitation en attente entre nous, s'il y en a une).
- `Friend` : `{ "id", "name", "since" }` (`id` = identifiant de l'ami, `since` = date d'acceptation).
- `FriendRequest` : `{ "id", "user": { "id", "name" }, "createdAt" }` (`id` = identifiant de l'invitation, `user` = l'autre personne).

`visibility` vaut `private` (par défaut) ou `public`. Une piste créée avant l'ajout de ce champ est renvoyée avec `private`. Le nom de stockage sur le disque n'est jamais exposé.

## Règle d'accès aux pistes

Un utilisateur peut **lire** une piste (la voir, l'écouter) s'il en est le propriétaire, **ou** si elle est publique, **ou** si elle lui a été partagée **et** qu'il est toujours ami avec le propriétaire. Seul le propriétaire peut la **modifier**, la **partager** ou la **supprimer**. Quand l'accès est refusé, l'API répond `404` (et non `403`) pour ne pas révéler l'existence d'une piste privée. La règle est implémentée une seule fois, dans `backend/src/lib/access.js`.

## Détail des routes ajoutées ou modifiées par le projet

### POST `/tracks` — importer une piste (modifiée, mission 16)

- **Authentification** : JWT obligatoire.
- **Corps** : `multipart/form-data` avec `audio` (fichier, obligatoire), `title` (texte, facultatif : nom du fichier par défaut) et **`visibility`** (texte facultatif : `private` ou `public`, `private` par défaut).
- **Réponses** : `201 Track`.
- **Erreurs** : `400` fichier absent, format non accepté, fichier trop gros ou `visibility` invalide (le fichier déjà reçu est alors supprimé du disque) ; `401` sans JWT valide.

### PATCH `/tracks/:id` — modifier une piste (ajoutée, mission 16)

- **Authentification** : JWT obligatoire ; propriétaire de la piste seulement.
- **Paramètre** : `id`, identifiant de la piste.
- **Corps JSON** : au moins un des champs `title` (texte non vide, 120 caractères maximum, espaces de début et de fin retirés) et `visibility` (`private` ou `public`). Les autres champs (`ownerId`, etc.) sont ignorés.
- **Réponses** : `200 Track` (piste modifiée).
- **Erreurs** : `400` corps vide, titre vide ou trop long, visibilité invalide ; `401` sans JWT valide ; `404` identifiant invalide, piste inexistante ou appartenant à un autre utilisateur.

### GET `/tracks/:id/audio` — écouter une piste (modifiée, mission 16)

- **Authentification** : JWT obligatoire.
- **Accès** : propriétaire, **ou piste publique**, **ou piste partagée avec moi par un ami** (règle d'accès ci-dessus ; partage ajouté par la mission 20).
- **Réponses** : `200` flux audio avec le type MIME de la piste.
- **Erreurs** : `401` sans JWT valide ; `404` identifiant invalide, piste inexistante ou non lisible par l'utilisateur.

### DELETE `/tracks/:id`

Propriétaire seulement, même pour une piste publique (`404` sinon). Depuis la mission 20, les partages de la piste sont supprimés avec elle.

### GET `/search` — rechercher des pistes (ajoutée, mission 18)

- **Authentification** : JWT obligatoire.
- **Paramètres de requête** :
  - `q` (facultatif, 100 caractères maximum) : texte cherché dans le titre et le nom du fichier, « contient », sans tenir compte de la casse ni des accents (« blu » trouve « Blues », « ete » trouve « Été »). Les caractères spéciaux sont cherchés tels quels. Vide : tout le périmètre.
  - `scope` (facultatif, `all` par défaut) : `mine` (mes pistes), `public` (pistes publiques de tous), `shared` (pistes partagées avec moi par des amis, mission 20), `all` (les trois).
  - `page` (≥ 1, défaut 1) et `limit` (1 à 20, défaut 10).
- **Réponses** : `200 Page<TrackView>`, les plus récentes d'abord. Les pistes privées des autres utilisateurs ne sont jamais renvoyées.
- **Erreurs** : `400` `scope` invalide ou `q` trop long ; `401` sans JWT valide.

### GET `/discover/recent` — récemment ajoutés (ajoutée, mission 18)

- **Authentification** : JWT obligatoire.
- **Paramètre de requête** : `limit` (1 à 20, défaut 10).
- **Réponses** : `200 TrackView[]` : dernières pistes **publiques**, tous utilisateurs confondus, les plus récentes d'abord.
- **Erreurs** : `401` sans JWT valide.

### GET `/users/search` — chercher des utilisateurs à inviter (ajoutée, mission 19)

- **Authentification** : JWT obligatoire.
- **Paramètre de requête** : `q`, texte cherché dans le nom **ou le pseudo**, sans tenir compte de la casse ni des accents (« lea » trouve « Léa » et « @lea_guitare »). Si `q` commence par `@`, la recherche porte **seulement sur les pseudos** (« @lea_pi » trouve exactement `lea_piano`). Moins de 2 caractères : liste vide. 100 caractères maximum.
- **Réponses** : `200 UserResult[]` : 10 utilisateurs au plus, triés par nom, **sans l'utilisateur connecté**, avec la relation de chacun avec lui. Jamais d'email.
- **Erreurs** : `400` `q` trop long ; `401` sans JWT valide.

### GET `/friends` — mes amis et mes invitations (ajoutée, mission 19)

- **Authentification** : JWT obligatoire.
- **Réponses** : `200 { "friends": Friend[], "incoming": FriendRequest[], "outgoing": FriendRequest[] }` : amis triés par nom, invitations reçues et envoyées en attente.
- **Erreurs** : `401` sans JWT valide.

### POST `/friends/requests` — inviter un utilisateur (ajoutée, mission 19)

- **Authentification** : JWT obligatoire.
- **Corps JSON** : `{ "userId": "…" }`.
- **Réponses** : `201 { "id", "status": "pending", "user": { "id", "name" } }`. Si cet utilisateur m'avait déjà invité, son invitation est acceptée : `201` avec `"status": "accepted"`.
- **Erreurs** : `400` `userId` absent ou invalide, ou c'est moi ; `401` sans JWT valide ; `404` utilisateur inconnu ; `409` invitation déjà envoyée ou déjà amis (une seule relation par paire, garantie par un index unique).

### POST `/friends/requests/:id/accept` — accepter une invitation (ajoutée, mission 19)

- **Authentification** : JWT obligatoire ; **destinataire** de l'invitation seulement.
- **Réponses** : `200 Friend` (la personne qui m'avait invité).
- **Erreurs** : `401` sans JWT valide ; `404` invitation inconnue, déjà traitée, ou dont je ne suis pas le destinataire.

### DELETE `/friends/requests/:id` — refuser ou annuler une invitation (ajoutée, mission 19)

- **Authentification** : JWT obligatoire ; le destinataire (refus) ou l'auteur (annulation).
- **Réponses** : `204`.
- **Erreurs** : `401` sans JWT valide ; `404` invitation inconnue, déjà acceptée, ou qui ne me concerne pas.

### DELETE `/friends/:userId` — retirer un ami (ajoutée, mission 19)

- **Authentification** : JWT obligatoire.
- **Paramètre** : `userId`, identifiant de l'ami.
- **Réponses** : `204`. L'amitié est supprimée pour les deux utilisateurs, ainsi que **tous les partages entre eux, dans les deux sens** (mission 20). Redevenir amis ne les rétablit pas.
- **Erreurs** : `401` sans JWT valide ; `404` cet utilisateur n'est pas mon ami.

### GET `/tracks/:id/shares` — avec qui ma piste est partagée (ajoutée, mission 20)

- **Authentification** : JWT obligatoire ; propriétaire de la piste seulement.
- **Réponses** : `200 SharedWith[]`, par date de partage.
- **Erreurs** : `401` sans JWT valide ; `404` piste inconnue ou appartenant à un autre utilisateur.

### POST `/tracks/:id/shares` — partager ma piste avec un ami (ajoutée, mission 20)

- **Authentification** : JWT obligatoire ; propriétaire de la piste seulement.
- **Corps JSON** : `{ "userId": "…" }` (identifiant d'un **ami**).
- **Réponses** : `201 SharedWith` (partage créé) ou `200 SharedWith` (déjà partagée avec cet ami : pas d'erreur).
- **Erreurs** : `400` `userId` invalide, ce n'est pas un ami, ou c'est moi ; `401` sans JWT valide ; `404` piste inconnue ou appartenant à un autre utilisateur.

### DELETE `/tracks/:id/shares/:userId` — arrêter un partage (ajoutée, mission 20)

- **Authentification** : JWT obligatoire ; propriétaire de la piste seulement.
- **Réponses** : `204`. L'ami perd l'accès immédiatement (écoute, recherche, « partagés avec moi »).
- **Erreurs** : `401` sans JWT valide ; `404` piste inconnue, d'un autre utilisateur, ou non partagée avec cet utilisateur.

### GET `/shared-with-me` — pistes partagées avec moi (ajoutée, mission 20)

- **Authentification** : JWT obligatoire.
- **Paramètres de requête** : `page` (≥ 1, défaut 1) et `limit` (1 à 20, défaut 10).
- **Réponses** : `200 Page<TrackView>` (avec `sharedAt`), les plus récemment partagées d'abord. Seuls les partages de personnes qui sont **toujours mes amis** apparaissent.
- **Erreurs** : `401` sans JWT valide.

### GET `/activity` — activité de mes amis (ajoutée, mission 21)

- **Authentification** : JWT obligatoire.
- **Paramètre de requête** : `limit` (1 à 50, défaut 20).
- **Réponses** : `200 Activity[]`, la plus récente d'abord, fusion de trois sources : pistes publiques de mes amis, pistes que mes amis ont partagées avec moi, amitiés acceptées. L'activité est **calculée à chaque requête** : une piste redevenue privée, un partage arrêté ou un ami retiré n'y apparaissent plus. Jamais d'email.
- **Erreurs** : `401` sans JWT valide.

## Pseudo unique (ajouté après la mission 22)

Règles : 3 à 20 caractères, lettres minuscules, chiffres, `_` ou `.`, en commençant par une lettre. La saisie est normalisée avant d'être enregistrée : espaces et `@` initial retirés, minuscules. « Lea » et « lea » sont donc **le même pseudo**. L'unicité est garantie par un **index unique** MongoDB (`sparse` : les comptes créés avant le pseudo n'en ont pas, sans conflit entre eux).

### POST `/auth/register` — inscription (modifiée)

- **Corps JSON** : `{ "name", "username", "email", "password" }` ; `username` est **obligatoire**.
- **Réponses** : `201 { token, user }` (`user.username` normalisé).
- **Erreurs** : `400` données invalides (pseudo absent ou invalide : `field: "username"`) ; `409` email ou pseudo déjà utilisé (`field: "email"` ou `"username"`), y compris pour deux inscriptions simultanées (index unique).

### PUT `/users/me` — modifier mon profil (modifiée)

- **Authentification** : JWT obligatoire.
- **Corps JSON** : au moins un des champs `name` et `username`. Permet à un ancien compte de choisir son pseudo, ou de le changer. Renvoyer son propre pseudo n'est pas un doublon.
- **Réponses** : `200 User`.
- **Erreurs** : `400` corps vide, nom ou pseudo invalide ; `401` sans JWT valide ; `404` compte supprimé ; `409` pseudo déjà pris (`field: "username"`).

### GET `/users/username-available` — pseudo disponible ? (ajoutée)

- **Authentification** : **aucune** (utilisée pendant l'inscription). Un pseudo est public par nature : indiquer s'il existe ne révèle rien de privé, contrairement à un email.
- **Paramètre de requête** : `username`.
- **Réponses** : `200 { "username": "lea", "available": true, "reason": null }`. Pseudo pris : `available: false`, `reason: "Ce pseudo est déjà pris"`. Pseudo invalide : `username: null`, `available: false`, `reason` = règle de format.
