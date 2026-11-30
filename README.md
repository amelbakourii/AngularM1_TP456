# Guitar Practice Cloud — package étudiant

## 🎬 Vidéo de démonstration

[![Vidéo de démonstration de Guitar Practice Cloud](https://img.youtube.com/vi/vsX6Cr21ApQ/hqdefault.jpg)](https://youtu.be/vsX6Cr21ApQ)

**▶ [Voir la vidéo de démonstration sur YouTube](https://youtu.be/vsX6Cr21ApQ)**

---

Ce dépôt contient uniquement les ressources nécessaires aux trois TP :
`backend/` et `frontend-starter/`, ainsi que les sujets et documents utiles.

## Prérequis

- Node.js 22 ou plus récent ;
- un compte MongoDB Atlas par binôme ;
- Git et un navigateur récent.
- Un IDE de qualité
- Recommandé : un abonnement à un 

Consulter [ATLAS_SETUP.md](ATLAS_SETUP.md) pour créer la base de données.

## Démarrer le backend

```bash
cd backend
cp .env.example .env
```

Renseigner dans `.env` l’URI MongoDB Atlas et le secret JWT. Ne jamais publier
ce fichier ni copier un secret dans le code Angular.

```bash
npm install
npm start
```

Le backend écoute normalement sur `http://localhost:3000`.

## Démarrer le frontend

Dans un autre terminal :

```bash
cd frontend-starter
npm install
npm start
```

Ouvrir `http://localhost:4200`. Le compte de démonstration est
`demo@example.com` / `Demo1234!`.

## Tests

```bash
cd backend && npm test                              # 72 tests, base MongoDB en mémoire (ni Atlas ni .env)
cd frontend-starter && npx ng test --watch=false    # 289 tests
```

Au premier `npm test`, le paquet `mongodb-memory-server` télécharge une fois une archive MongoDB
(environ 500 Mo, 74 Mo une fois installée dans `backend/node_modules/.cache`).

## Rapports du projet

- [REPORT.md](REPORT.md) : travail effectué, choix techniques, fonctionnalités et résultats des tests (lecteur audio WebAudio, fichiers publics/privés, recherche, amis, pseudo unique, partage, activité) ;
- [RAPPORT_IA_TP4.md](RAPPORT_IA_TP4.md) : usage de l'assistant IA, mission par mission (prompts, choix, erreurs, vérifications) ;
- [captures/](captures/) : captures d'écran.

## Documents de travail

- [SUJET_ETUDIANT_TP1.md](SUJET_ETUDIANT_TP1.md), [SUJET_ETUDIANT_TP2.md](SUJET_ETUDIANT_TP2.md) et [SUJET_ETUDIANT_TP3.md](SUJET_ETUDIANT_TP3.md) : missions des trois séances ;
- [API_CONTRACT.md](API_CONTRACT.md) : endpoints, authentification et formats échangés ;
- [RAPPORT_IA_MODELE.md](RAPPORT_IA_MODELE.md) : modèle de compte rendu.
- [CONSEILS_POUR_UTIISER_ASSISTANT_AI.md](CONSEILS_POUR_UTIISER_ASSISTANT_AI.md) : utiliser correctement un assistant IA, quel que soit l’outil choisi.

Le backend contient également ses propres consignes pour les assistants :
[`backend/AGENTS.md`](backend/AGENTS.md), [`backend/CLAUDE.md`](backend/CLAUDE.md),
[`backend/GEMINI.md`](backend/GEMINI.md) et
[`backend/best-practices.md`](backend/best-practices.md). Elles couvrent
Node.js, Express, Mongoose, MongoDB, l’authentification, Multer, les uploads,
les logs et les tests.

Les fichiers audio présents dans `frontend-starter/fichiers-audio-de-test/` sont
des fixtures fournies pour les essais. Aucun fichier uploadé, dossier de
dépendances (`node_modules`), fichier `.env` ou identifiant local n’est inclus.
