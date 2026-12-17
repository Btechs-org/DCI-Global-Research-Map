/**
 * Attribution tests. Every name and address here is invented and uses the
 * reserved .example domain. Each one stands in for a pattern the previous
 * matcher got wrong: short surnames, surname-first order, hyphens, umlauts,
 * titles left in the name field. Each case asserts a score range; the ladder
 * cases assert that better evidence scores strictly higher.
 */
import { attribute, parseName } from "./email-attribution";

type Row = { name: string; email: string; domain?: string; adjacent?: boolean; min?: number; max?: number; note?: string };

const STORE_AT = 0.5;

const rows: Row[] = [
  // obvious matches the old matcher scored 0.6 or dropped
  { name: "Martin Keller", email: "martin.keller@uni-a.example", min: 0.93 },
  { name: "Martin Keller", email: "m.keller@uni-b.example", min: 0.85 },
  { name: "Martin Keller", email: "martin@keller.example", domain: "keller.example", min: 0.93, note: "surname is in the domain" },
  { name: "Tomer Avni", email: "tomer@tech-c.example", domain: "tech-c.example", min: 0.8, note: "first name only" },
  { name: "Eitan Zamir", email: "eitanz@cs.uni-d.example", domain: "cs.uni-d.example", min: 0.9 },

  // short surnames
  { name: "Victor M. Tan", email: "victor.tan@uni-g.example", domain: "uni-g.example", min: 0.95 },
  { name: "Victor M. Tan", email: "vmtan@uni-g.example", domain: "uni-g.example", min: 0.88, note: "v + m + tan" },
  { name: "ruolan shi", email: "ruolans@uni-i.example", domain: "uni-i.example", min: 0.9 },
  { name: "ruolan shi", email: "rlshi@uni-i.example", domain: "uni-i.example", min: 0.85, note: "pinyin syllable initials" },
  { name: "Bo Han", email: "hanbo@uni-j.example", domain: "uni-j.example", min: 0.95, note: "surname first" },
  { name: "Kai Lok Ip", email: "kailokip@comp.uni-h.example", min: 0.93 },
  { name: "Haoran Mok", email: "cshmok@comp.uni-h.example", domain: "comp.uni-h.example", min: 0.85, note: "department prefix" },
  { name: "Junwei Ke (柯俊伟)", email: "kejunwei@mail-k.example", min: 0.93, note: "parenthetical dropped, surname first" },

  // names the last-word-is-surname rule broke
  { name: "Haitao Lu，Professor, FIEEE, FAAIA", email: "haitaolu@mail-l.example", min: 0.93, note: "was searching for 'faaia'" },
  { name: "Petrovan Adina", email: "apetrovan@uni-m.example", domain: "uni-m.example", min: 0.9, note: "surname written first" },
  { name: "Simon Goh Jun Hao", email: "simongoh@uni-n.example", domain: "uni-n.example", min: 0.95 },
  { name: "Dr. Tariq Naveed Malik", email: "tariqnaveed@uni-o.example", min: 0.93, note: "title ignored" },
  { name: "Professor Suresh Vankadari", email: "s.vankadari@uni-p.example", domain: "uni-p.example", min: 0.9 },

  // hyphens, accents, transliteration
  { name: "Marta Gómez-Ferrà", email: "mgomez@dept.uni-q.example", domain: "uni-q.example", min: 0.9, note: "subdomain of the verified domain" },
  { name: "Diego Herrera-Campos", email: "diego.herrera@inst-r.example", domain: "inst-r.example", min: 0.95 },
  { name: "Wei-Lun Tsai", email: "wltsai@uni-t.example", domain: "uni-t.example", min: 0.9 },
  { name: "Stefan Köhler", email: "stefan.koehler@uni-u.example", domain: "uni-u.example", min: 0.95, note: "ö written oe" },
  { name: "Jonas Jäger", email: "j.jaeger@uni-v.example", domain: "uni-v.example", min: 0.9 },
  { name: "Dragan P Kovačić", email: "dkovacic@uni-w.example", domain: "uni-w.example", min: 0.9 },
  { name: "Pavel Dvořáni", email: "idvorani@fit.uni-x.example", domain: "fit.uni-x.example", min: 0.6 },

  // fuzzy, narrowly
  { name: "Wojciech Nowak", email: "wojcech.nowak@uni-y.example", domain: "uni-y.example", min: 0.88, note: "one letter dropped" },

  // weak evidence must stay weak
  { name: "Xueli Mo", email: "mxl@uni-z.example", domain: "uni-z.example", max: 0.6, note: "initials only" },
  { name: "Victor M. Tan", email: "tan@uni-g.example", domain: "uni-g.example", min: 0.5, max: 0.75, note: "any Tan at that university" },

  // and somebody else's address must not be stored
  { name: "Victor M. Tan", email: "wei.chow@uni-h.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author beside the name" },
  { name: "Xueli Mo", email: "lamont@uni-z.example", domain: "uni-z.example", adjacent: true, max: STORE_AT - 0.01, note: "'mo' inside 'lamont'" },
  { name: "Bo Han", email: "hangwei@uni-j.example", domain: "uni-j.example", max: STORE_AT - 0.01, note: "'han' inside 'hangwei'" },
  { name: "Tobias Lindenmann", email: "greta.aschwald@uni-e.example", domain: "uni-e.example", max: STORE_AT - 0.01, note: "same domain, different person" },
  { name: "Jiahui Pan", email: "zhaoyuchen@uni-aa.example", domain: "uni-aa.example", max: STORE_AT - 0.01 },

  // from the first dry run, where every one of these scored 0.6
  { name: "Eitan Zamir", email: "eitanz@cs.uni-d.example", domain: "cs.uni-d.example", adjacent: true, min: 0.95, note: "the clear winner" },
  { name: "Eitan Zamir", email: "mbrandt@uni-e.example", domain: "cs.uni-d.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author" },
  { name: "Eitan Zamir", email: "kfox@uni-f.example", domain: "cs.uni-d.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author" },
  { name: "Eitan Zamir", email: "prasun@uni-f.example", domain: "cs.uni-d.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author" },
  { name: "Eitan Zamir", email: "hwlim@uni-f.example", domain: "cs.uni-d.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author" },
  { name: "Diego Herrera-Campos", email: "diego.herrera@inst-r.example", adjacent: true, min: 0.93 },
  { name: "Diego Herrera-Campos", email: "nora.lindqvist@inst-s.example", adjacent: true, max: STORE_AT - 0.01, note: "co-author" },
  { name: "Yifan Zhao", email: "chenlq28@mail.uni-bb.example", domain: "mail.uni-bb.example", adjacent: true, max: STORE_AT - 0.01, note: "same university, different person" },
];

let fail = 0;
console.log("conf  basis                    decomposition            name → email");
for (const r of rows) {
  const a = attribute(r.email, r.name, { verifiedDomain: r.domain, adjacent: r.adjacent });
  const ok = (r.min === undefined || a.confidence >= r.min) && (r.max === undefined || a.confidence <= r.max);
  if (!ok) fail++;
  console.log(
    `${ok ? " " : "✗"}${a.confidence.toFixed(2)} ${a.basis.padEnd(24)} ${(a.signals.decomposition ?? "—").padEnd(24)} ` +
    `${r.name.slice(0, 22)} → ${r.email}` + (ok ? "" : `   WANT ${r.min ?? ""}..${r.max ?? ""}`));
}

// Better evidence must score strictly higher, for the same person.
const ladder = (name: string, domain: string, emails: string[]) => {
  const s = emails.map(e => attribute(e, name, { verifiedDomain: domain, adjacent: true }).confidence);
  const strictly = s.every((v, i) => i === 0 || v < s[i - 1]);
  if (!strictly) fail++;
  console.log(`${strictly ? " " : "✗"} ladder  ${name}: ${emails.map((e, i) => `${e.split("@")[0]}=${s[i].toFixed(2)}`).join("  >  ")}`);
};
console.log("");
ladder("Victor M. Tan", "uni-g.example", ["victor.tan@uni-g.example", "vmtan@uni-g.example", "tan@uni-g.example", "pwong@uni-g.example"]);
ladder("Tobias Lindenmann", "uni-e.example", ["tobias.lindenmann@uni-e.example", "lindenmann@uni-e.example", "tl@uni-e.example", "gaschwald@uni-e.example"]);
ladder("Anindita Deb", "uni-cc.example", ["anindita.deb@uni-cc.example", "adeb@uni-cc.example", "deb@uni-cc.example", "vikram.sen@uni-cc.example"]);

const p = parseName("Haitao Lu，Professor, FIEEE, FAAIA");
if (p.tokens.map(t => t[0]).join(" ") !== "haitao lu") { fail++; console.log("✗ name parsing: " + JSON.stringify(p)); }

console.log(`\n${rows.length + 4 - fail} passed, ${fail} failed`);
if (fail) process.exit(1);
