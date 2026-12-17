/**
 * A minimal Buzz relay client: authenticate (NIP-42), publish, query.
 * Buzz is Nostr underneath. Needs Node 22 or later for the built-in WebSocket.
 */
import { finalizeEvent, getPublicKey, verifyEvent, type Event } from "nostr-tools/pure";
import { decode as nip19decode } from "nostr-tools/nip19";

export type { Event };
export type Filter = Record<string, unknown>;

export interface PublishResult { id: string; ok: boolean; message: string }

const hexToBytes = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));

/** npub1… or 64-hex → 64-hex. */
export function toHexPubkey(key: string): string {
  if (/^[0-9a-f]{64}$/.test(key)) return key;
  const d = nip19decode(key);
  if (d.type !== "npub") throw new Error(`not a public key: ${key.slice(0, 12)}…`);
  return d.data as string;
}

export class BuzzClient {
  readonly pubkey: string;
  private ws!: WebSocket;
  private readonly sk: Uint8Array;
  private pending = new Map<string, (r: PublishResult) => void>();
  private subs = new Map<string, { events: Event[]; done: (e: Event[] | Error) => void }>();
  private seq = 0;
  private closed = false;

  private constructor(private readonly relayUrl: string, secretHex: string) {
    this.sk = hexToBytes(secretHex);
    this.pubkey = getPublicKey(this.sk);
  }

  static async connect(relayUrl: string, secretHex: string, timeoutMs = 20000): Promise<BuzzClient> {
    if (typeof WebSocket === "undefined") throw new Error("Node 22 or later is required (built-in WebSocket)");
    const c = new BuzzClient(relayUrl, secretHex);
    await c.open(timeoutMs);
    return c;
  }

  private open(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no AUTH from ${this.relayUrl} within ${timeoutMs / 1000}s`)), timeoutMs);
      this.ws = new WebSocket(this.relayUrl);
      this.ws.onerror = () => { clearTimeout(timer); reject(new Error(`cannot reach ${this.relayUrl}`)); };
      this.ws.onclose = () => {
        this.closed = true;
        for (const [, fn] of this.pending) fn({ id: "", ok: false, message: "connection closed" });
        this.pending.clear();
        for (const [, s] of this.subs) s.done(new Error("connection closed during a read"));
        this.subs.clear();
      };
      this.ws.onmessage = (m) => {
        let msg: any[];
        try { msg = JSON.parse(String(m.data)); } catch { return; }
        const [type] = msg;
        if (type === "AUTH") {
          const ev = this.sign(22242, [["relay", this.relayUrl], ["challenge", msg[1]]]);
          this.pending.set(ev.id, (r) => {
            clearTimeout(timer);
            r.ok ? resolve() : reject(new Error(`relay refused this key: ${r.message}`));
          });
          this.send(["AUTH", ev]);
        } else if (type === "OK") {
          const fn = this.pending.get(msg[1]);
          if (fn) { this.pending.delete(msg[1]); fn({ id: msg[1], ok: !!msg[2], message: msg[3] ?? "" }); }
        } else if (type === "EVENT") {
          const s = this.subs.get(msg[1]);
          if (!s) return;
          // The gate trusts who signed a reaction, so check it here, not the relay's word.
          if (verifyEvent(msg[2])) s.events.push(msg[2]);
          else {
            this.subs.delete(msg[1]);
            this.send(["CLOSE", msg[1]]);
            s.done(new Error("the relay sent an event with a bad signature"));
          }
        } else if (type === "EOSE" || type === "CLOSED") {
          const s = this.subs.get(msg[1]);
          if (s) {
            this.subs.delete(msg[1]);
            if (type === "EOSE") { this.send(["CLOSE", msg[1]]); s.done(s.events); }
            else s.done(new Error(`relay refused the read: ${msg[2] ?? "no reason given"}`));
          }
        }
      };
    });
  }

  private send(frame: unknown[]) { this.ws.send(JSON.stringify(frame)); }

  sign(kind: number, tags: string[][], content = ""): Event {
    return finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000), tags, content }, this.sk);
  }

  publish(kind: number, tags: string[][], content = "", timeoutMs = 15000): Promise<PublishResult> {
    if (this.closed) return Promise.resolve({ id: "", ok: false, message: "connection closed" });
    const ev = this.sign(kind, tags, content);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(ev.id);
        resolve({ id: ev.id, ok: false, message: "no OK from relay" });
      }, timeoutMs);
      this.pending.set(ev.id, (r) => { clearTimeout(timer); resolve(r); });
      this.send(["EVENT", ev]);
    });
  }

  /**
   * Stored events matching one filter (Buzz requires `kinds`). A timeout,
   * a refusal or a bad signature rejects, so "found nothing" and "could
   * not look" never look alike.
   */
  query(filter: Filter, timeoutMs = 15000): Promise<Event[]> {
    if (this.closed) return Promise.reject(new Error("connection closed"));
    const id = `q${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.subs.delete(id);
        this.send(["CLOSE", id]);
        reject(new Error(`read timed out after ${timeoutMs / 1000}s`));
      }, timeoutMs);
      this.subs.set(id, {
        events: [],
        done: (r) => { clearTimeout(timer); r instanceof Error ? reject(r) : resolve(r); },
      });
      this.send(["REQ", id, filter]);
    });
  }

  get isOpen() { return !this.closed; }

  close() { this.closed = true; try { this.ws.close(); } catch { /* already closed */ } }
}

export const tagValue = (ev: Event, name: string) => ev.tags.find((t) => t[0] === name)?.[1];
