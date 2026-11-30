# REPORT — Guitar Practice Cloud

Mini-projet du module Technologies Web (M1 MIAGE 2026-2027), à partir du TP4.

**Auteur** : Amel Bakouri · **Assistant IA** : Claude Code (Opus 5.5) · **État** : terminé (parties 1 et 2)

> Ce rapport décrit le travail effectué, les choix techniques, les fonctionnalités et les résultats des tests.
> Le détail de l'usage de l'assistant IA (prompts, propositions refusées, vérifications) est dans [RAPPORT_IA_TP4.md](RAPPORT_IA_TP4.md).

## Sommaire

1. [Le projet](#1-le-projet)
2. [Partie 1 — Lecteur audio WebAudio (terminée)](#2-partie-1--lecteur-audio-webaudio-terminée)
3. [Partie 2 — Fichiers publics, privés et partage entre amis (terminée)](#3-partie-2--fichiers-publics-privés-et-partage-entre-amis-terminée)
4. [Résultats des tests](#4-résultats-des-tests)
5. [Lancer le projet et les tests](#5-lancer-le-projet-et-les-tests)
6. [Limites et pistes d'amélioration](#6-limites-et-pistes-damélioration)

---

## 1. Le projet

Le prototype des TP1 à TP3 permet de créer un compte, de se connecter, d'importer des **backing tracks** (MP3, WAV, OGG, M4A, 25 Mo maximum), de les lister et de les écouter. La pile technique est **Angular 22** (composants standalone, signals) pour le frontend, et **Node.js / Express 5 / Mongoose** avec MongoDB Atlas pour le backend. Les fichiers audio sont stockés sur le disque du serveur.

Parmi les orientations proposées par le sujet, j'en combine deux :

1. **une application orientée musique** : un vrai lecteur audio construit avec la WebAudio API (partie 1, terminée) ;
2. **un mini réseau social de partage de morceaux** : fichiers publics et privés, recherche, amis, partage, activité (partie 2, terminée).

Les deux parties se renforcent : la partie 1 donne un lecteur riche, la partie 2 donne des morceaux à écouter au-delà des siens.

---

## 2. Partie 1 — Lecteur audio WebAudio (terminée)

### Fonctionnalités

| Demande du sujet | Réalisation |
|---|---|
| Forme d'onde | Calculée depuis le fichier déjà téléchargé (aucune requête de plus), dessinée dans un canvas net sur tous les écrans ; clic, glisser ou clavier pour se déplacer dans le morceau |
| Vu-mètres stéréo | Deux barres L/R : niveau RMS en dB, crête maintenue, voyant de saturation |
| Fréquences en temps réel | Spectre animé (échelle logarithmique 20 Hz-16 kHz) |
| Widgets personnalisés | Bouton rotatif, slider (horizontal ou vertical), interrupteur ; accessibles au clavier et compatibles avec les formulaires Angular |
| Balance et égaliseur graphique | Balance G/D, égaliseur 9 bandes (63 Hz-16 kHz), 5 presets, courbe de réponse, activation/désactivation |
| Effets paramétrables | Filtre (passe-bas, passe-haut, passe-bande ; cutoff et résonance), distorsion, delay avec feedback, reverb |
| Fond animé qui réagit à la musique | Shader WebGL2 plein écran : nappes de couleur, pulsation à chaque coup de grosse caisse, scintillements sur les aigus ; interface « verre » semi-transparente |

### Choix techniques principaux

- **Un seul `AudioContext`** pour toute l'application, créé au premier besoin. La lecture passe par un graphe WebAudio : `<audio>` → balance → égaliseur → effets → haut-parleurs, avec des analyseurs pour les vu-mètres, le spectre et le fond animé.
- **Pas de clic audible** : tous les réglages passent par des transitions de 15 ms (`setTargetAtTime`), et chaque effet est un étage *dry/wet* : l'allumer ne fait que changer deux volumes, sans reconnecter de nœuds.
- **Calculs isolés dans des fonctions pures** (`shared/utils/`), testables sans navigateur : niveaux en dB, bandes de fréquences, courbe de distorsion, réponse impulsionnelle de la reverb, détection des coups.
- **Réglages sauvegardés** dans le `localStorage`, avec validation des données relues.
- **Shader WebGL2 écrit à la main** plutôt que la librairie butterchurn : aucune dépendance, couleurs accordées au thème. Il est rendu à mi-résolution, ralenti sans musique et arrêté quand l'onglet est caché.
- **Accessibilité** : widgets au clavier (WAI-ARIA), focus visible, respect de `prefers-reduced-motion`, contraste du texte vérifié par le calcul sur les surfaces transparentes (WCAG AA), **au plus 3 flashs par seconde** (WCAG 2.3.1, épilepsie photosensible).
- **Replis** : sans WebAudio, le lecteur fonctionne sans traitement ; sans WebGL2, un dégradé fixe remplace le fond animé.
- **Aucune modification du backend ni nouvelle dépendance** : la WebAudio API, le canvas et WebGL2 sont natifs dans le navigateur.

---

## 3. Partie 2 — Fichiers publics, privés et partage entre amis (terminée)

Avant l'implémentation, le sujet demande de discuter avec l'assistant IA de quatre points : fonctionnalités, interfaces, implémentation et découpage. Cette section en est le résultat.

### 3.1 Orientation : application « solo » ou mini réseau social ?

| | Application « solo » | Mini réseau social |
|---|---|---|
| Contenu | Fichiers publics/privés, recherche, récemment ajoutés | Tout ce qui précède, **plus** amis, partage privé, activité des amis |
| Couverture de la diapo « Fichiers publics / privés » | Partielle : la diapo demande aussi amis, partage et arrêt du partage | **Complète** |
| Intérêt pour une app musicale | Faible : on reste seul avec ses morceaux | Fort : on écoute et on s'échange des backing tracks entre musiciens |
| Risque | Faible | Plus de modèles de données et de règles d'accès |

**Choix : le mini réseau social, construit par couches.** Les premières étapes livrent la version « solo » (public/privé, recherche, récemment ajoutés). Les suivantes ajoutent les amis, le partage et l'activité. Chaque étape laisse une application qui fonctionne, ce qui limite le risque.

### 3.2 Fonctionnalités souhaitées

| # | Fonctionnalité | Détail |
|---|---|---|
| F1 | **Visibilité** d'un fichier | Privé (par défaut) ou public, modifiable à tout moment par le propriétaire |
| F2 | **Fichiers publics** | Visibles, cherchables et écoutables par tout utilisateur connecté |
| F3 | **Récemment ajoutés** | Les derniers fichiers publics, avec le nom de leur auteur |
| F4 | **Recherche** | Par titre ou nom de fichier, insensible à la casse et aux accents ; filtres « Tout / Mes fichiers / Publics / Partagés avec moi » ; pagination |
| F5 | **Amis** | Chercher un utilisateur, l'inviter ; accepter, refuser ou annuler une invitation ; retirer un ami |
| F6 | **Partage privé** | Partager un fichier privé avec un ou plusieurs amis ; voir avec qui il est partagé |
| F7 | **Arrêt du partage** | Retirer l'accès d'un ami ; automatique si l'amitié est rompue ou si le fichier est supprimé |
| F8 | **Activité des amis** | « X a publié… », « X a partagé … avec vous », « X et vous êtes amis » |
| F9 | **Lecteur partout** | Écouter n'importe quel fichier accessible depuis n'importe quelle page, avec tout le traitement audio de la partie 1 |
| F10 | **Pseudo unique** (ajouté ensuite) | Chaque utilisateur a un pseudo unique (`@lea_guitare`) pour être trouvé sans ambiguïté, même si plusieurs personnes portent le même nom |

Hors périmètre, pour rester réaliste : commentaires, « j'aime », notifications en temps réel (WebSocket), accès sans compte.

### 3.3 Interfaces proposées

**Options étudiées :**

| Question | Option A | Option B | Choix |
|---|---|---|---|
| Organisation | Onglets dans la page actuelle | **Pages séparées** dans le menu (Mes pistes, Découvrir, Amis) | **B** : la page des pistes fait déjà ~600 lignes ; des routes séparées donnent des URL partageables et des composants plus petits |
| Lecteur | Un lecteur par page | **Lecteur global** en bas de l'écran (comme Spotify) | **B** : la musique continue quand on change de page, et il est indispensable pour écouter depuis « Découvrir » |
| Partage | Lien secret à copier | **Fenêtre « Partager »** avec la liste des amis et un interrupteur par ami | **B** : correspond au sujet (partage avec des amis) et rend l'arrêt du partage évident |
| Ajout d'amis | Saisie de l'email exact | **Recherche d'utilisateurs par nom** | **B**, en n'affichant que le nom (jamais l'email) pour protéger la vie privée |
| Recherche | Bouton « Rechercher » | **Recherche pendant la frappe** (300 ms après la dernière touche) | **B** : plus moderne, sans surcharger le serveur |

**Maquette des écrans (fil de fer) :**

```
┌──────────────┬────────────────────────────────────────────────────────┐
│ ♫ GPC        │  DÉCOUVRIR                                             │
│              │  ┌──────────────────────────────────────────────────┐  │
│ ▸ Mes pistes │  │ 🔍 Rechercher un morceau…                        │  │
│ ▸ Découvrir  │  └──────────────────────────────────────────────────┘  │
│ ▸ Amis  (2)  │  [Tout] [Mes fichiers] [Publics] [Partagés avec moi]   │
│ ▸ Profil     │                                                        │
│              │  Récemment ajoutés                                     │
│              │  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐                   │
│              │  │ ▶    │ │ ▶    │ │ ▶    │ │ ▶    │                   │
│              │  │Blues │ │Funk  │ │Rock  │ │Jazz  │                   │
│              │  │par Léa│ │par Tom│ │…     │ │…     │                   │
│              │  └──────┘ └──────┘ └──────┘ └──────┘                   │
├──────────────┴────────────────────────────────────────────────────────┤
│ ▶  Blues en La — Léa      ▁▃▅▇▅▃▁ forme d'onde ▁▃▅▇      L▮▮▮ R▮▮  ⚙ │
└───────────────────────────────────────────────────────────────────────┘

Carte d'un de mes fichiers :          Fenêtre « Partager “Blues en La” » :
┌──────────────┐                      ┌───────────────────────────────┐
│  ▶  pochette │                      │ Visibilité : (•) Privé ( ) Public│
│ Blues en La  │                      │ Partagé avec :                │
│ 🔒 Privé · 👥 2│                      │  Léa            [● partagé ]  │
│ [Partager…] 🗑│                      │  Tom            [○         ]  │
└──────────────┘                      └───────────────────────────────┘

Page Amis : [Mes amis] [Invitations (2)] [Activité]
  Activité : • Léa a publié « Funk en Mi »          il y a 2 h   ▶
             • Tom a partagé « Rock » avec vous      hier         ▶
```

### 3.4 Choix techniques

#### Modèle de données (MongoDB / Mongoose)

| Collection | Champs | Index / contraintes |
|---|---|---|
| `Track` (existant, étendu) | + `visibility` : `private` ou `public` (défaut `private`) ; + `searchText` : titre et nom de fichier en minuscules, sans accents | `{ visibility, createdAt }` pour « récemment ajoutés » |
| `Friendship` (nouveau) | `requester`, `recipient`, `status` (`pending` ou `accepted`), `pairKey` (les deux id triés) | `pairKey` **unique** : une seule relation par paire, même si A et B s'invitent en même temps |
| `Share` (nouveau) | `trackId`, `ownerId`, `recipientId`, `createdAt` | `{ trackId, recipientId }` **unique** ; `{ recipientId, createdAt }` pour « partagés avec moi » |

**Activité des amis calculée, sans collection dédiée** : le flux est construit à partir des fichiers publics des amis, des partages reçus et des amitiés acceptées. Une collection « Activity » aurait pu contenir des entrées périmées (fichier supprimé, partage arrêté) ; ici, l'activité est toujours cohérente.

#### Règle d'accès (le cœur de la sécurité)

Un utilisateur peut **lire** (voir, écouter) un fichier si :

> il en est le **propriétaire**, **ou** le fichier est **public**, **ou** le fichier est **partagé avec lui** et ils sont **toujours amis**.

Seul le propriétaire peut le **modifier**, le **partager** ou le **supprimer**. Cette règle est écrite **une seule fois**, dans une fonction pure du backend (`src/lib/access.js`), utilisée par toutes les routes et testée cas par cas.

- **Vérification toujours côté serveur** : masquer un bouton dans Angular ne protège rien.
- **404 plutôt que 403** pour un fichier inaccessible : on ne révèle pas son existence (même comportement qu'aujourd'hui).
- **Recherche sûre** : le texte saisi est limité en longueur et **échappé** avant d'être utilisé dans une expression régulière MongoDB (pas d'injection, pas d'expression piège).
- **Vie privée** : la recherche d'utilisateurs renvoie le nom et l'identifiant, jamais l'email.

#### Recherche

Recherche « contient » sur `searchText`, avec le texte normalisé de la même façon (minuscules, accents retirés) : « blu » trouve « Blues », « eté » trouve « Été ». Un index texte MongoDB a été écarté : il ne trouve que des mots entiers (« blu » ne trouverait rien). À l'échelle d'un mini-projet, la recherche « contient » est rapide. Les fichiers existants recevront leur `searchText` via un petit script de migration.

#### Routes prévues (à ajouter à `API_CONTRACT.md` au fil des étapes)

| Méthode | Route | Rôle |
|---|---|---|
| PATCH | `/api/tracks/:id` | Modifier titre et visibilité (propriétaire) |
| GET | `/api/tracks/:id/audio` | *Existante* : élargie aux fichiers publics et partagés avec moi |
| GET | `/api/discover/recent` | Derniers fichiers publics |
| GET | `/api/search?q=&scope=&page=&limit=` | Recherche paginée (`scope` : `all`, `mine`, `public`, `shared`) |
| GET | `/api/users/search?q=` | Chercher des utilisateurs à inviter |
| GET | `/api/friends` | Mes amis, invitations reçues et envoyées |
| POST | `/api/friends/requests` | Inviter un utilisateur |
| POST | `/api/friends/requests/:id/accept` | Accepter une invitation |
| DELETE | `/api/friends/requests/:id` | Refuser ou annuler une invitation |
| DELETE | `/api/friends/:userId` | Retirer un ami (et arrêter les partages entre nous) |
| GET / POST | `/api/tracks/:id/shares` | Voir / ajouter les amis avec qui un fichier est partagé |
| DELETE | `/api/tracks/:id/shares/:userId` | Arrêter un partage |
| GET | `/api/shared-with-me` | Fichiers partagés avec moi |
| GET | `/api/activity` | Activité de mes amis |

#### Organisation du code

- **Backend** : `app.js` contient aujourd'hui toutes les routes (~400 lignes). Il sera découpé en **routeurs** (`routes/auth.js`, `tracks.js`, `search.js`, `friends.js`, `shares.js`), avec un middleware d'authentification et des modules purs (`lib/access.js`, `lib/search.js`), **sans changer le comportement** des routes existantes.
- **Frontend** : un service par domaine dans `shared/services/` (`DiscoverService`, `FriendService`, `ShareService`), une page par route (`discover-page`, `friends-page`), une fenêtre de partage (`share-dialog`), et le lecteur extrait de la page des pistes en `PlayerService` + `<app-player-bar>`.

#### Tests

- **Backend** : tests unitaires des fonctions pures (règle d'accès, normalisation et échappement de la recherche), plus **tests d'intégration des routes** sur une base MongoDB lancée en mémoire (`mongodb-memory-server`, dépendance de développement uniquement). Les tests ne touchent jamais la base Atlas réelle. Au premier lancement, le paquet télécharge une fois une archive MongoDB d'environ 500 Mo (74 Mo une fois installée, dans `backend/node_modules/.cache`).
- **Frontend** : Vitest, comme pour la partie 1 : services testés avec `HttpTestingController`, composants testés au clavier et avec les attributs ARIA.
- Chaque étape doit laisser **tous** les tests au vert, les anciens compris.

### 3.5 Découpage du travail

| Étape | Contenu | Couvre | État |
|---|---|---|---|
| **M15** | Fondations backend : découpage en routeurs, module d'accès, tests d'intégration avec MongoDB en mémoire | — | ✅ Fait |
| **M16** | Fichiers publics et privés : visibilité, modification, écoute des fichiers publics, badge et interrupteur sur les cartes | F1, F2 | ✅ Fait |
| **M17** | Lecteur global : le lecteur sort de la page des pistes et devient disponible partout | F9 | ✅ Fait |
| **M18** | Découvrir : recherche et « récemment ajoutés » | F3, F4 | ✅ Fait |
| **M19** | Amis : recherche d'utilisateurs, invitations, liste d'amis | F5 | ✅ Fait |
| **M20** | Partage privé : fenêtre de partage, arrêt du partage, « partagés avec moi » | F6, F7, F4 (filtre) | ✅ Fait |
| **M21** | Activité des amis | F8 | ✅ Fait |
| **M22** | Finitions : captures, accessibilité, rapport final | — | ✅ Fait |
| **M23** | Pseudo unique : inscription, profil, recherche « @pseudo » | F10 | ✅ Fait |

Les prompts de chaque étape et le compte rendu de leur exécution sont dans [RAPPORT_IA_TP4.md](RAPPORT_IA_TP4.md), partie 2.

### 3.6 Travail réalisé

#### M15 — Fondations du backend ✅

**Objectif** : préparer le backend aux nouvelles fonctionnalités sans changer le comportement des routes existantes.

- **Découpage de `app.js`** (toutes les routes dans un fichier de ~400 lignes) en modules :

  | Fichier | Rôle |
  |---|---|
  | `src/app.js` | Création de l'application, middlewares communs, gestionnaire d'erreurs |
  | `src/middleware/auth.js` | Création du JWT et protection des routes |
  | `src/middleware/upload.js` | Multer : taille, types autorisés, nom de stockage |
  | `src/lib/access.js` | **Règle d'accès** (fonctions pures `canRead`, `canManage`, `isOwner`) |
  | `src/routes/auth.js`, `users.js`, `tracks.js` | Une famille de routes par fichier (routeurs Express) |

- **Dossier d'uploads configurable** : `createApp({ uploadsDir })`. Le serveur utilise toujours `data/uploads`, les tests un dossier temporaire.
- **Écoute d'une piste** : la décision passe désormais par `canRead`. Le résultat est identique pour l'instant (propriétaire seulement), mais la route est prête pour les fichiers publics et partagés.
- **Tests d'intégration** : `mongodb-memory-server` (dépendance de développement) lance une vraie base MongoDB en mémoire pour chaque fichier de test. Les tests ne touchent jamais la base Atlas, le fichier `.env` ni les vrais uploads. Les logs de l'API sont coupés pendant les tests (`TEST_LOGS=1` pour les voir).
- **Contrat HTTP inchangé** : aucune route ajoutée ni modifiée, le frontend fonctionne sans changement.

**Tests ajoutés** : 6 tests de la règle d'accès (propriétaire, autre utilisateur, piste publique, piste ancienne sans visibilité, partage avec et sans amitié, entrées absentes) et 7 tests d'intégration des routes existantes (inscription, connexion, profil, upload, pagination, écoute, suppression avec vérification du disque). **Backend : 15 tests sur 15.**

**Point d'attention** : `npm audit` signale 5 vulnérabilités dans des dépendances qui existaient avant cette mission (Express via `body-parser`, `qs` et `proxy-addr`, Mongoose, Multer), avec un correctif disponible par `npm audit fix`. Elles n'ont pas été corrigées automatiquement : c'est une mise à jour de dépendances à décider à part.

#### M16 — Fichiers publics et privés ✅

**Fonctionnalités** : F1 (visibilité), F2 (fichiers publics lisibles par tous).

- **Backend**
  - `Track.visibility` : `private` (par défaut) ou `public`, validé par Mongoose. Les pistes créées avant n'ont pas ce champ : elles sont renvoyées et traitées comme privées.
  - `POST /api/tracks` accepte un champ `visibility` facultatif. Une valeur invalide donne une erreur 400, et le fichier déjà écrit par Multer est supprimé (pas de fichier orphelin).
  - **Nouvelle route `PATCH /api/tracks/:id`** (propriétaire seulement) : titre et/ou visibilité. La validation est dans une fonction pure (`lib/track-input.js`) qui **ignore tout autre champ** : un client ne peut jamais changer `ownerId` ou le fichier stocké.
  - L'écoute d'une piste publique est permise à tout utilisateur connecté, via `canRead`. La suppression reste réservée au propriétaire.
  - `API_CONTRACT.md` mis à jour (format `Track`, règle d'accès, détail des routes).
- **Frontend**
  - Formulaire d'import : choix **Privé / Public** (boutons radio, Privé par défaut).
  - Sur chaque carte : **badge cliquable** « 🔒 Privé » ou « 🌐 Public » (rose). Le libellé accessible annonce l'état et l'action (« Privé. Rendre public : Blues en La »).
  - **Mise à jour optimiste** : la carte change tout de suite. Si la requête échoue, elle revient à l'état précédent et le message du serveur s'affiche, pour que l'écran n'indique jamais un état faux sur ce qui est public.

**Tests ajoutés** : backend 9 (validation pure ; upload privé par défaut, public, invalide sans fichier orphelin ; liste ; PATCH par le propriétaire, refus pour un autre utilisateur ou un id invalide, corps vide ou invalide, sans JWT ; une piste publique lisible par un autre utilisateur, plus après être redevenue privée ; suppression toujours réservée au propriétaire). Frontend 6 (service : upload avec visibilité, PATCH ; page : badges et ARIA, bascule réussie, échec avec retour arrière, import public puis retour à « Privé »).

#### M17 — Lecteur global ✅

**Fonctionnalité** : F9 (écouter n'importe quel fichier accessible, depuis n'importe quelle page).

Le lecteur (forme d'onde, vu-mètres, spectre, réglages audio, effets) vivait dans la page des pistes : impossible d'écouter un morceau depuis une autre page, et la musique s'arrêtait dès qu'on la quittait.

- **`PlayerService`** (service racine) : état et logique de lecture (téléchargement du fichier, forme d'onde, boucle d'animation, volume), repris à l'identique de la page des pistes, plus :
  - **arrêt automatique à la déconnexion** (le morceau d'un compte ne continue pas après) ;
  - **annulation du téléchargement** en cours si l'on se déconnecte entre-temps ;
  - `stopIfCurrent(piste)`, utilisé à la suppression ;
  - un message d'erreur adapté aux morceaux des autres (« introuvable ou n'est plus accessible »).
- **`<app-player-bar>`** dans `AppComponent` : template, styles et accessibilité inchangés. Il possède l'élément `<audio>` et le confie au service. Les messages « Téléchargement du morceau… » et les erreurs de lecture s'affichent désormais en bas à droite, sur toutes les pages.
- **Page des pistes allégée** (de ~600 à 360 lignes) : liste, import, visibilité, suppression ; la lecture est déléguée au lecteur global.

**Tests** : les 14 tests du lecteur ont été **déplacés** de `tracks-page.spec.ts` vers `player-bar.spec.ts` et adaptés au service (mêmes scénarios), puis complétés. Nouveaux tests : rien d'affiché sans morceau ; message de téléchargement puis d'erreur, refermable ; déconnexion qui arrête le lecteur et annule un téléchargement ; `stopIfCurrent` ; carte qui lance le lecteur global ; suppression d'une autre piste sans couper la musique ; **la musique continue quand on quitte la page**. Frontend : 240 tests (233 avant, aucun perdu).

#### M18 — Découvrir : recherche et « récemment ajoutés » ✅

**Fonctionnalités** : F3 (récemment ajoutés), F4 (recherche ; le filtre « Partagés avec moi » viendra avec M20).

- **Backend**
  - `Track.searchText` : titre + nom de fichier normalisés (minuscules, accents retirés). Il est calculé automatiquement par un hook Mongoose et n'est jamais envoyé au frontend. `PATCH` passe désormais par `save()` pour que le texte suive un changement de titre.
  - `lib/search.js` (fonctions pures) : `normalize`, `escapeRegex` (les caractères spéciaux sont cherchés tels quels), `parseSearchQuery` (validation), `buildSearchFilter`. Ce dernier **ne peut produire que** « mes pistes » et/ou « pistes publiques » : une piste privée d'un autre n'est jamais incluse.
  - **`GET /api/search`** (`q`, `scope` = `all`/`mine`/`public`, pagination) et **`GET /api/discover/recent`**. Les résultats contiennent le **nom du propriétaire, jamais son email** (`lib/track-view.js`, liste blanche de champs).
  - **Migration au démarrage** (`lib/migrations.js`, idempotente) : les pistes importées avant cette étape reçoivent leur `searchText` et deviennent cherchables.
- **Frontend**
  - Page **`/discover`** (« Découvrir » dans le menu) : bandeau avec un champ de recherche (`role="search"`), filtres Tout / Mes fichiers / Publics, « Récemment ajoutés » quand le champ est vide, résultats paginés.
  - **Recherche pendant la frappe** : 300 ms après la dernière touche. `switchMap` annule la requête précédente, pour qu'une réponse lente n'écrase jamais une réponse plus récente.
  - **L'URL est la source de vérité** (`/discover?q=blues&scope=public`) : une recherche se partage par lien, et le bouton « Précédent » du navigateur fonctionne.
  - Tuile de piste réutilisable **`<app-track-tile>`** (pochette, lecture par le lecteur global, « par Léa », badge de visibilité). Les styles des cartes sont mis en commun avec « Mes pistes », ainsi que l'affichage du format et de la taille (`shared/utils/track-format.ts`).
  - Accessibilité : nombre de résultats annoncé (`aria-live`), filtres avec `aria-pressed`, liste marquée `aria-busy` pendant le chargement, messages explicites pour aucun résultat et en cas d'erreur.

**Tests ajoutés** : backend 12 (normalisation, échappement, validation des paramètres, filtre sans fuite de pistes privées ; recherche partielle sans casse ni accents, périmètres, nom sans email ni champs internes, pagination, caractères spéciaux, erreurs 400/401, titre modifié de nouveau cherchable, récemment ajoutés, migration idempotente). Frontend 15 (service ; URL → paramètres ; ouverture ; frappe avec anti-rebond ; annulation ; filtres ; URL partagée ; erreur puis reprise ; effacer ; lecture ; tuile).

#### M19 — Amis ✅

**Fonctionnalité** : F5 (chercher un utilisateur, l'inviter ; accepter, refuser, annuler ; retirer un ami).

- **Backend**
  - Modèle **`Friendship`** (`requester`, `recipient`, `status` = `pending`/`accepted`, `acceptedAt`). La **clé de paire** (`pairKey` : les deux identifiants triés) a un **index unique** : une seule relation par paire, même si deux invitations partent au même instant. Le doublon est refusé par MongoDB, et l'erreur est convertie en 409.
  - **Invitation croisée** : si B invite A alors que A avait déjà invité B, l'invitation de A est acceptée directement.
  - **Recherche d'utilisateurs** insensible à la casse et aux accents (« lea » trouve « Léa »), grâce à un motif construit par une fonction pure qui échappe la saisie. Elle demande au moins 2 caractères (on ne liste pas tous les inscrits), renvoie 10 résultats au plus, exclut l'utilisateur connecté, et **n'expose que le nom, jamais l'email**.
  - 6 routes : `GET /api/users/search`, `GET /api/friends`, `POST /api/friends/requests`, `POST …/:id/accept` (destinataire seulement), `DELETE /api/friends/requests/:id` (refus ou annulation), `DELETE /api/friends/:userId`. Toutes documentées dans `API_CONTRACT.md`.
  - `lib/friends.js` : `areFriends`, `friendIdsOf`, `relationOf`, réutilisés par le partage et l'activité.
- **Frontend**
  - **`FriendService`** : la liste vit dans un signal partagé entre la page et le menu. Elle est chargée dès la connexion, vidée à la déconnexion et rechargée après chaque action (le serveur fait foi).
  - Page **`/friends`** avec trois **onglets accessibles** (motif WAI-ARIA *tabs* : un seul onglet dans l'ordre de tabulation, flèches, Début, Fin ; onglet dans l'URL `?tab=requests`) : « Mes amis », « Invitations » (reçues et envoyées), « Ajouter » (recherche pendant la frappe, bouton adapté à la relation : Inviter, Annuler, Accepter ou « Ami ✓ »).
  - **Pastille** dans le menu avec le nombre d'invitations reçues (texte complet lu par les lecteurs d'écran).
  - Avatars : initiale sur une couleur stable calculée depuis le nom. Retrait d'un ami après confirmation (le message prévient que les partages s'arrêteront).
  - En cas d'erreur (par exemple l'autre personne a déjà annulé), le message du serveur s'affiche et la liste se resynchronise.

**Tests ajoutés** : backend 10 (clé de paire, relation, motif sans accents ; recherche sans email ni moi-même, minimum 2 lettres ; invitation puis acceptation par le seul destinataire ; invitation croisée et doublons 409 ; invitations invalides 400/404/401 ; refus et annulation, un tiers ne peut rien ; retrait d'un ami). Frontend 13 (avatar ; service : chargement à la connexion, vidage à la déconnexion, routes, rechargement ; page : onglets et ARIA, clavier, accepter, refuser et annuler, retirer avec confirmation, recherche avec anti-rebond et boutons par relation, erreur avec resynchronisation, chargement impossible).

#### M20 — Partage privé avec des amis ✅

**Fonctionnalités** : F6 (partager un fichier privé avec des amis, voir avec qui), F7 (arrêter un partage, et arrêt automatique), F4 (filtre « Partagés avec moi »).

- **Backend**
  - Modèle **`Share`** (`trackId`, `ownerId`, `recipientId`) avec un index unique (une piste n'est partagée qu'une fois avec la même personne).
  - **La règle d'accès est complète** : l'écoute d'une piste privée d'un autre utilisateur n'est permise que si elle lui est partagée **et** qu'ils sont **toujours amis** (`canRead`, préparé dès M15).
  - 4 routes : voir, ajouter et arrêter les partages d'une piste (**propriétaire seulement** ; partage **avec un ami seulement**, sinon 400), et `GET /api/shared-with-me`. Partager deux fois n'est pas une erreur (200).
  - **Arrêts automatiques** : retirer un ami supprime les partages **dans les deux sens** (redevenir amis ne les rétablit pas), et supprimer une piste supprime ses partages. Le routeur des amis reçoit ce nettoyage en option (`friendsRouter({ onFriendshipEnded })`), sans dépendre lui-même des partages.
  - Recherche : périmètre **`shared`**, et `all` inclut désormais les pistes partagées avec moi. Chaque résultat indique **`access`** (`owner`, `public` ou `shared`). « Mes pistes » renvoie **`shareCount`**.
- **Frontend**
  - Bouton **« Partager… »** sur chaque carte de « Mes pistes ». Il ouvre une **fenêtre** (MatDialog : piège du focus, Échap, retour du focus) avec un interrupteur « Rendre public » et **un interrupteur par ami** (allumé = partagé, éteint = **partage arrêté**). Chaque changement est enregistré tout de suite ; en cas d'échec, l'interrupteur revient à sa position et le message du serveur s'affiche.
  - Aucun ami : lien direct vers « Amis › Ajouter ».
  - Badge **« Partagé avec N amis »** sur la carte, mis à jour à la fermeture de la fenêtre, quelle que soit la façon de la fermer.
  - Découvrir : filtre **« Partagés avec moi »**, et badge violet **« Partagé avec vous »** sur les tuiles concernées.

**Tests ajoutés** : backend 9 (`access` ; partage puis écoute et « partagés avec moi » ; recherche partagée sans fuite vers un tiers ; arrêt avec perte d'accès immédiate ; refus pour un non-ami, la piste d'un autre, soi-même ; retrait d'un ami qui arrête les partages dans les deux sens ; suppression de piste ; piste publique sans partage). Frontend 8 (fenêtre : interrupteurs, partager et arrêter, échec avec retour en arrière, rendre public, aucun ami ; service ; ouverture depuis la carte et mise à jour du badge ; badge « Partagé avec vous »).

#### M21 — Activité des amis ✅

**Fonctionnalité** : F8 (voir l'activité de ses amis).

- **Backend** : **`GET /api/activity`**. Le fil est **calculé à chaque requête** en fusionnant trois sources : les pistes publiques de mes amis (« X a publié… »), les pistes qu'ils m'ont partagées (« X a partagé … avec vous ») et les amitiés acceptées (« Vous êtes maintenant ami avec X »). Il est trié du plus récent au plus ancien, avec une limite. Comme prévu dans le plan, **aucune collection « Activity »** : une piste redevenue privée, un partage arrêté ou un ami retiré disparaissent du fil sans code de nettoyage. Seuls les amis comptent, jamais d'email, et les pistes ont le même format sûr que la recherche.
- **Frontend** : onglet **« Activité »**, premier et par défaut de la page Amis. Chaque événement a un avatar, une phrase, une icône, une **date relative** (« il y a 3 heures », « hier », via `Intl.RelativeTimeFormat`, fonction pure testée) et un **bouton lecture** qui passe par le lecteur global. État vide avec un lien vers « Ajouter des amis », message d'erreur avec « Réessayer ». Le fil est rechargé à chaque retour sur l'onglet.

**Tests ajoutés** : backend 6 (fusion et tri ; sans ami ; les trois types fusionnés sans piste privée non partagée ni activité d'un non-ami ; disparition après dépublication, arrêt du partage, retrait de l'ami ; limite). Frontend 3 (dates relatives ; fil par défaut avec lecture ; état vide, erreur et reprise), plus l'adaptation des tests d'onglets au nouvel onglet par défaut.

#### M22 — Finitions et vérification de bout en bout ✅

- **Parcours complet automatisé** (`backend/test/journey.test.js`), avec deux comptes et de vraies requêtes HTTP sur une vraie base (en mémoire) : Léa importe deux morceaux et en publie un → Tom le trouve (« blues »), le voit dans « récemment ajoutés », l'écoute, mais ne trouve ni n'écoute le morceau privé → Tom cherche « lea », l'invite → Léa accepte → Léa partage sa démo privée → Tom l'écoute, la retrouve dans « partagés avec moi », la recherche et son fil d'activité → Léa arrête le partage, Tom perd l'accès → nouveau partage, puis Tom retire Léa de ses amis : le partage s'arrête et le fil se vide → le morceau public reste écoutable, seule Léa peut le supprimer.
- **Vérification dans un vrai navigateur** : l'application (vraie API + build de production) a été lancée sur une base de démonstration en mémoire (4 comptes, 6 morceaux, amitiés, invitations, partages), puis photographiée page par page dans Chrome, sur ordinateur et dans un cadre de 390 px de large (téléphone). Cette vérification a révélé :
  - **un vrai bug, présent avant le projet** : les noms de fichiers accentués étaient abîmés (« Démo secrète.mp3 » devenait « DÃ©mo secrÃ¨te.mp3 »), parce que Multer lit par défaut les noms en latin-1 alors que les navigateurs les envoient en UTF-8. Cela faussait aussi la recherche sur le nom de fichier. Corrigé (`defParamCharset: "utf8"`), avec un test dont on a vérifié qu'il **échoue sans la correction** ;
  - « Récemment ajoutés » s'affichait aussi sous le filtre « Partagés avec moi » (trompeur) : désormais seulement sans recherche ni filtre ;
  - un espacement manquant sous le bandeau de « Découvrir » ;
  - sur mobile, un menu à 4 entrées mal replié et un onglet coupé sur deux lignes : le menu est maintenant une ligne défilante sous le logo, et les onglets ne passent plus à la ligne.
- **`API_CONTRACT.md`** relu et comparé au code : **23 routes** (9 d'origine, dont 3 dont le comportement a changé, et 14 ajoutées), toutes implémentées et chacune documentée (méthode, URL, authentification, paramètres, corps, réponses, erreurs), formats `Track`, `TrackView`, `UserResult`, `Friend`, `FriendRequest`, `SharedWith`, `Activity`, et la règle d'accès.

**Captures** (Chrome, données de démonstration ; compte de Léa sauf mention) :

| Activité des amis | Découvrir |
|---|---|
| ![Activité](captures/projet-01-activite.png) | ![Découvrir](captures/projet-02-decouvrir.png) |
| **Recherche « blues » (compte de Tom)** | **Partagés avec moi** |
| ![Recherche](captures/projet-03-recherche.png) | ![Partagés avec moi](captures/projet-04-partages-avec-moi.png) |
| **Mes pistes : visibilité, partages** | **Invitations reçues et envoyées** |
| ![Mes pistes](captures/projet-05-mes-pistes.png) | ![Invitations](captures/projet-06-invitations.png) |

![Page Amis sur mobile](captures/projet-07-mobile.png)

#### M23 — Pseudo unique ✅

**Demande** (après la mission 22) : « rajouter un pseudo unique pour chercher la personne, sans doublon ». Deux personnes peuvent s'appeler « Léa » ; le pseudo permet de trouver la bonne.

- **Règles** : 3 à 20 caractères, lettres minuscules, chiffres, `_` ou `.`, commence par une lettre. La saisie est normalisée (espaces et `@` initial retirés, minuscules) : « Lea » et « lea » sont **le même pseudo**. Les règles sont identiques côté backend (`lib/username.js`) et frontend (`shared/validators/username.ts`).
- **Pas de doublon, garanti par la base** : index **unique** MongoDB, `sparse` pour que les anciens comptes sans pseudo ne soient pas en conflit entre eux. Un doublon (y compris deux inscriptions au même instant) donne une erreur 409 qui indique le champ concerné (`field: "username"` ou `"email"`).
- **Inscription** : pseudo obligatoire, avec un « @ » devant le champ ; la **disponibilité est vérifiée pendant la frappe** (400 ms après la dernière touche, via la nouvelle route publique `GET /api/users/username-available`) : « Vérification… », « ✓ Pseudo disponible » ou « déjà pris », annoncés aux lecteurs d'écran. Le serveur revérifie de toute façon à l'envoi.
- **Profil** : affiche `@pseudo` ; un **ancien compte** est invité à en choisir un ; on peut le changer (garder le sien n'est pas un doublon).
- **Recherche d'amis** : par nom **ou** pseudo ; **`@lea_pi`** cherche seulement dans les pseudos, pour trouver exactement une personne. Le pseudo apparaît à côté du nom dans les résultats, les amis et les invitations. Jamais d'email.
- Compte de démonstration : pseudo `demo`.

Vérifié sur le serveur de démonstration avec deux comptes « Léa » : « lea » renvoie `@lea_guitare` et `@lea_piano`, « @lea_p » ne renvoie que `@lea_piano`.

| Inscription | Pseudos dans les invitations |
|---|---|
| ![Inscription avec pseudo](captures/projet-08-inscription-pseudo.png) | ![Pseudos](captures/projet-09-pseudos-invitations.png) |

**Tests ajoutés** : backend 9 (normalisation et règles ; champ en doublon ; pseudo obligatoire et normalisé ; doublon par la casse refusé (409) ; index unique et anciens comptes sans pseudo ; disponibilité sans être connecté ; choisir ou changer son pseudo ; recherche par nom, par `@pseudo`, et pseudo dans les invitations). Frontend 10 (validateurs ; inscription : vérification après la frappe, déjà pris, format invalide, envoi normalisé et 409 rattaché au champ, réussite ; profil : garder son pseudo, ancien compte, 409 ; pseudo affiché dans la recherche d'amis). `API_CONTRACT.md` : 24 routes.

---

## 4. Résultats des tests

**État final (30/11/2026, après l'ajout du pseudo)** :

| Partie | Commande | Résultat |
|---|---|---|
| Backend | `cd backend && npm test` | **72 tests sur 72** réussis (10 fichiers, ~8 s) |
| Frontend | `cd frontend-starter && npx ng test --watch=false` | **289 tests sur 289** réussis (32 fichiers, ~13 s) |
| Frontend | `npx ng build` | Build de production réussi, sans erreur ni avertissement |

Évolution :

| Moment | Backend | Frontend |
|---|---|---|
| Fin des TP1 à TP3 | 2 | 20 |
| Fin de la partie 1 (lecteur audio) | 2 | 227 |
| Fin de la partie 2 (partage) | 63 | 279 |
| Avec le pseudo unique | **72** | **289** |

Répartition des tests backend (nombres comptés par `node --test`, sous-tests compris ; total 72) :

| Fichier | Tests | Contenu |
|---|---|---|
| `api.test.js` | 2 | Tests d'origine (santé de l'API, schémas) |
| `access.test.js` | 6 | Règle d'accès, cas par cas |
| `routes.test.js` | 8 | Routes des TP1 à TP3 (comportement préservé), noms de fichiers accentués |
| `visibility.test.js` | 9 | Public/privé, `PATCH`, validation |
| `search.test.js` | 12 | Recherche, récemment ajoutés, migration |
| `friends.test.js` | 10 | Amis et invitations |
| `shares.test.js` | 9 | Partages et arrêts automatiques |
| `activity.test.js` | 6 | Fil d'activité |
| `journey.test.js` | 1 | Parcours complet à deux comptes |
| `username.test.js` | 9 | Pseudo unique : règles, doublons, disponibilité, profil, recherche |

Vérifications complémentaires :
- partie 1 : shaders compilés et dessinés dans un vrai navigateur ; détection des coups mesurée sur du son réel (indicateur de coup à 1,00 sur un kick, 0,03 à 0,10 entre deux kicks) ;
- partie 2 : application complète lancée et photographiée dans Chrome avec des données de démonstration (voir M22).

---

## 5. Lancer le projet et les tests

```bash
# Backend (MongoDB Atlas, voir ATLAS_SETUP.md et backend/.env)
cd backend
npm install
npm start          # http://localhost:3000 ; au démarrage, migration automatique des anciennes pistes
npm test           # base MongoDB en mémoire : n'utilise ni Atlas ni .env

# Frontend
cd frontend-starter
npm install
npm start          # http://localhost:4200
npx ng test --watch=false
```

Pour essayer le partage, il faut **deux comptes** (par exemple deux navigateurs, ou une fenêtre de navigation privée).

---

## 6. Limites et pistes d'amélioration

- **Pas de temps réel** : une invitation ou un partage reçu apparaît au prochain chargement de la page (pas de WebSocket). Piste : notifications par Server-Sent Events.
- **Recherche « contient »** sur un champ normalisé : simple et efficace à l'échelle du projet. Pour des milliers de morceaux, un moteur dédié (Atlas Search) offrirait pertinence et tolérance aux fautes.
- **Activité calculée** à chaque requête (trois requêtes fusionnées) : toujours exacte, mais à mettre en cache si le nombre d'amis devenait grand.
- **Partage avec des amis uniquement** (règle du sujet) : pas de lien secret pour une personne sans compte.
- **Lecture** : le morceau est téléchargé en entier avant de jouer (nécessaire pour la forme d'onde) ; pour de longs fichiers, une lecture progressive avec en-têtes `Range` serait plus rapide à démarrer.
- **Dépendances** : `npm audit` signale 5 vulnérabilités dans des dépendances du backend fournies avec le prototype (Express, Mongoose, Multer) ; un `npm audit fix` est à prévoir, suivi des tests.
- **Vérifications manuelles restantes** : la fluidité du fond animé sur une vraie carte graphique et l'écoute avec un casque (effets audio) n'ont pu être vérifiées que par le calcul et sur des rendus logiciels.
