import test from "node:test";
import assert from "node:assert/strict";
import { client, startTestServer } from "./helpers.js";

/*
 * Mission 22 : parcours complet de la partie « partage », avec deux comptes, de bout en bout
 * (vraies routes HTTP, vraie base MongoDB en mémoire). Chaque étape vérifie ce que voit l'autre compte.
 */
test("parcours complet : importer, publier, chercher, devenir amis, partager, arrêter, se quitter", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());

  const lea = await api.register("Léa");
  const tom = await api.register("Tom");
  const as = (who) => ({
    get: (url) => api.request("GET", url, { token: who.token }),
    send: (method, url, body) => api.request(method, url, { token: who.token, body }),
  });
  const L = as(lea);
  const T = as(tom);

  // 1. Léa importe deux morceaux (privés par défaut) et en rend un public.
  const { data: blues } = await api.upload(lea.token, "Blues en La", { bytes: [1, 2, 3] });
  const { data: secret } = await api.upload(lea.token, "Démo secrète", { bytes: [4, 5, 6] });
  assert.equal(blues.visibility, "private");
  await L.send("PATCH", `/tracks/${blues.id}`, { visibility: "public" });

  // 2. Tom trouve le morceau public (sans accent ni majuscule), le voit dans « récemment ajoutés », l'écoute.
  assert.deepEqual((await T.get("/search?q=blues")).data.items.map((i) => i.title), ["Blues en La"]);
  assert.equal((await T.get("/discover/recent")).data[0].ownerName, "Léa");
  assert.equal((await T.get(`/tracks/${blues.id}/audio`)).status, 200);
  // … mais pas le morceau privé.
  assert.equal((await T.get("/search?q=demo")).data.total, 0);
  assert.equal((await T.get(`/tracks/${secret.id}/audio`)).status, 404);

  // 3. Tom cherche Léa et l'invite ; Léa voit l'invitation et l'accepte.
  const [found] = (await T.get("/users/search?q=lea")).data;
  assert.equal(found.relation, "none");
  await T.send("POST", "/friends/requests", { userId: found.id });
  const [invitation] = (await L.get("/friends")).data.incoming;
  assert.equal(invitation.user.name, "Tom");
  assert.equal((await L.send("POST", `/friends/requests/${invitation.id}/accept`)).status, 200);

  // 4. Léa partage sa démo privée avec Tom : il peut l'écouter et la retrouve partout.
  assert.equal((await L.send("POST", `/tracks/${secret.id}/shares`, { userId: tom.user.id })).status, 201);
  assert.equal((await T.get(`/tracks/${secret.id}/audio`)).status, 200);
  assert.deepEqual((await T.get("/shared-with-me")).data.items.map((i) => i.title), ["Démo secrète"]);
  assert.equal((await T.get("/search?q=demo&scope=shared")).data.total, 1);
  const tomFeed = (await T.get("/activity")).data.map((i) => i.type);
  assert.deepEqual(tomFeed, ["shared", "friend", "published"]);
  assert.equal((await L.get("/tracks")).data.items.find((i) => i.id === secret.id).shareCount, 1);

  // 5. Léa arrête le partage : Tom perd l'accès immédiatement.
  assert.equal((await L.send("DELETE", `/tracks/${secret.id}/shares/${tom.user.id}`)).status, 204);
  assert.equal((await T.get(`/tracks/${secret.id}/audio`)).status, 404);
  assert.equal((await T.get("/shared-with-me")).data.total, 0);

  // 6. Nouveau partage, puis Tom retire Léa de ses amis : le partage s'arrête aussi.
  await L.send("POST", `/tracks/${secret.id}/shares`, { userId: tom.user.id });
  assert.equal((await T.get(`/tracks/${secret.id}/audio`)).status, 200);
  assert.equal((await T.send("DELETE", `/friends/${lea.user.id}`)).status, 204);
  assert.equal((await T.get(`/tracks/${secret.id}/audio`)).status, 404);
  assert.deepEqual((await T.get("/activity")).data, []);

  // 7. Le morceau public reste accessible à tous ; seule Léa peut le supprimer.
  assert.equal((await T.get(`/tracks/${blues.id}/audio`)).status, 200);
  assert.equal((await T.send("DELETE", `/tracks/${blues.id}`)).status, 404);
  assert.equal((await L.send("DELETE", `/tracks/${blues.id}`)).status, 204);
  assert.equal((await T.get(`/tracks/${blues.id}/audio`)).status, 404);
});
