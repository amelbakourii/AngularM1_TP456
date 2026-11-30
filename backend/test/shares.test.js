import test from "node:test";
import assert from "node:assert/strict";
import { accessOf } from "../src/lib/track-view.js";
import { client, startTestServer } from "./helpers.js";

// Mission 20 : partage privé avec des amis.

test("accessOf : propriétaire, publique, partagée", () => {
  assert.equal(accessOf({ ownerId: "a", visibility: "private" }, "a"), "owner");
  assert.equal(accessOf({ ownerId: "a", visibility: "public" }, "b"), "public");
  assert.equal(accessOf({ ownerId: "a", visibility: "private" }, "b"), "shared");
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(() => env.reset());

  /** Léa et Tom amis ; Sam inconnu de Léa. Léa a une piste privée. */
  async function seed() {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const sam = await api.register("Sam");
    await api.request("POST", "/friends/requests", { token: lea.token, body: { userId: tom.user.id } });
    await api.request("POST", "/friends/requests", { token: tom.token, body: { userId: lea.user.id } });
    const { data: track } = await api.upload(lea.token, "Blues secret", { bytes: [5, 6] });
    return { lea, tom, sam, track };
  }
  const share = (owner, trackId, friend) =>
    api.request("POST", `/tracks/${trackId}/shares`, { token: owner.token, body: { userId: friend.user.id } });
  const listen = (who, trackId) => api.request("GET", `/tracks/${trackId}/audio`, { token: who.token });

  await t.test("partager avec un ami : il peut écouter, la piste apparaît dans « partagés avec moi »", async () => {
    const { lea, tom, track } = await seed();
    assert.equal((await listen(tom, track.id)).status, 404, "avant le partage");

    const created = await share(lea, track.id, tom);
    assert.equal(created.status, 201);
    assert.equal(created.data.name, "Tom");
    assert.equal((await share(lea, track.id, tom)).status, 200, "partager deux fois n'est pas une erreur");

    assert.equal((await listen(tom, track.id)).status, 200);
    const shared = await api.request("GET", "/shared-with-me", { token: tom.token });
    assert.equal(shared.data.total, 1);
    assert.equal(shared.data.items[0].title, "Blues secret");
    assert.equal(shared.data.items[0].ownerName, "Léa");
    assert.equal(shared.data.items[0].access, "shared");
    assert.ok(shared.data.items[0].sharedAt);

    const list = await api.request("GET", `/tracks/${track.id}/shares`, { token: lea.token });
    assert.deepEqual(list.data.map((s) => s.name), ["Tom"]);
    const mine = await api.request("GET", "/tracks", { token: lea.token });
    assert.equal(mine.data.items[0].shareCount, 1, "badge « Partagé avec 1 »");
  });

  await t.test("recherche : « partagés avec moi » et « tout » incluent la piste partagée, jamais les autres", async () => {
    const { lea, tom, sam, track } = await seed();
    await share(lea, track.id, tom);
    const byTom = await api.request("GET", "/search?scope=shared&q=secret", { token: tom.token });
    assert.deepEqual(byTom.data.items.map((i) => i.title), ["Blues secret"]);
    assert.equal((await api.request("GET", "/search?scope=all&q=secret", { token: tom.token })).data.total, 1);
    assert.equal((await api.request("GET", "/search?scope=public&q=secret", { token: tom.token })).data.total, 0);
    assert.equal((await api.request("GET", "/search?q=secret", { token: sam.token })).data.total, 0);
  });

  await t.test("arrêter le partage : l'accès est perdu immédiatement", async () => {
    const { lea, tom, track } = await seed();
    await share(lea, track.id, tom);
    assert.equal((await api.request("DELETE", `/tracks/${track.id}/shares/${tom.user.id}`, { token: lea.token })).status, 204);
    assert.equal((await listen(tom, track.id)).status, 404);
    assert.equal((await api.request("GET", "/shared-with-me", { token: tom.token })).data.total, 0);
    assert.equal((await api.request("DELETE", `/tracks/${track.id}/shares/${tom.user.id}`, { token: lea.token })).status, 404);
  });

  await t.test("refus : partager avec un non-ami (400), la piste d'un autre (404), userId invalide (400)", async () => {
    const { lea, tom, sam, track } = await seed();
    const notFriend = await share(lea, track.id, sam);
    assert.equal(notFriend.status, 400);
    assert.match(notFriend.data.message, /amis/);
    assert.equal((await share(tom, track.id, lea)).status, 404, "Tom n'est pas propriétaire");
    assert.equal((await api.request("GET", `/tracks/${track.id}/shares`, { token: tom.token })).status, 404);
    const invalid = await api.request("POST", `/tracks/${track.id}/shares`, { token: lea.token, body: { userId: "x" } });
    assert.equal(invalid.status, 400);
    assert.equal((await share(lea, track.id, lea)).status, 400, "pas avec soi-même");
  });

  await t.test("retirer un ami : les partages s'arrêtent dans les deux sens", async () => {
    const { lea, tom, track } = await seed();
    const { data: tomTrack } = await api.upload(tom.token, "Funk de Tom");
    await share(lea, track.id, tom);
    await share(tom, tomTrack.id, lea);

    await api.request("DELETE", `/friends/${tom.user.id}`, { token: lea.token });
    assert.equal((await listen(tom, track.id)).status, 404);
    assert.equal((await listen(lea, tomTrack.id)).status, 404);
    assert.deepEqual((await api.request("GET", `/tracks/${track.id}/shares`, { token: lea.token })).data, []);

    // Redevenus amis : les anciens partages ne reviennent pas tout seuls.
    await api.request("POST", "/friends/requests", { token: lea.token, body: { userId: tom.user.id } });
    await api.request("POST", "/friends/requests", { token: tom.token, body: { userId: lea.user.id } });
    assert.equal((await listen(tom, track.id)).status, 404);
  });

  await t.test("supprimer la piste : ses partages disparaissent", async () => {
    const { lea, tom, track } = await seed();
    await share(lea, track.id, tom);
    await api.request("DELETE", `/tracks/${track.id}`, { token: lea.token });
    assert.equal((await api.request("GET", "/shared-with-me", { token: tom.token })).data.total, 0);
  });

  await t.test("piste publique : lisible par tous sans partage ; résultats avec access", async () => {
    const { lea, sam, track } = await seed();
    await api.request("PATCH", `/tracks/${track.id}`, { token: lea.token, body: { visibility: "public" } });
    assert.equal((await listen(sam, track.id)).status, 200);
    const found = await api.request("GET", "/search?q=secret", { token: sam.token });
    assert.equal(found.data.items[0].access, "public");
    const own = await api.request("GET", "/search?q=secret", { token: lea.token });
    assert.equal(own.data.items[0].access, "owner");
  });
});
