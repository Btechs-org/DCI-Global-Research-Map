/**
 * The publisher's own key. It is a token the database's API accepts, naming
 * the `publisher` role (sql/phase-t-1-publisher-role.sql), which may read the
 * public map and nothing else. Kept free of network and disk so it can be tested.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (text: string, secret: string) => createHmac("sha256", secret).update(text).digest("base64url");

/** A token carrying these claims, signed with the project's signing secret. */
export function signKey(claims: Record<string, unknown>, secret: string): string {
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  return `${body}.${sign(body, secret)}`;
}

/** True when this token was signed with this secret. Used to check the secret is the project's current one. */
export function signedWith(token: string, secret: string): boolean {
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature) return false;
  const expected = Buffer.from(sign(`${header}.${payload}`, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The role a key names, or null when it is not a token of this kind. */
export function roleOf(key: string): string | null {
  try {
    const role = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8")).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

const TEN_YEARS = 10 * 365 * 24 * 60 * 60;

/** What the publisher's key says: who issued it, the role it acts as, and when it stops working. */
export function publisherClaims(nowSeconds: number, like: { iss?: unknown; ref?: unknown } = {}) {
  return { iss: like.iss ?? "supabase", ...(like.ref ? { ref: like.ref } : {}), role: "publisher", iat: nowSeconds, exp: nowSeconds + TEN_YEARS };
}
