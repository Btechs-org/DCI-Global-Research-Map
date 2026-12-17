/** npm run test:research. The relay client against a local relay that can lie. */
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { BuzzClient } from "./buzz";

const author = generateSecretKey();
const signed = (content: string) => finalizeEvent({ kind: 7, created_at: 1, tags: [], content }, author);
const good = signed("✅");
// A real signature moved onto different content, as a dishonest relay would.
const forged = { ...signed("❌"), content: "✅" };

let stored: unknown[] = [];
const server = new WebSocketServer({ port: 0 });
server.on("connection", (ws) => {
  ws.send(JSON.stringify(["AUTH", "challenge"]));
  ws.on("message", (raw) => {
    const [type, a] = JSON.parse(String(raw));
    if (type === "AUTH") ws.send(JSON.stringify(["OK", a.id, true, ""]));
    if (type === "REQ") {
      for (const ev of stored) ws.send(JSON.stringify(["EVENT", a, ev]));
      ws.send(JSON.stringify(["EOSE", a]));
    }
  });
});

const port = (server.address() as { port: number }).port;
const client = await BuzzClient.connect(`ws://127.0.0.1:${port}`, Buffer.from(generateSecretKey()).toString("hex"));

stored = [good];
assert.deepEqual((await client.query({ kinds: [7] })).map((e) => e.id), [good.id]);
console.log("  ✓ a correctly signed event is returned");

stored = [good, forged];
await assert.rejects(client.query({ kinds: [7] }), /bad signature/);
console.log("  ✓ a forged event fails the whole read");

stored = [];
assert.deepEqual(await client.query({ kinds: [7] }), []);
console.log("  ✓ an empty answer is an empty list, not an error");

client.close();
server.close();
console.log("\n3 passed");
