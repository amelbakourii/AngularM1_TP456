import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { MAX_TITLE_LENGTH, parseTrackUpdate, parseVisibility } from "../src/lib/track-input.js";
import { client, startTestServer } from "./helpers.js";

// Mission 16 : fichiers publics et privés.

test("parseVisibility : absente → null, private/public acceptées, autre valeur refusée", () => {
  assert.equal(parseVisibility(undefined), null);
  assert.equal(parseVisibility(""), null);
  assert.equal(parseVisibility("public"), "public");
  assert.throws(() => parseVisibility("friends"), /Visibilité invalide/);
});

test("parseTrackUpdate : titre nettoyé, champs interdits ignorés, erreurs explicites", () => {
  assert.deepEqual(parseTrackUpdate({ title: "  Blues  ", visibility: "public" }).update, {
    title: "Blues",
    visibility: "public",
  });
  // ownerId et storedName ne peuvent jamais être modifiés par le client.
  assert.deepEqual(parseTrackUpdate({ visibility: "private", ownerId: "x", storedName: "y" }).update, {
    visibility: "private",
  });
  assert.match(parseTrackUpdate({}).error, /Rien à modifier/);
  assert.match(parseTrackUpdate(null).error, /Rien à modifier/);
  assert.match(parseTrackUpdate({ title: "   " }).error, /vide/);
  assert.match(parseTrackUpdate({ title: "x".repeat(MAX_TITLE_LENGTH + 1) }).error, /trop long/);
  assert.match(parseTrackUpdate({ visibility: "amis" }).error, /Visibilité invalide/);
  assert.match(parseTrackUpdate({ visibility: null }).error, /Visibilité invalide/);
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(() => env.reset());

  await t.test("upload : privé par défaut, public si demandé, valeur invalide refusée sans fichier orphelin", async () => {
    const { token } = await api.register("Léa");
    assert.equal((await api.upload(token, "Défaut")).data.visibility, "private");
    assert.equal((await api.upload(token, "Publique", { fields: { visibility: "public" } })).data.visibility, "public");

    const filesBefore = (await fs.readdir(env.uploadsDir)).length;
    const invalid = await api.upload(token, "Invalide", { fields: { visibility: "amis" } });
    assert.equal(invalid.status, 400);
    assert.equal((await fs.readdir(env.uploadsDir)).length, filesBefore, "le fichier refusé est supprimé");
  });

  await t.test("liste : chaque piste indique sa visibilité", async () => {
    const { token } = await api.register("Léa");
    await api.upload(token, "Publique", { fields: { visibility: "public" } });
    const list = await api.request("GET", "/tracks", { token });
    assert.equal(list.data.items[0].visibility, "public");
  });

  await t.test("PATCH : le propriétaire change titre et visibilité", async () => {
    const { token } = await api.register("Léa");
    const { data: track } = await api.upload(token, "Blues");
    const patched = await api.request("PATCH", `/tracks/${track.id}`, {
      token,
      body: { title: " Blues en La ", visibility: "public" },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.title, "Blues en La");
    assert.equal(patched.data.visibility, "public");
  });

  await t.test("PATCH : 404 pour un autre utilisateur ou un id invalide, 400 si rien de valide", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const { data: track } = await api.upload(lea.token, "Blues");

    const stolen = await api.request("PATCH", `/tracks/${track.id}`, { token: tom.token, body: { visibility: "public" } });
    assert.equal(stolen.status, 404);
    assert.equal((await api.request("PATCH", "/tracks/pas-un-id", { token: lea.token, body: { title: "x" } })).status, 404);
    assert.equal((await api.request("PATCH", `/tracks/${track.id}`, { token: lea.token, body: {} })).status, 400);
    assert.equal(
      (await api.request("PATCH", `/tracks/${track.id}`, { token: lea.token, body: { visibility: "amis" } })).status,
      400,
    );
    assert.equal((await api.request("PATCH", `/tracks/${track.id}`, { body: { title: "x" } })).status, 401);
  });

  await t.test("écoute : une piste publique est lisible par les autres, redevenue privée elle ne l'est plus", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const { data: track } = await api.upload(lea.token, "Blues", { fields: { visibility: "public" } });

    assert.equal((await api.request("GET", `/tracks/${track.id}/audio`, { token: tom.token })).status, 200);
    await api.request("PATCH", `/tracks/${track.id}`, { token: lea.token, body: { visibility: "private" } });
    assert.equal((await api.request("GET", `/tracks/${track.id}/audio`, { token: tom.token })).status, 404);
  });

  await t.test("suppression : même publique, seule la propriétaire peut supprimer", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const { data: track } = await api.upload(lea.token, "Blues", { fields: { visibility: "public" } });
    assert.equal((await api.request("DELETE", `/tracks/${track.id}`, { token: tom.token })).status, 404);
  });
});
