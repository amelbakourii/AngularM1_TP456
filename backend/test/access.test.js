import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { canManage, canRead, isOwner } from "../src/lib/access.js";

// Règle d'accès (src/lib/access.js) : un test par cas, sans base de données.
const owner = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const privateTrack = { ownerId: owner, visibility: "private" };
const publicTrack = { ownerId: owner, visibility: "public" };

test("propriétaire : lit et gère sa piste, même privée (ObjectId ou chaîne)", () => {
  assert.equal(isOwner(privateTrack, String(owner)), true);
  assert.equal(canRead(privateTrack, owner), true);
  assert.equal(canManage(privateTrack, String(owner)), true);
});

test("autre utilisateur : piste privée illisible, jamais gérable", () => {
  assert.equal(canRead(privateTrack, other), false);
  assert.equal(canManage(privateTrack, other), false);
  assert.equal(canManage(publicTrack, other), false);
});

test("piste publique : lisible par tout utilisateur connecté", () => {
  assert.equal(canRead(publicTrack, other), true);
});

test("piste sans visibilité (créée avant la mission 16) : traitée comme privée", () => {
  assert.equal(canRead({ ownerId: owner }, other), false);
});

test("partage : lisible seulement si partagée ET toujours amis", () => {
  assert.equal(canRead(privateTrack, other, { sharedWithUser: true, areFriends: true }), true);
  // Ancien ami : l'accès est perdu même si le partage existe encore.
  assert.equal(canRead(privateTrack, other, { sharedWithUser: true, areFriends: false }), false);
  // Ami, mais piste non partagée avec lui.
  assert.equal(canRead(privateTrack, other, { sharedWithUser: false, areFriends: true }), false);
});

test("entrées absentes : toujours refusé", () => {
  assert.equal(canRead(null, other), false);
  assert.equal(canRead(privateTrack, null), false);
  assert.equal(canManage(undefined, owner), false);
});
