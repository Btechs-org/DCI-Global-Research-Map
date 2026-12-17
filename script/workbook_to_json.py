"""
Convert the Google Scholar workbook into the normalised JSON the staging
loader reads.

Kept as a separate, reproducible step rather than reading .xlsx from Node:
the npm `xlsx` package is deprecated on the registry with known
advisories, and this project is not adding that to its dependency tree to
parse one file once. The JSON output is committed, so nobody needs to run
this again unless the workbook changes.

    python3 -m pip install openpyxl
    python3 script/workbook_to_json.py <workbook.xlsx> <out.json>
"""
import json, re, sys, unicodedata
import openpyxl

SHEET = "Broad 500+"
USER_ID = re.compile(r"[?&]user=([^&]+)")
PAPER = re.compile(
    r"^(?P<title>.+?)\s*\((?P<year>\d{4}|n\.d\.);\s*cited by (?P<cites>[\d,]+)\)\s*(?P<url>https?://\S+)?\s*$"
)

def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-z0-9 ]", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip()

def split_list(v):
    if not v:
        return []
    return [p.strip() for p in str(v).split(";") if p.strip()]

def as_int(v):
    try:
        return int(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None

def main(src, dest):
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = wb[SHEET]
    it = ws.iter_rows(values_only=True)
    hdr = [str(h).strip() if h is not None else "" for h in next(it)]
    papers_col = next(h for h in hdr if h.startswith("Top Relevant"))

    researchers, papers, problems = [], [], []
    for raw_row in it:
        if not any(c not in (None, "") for c in raw_row):
            continue
        row = dict(zip(hdr, raw_row))
        g = lambda k: ("" if row.get(k) is None else str(row[k]).strip())

        profile = g("Google Scholar Profile")
        m = USER_ID.search(profile)
        if not m:
            problems.append({"kind": "no_scholar_id", "name": g("Name")})
            continue
        sid = m.group(1)

        researchers.append({
            "scholar_id": sid,
            "sheet": SHEET,
            "rank": as_int(g("Rank")),
            "name": g("Name"),
            "position_raw": g("Position") or None,
            "affiliation_raw": g("University / Affiliation") or None,
            "country_raw": g("Country") or None,
            "needs_review_raw": g("Needs Review").upper() == "YES",
            "email_domain": g("Verified Email Domain") or None,
            "author_labels": split_list(g("Author Labels (Google Scholar)")),
            "found_via": split_list(g("Found Via (harvest labels)")),
            "total_citations": as_int(g("Total Citations")),
            "h_index": as_int(g("h-index")),
            "i10_index": as_int(g("i10-index")),
            "relevant_pub_count": as_int(g("Relevant Pubs (of top 100)")),
            "paper_years_raw": g("Paper Years") or None,
            "scholar_profile_url": profile or None,
            "raw": {k: ("" if row.get(k) is None else str(row[k])) for k in hdr},
        })

        for i, line in enumerate(g(papers_col).split("\n"), start=1):
            line = line.strip()
            if not line:
                continue
            pm = PAPER.match(line)
            if not pm:
                problems.append({"kind": "unparsed_paper", "scholar_id": sid,
                                 "name": g("Name"), "line": line})
                continue
            d = pm.groupdict()
            year = None if d["year"] == "n.d." else int(d["year"])
            papers.append({
                "scholar_id": sid,
                "position": i,
                "title": d["title"].strip(),
                "title_norm": norm_title(d["title"]),
                "published_year": year,
                "cited_by": as_int(d["cites"]),
                "scholar_url": d["url"],
                "raw_line": line,
            })

    out = {
        "source": "scholar_workbook",
        "sheet": SHEET,
        "researchers": researchers,
        "papers": papers,
        "problems": problems,
        "counts": {
            "researchers": len(researchers),
            "papers": len(papers),
            "distinct_title_norm": len({p["title_norm"] for p in papers}),
            "problems": len(problems),
        },
    }
    with open(dest, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1, sort_keys=True)
    print(json.dumps(out["counts"], indent=2))
    kinds = {}
    for p in problems:
        kinds[p["kind"]] = kinds.get(p["kind"], 0) + 1
    print("problems by kind:", kinds)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
