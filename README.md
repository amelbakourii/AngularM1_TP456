# 🎸 Guitar Practice Cloud

**Une application web pour travailler la guitare sur des backing tracks : un vrai lecteur audio de studio dans le navigateur, et un mini réseau social pour partager ses morceaux entre musiciens.**

Mini-projet du module Technologies Web — M1 MIAGE 2026-2027 · Angular 22 · Node.js / Express · MongoDB · WebAudio API · WebGL2

## 🎬 Vidéo de démonstration

[![Vidéo de démonstration de Guitar Practice Cloud](https://img.youtube.com/vi/vsX6Cr21ApQ/hqdefault.jpg)](https://youtu.be/vsX6Cr21ApQ)

**▶ [Voir la vidéo de démonstration sur YouTube](https://youtu.be/vsX6Cr21ApQ)**

![Lecture d'un morceau : forme d'onde, spectre, vu-mètres et fond animé](captures/tp4-23-fond-lecture.png)

---

## ✨ Ce qui rend ce projet original

### 1. Un lecteur audio de studio, construit à la main avec la WebAudio API

Pas de librairie audio : tout le traitement du son est un graphe WebAudio écrit pour le projet.

- **Forme d'onde** calculée à partir du fichier déjà téléchargé (aucune requête de plus), cliquable, utilisable au clavier.
- **Vu-mètres stéréo** (niveau RMS en dB, crête maintenue, voyant de saturation) et **spectre** des fréquences en temps réel.
- **Égaliseur 9 bandes** avec presets et **courbe de réponse** calculée par le navigateur.
- **Effets** : filtre (cutoff et résonance), distorsion, delay, reverb. La réverbération est **générée par le code**, sans fichier d'impulsion.
- **Aucun « clic » audible** quand on tourne un bouton : transitions de 15 ms, et des effets *dry/wet* qui ne reconnectent jamais de nœud pendant la lecture.

### 2. Un fond animé qui danse sur la musique

- **Shader WebGL2 écrit à la main** (pas de librairie) : des nappes de couleur qui coulent, un halo qui pulse **sur chaque coup de grosse caisse**, des scintillements sur les cymbales.
- La **détection des coups a été mesurée sur du vrai son** : le niveau seul variait de 0,50 à 0,57 seulement ; l'indicateur de coup passe de 0,03 à 1,00.
- Pensé pour tout le monde : **au plus 3 flashs par seconde** (risque d'épilepsie photosensible, WCAG 2.3.1), contraste du texte vérifié par le calcul sur les surfaces en verre, image fixe si le système demande moins d'animations, repli sans WebGL.

### 3. Des widgets faits maison et accessibles

**Bouton rotatif**, **slider** et **interrupteur** créés pour le projet :
- utilisables au clavier (motif WAI-ARIA) et lus correctement par les lecteurs d'écran (« -6 dB », « L 30 ») ;
- compatibles avec les formulaires Angular (`ControlValueAccessor`) ;
- échelle logarithmique disponible pour les fréquences.

### 4. Un mini réseau social de musiciens

- Morceaux **privés ou publics**, page **Découvrir** avec **recherche pendant la frappe**, sans tenir compte des accents ni de la casse (« ete » trouve « Été »), et **récemment ajoutés**.
- **Amis** : invitations, acceptation, retrait, avec un **pseudo unique** (`@lea_guitare`) pour trouver la bonne personne même quand deux musiciens ont le même nom.
- **Partage privé** avec des amis, un interrupteur par ami ; **arrêter un partage** coupe l'accès immédiatement, et **retirer un ami** arrête tous les partages entre vous.
- **Fil d'activité** des amis (« Tom a partagé *Groove du dimanche* avec vous ») avec lecture directe.
- **Lecteur global** : la musique continue quand on change de page.

### 5. Sécurité et qualité

- **Une seule règle d'accès** côté serveur, testée cas par cas : propriétaire, ou morceau public, ou partagé avec un ami *toujours ami*. Un morceau inaccessible renvoie 404 : on ne révèle pas son existence.
- **Doublons impossibles**, garantis par des index uniques MongoDB (pseudo, amitiés, partages). Saisies de recherche échappées. **Jamais d'email exposé** aux autres utilisateurs.
- **361 tests automatisés** (72 backend, 289 frontend), dont des **tests d'intégration sur une vraie base MongoDB en mémoire** et un **parcours complet à deux comptes**.
- Application **vérifiée dans un vrai navigateur**. Cette vérification a révélé et corrigé un bug présent avant le projet : les noms de fichiers accentués étaient abîmés.

---

## 📸 Aperçu

| Découvrir : recherche et récemment ajoutés | Fil d'activité des amis |
|---|---|
| ![Découvrir](captures/projet-02-decouvrir.png) | ![Activité des amis](captures/projet-01-activite.png) |
| **Réglages audio : égaliseur, balance, effets** | **Effets : delay et reverb allumés** |
| ![Égaliseur](captures/tp4-15-egaliseur.png) | ![Effets](captures/tp4-18-effets.png) |
| **Mes pistes : visibilité et partages** | **Pseudos dans les invitations** |
| ![Mes pistes](captures/projet-05-mes-pistes.png) | ![Pseudos](captures/projet-09-pseudos-invitations.png) |

<p align="center"><img src="captures/projet-07-mobile.png" alt="Page Amis sur mobile" width="260"> &nbsp; <img src="captures/tp4-07-mobile.png" alt="Lecteur sur mobile" width="260"></p>

---

## 🧩 Fonctionnalités

| Domaine | Fonctionnalités |
|---|---|
| **Compte** | Inscription avec pseudo unique (disponibilité vérifiée pendant la frappe), connexion JWT, profil |
| **Morceaux** | Import MP3/WAV/OGG/M4A (25 Mo maximum) avec progression, visibilité privée ou publique, suppression |
| **Lecteur** | Forme d'onde, vu-mètres stéréo, spectre, volume, balance, égaliseur 9 bandes et presets, 4 effets, réglages sauvegardés |
| **Découvrir** | Recherche (titre, nom de fichier), filtres Tout / Mes fichiers / Publics / Partagés avec moi, récemment ajoutés, URL partageable |
| **Amis** | Recherche par nom ou `@pseudo`, invitations, acceptation, refus, retrait, fil d'activité |
| **Partage** | Partage privé par ami, arrêt du partage, « Partagé avec N amis », « Partagés avec moi » |
| **Interface** | Thème sombre « verre », fond animé WebGL2, mobile, accessibilité clavier et lecteurs d'écran |

## 🛠️ Technologies

- **Frontend** : Angular 22 (composants standalone, signals, nouveau control flow), Angular Material, WebAudio API, Canvas 2D, WebGL2, Vitest.
- **Backend** : Node.js 22+, Express 5, Mongoose 9 / MongoDB Atlas, JWT, Multer, `node:test` et `mongodb-memory-server`.

```
backend/src/
  app.js            application Express, middlewares, erreurs
  middleware/       auth (JWT), upload (Multer)
  lib/              règle d'accès, recherche, amis, partages, activité, pseudo (fonctions pures testées)
  models/           User, Track, Friendship, Share
  routes/           auth, users, tracks, discover, friends, shares
frontend-starter/src/app/
  components/       pages (pistes, découvrir, amis, profil…), lecteur, widgets, visualisations, fond animé
  shared/           services (lecteur, graphe audio, réglages, amis, partages…), validateurs, fonctions pures
```

---

## 🚀 Lancer le projet

**Prérequis** : Node.js 22 ou plus récent, un compte MongoDB Atlas (voir [ATLAS_SETUP.md](ATLAS_SETUP.md)), un navigateur récent.

**Backend** :

```bash
cd backend
cp .env.example .env     # puis renseigner l'URI MongoDB Atlas et le secret JWT
npm install
npm start                # http://localhost:3000
```

Ne jamais publier le fichier `.env` ni copier un secret dans le code Angular.

**Frontend**, dans un autre terminal :

```bash
cd frontend-starter
npm install
npm start                # http://localhost:4200
```

Compte de démonstration : `demo@example.com` / `Demo1234!`. Pour essayer le partage, il faut **deux comptes**, par exemple dans deux navigateurs, ou une fenêtre de navigation privée.

## ✅ Tests

```bash
cd backend && npm test                              # 72 tests, base MongoDB en mémoire (ni Atlas ni .env)
cd frontend-starter && npx ng test --watch=false    # 289 tests
```

Au premier `npm test` du backend, `mongodb-memory-server` télécharge une fois une archive MongoDB d'environ 500 Mo (74 Mo une fois installée).

---

## 📚 Documentation

| Document | Contenu |
|---|---|
| [REPORT.md](REPORT.md) | Rapport du projet : travail effectué, choix techniques, fonctionnalités, résultats des tests, limites |
| [RAPPORT_IA_TP4.md](RAPPORT_IA_TP4.md) | Usage de l'assistant IA mission par mission : prompts, choix, erreurs, vérifications |
| [API_CONTRACT.md](API_CONTRACT.md) | Les 24 routes de l'API : authentification, paramètres, réponses, erreurs, règle d'accès |
| [ATLAS_SETUP.md](ATLAS_SETUP.md) | Création de la base MongoDB Atlas |
| [captures/](captures/) | Captures d'écran |

Les fichiers de `frontend-starter/fichiers-audio-de-test/` sont des morceaux d'essai fournis avec le sujet. Aucun fichier importé par un utilisateur, aucun `node_modules` ni aucun `.env` ne sont publiés.

**Auteur** : Amel Bakouri — M1 MIAGE, 2026-2027.
