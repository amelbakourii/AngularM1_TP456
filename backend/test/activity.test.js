import test from "node:test";
import assert from "node:assert/strict";
import { mergeActivity } from "../src/lib/activity.js";
import { client, startTestServer } from "./helpers.js";

// Mission 21 : activité des amis.

test("mergeActivity : fusion, tri du plus récent au plus ancien, limite", () => {
  const merged = mergeActivity(
    [
      [{ id: "a", date: "2026-11-01" }, { id: "b", date: "2026-11-05" }],
      [{ id: "c", date: "2026-11-03" }, { id: "sans-date", date: null }],
    ],
    2,
  );
  assert.deepEqual(merged.map((i) => i.id), ["b", "c"]);
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(() => env.reset());

  const befriend = async (a, b) => {
    await api.request("POST", "/friends/requests", { token: a.token, body: { userId: b.user.id } });
    await api.request("POST", "/friends/requests", { token: b.token, body: { userId: a.user.id } });
  };
  const activity = async (who, query = "") =>
    (await api.request("GET", `/activity${query}`, { token: who.token })).data;
  const summary = (items) => items.map((i) => `${i.type}:${i.user.name}:${i.track?.title ?? "-"}`);

  await t.test("sans ami : activité vide ; sans JWT : 401", async () => {
    const lea = await api.register("Léa");
    await api.upload(lea.token, "Public", { fields: { visibility: "public" } });
    assert.deepEqual(await activity(lea), []);
    assert.equal((await api.request("GET", "/activity")).status, 401);
  });

  await t.test("amitié, publication, partage : fusionnés et triés ; jamais les pistes privées non partagées", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const sam = await api.register("Sam");
    await befriend(lea, tom);
    await api.upload(tom.token, "Funk public", { fields: { visibility: "public" } });
    await api.upload(tom.token, "Brouillon privé");
    const { data: secret } = await api.upload(tom.token, "Blues partagé");
    await api.request("POST", `/tracks/${secret.id}/shares`, { token: tom.token, body: { userId: lea.user.id } });
    // Sam n'est pas l'ami de Léa : son activité n'apparaît pas.
    await api.upload(sam.token, "Rock de Sam", { fields: { visibility: "public" } });

    const items = await activity(lea);
    assert.deepEqual(summary(items), ["shared:Tom:Blues partagé", "published:Tom:Funk public", "friend:Tom:-"]);
    assert.equal(items[0].track.access, "shared");
    assert.equal(items[0].track.storedName, undefined);
    assert.equal(items[0].user.email, undefined);
    // Côté Tom : l'amitié avec Léa (Léa n'a rien publié).
    assert.deepEqual(summary(await activity(tom)), ["friend:Léa:-"]);
  });

  await t.test("piste redevenue privée, partage arrêté, ami retiré : l'activité disparaît", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    await befriend(lea, tom);
    const { data: pub } = await api.upload(tom.token, "Funk public", { fields: { visibility: "public" } });
    const { data: secret } = await api.upload(tom.token, "Blues partagé");
    await api.request("POST", `/tracks/${secret.id}/shares`, { token: tom.token, body: { userId: lea.user.id } });

    await api.request("PATCH", `/tracks/${pub.id}`, { token: tom.token, body: { visibility: "private" } });
    await api.request("DELETE", `/tracks/${secret.id}/shares/${lea.user.id}`, { token: tom.token });
    assert.deepEqual(summary(await activity(lea)), ["friend:Tom:-"]);

    await api.request("DELETE", `/friends/${tom.user.id}`, { token: lea.token });
    assert.deepEqual(await activity(lea), []);
  });

  await t.test("limite respectée", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    await befriend(lea, tom);
    for (const title of ["Un", "Deux", "Trois"]) {
      await api.upload(tom.token, title, { fields: { visibility: "public" } });
    }
    assert.equal((await activity(lea, "?limit=2")).length, 2);
  });
});
