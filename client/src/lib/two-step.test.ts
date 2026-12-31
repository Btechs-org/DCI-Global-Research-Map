/** npm run test:two-step. When a signed-in session must be asked for an authenticator code. */
import { cleanCode, qrSrc, twoStepGate, twoStepState } from "./two-step";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  if (got === want) pass++;
  else failures.push(`${what}\n      want ${String(want)}  got ${String(got)}`);
};

check("nothing set up", twoStepState({ currentLevel: "aal1", nextLevel: "aal1" }), "none");
check("set up, code not yet entered", twoStepState({ currentLevel: "aal1", nextLevel: "aal2" }), "needs-code");
check("code entered", twoStepState({ currentLevel: "aal2", nextLevel: "aal2" }), "verified");
check("removed while signed in: stays verified until the session renews", twoStepState({ currentLevel: "aal2", nextLevel: "aal1" }), "verified");
check("levels missing", twoStepState({ currentLevel: null, nextLevel: null }), "none");
check("no answer at all", twoStepState(null), "none");
check("an unknown level is never treated as verified", twoStepState({ currentLevel: "aal3", nextLevel: "aal1" }), "none");

check("not required, nothing set up: the page opens", twoStepGate("none", false), "open");
check("required, nothing set up: setup comes first", twoStepGate("none", true), "setup");
check("set up, no code yet: ask for it, required or not", twoStepGate("needs-code", false) + "/" + twoStepGate("needs-code", true), "code/code");
check("code entered: the page opens, required or not", twoStepGate("verified", false) + "/" + twoStepGate("verified", true), "open/open");

check("plain code", cleanCode("123456"), "123456");
check("spaces from the app", cleanCode("123 456"), "123456");
check("pasted with a dash", cleanCode(" 123-456\n"), "123456");
check("letters dropped", cleanCode("12a34b56"), "123456");
check("extra digits cut", cleanCode("1234567890"), "123456");
check("too short stays short", cleanCode("123"), "123");
check("empty", cleanCode(""), "");

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#000000"/></svg>';
check("QR picture keeps no raw # that would cut it short", qrSrc("data:image/svg+xml;utf-8," + svg).includes("#"), false);
check("QR picture decodes back to the same SVG", decodeURIComponent(qrSrc("data:image/svg+xml;utf-8," + svg).split(",").slice(1).join(",")), svg);
check("QR picture without the prefix gets one", qrSrc(svg).startsWith("data:image/svg+xml;utf-8,%3Csvg"), true);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
