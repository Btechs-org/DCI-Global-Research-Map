/** npm run test:publisher-key. The publisher's own key: signing it, and telling whose key a given one is. */
import { createHmac } from "node:crypto";
import { publisherClaims, roleOf, signedWith, signKey } from "./publisher-key";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

const secret = "an-example-signing-secret-not-a-real-one";
const key = signKey({ role: "publisher", iat: 1, exp: 2 }, secret);
const [header, payload, signature] = key.split(".");

check("a key has three parts", key.split(".").length, 3);
check("the header says how it was signed", JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "HS256", typ: "JWT" });
check("the claims are carried as given", JSON.parse(Buffer.from(payload, "base64url").toString()), { role: "publisher", iat: 1, exp: 2 });
check("the signature is the standard one for these parts", signature, createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url"));
// A fixed example checked by hand against the JWT standard's HS256 definition.
check("a known token verifies", signedWith("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9." + createHmac("sha256", "s3cret").update("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9").digest("base64url"), "s3cret"), true);

check("a key verifies with the secret that signed it", signedWith(key, secret), true);
check("and not with another secret", signedWith(key, secret + "x"), false);
check("a changed claim no longer verifies", signedWith(`${header}.${Buffer.from('{"role":"service_role"}').toString("base64url")}.${signature}`, secret), false);
check("something that is not a token does not verify", [signedWith("sb_publishable_abc", secret), signedWith("", secret)], [false, false]);

check("the role a key names", [roleOf(key), roleOf(signKey({ role: "anon" }, secret)), roleOf(signKey({ role: "service_role" }, secret))], ["publisher", "anon", "service_role"]);
check("no role when it is not a token, or names none", [roleOf("sb_secret_abc"), roleOf(""), roleOf(signKey({ sub: "x" }, secret))], [null, null, null]);

check("the publisher's claims: its role, the project it is for, ten years", publisherClaims(1000, { iss: "supabase", ref: "abcd" }), { iss: "supabase", ref: "abcd", role: "publisher", iat: 1000, exp: 1000 + 315360000 });
check("without a project reference none is claimed", publisherClaims(5), { iss: "supabase", role: "publisher", iat: 5, exp: 5 + 315360000 });

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
