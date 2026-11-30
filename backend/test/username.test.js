import test from "node:test";
import assert from "node:assert/strict";
import { User } from "../src/models/User.js";
import { duplicateField, normalizeUsername, parseUsername } from "../src/lib/username.js";
import { client, startTestServer } from "./helpers.js";

// Pseudo unique (ajout demandé après la mission 22).

test("normalizeUsername / parseUsername : minuscules, « @ » retiré, règles de format", () => {
  assert.equal(normalizeUsername("  @Lea_Guitare "), "lea_guitare");
  assert.deepEqual(parseUsername("Lea.2026"), { username: "lea.2026" });
  for (const bad of ["", "   ", "ab", "1lea", "léa", "lea guitare", "lea-guitare", "x".repeat(21), 42, null]) {
    assert.ok(parseUsername(bad).error, `« ${bad} » doit être refusé`);
  }
});

test("duplicateField : champ en doublon d'une erreur MongoDB 11000", () => {
  assert.equal(duplicateField({ code: 11000, keyPattern: { username: 1 } }), "username");
  assert.equal(duplicateField(new Error("autre")), null);
});

test("routes", async (t) => {
  const env = await startTestServer();
  const api = client(env.base);
  t.after(() => env.stop());
  t.beforeEach(async () => {
    await env.reset();
    // Index unique créé avant les tests de doublon (la base en mémoire repart de zéro).
    await User.syncIndexes();
  });
  const register = (body) =>
    api.request("POST", "/auth/register", { body: { name: "Léa", password: "motdepasse", ...body } });

  await t.test("inscription : pseudo obligatoire, enregistré en minuscules, renvoyé dans le profil", async () => {
    const missing = await register({ email: "a@test.fr" });
    assert.equal(missing.status, 400);
    assert.equal(missing.data.field, "username");

    const created = await register({ email: "lea@test.fr", username: "@Lea_Guitare" });
    assert.equal(created.status, 201);
    assert.equal(created.data.user.username, "lea_guitare");
    const me = await api.request("GET", "/users/me", { token: created.data.token });
    assert.equal(me.data.username, "lea_guitare");
  });

  await t.test("pas de doublon, même en changeant la casse : 409 avec le champ concerné", async () => {
    await register({ email: "lea@test.fr", username: "lea" });
    const duplicate = await register({ email: "autre@test.fr", username: "LEA" });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.field, "username");
    assert.match(duplicate.data.message, /pseudo/);
    const sameEmail = await register({ email: "lea@test.fr", username: "lea2" });
    assert.equal(sameEmail.data.field, "email");
  });

  await t.test("l'index unique refuse aussi un doublon écrit directement en base (inscriptions simultanées)", async () => {
    await User.create({ name: "Alice", email: "a@test.fr", password: "motdepasse", username: "same" });
    await assert.rejects(
      User.create({ name: "Bruno", email: "b@test.fr", password: "motdepasse", username: "same" }),
      (error) => duplicateField(error) === "username",
    );
    // Plusieurs anciens comptes sans pseudo : autorisés (index « sparse »).
    await User.collection.insertMany([
      { name: "Ancien 1", email: "o1@test.fr", passwordHash: "x" },
      { name: "Ancien 2", email: "o2@test.fr", passwordHash: "x" },
    ]);
  });

  await t.test("disponibilité : libre, pris (insensible à la casse), invalide — sans être connecté", async () => {
    await register({ email: "lea@test.fr", username: "lea" });
    const free = await api.request("GET", "/users/username-available?username=tom");
    assert.deepEqual(free.data, { username: "tom", available: true, reason: null });
    const taken = await api.request("GET", "/users/username-available?username=LEA");
    assert.equal(taken.data.available, false);
    const invalid = await api.request("GET", "/users/username-available?username=a");
    assert.equal(invalid.data.available, false);
    assert.match(invalid.data.reason, /Pseudo invalide/);
  });

  await t.test("profil : choisir ou changer son pseudo ; garder le sien n'est pas un doublon", async () => {
    const lea = await api.register("Léa", "lea@test.fr", "lea");
    const tom = await api.register("Tom", "tom@test.fr", "tom");
    const renamed = await api.request("PUT", "/users/me", { token: lea.token, body: { username: "Lea_Blues" } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.username, "lea_blues");
    assert.equal((await api.request("PUT", "/users/me", { token: lea.token, body: { username: "lea_blues", name: "Léa M." } })).status, 200);
    const stolen = await api.request("PUT", "/users/me", { token: tom.token, body: { username: "lea_blues" } });
    assert.equal(stolen.status, 409);
    assert.equal((await api.request("PUT", "/users/me", { token: tom.token, body: { username: "x" } })).status, 400);
    assert.equal((await api.request("PUT", "/users/me", { token: tom.token, body: {} })).status, 400);
  });

  await t.test("recherche : par pseudo ou par nom ; « @… » ne cherche que les pseudos ; pseudo dans les résultats", async () => {
    const me = await api.register("Sam", "sam@test.fr", "sam");
    await api.register("Léa", "lea1@test.fr", "lea_guitare");
    await api.register("Léa", "lea2@test.fr", "lea_piano");
    await api.register("Tom", "tom@test.fr", "tomlea");

    const byName = await api.request("GET", "/users/search?q=lea", { token: me.token });
    assert.deepEqual(byName.data.map((u) => u.username).sort(), ["lea_guitare", "lea_piano", "tomlea"]);
    // Deux « Léa » : le pseudo les distingue ; avec « @ », on trouve exactement la bonne.
    const exact = await api.request("GET", "/users/search?q=@lea_pi", { token: me.token });
    assert.deepEqual(exact.data.map((u) => [u.name, u.username]), [["Léa", "lea_piano"]]);
    assert.equal(exact.data[0].email, undefined);

    // Le pseudo apparaît aussi dans la liste d'amis et les invitations.
    await api.request("POST", "/friends/requests", { token: me.token, body: { userId: exact.data[0].id } });
    const overview = await api.request("GET", "/friends", { token: me.token });
    assert.equal(overview.data.outgoing[0].user.username, "lea_piano");
  });
});
