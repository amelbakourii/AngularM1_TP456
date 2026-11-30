import test from "node:test";
import assert from "node:assert/strict";
import { pairKeyOf } from "../src/models/Friendship.js";
import { accentInsensitivePattern, areFriends, friendIdsOf, relationOf } from "../src/lib/friends.js";
import { client, startTestServer } from "./helpers.js";

// Mission 19 : amis.

test("pairKeyOf : même clé dans les deux sens", () => {
  assert.equal(pairKeyOf("b", "a"), pairKeyOf("a", "b"));
  assert.equal(pairKeyOf("a", "b"), "a:b");
});

test("relationOf : aucune, envoyée, reçue, amis", () => {
  assert.equal(relationOf(null, "me"), "none");
  assert.equal(relationOf({ status: "pending", requester: "me", recipient: "x" }, "me"), "outgoing");
  assert.equal(relationOf({ status: "pending", requester: "x", recipient: "me" }, "me"), "incoming");
  assert.equal(relationOf({ status: "accepted", requester: "x", recipient: "me" }, "me"), "friends");
});

test("accentInsensitivePattern : accents et casse ignorés, saisie échappée", () => {
  const pattern = new RegExp(accentInsensitivePattern("lea"), "i");
  assert.equal(pattern.test("Léa Martin"), true);
  assert.equal(pattern.test("LÉA"), true);
  assert.equal(new RegExp(accentInsensitivePattern("Élise"), "i").test("elise"), true);
  assert.equal(new RegExp(accentInsensitivePattern("a.b"), "i").test("axb"), false);
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(() => env.reset());

  const invite = (from, to) => api.request("POST", "/friends/requests", { token: from.token, body: { userId: to.user.id } });
  const overview = (who) => api.request("GET", "/friends", { token: who.token });

  await t.test("recherche d'utilisateurs : sans accents, sans moi, nom seulement, relation indiquée", async () => {
    const lea = await api.register("Léa");
    const leo = await api.register("Léon");
    await api.register("Tom");
    await invite(lea, leo);

    const found = await api.request("GET", "/users/search?q=LE", { token: lea.token });
    assert.equal(found.status, 200);
    assert.deepEqual(found.data.map((u) => [u.name, u.relation]), [["Léon", "outgoing"]]);
    assert.equal(found.data[0].email, undefined, "l'email n'est jamais exposé");
    assert.ok(found.data[0].requestId);

    const fromLeo = await api.request("GET", "/users/search?q=lea", { token: leo.token });
    assert.deepEqual(fromLeo.data.map((u) => [u.name, u.relation]), [["Léa", "incoming"]]);

    // Moins de 2 caractères : rien (on ne liste pas tous les inscrits).
    assert.deepEqual((await api.request("GET", "/users/search?q=l", { token: lea.token })).data, []);
    assert.equal((await api.request("GET", `/users/search?q=${"x".repeat(101)}`, { token: lea.token })).status, 400);
  });

  await t.test("invitation puis acceptation : amis des deux côtés", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const sent = await invite(lea, tom);
    assert.equal(sent.status, 201);
    assert.equal(sent.data.status, "pending");

    assert.equal((await overview(lea)).data.outgoing[0].user.name, "Tom");
    const incoming = (await overview(tom)).data.incoming;
    assert.equal(incoming[0].user.name, "Léa");

    // Seul le destinataire peut accepter.
    assert.equal((await api.request("POST", `/friends/requests/${incoming[0].id}/accept`, { token: lea.token })).status, 404);
    const accepted = await api.request("POST", `/friends/requests/${incoming[0].id}/accept`, { token: tom.token });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.name, "Léa");

    assert.deepEqual((await overview(lea)).data.friends.map((f) => f.name), ["Tom"]);
    assert.deepEqual((await overview(tom)).data.friends.map((f) => f.name), ["Léa"]);
    assert.equal(await areFriends(lea.user.id, tom.user.id), true);
    assert.deepEqual(await friendIdsOf(tom.user.id), [lea.user.id]);
  });

  await t.test("invitation croisée : devient directement une amitié ; doublons refusés (409)", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    await invite(lea, tom);
    assert.equal((await invite(lea, tom)).status, 409);

    const crossed = await invite(tom, lea);
    assert.equal(crossed.status, 201);
    assert.equal(crossed.data.status, "accepted");
    assert.equal((await invite(lea, tom)).status, 409);
    assert.equal((await overview(lea)).data.friends.length, 1);
  });

  await t.test("invitations invalides : moi-même, id invalide (400), utilisateur inconnu (404), sans JWT (401)", async () => {
    const lea = await api.register("Léa");
    assert.equal((await invite(lea, lea)).status, 400);
    const badId = await api.request("POST", "/friends/requests", { token: lea.token, body: { userId: "pas-un-id" } });
    assert.equal(badId.status, 400);
    const unknown = await api.request("POST", "/friends/requests", {
      token: lea.token,
      body: { userId: "665f00000000000000000000" },
    });
    assert.equal(unknown.status, 404);
    assert.equal((await api.request("GET", "/friends")).status, 401);
  });

  await t.test("refuser, annuler : invitation supprimée ; un tiers ne peut rien faire", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    const sam = await api.register("Sam");
    const { data: request } = await invite(lea, tom);

    assert.equal((await api.request("DELETE", `/friends/requests/${request.id}`, { token: sam.token })).status, 404);
    assert.equal((await api.request("DELETE", `/friends/requests/${request.id}`, { token: tom.token })).status, 204);
    assert.deepEqual((await overview(lea)).data.outgoing, []);

    const { data: again } = await invite(lea, tom);
    assert.equal((await api.request("DELETE", `/friends/requests/${again.id}`, { token: lea.token })).status, 204);
    assert.deepEqual((await overview(tom)).data.incoming, []);
  });

  await t.test("retirer un ami : plus amis des deux côtés ; 404 si ce n'est pas un ami", async () => {
    const lea = await api.register("Léa");
    const tom = await api.register("Tom");
    await invite(lea, tom);
    await invite(tom, lea);

    assert.equal((await api.request("DELETE", `/friends/${tom.user.id}`, { token: lea.token })).status, 204);
    assert.deepEqual((await overview(tom)).data.friends, []);
    assert.equal(await areFriends(lea.user.id, tom.user.id), false);
    assert.equal((await api.request("DELETE", `/friends/${tom.user.id}`, { token: lea.token })).status, 404);
  });
});
