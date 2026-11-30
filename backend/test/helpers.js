/*
 * Outils communs aux tests d'intégration.
 *
 * Chaque fichier de test démarre sa propre base MongoDB en mémoire
 * (mongodb-memory-server) et son propre dossier d'uploads temporaire :
 * les tests ne touchent jamais à la base Atlas, au fichier .env ni à data/uploads.
 */
import mongoose from "mongoose";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createApp } from "../src/app.js";

/**
 * L'API journalise chaque opération : utile en développement, illisible dans un
 * rapport de tests. Les logs sont coupés pendant les tests, sauf avec TEST_LOGS=1.
 */
export function silenceLogs() {
  if (process.env.TEST_LOGS === "1") return;
  for (const level of ["log", "debug", "info", "warn", "error"]) console[level] = () => {};
}

/** Démarre base en mémoire + application sur un port libre. */
export async function startTestServer() {
  silenceLogs();
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), "gpc-test-uploads-"));
  const server = createApp({ uploadsDir }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  return {
    base,
    uploadsDir,
    /** Repart de zéro entre deux tests : collections vidées et dossier d'uploads vidé. */
    async reset() {
      const collections = await mongoose.connection.db.collections();
      await Promise.all(collections.map((collection) => collection.deleteMany({})));
      const files = await fs.readdir(uploadsDir);
      await Promise.all(files.map((file) => fs.rm(path.join(uploadsDir, file), { force: true })));
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await mongoose.disconnect();
      await mongo.stop();
      await fs.rm(uploadsDir, { recursive: true, force: true });
    },
  };
}

/** « Léa » → « lea » : pseudo valide dérivé d'un nom de test. */
export function defaultUsername(name) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_.]/g, "");
}

/**
 * Petit client HTTP pour les tests.
 * @param {string} base URL de l'API (…/api)
 */
export function client(base) {
  /**
   * @param {string} method
   * @param {string} url chemin après /api
   * @param {object} [options] token, body (JSON) ou form (FormData)
   */
  async function request(method, url, { token, body, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (form) {
      payload = form;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const response = await fetch(base + url, { method, headers, body: payload });
    const type = response.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await response.json() : null;
    return { status: response.status, data, response };
  }

  /** Crée un compte et renvoie { token, user }. Pseudo par défaut : le nom sans accents (« Léa » → « lea »). */
  async function register(name, email = `${name.toLowerCase()}@test.fr`, username = defaultUsername(name)) {
    const { status, data } = await request("POST", "/auth/register", {
      body: { name, email, password: "motdepasse", username },
    });
    if (status !== 201) throw new Error(`Inscription de ${name} impossible (${status})`);
    return data;
  }

  /** Importe un petit fichier « audio » (quelques octets suffisent : le type MIME est vérifié, pas le contenu). */
  async function upload(token, title, { bytes = [1, 2, 3, 4], type = "audio/mpeg", filename = "son.mp3", fields = {} } = {}) {
    const form = new FormData();
    form.append("title", title);
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append("audio", new Blob([new Uint8Array(bytes)], { type }), filename);
    return request("POST", "/tracks", { token, form });
  }

  return { request, register, upload };
}
