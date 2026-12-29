import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";

const server = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), "blobs-")), token: "t" });
// Testservern skiljer sig från Netlify på två punkter: skrivningar är inte odelbara och
// läsningar saknar ETag. Båda rättas till här så att konfliktskyddet faktiskt prövas.
const put = server.put.bind(server);
let queue = Promise.resolve();
server.put = (request) => (queue = queue.then(() => put(request)));
const get = server.get.bind(server);
server.get = async (request) => {
  const response = await get(request);
  const { dataPath, key } = server.getLocalPaths(new URL(request.url, server.address));
  if (response.status === 200 && key) response.headers.set("etag", await BlobsServer.generateETag(dataPath));
  return response;
};
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
  edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, siteID: "site", token: "t",
})).toString("base64");

const { default: api } = await import("../netlify/functions/data.mjs");
const { buildEmail, dueReminders, reminderDate, sendReminders } = await import("../netlify/lib/reminders.mjs");
const { openStore } = await import("../netlify/lib/store.mjs");

const production = { deploy: { context: "production", id: "d1" } };
const password = "ett-långt-testlösenord";
const call = (method, { body, pass = password } = {}, context = production) => api(new Request("http://x/api/data", {
  method, headers: { "x-app-password": encodeURIComponent(pass) }, body: body && JSON.stringify(body),
}), context);

const legacyData = { schemaVersion: 4, revision: 7, settings: {}, types: [{ id: "t", name: "Styrelse", color: "#000000" }],
  owners: [{ id: "o", name: "VD" }], activities: [{ id: "a", name: "Möte", date: "2027-03-10", typeId: "t", ownerId: "o" }] };
await getStore("arshjulet-shared").setJSON("production/state", legacyData);

test.after(() => server.stop());

test("utan konfigurerat eller rätt lösenord lämnas ingen data ut", async () => {
  delete process.env.APP_PASSWORD;
  assert.equal((await call("GET")).status, 503);
  process.env.APP_PASSWORD = password;
  assert.equal((await call("GET", { pass: "fel" })).status, 401);
  assert.equal((await call("PUT", { pass: "", body: {} })).status, 401);
});

test("befintlig data följer med till den nya butiken", async () => {
  const { data } = await (await call("GET")).json();
  assert.equal(data.revision, 7);
  assert.equal(data.activities[0].name, "Möte");
});

test("mejladresser sparas, ogiltiga avvisas och gamla butiken rörs inte", async () => {
  const response = await call("GET");
  const { data } = await response.json();
  const next = structuredClone(data);
  next.owners[0].emails = ["inte en adress"];
  const put = (value) => call("PUT", { body: { appVersion: "1.11", etag: response.headers.get("etag"), baseData: data, data: value } });
  assert.equal((await put(next)).status, 400);
  next.owners[0].emails = ["vd@example.com"];
  assert.equal((await put(next)).status, 200);
  assert.deepEqual((await (await call("GET")).json()).data.owners[0].emails, ["vd@example.com"]);
  assert.equal((await getStore("arshjulet-shared").get("production/state", { type: "json" })).owners[0].emails, undefined);
});

test("två samtidiga sparningar skriver inte över varandra", async () => {
  const response = await call("GET");
  const { data } = await response.json();
  const etag = response.headers.get("etag");
  const save = (name) => {
    const next = structuredClone(data);
    next.types.push({ id: name, name, color: "#111111" });
    return call("PUT", { body: { appVersion: "1.11", etag, baseData: data, data: next } });
  };
  const results = await Promise.all([save("ett"), save("två")]);
  assert.deepEqual(results.map((result) => result.status), [200, 200]);
  const { types } = (await (await call("GET")).json()).data;
  assert.deepEqual(types.map((type) => type.id).sort(), ["ett", "t", "två"]);
});

test("förhandsvisning får en kopia och kan inte skriva över produktion", async () => {
  const preview = { deploy: { context: "deploy-preview", id: "p1" } };
  const response = await call("GET", {}, preview);
  const { data } = await response.json();
  const next = { ...data, activities: [] };
  await call("PUT", { body: { appVersion: "1.11", etag: response.headers.get("etag"), baseData: data, data: next } }, preview);
  assert.equal((await (await call("GET")).json()).data.activities.length, 1);
});

test("påminnelsedag: tre dagar före, helg flyttas till fredagen", () => {
  assert.equal(reminderDate("2027-03-11"), "2027-03-08"); // torsdag -> måndag
  for (const start of ["2027-03-08", "2027-03-09", "2027-03-10"]) assert.equal(reminderDate(start), "2027-03-05", start);
  assert.equal(reminderDate("2027-01-02"), "2026-12-30"); // över årsskiftet
});

const state = { ...legacyData, owners: [{ id: "o", name: "VD", emails: ["a@example.com", "A@example.com", "b@example.com"] }] };

test("skickas inte för tidigt eller på startdagen, men ikapp vid kort varsel", () => {
  assert.equal(dueReminders(state, "2027-03-04").length, 0);
  assert.equal(dueReminders(state, "2027-03-05").length, 2);
  assert.equal(dueReminders(state, "2027-03-09").length, 2);
  assert.equal(dueReminders(state, "2027-03-10").length, 0);
});

test("varje mottagare får ett eget mejl exakt en gång, och fel ger nytt försök", async () => {
  const store = openStore();
  const config = { apiKey: "k", from: "x@example.com" };
  const calls = [];
  const respond = (value, status = 200) => async (url, options) => { calls.push(JSON.parse(options.body)); return Response.json(value, { status }); };
  const run = (fetchImpl) => sendReminders({ data: state, today: "2027-03-05", store, config, fetchImpl });

  assert.equal((await run(respond({ message: "nere" }, 500))).sent, 0);
  const partial = await run(respond({ data: [{ id: "1" }], errors: [{ index: 1, message: "avvisad" }] }));
  assert.equal(partial.sent, 1);
  assert.equal((await run(respond({ data: [{ id: "2" }] }))).sent, 1);
  assert.equal((await run(respond({ data: [] }))).sent, 0);
  assert.deepEqual(calls.map((batch) => batch.map((mail) => mail.to)), [
    [["a@example.com"], ["b@example.com"]], [["a@example.com"], ["b@example.com"]], [["b@example.com"]],
  ]);
});

test("mejlet har html och text, och innehåll från appen kan inte bli html", () => {
  const mail = buildEmail({
    email: "a@example.com", owner: { name: "VD" }, type: { name: "Styrelse", color: "red;x:url(y)" },
    activity: { name: "<a href=x>klicka</a>", date: "2027-03-10" },
  }, { from: "x@example.com", url: "https://example.com", today: "2027-03-09" });
  assert.ok(!mail.html.includes("<a href=x>") && mail.html.includes("&lt;a href=x&gt;"));
  assert.ok(!mail.html.includes("url(y)"));
  assert.ok(mail.html.includes("I morgon") && mail.text.startsWith("I morgon:"));
});
