import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { client, startTestServer } from "./helpers.js";

// Tests d'intégration des routes existantes (TP1 à TP3) sur une base MongoDB en mémoire.
let env;
let api;

test.before(async () => {
  env = await startTestServer();
  api = client(env.base);
});
test.after(() => env.stop());
test.beforeEach(() => env.reset());

test("inscription : 201 avec token ; email déjà utilisé : 409 ; données invalides : 400", async () => {
  const created = await api.request("POST", "/auth/register", {
    body: { name: "Léa", email: "LEA@test.fr", password: "motdepasse", username: "lea" },
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.token);
  assert.equal(created.data.user.email, "lea@test.fr");
  assert.equal(created.data.user.passwordHash, undefined);

  const duplicate = await api.request("POST", "/auth/register", {
    body: { name: "Léa", email: "lea@test.fr", password: "motdepasse", username: "lea2" },
  });
  assert.equal(duplicate.status, 409);

  const invalid = await api.request("POST", "/auth/register", {
    body: { name: "Léa", email: "x@test.fr", password: "court", username: "lea3" },
  });
  assert.equal(invalid.status, 400);
});

test("connexion : 200 avec les bons identifiants, 401 sinon", async () => {
  await api.register("Tom");
  const ok = await api.request("POST", "/auth/login", { body: { email: "tom@test.fr", password: "motdepasse" } });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token);
  const wrong = await api.request("POST", "/auth/login", { body: { email: "tom@test.fr", password: "mauvais!!" } });
  assert.equal(wrong.status, 401);
});

test("profil : lecture et changement de nom ; sans token ou token invalide : 401", async () => {
  const { token } = await api.register("Sam");
  const me = await api.request("GET", "/users/me", { token });
  assert.equal(me.status, 200);
  assert.equal(me.data.name, "Sam");

  const renamed = await api.request("PUT", "/users/me", { token, body: { name: "Samuel" } });
  assert.equal(renamed.data.name, "Samuel");

  assert.equal((await api.request("GET", "/users/me")).status, 401);
  assert.equal((await api.request("GET", "/users/me", { token: "faux.jeton.jwt" })).status, 401);
});

test("upload : 201 ; sans fichier : 400 ; mauvais type : 400", async () => {
  const { token } = await api.register("Léa");
  const created = await api.upload(token, "Blues en La");
  assert.equal(created.status, 201);
  assert.equal(created.data.title, "Blues en La");
  assert.equal(created.data.storedName, undefined, "le nom de stockage n'est jamais exposé");

  const form = new FormData();
  form.append("title", "Sans fichier");
  assert.equal((await api.request("POST", "/tracks", { token, form })).status, 400);

  const text = await api.upload(token, "Texte", { type: "text/plain", filename: "notes.txt" });
  assert.equal(text.status, 400);
});

test("nom de fichier accentué conservé tel quel (UTF-8), et cherchable", async () => {
  const { token } = await api.register("Léa");
  const { data: track } = await api.upload(token, "Démo", { filename: "Démo secrète été.mp3" });
  assert.equal(track.originalName, "Démo secrète été.mp3");
  const found = await api.request("GET", "/search?q=secrete", { token });
  assert.equal(found.data.total, 1);
});

test("liste paginée : seulement mes pistes, les plus récentes d'abord", async () => {
  const lea = await api.register("Léa");
  const tom = await api.register("Tom");
  for (const title of ["Un", "Deux", "Trois"]) await api.upload(lea.token, title);
  await api.upload(tom.token, "Piste de Tom");

  const page1 = await api.request("GET", "/tracks?page=1&limit=2", { token: lea.token });
  assert.equal(page1.status, 200);
  assert.deepEqual(page1.data.items.map((t) => t.title), ["Trois", "Deux"]);
  assert.deepEqual([page1.data.total, page1.data.pages], [3, 2]);
  assert.ok(page1.data.items.every((t) => t.ownerId === lea.user.id));
});

test("écoute : le propriétaire reçoit le fichier ; un autre utilisateur : 404 ; id invalide : 404", async () => {
  const lea = await api.register("Léa");
  const tom = await api.register("Tom");
  const { data: track } = await api.upload(lea.token, "Blues", { bytes: [9, 8, 7] });

  const own = await api.request("GET", `/tracks/${track.id}/audio`, { token: lea.token });
  assert.equal(own.status, 200);
  assert.equal(own.response.headers.get("content-type"), "audio/mpeg");
  assert.deepEqual([...new Uint8Array(await own.response.arrayBuffer())], [9, 8, 7]);

  assert.equal((await api.request("GET", `/tracks/${track.id}/audio`, { token: tom.token })).status, 404);
  assert.equal((await api.request("GET", "/tracks/pas-un-id/audio", { token: lea.token })).status, 404);
});

test("suppression : 404 pour un autre utilisateur ; 204 pour le propriétaire, fichier retiré du disque", async () => {
  const lea = await api.register("Léa");
  const tom = await api.register("Tom");
  const { data: track } = await api.upload(lea.token, "Blues");
  const filesBefore = await fs.readdir(env.uploadsDir);
  assert.equal(filesBefore.length, 1);

  assert.equal((await api.request("DELETE", `/tracks/${track.id}`, { token: tom.token })).status, 404);
  assert.equal((await api.request("DELETE", `/tracks/${track.id}`, { token: lea.token })).status, 204);
  assert.deepEqual(await fs.readdir(env.uploadsDir), []);
  assert.equal((await api.request("GET", `/tracks/${track.id}/audio`, { token: lea.token })).status, 404);
});
