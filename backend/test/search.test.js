import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Track } from "../src/models/Track.js";
import { ensureSearchText } from "../src/lib/migrations.js";
import {
  buildSearchFilter,
  escapeRegex,
  MAX_QUERY_LENGTH,
  normalize,
  parseSearchQuery,
  searchTextOf,
} from "../src/lib/search.js";
import { client, startTestServer } from "./helpers.js";

// Mission 18 : recherche et « récemment ajoutés ».

test("normalize : minuscules, sans accents, espaces regroupés", () => {
  assert.equal(normalize("  Été  à   Noël "), "ete a noel");
  assert.equal(normalize("ÇA VA"), "ca va");
  assert.equal(normalize(undefined), "");
  assert.equal(searchTextOf({ title: "Blues en LA", originalName: "Démo.mp3" }), "blues en la demo.mp3");
});

test("escapeRegex : les caractères spéciaux sont cherchés tels quels", () => {
  const pattern = new RegExp(escapeRegex("(live) a+b [v2] ?.*"));
  assert.equal(pattern.test("rock (live) a+b [v2] ?.* final"), true);
  assert.equal(pattern.test("rock live ab v2"), false);
});

test("parseSearchQuery : valeurs par défaut, bornes, erreurs", () => {
  assert.deepEqual(parseSearchQuery({}), { q: "", scope: "all", page: 1, limit: 10 });
  assert.deepEqual(parseSearchQuery({ q: " Été ", scope: "public", page: "3", limit: "999" }), {
    q: "ete",
    scope: "public",
    page: 3,
    limit: 20,
  });
  assert.match(parseSearchQuery({ scope: "tout" }).error, /Périmètre invalide/);
  assert.match(parseSearchQuery({ q: "x".repeat(MAX_QUERY_LENGTH + 1) }).error, /trop longue/);
  // Tableau (?q=a&q=b) : ignoré plutôt qu'utilisé dans la requête MongoDB.
  assert.equal(parseSearchQuery({ q: ["a", "b"] }).q, "");
});

test("buildSearchFilter : jamais de piste privée d'un autre utilisateur", () => {
  const me = new mongoose.Types.ObjectId();
  assert.deepEqual(buildSearchFilter("", "mine", me), { ownerId: me });
  assert.deepEqual(buildSearchFilter("", "public", me), { visibility: "public" });
  assert.deepEqual(buildSearchFilter("a.b", "all", me), {
    $or: [{ ownerId: me }, { visibility: "public" }, { _id: { $in: [] } }],
    searchText: { $regex: "a\\.b" },
  });
  // Mission 20 : une piste privée d'un autre n'entre que si elle est partagée avec moi.
  const shared = [new mongoose.Types.ObjectId()];
  assert.deepEqual(buildSearchFilter("", "shared", me, shared), { _id: { $in: shared } });
  assert.throws(() => buildSearchFilter("", "partout", me));
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(() => env.reset());

  /** Léa : 2 pistes publiques et 1 privée ; Tom : 1 publique et 1 privée. */
  async function seed() {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    await api.upload(lea.token, "Blues en La", { fields: { visibility: "public" } });
    await api.upload(lea.token, "Été indien", { fields: { visibility: "public" } });
    await api.upload(lea.token, "Brouillon blues", { fields: { visibility: "private" } });
    await api.upload(tom.token, "Funk en Mi", { fields: { visibility: "public" } });
    await api.upload(tom.token, "Blues secret de Tom", { fields: { visibility: "private" } });
    return { lea, tom };
  }
  const titles = (response) => response.data.items.map((track) => track.title).sort();

  await t.test("recherche partielle, sans casse ni accents ; les pistes privées de Tom n'apparaissent jamais", async () => {
    const { lea } = await seed();
    const blues = await api.request("GET", "/search?q=BLU", { token: lea.token });
    assert.equal(blues.status, 200);
    assert.deepEqual(titles(blues), ["Blues en La", "Brouillon blues"]);
    assert.deepEqual(titles(await api.request("GET", "/search?q=ete", { token: lea.token })), ["Été indien"]);
  });

  await t.test("périmètres : mes fichiers, publics, tout", async () => {
    const { tom } = await seed();
    assert.deepEqual(titles(await api.request("GET", "/search?scope=mine", { token: tom.token })), [
      "Blues secret de Tom",
      "Funk en Mi",
    ]);
    assert.deepEqual(titles(await api.request("GET", "/search?scope=public", { token: tom.token })), [
      "Blues en La",
      "Funk en Mi",
      "Été indien",
    ]);
    assert.equal((await api.request("GET", "/search?scope=all", { token: tom.token })).data.total, 4);
  });

  await t.test("résultats : nom du propriétaire, jamais d'email ni de champ interne ; pagination", async () => {
    const { lea } = await seed();
    const page = await api.request("GET", "/search?scope=public&limit=2&page=1", { token: lea.token });
    assert.deepEqual([page.data.total, page.data.pages, page.data.items.length], [3, 2, 2]);
    const funk = (await api.request("GET", "/search?q=funk", { token: lea.token })).data.items[0];
    assert.equal(funk.ownerName, "Tom");
    for (const field of ["storedName", "searchText", "email", "ownerEmail", "_id"]) {
      assert.equal(funk[field], undefined, `${field} ne doit pas être exposé`);
    }
  });

  await t.test("caractères spéciaux et erreurs de paramètres", async () => {
    const { lea } = await seed();
    const special = await api.request("GET", `/search?q=${encodeURIComponent("(.*")}`, { token: lea.token });
    assert.equal(special.status, 200);
    assert.equal(special.data.total, 0);
    assert.equal((await api.request("GET", "/search?scope=partout", { token: lea.token })).status, 400);
    assert.equal((await api.request("GET", `/search?q=${"x".repeat(101)}`, { token: lea.token })).status, 400);
    assert.equal((await api.request("GET", "/search")).status, 401);
  });

  await t.test("le titre modifié est cherchable ; la liste « mes pistes » n'expose pas searchText", async () => {
    const { lea } = await seed();
    const { data: track } = await api.upload(lea.token, "Ancien titre");
    await api.request("PATCH", `/tracks/${track.id}`, { token: lea.token, body: { title: "Nouveau Thème" } });
    assert.deepEqual(titles(await api.request("GET", "/search?q=theme", { token: lea.token })), ["Nouveau Thème"]);
    assert.equal((await api.request("GET", "/search?q=ancien", { token: lea.token })).data.total, 0);
    const mine = await api.request("GET", "/tracks?limit=20", { token: lea.token });
    assert.ok(mine.data.items.every((item) => item.searchText === undefined && item.storedName === undefined));
  });

  await t.test("récemment ajoutés : seulement les publiques, plus récentes d'abord, limite respectée", async () => {
    const { lea } = await seed();
    const recent = await api.request("GET", "/discover/recent?limit=2", { token: lea.token });
    assert.equal(recent.status, 200);
    assert.deepEqual(
      recent.data.map((track) => [track.title, track.ownerName]),
      [
        ["Funk en Mi", "Tom"],
        ["Été indien", "Léa"],
      ],
    );
    assert.ok(recent.data.every((track) => track.visibility === "public"));
  });

  await t.test("migration : les anciennes pistes sans searchText deviennent cherchables (idempotente)", async () => {
    const { lea } = await seed();
    // Simule une piste importée avant la mission 18.
    await Track.collection.insertOne({
      ownerId: new mongoose.Types.ObjectId(lea.user.id),
      title: "Vieux Rock",
      originalName: "vieux.mp3",
      storedName: "x.mp3",
      mimeType: "audio/mpeg",
      size: 3,
      createdAt: new Date(),
    });
    assert.equal((await api.request("GET", "/search?q=rock", { token: lea.token })).data.total, 0);
    assert.equal(await ensureSearchText(), 1);
    assert.equal(await ensureSearchText(), 0);
    assert.equal((await api.request("GET", "/search?q=rock", { token: lea.token })).data.total, 1);
  });
});
