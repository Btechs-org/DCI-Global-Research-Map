import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { Header } from "@/components/Header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Send, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Building2, User, UserPlus, MailCheck, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { AsyncCombobox, type AsyncOption } from "@/components/AsyncCombobox";
import { TopicCombobox, type SelectedTopic } from "@/components/TopicCombobox";
import { AuthorPicker, type PickedAuthor } from "@/components/AuthorPicker";
import { lookupDoi, normalizeDoi } from "@/lib/doi";
import { PaperEditor } from "@/components/PaperList";
import { serializePapers, type Paper } from "@/lib/papers";
import { Turnstile, type TurnstileHandle } from "@/components/Turnstile";
import { publicLookups } from "@/lib/published";
import { searchPlaces, searchOrganizations, type Lookup } from "@/lib/taxonomy";
import { supabase } from "@/lib/supabase";

/**
 * Public by design: a Turnstile site key ships in the bundle and the secret
 * stays on the server. When unset (a local checkout with no .env.local) the
 * widget is skipped; the server applies the same rule and refuses to skip in
 * production.
 */
const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

type Kind = "entity" | "researcher" | "work";

const MAX = {
  name: 200, description: 4000, city: 120, country: 100, affiliation: 200,
  role: 120, address: 200, stateRegion: 120, postal: 30,
};

/** Only http(s) links are accepted — blocks javascript: and data: URLs. */
function cleanLinks(raw: string): { links: string[]; rejected: string[] } {
  const links: string[] = [], rejected: string[] = [];
  for (const line of raw.split("\n").map(l => l.trim()).filter(Boolean)) {
    try {
      const u = new URL(line);
      if (u.protocol === "https:" || u.protocol === "http:") links.push(u.toString());
      else rejected.push(line);
    } catch {
      rejected.push(line);
    }
  }
  return { links, rejected };
}

const EMPTY = {
  name: "", city: "", stateRegion: "", postalCode: "", addressLine: "",
  description: "", sourceLinks: "",
  founded: "", employees: "",
  role: "",
  submitterName: "", submitterEmail: "",
  workDoi: "", workUrl: "", workVenue: "", workPublishedOn: "",
};

export default function Submit() {
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  // null while unknown. AuthContext's Profile does not carry
  // email_confirmed_at, so confirmation is read from the Supabase session.
  const [emailConfirmed, setEmailConfirmed] = useState<boolean | null>(null);
  const [accuracyAck, setAccuracyAck] = useState(false);
  const [kind, setKind] = useState<Kind>("entity");
  const [form, setForm] = useState({ ...EMPTY });

  // Taxonomy selections live outside `form` because they aren't strings.
  const [place, setPlace] = useState<AsyncOption | null>(null);
  const [contributorType, setContributorType] = useState("");
  const [primaryActivity, setPrimaryActivity] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [topics, setTopics] = useState<SelectedTopic[]>([]);
  const [proposedTopics, setProposedTopics] = useState<string[]>([]);
  const [affiliation, setAffiliation] = useState<AsyncOption | null>(null);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [authors, setAuthors] = useState<PickedAuthor[]>([]);
  const [doiBusy, setDoiBusy] = useState(false);
  const [doiNote, setDoiNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!user) { setEmailConfirmed(null); return; }
    supabase.auth.getUser()
      .then(({ data }) => {
        if (!alive) return;
        setEmailConfirmed(!!data.user?.email_confirmed_at);
        // Prefill from the account. The server overwrites the address with the
        // confirmed one before insert anyway.
        setForm(f => ({
          ...f,
          submitterName: f.submitterName || user.full_name || (user.email ?? "").split("@")[0] || "",
          submitterEmail: data.user?.email ?? user.email ?? "",
        }));
      })
      .catch(() => { if (alive) setEmailConfirmed(false); });
    return () => { alive = false; };
  }, [user]);

  const [lookups, setLookups] = useState<{ contributorTypes: Lookup[]; categories: Lookup[]; activities: Lookup[] }>({
    contributorTypes: [], categories: [], activities: [],
  });
  const [lookupError, setLookupError] = useState(false);

  const [honeypot, setHoneypot] = useState("");
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaBlocked, setCaptchaBlocked] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [status, setStatus] = useState<"idle" | "success" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    publicLookups()
      .then(l => { if (alive) setLookups(l); })
      .catch(() => { if (alive) setLookupError(true); });
    return () => { alive = false; };
  }, []);

  const set = (k: keyof typeof EMPTY) => (v: string) => setForm(f => ({ ...f, [k]: v }));

  // Stable identities: AsyncCombobox re-runs its lookup when `search` changes.
  const lookupPlaces = useCallback(
    async (q: string): Promise<AsyncOption[]> =>
      (await searchPlaces(q, 10)).map(p => ({ value: p.id, label: p.name, hint: p.continent })),
    [],
  );
  const lookupOrgs = useCallback(
    async (q: string): Promise<AsyncOption[]> =>
      (await searchOrganizations(q, 10)).map(o => ({ value: o.id, label: o.name, hint: o.country })),
    [],
  );

  function resetAll() {
    setForm({ ...EMPTY });
    setPlace(null); setContributorType(""); setPrimaryActivity("");
    setCategories([]); setTopics([]); setProposedTopics([]); setAffiliation(null);
    setPapers([]);
    turnstileRef.current?.reset();
  }

  // Fills the empty boxes from the DOI and leaves the full ones alone, so a
  // lookup never replaces a correction. Authors arrive as names and land as
  // unmatched entries for the contributor to resolve against the map.
  async function fillFromDoi() {
    const doi = normalizeDoi(form.workDoi);
    if (!doi) {
      setDoiNote("That does not look like a DOI. It should start 10. and contain a slash.");
      return;
    }
    setDoiBusy(true);
    setDoiNote(null);
    try {
      const meta = await lookupDoi(doi);
      if (!meta) {
        setDoiNote("OpenAlex has no record of that DOI. Fill the details in by hand.");
        return;
      }
      setForm(f => ({
        ...f,
        name: f.name.trim() || meta.title || f.name,
        workVenue: f.workVenue.trim() || meta.venue || f.workVenue,
        workPublishedOn: f.workPublishedOn || meta.publishedOn || f.workPublishedOn,
        workUrl: f.workUrl.trim() || meta.url || f.workUrl,
      }));

      const fresh = meta.authorNames.filter(
        n => !authors.some(a => a.name.toLowerCase() === n.toLowerCase()),
      );
      if (fresh.length) setAuthors(a => [...a, ...fresh.map(n => ({ id: null, name: n }))]);

      setDoiNote(
        fresh.length
          ? `Filled in from OpenAlex. ${fresh.length} author${fresh.length === 1 ? "" : "s"} added as unmatched — pick each from the list if they are already on the map.`
          : "Filled in from OpenAlex.",
      );
    } catch {
      setDoiNote("Could not reach OpenAlex just now. Fill the details in by hand.");
    } finally {
      setDoiBusy(false);
    }
  }

  function validate(): string | null {
    if (form.name.trim().length < 2) return "Please enter a name of at least 2 characters.";
    if (form.name.length > MAX.name) return `Name must be under ${MAX.name} characters.`;
    // A paper has no location: it is reached through its authors, so only
    // institutions and researchers need a country.
    if (kind !== "work" && !place) return "Please choose a country.";
    if (kind === "work" && !form.workUrl.trim() && !form.workDoi.trim())
      return "Please give a DOI or a link to the paper.";
    if (kind === "work" && authors.length === 0)
      return "Please credit at least one author.";
    if (form.description.length > MAX.description) return `Description must be under ${MAX.description} characters.`;
    if (kind === "entity" && !contributorType) return "Please choose a contributor type.";
    if (form.submitterEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.submitterEmail))
      return "That email address doesn't look valid.";
    if (!accuracyAck) return "Please confirm the submission is accurate before sending it.";
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    // Bots fill hidden fields; humans never see this one.
    if (honeypot) { setStatus("success"); return; }

    const problem = validate();
    if (problem) { setErrorMsg(problem); setStatus("error"); return; }

    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setErrorMsg(captchaBlocked
        ? "The verification check could not load. It may be blocked by a browser extension or network filter — allow challenges.cloudflare.com and reload the page."
        : "Please complete the verification check below.");
      setStatus("error");
      return;
    }

    setIsSubmitting(true);
    setStatus("idle");

    const { links, rejected } = cleanLinks(form.sourceLinks);
    if (rejected.length) {
      toast({
        title: `${rejected.length} link${rejected.length > 1 ? "s" : ""} skipped`,
        description: "Only links beginning with http:// or https:// are accepted.",
      });
    }

    const row: Record<string, any> = {
      submission_type: kind,
      // status, reviewed_* and published_* are set server-side; the endpoint
      // overwrites anything sent.
      name: form.name.trim(),
      // place_id is the relational answer; `country` stays as a readable
      // label for the legacy columns until Phase E drops them.
      place_id: place!.value,
      country: place!.label,
      city: form.city.trim() || null,
      state_region: form.stateRegion.trim() || null,
      description: form.description.trim() || null,
      source_links: links,
      category_ids: categories,
      topic_slugs: topics.map(t => t.slug),
      proposed_topics: proposedTopics,
      activity_ids: primaryActivity ? [primaryActivity] : [],
      primary_activity: primaryActivity || null,
      submitter_name: form.submitterName.trim() || null,
      submitter_email: form.submitterEmail.trim() || null,
      // The server refuses the submission without this. Checked here too so the
      // refusal is a sentence under the button, not a round trip.
      accuracy_ack: accuracyAck,
    };

    if (kind === "work") {
      Object.assign(row, {
        work_doi: form.workDoi.trim() || null,
        work_url: form.workUrl.trim() || null,
        work_venue: form.workVenue.trim() || null,
        work_published_on: form.workPublishedOn || null,
        // Split by what the schema can hold. Ids go straight to work_authors at
        // publication; names wait for a reviewer to match or create a
        // researcher, because researcher_id is NOT NULL.
        work_author_ids: authors.filter(a => a.id).map(a => a.id as string),
        work_author_names: authors.filter(a => !a.id).map(a => a.name),
      });
    }

    if (kind === "entity") {
      Object.assign(row, {
        contributor_type_id: contributorType,
        address_line: form.addressLine.trim() || null,
        postal_code: form.postalCode.trim() || null,
        founded: form.founded ? Number(form.founded) : null,
        employees: form.employees.trim() || null,
      });
    } else {
      Object.assign(row, {
        // A picked organisation becomes a real foreign key. A typed one
        // stays as text for an administrator to resolve or create.
        affiliation_entity_id: affiliation?.value || null,
        current_affiliation: affiliation?.label || null,
        role: form.role.trim() || null,
        notable_papers: serializePapers(papers).slice(0, 20),
      });
    }

    // Posted to our own API, not straight to PostgREST: the Turnstile token has
    // to be checked on the server. The access token goes along so the API can
    // verify the submitter and record `submitted_by`.
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) headers["Authorization"] = `Bearer ${session.access_token}`;
    } catch {
      // not signed in, or auth unavailable: the server will refuse the request
    }

    let res: Response;
    try {
      res = await fetch("/api/submissions", {
        method: "POST",
        headers,
        body: JSON.stringify({ ...row, token: captchaToken }),
      });
    } catch (err) {
      console.error("[Submit] Request failed:", err);
      setIsSubmitting(false);
      setErrorMsg("Could not reach the server. Please check your connection and try again.");
      setStatus("error");
      return;
    }

    const body = await res.json().catch(() => null);
    setIsSubmitting(false);

    // Success is an explicit { ok: true }. The serverless wrapper answers a
    // crashed /api/* route with an empty array and a 200, which must not read
    // as a submission going through.
    if (!res.ok || !body || body.ok !== true) {
      console.error("[Submit] Rejected:", res.status, body);
      // The token is spent either way, so a retry needs a fresh challenge.
      turnstileRef.current?.reset();
      setErrorMsg(
        (body && typeof body.error === "string" && body.error) ||
        "Something went wrong. Please try again.",
      );
      setStatus("error");
      return;
    }

    setStatus("success");
    resetAll();
    toast({
      title: "Submission received",
      description: "Thank you. An administrator will review it before it appears on the map.",
    });
  }

  // The wall goes before the form: the server refuses an unauthenticated
  // submission, so asking last would cost the contributor everything they
  // typed. Placed after every hook so hook order never changes between renders.
  if (!authLoading && !user) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="w-full max-w-lg bg-card/50 border-border/50">
            <CardHeader>
              <div className="flex items-center gap-2 mb-1">
                <UserPlus className="h-5 w-5 text-primary" />
                <CardTitle className="font-display">An account is needed to submit</CardTitle>
              </div>
              <CardDescription>
                Submissions are attributed to a contributor, so we ask you to sign in
                before you start. The map itself stays open to everyone — no account is
                needed to browse it.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3">
                <Link href="/signup" className="flex-1">
                  <Button className="w-full">Create an account</Button>
                </Link>
                <Link href="/login?next=/submit" className="flex-1">
                  <Button variant="outline" className="w-full">Sign in</Button>
                </Link>
              </div>
              <p className="text-xs text-muted-foreground">
                Any email address works. Pseudonymous researchers are welcome — your
                email is never shown publicly. An account cannot edit the map itself;
                every submission is reviewed before it appears.
              </p>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  if (!authLoading && user && emailConfirmed === false) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="w-full max-w-lg bg-card/50 border-border/50">
            <CardHeader>
              <div className="flex items-center gap-2 mb-1">
                <MailCheck className="h-5 w-5 text-primary" />
                <CardTitle className="font-display">Confirm your email first</CardTitle>
              </div>
              <CardDescription>
                We sent a confirmation link to {user.email ?? "your address"}. Open it and
                come back — submitting is available straight away once the address is
                confirmed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" onClick={() => window.location.reload()}>
                I have confirmed it
              </Button>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  if (status === "success") {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="w-full max-w-lg bg-card/50 border-border/50 text-center">
            <CardHeader>
              <div className="flex justify-center mb-4">
                <CheckCircle2 className="h-12 w-12 text-primary" />
              </div>
              <CardTitle className="text-2xl font-display">Submission received</CardTitle>
              <CardDescription className="text-base">
                Thank you for contributing to the DCI Global Research Network. An administrator
                will review your submission before it appears on the public map.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={() => setStatus("idle")} variant="outline">
                Submit another
              </Button>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  const categoryOptions = lookups.categories.map(c => ({ slug: c.id, label: c.label }));

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12 max-w-3xl">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12 mb-8">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 px-3 py-1 mb-4 rounded-full border border-primary/20 bg-primary/5 w-fit">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span className="text-xs font-mono text-primary">REVIEWED BEFORE PUBLICATION</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-4">
              Submit <span className="text-primary">Info</span>
            </h1>
            <p className="text-lg text-muted-foreground">
              Add a university, research institution, non-profit, or individual researcher
              working on Bitcoin, stablecoins, and financial sovereignty. Every submission
              is reviewed by an administrator before it goes live.
            </p>
          </div>
        </div>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Who are you adding?</CardTitle>
            <CardDescription>Choose one — the form adapts to your choice.</CardDescription>
            <Tabs value={kind} onValueChange={v => setKind(v as Kind)} className="pt-2">
              <TabsList>
                <TabsTrigger value="entity" className="gap-2">
                  <Building2 className="h-4 w-4" /> Institution
                </TabsTrigger>
                <TabsTrigger value="researcher" className="gap-2">
                  <User className="h-4 w-4" /> Researcher
                </TabsTrigger>
                <TabsTrigger value="work" className="gap-2">
                  <FileText className="h-4 w-4" /> Publication
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-8">
              {errorMsg && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              )}
              {lookupError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    Couldn't load the category lists. Please reload the page before submitting.
                  </AlertDescription>
                </Alert>
              )}

              {/* Honeypot — visually hidden, ignored by humans, filled by bots. */}
              <div className="absolute left-[-9999px]" aria-hidden="true">
                <label htmlFor="company-website">Leave this field empty</label>
                <input
                  id="company-website" name="company-website" type="text" tabIndex={-1}
                  autoComplete="off" value={honeypot} onChange={e => setHoneypot(e.target.value)}
                />
              </div>

              <section className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">
                    {kind === "entity" ? "Institution name" : kind === "work" ? "Paper title" : "Full name"} <span className="text-destructive">*</span>
                  </Label>
                  <Input id="name" required maxLength={MAX.name} value={form.name}
                    onChange={e => set("name")(e.target.value)}
                    placeholder={kind === "entity"
                      ? "e.g. Stanford University, Bank of Ghana, Chaincode Labs"
                      : kind === "work"
                        ? "e.g. Bitcoin: A Peer-to-Peer Electronic Cash System"
                        : "e.g. Ada Lovelace"} />
                  {kind === "entity" && (
                    <p className="text-xs text-muted-foreground">
                      Universities, research institutes and labs, central banks and other public
                      bodies, nonprofits, and industry research groups all belong here.
                    </p>
                  )}
                </div>

                {kind === "entity" ? (
                  <div className="space-y-2">
                    <Label htmlFor="contributorType">
                      Contributor type <span className="text-destructive">*</span>
                    </Label>
                    <Select value={contributorType} onValueChange={setContributorType}>
                      <SelectTrigger id="contributorType"><SelectValue placeholder="What kind of organisation is this?" /></SelectTrigger>
                      <SelectContent>
                        {lookups.contributorTypes.map(t => (
                          <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Who is being added — not what they research. That comes next.
                    </p>
                  </div>
                ) : kind === "researcher" ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="affiliation">Affiliation</Label>
                      <AsyncCombobox
                        id="affiliation"
                        value={affiliation}
                        onChange={setAffiliation}
                        search={lookupOrgs}
                        allowFreeText
                        placeholder="Search institutions…"
                        prompt="Type an institution name."
                        emptyText="Not on the map yet — you can still add it."
                      />
                      <p className="text-xs text-muted-foreground">
                        Pick an institution already on the map, or type one we don't have yet.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="role">Role</Label>
                      <Input id="role" maxLength={MAX.role} value={form.role}
                        onChange={e => set("role")(e.target.value)} placeholder="e.g. Associate Professor" />
                    </div>
                  </div>
                ) : null}
              </section>

              {kind === "work" && (
              <section className="space-y-4 pt-2 border-t border-border/50">
                <div className="pt-4">
                  <h3 className="text-sm font-medium">The paper</h3>
                  <p className="text-xs text-muted-foreground">
                    A DOI is best — it identifies the paper unambiguously and survives a
                    journal reorganising its site. A link works too.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="workDoi">DOI</Label>
                    <div className="flex gap-2">
                      <Input id="workDoi" maxLength={200} value={form.workDoi}
                        onChange={e => { set("workDoi")(e.target.value); setDoiNote(null); }}
                        placeholder="10.1145/3372297.3417278" className="font-mono text-sm" />
                      <Button type="button" variant="outline" onClick={fillFromDoi}
                        disabled={doiBusy || !form.workDoi.trim()}>
                        {doiBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Look up"}
                      </Button>
                    </div>
                    {doiNote && <p className="text-xs text-muted-foreground">{doiNote}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="workUrl">Link to the paper</Label>
                    <Input id="workUrl" type="url" maxLength={500} value={form.workUrl}
                      onChange={e => set("workUrl")(e.target.value)}
                      placeholder="https://..." />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="workVenue">Journal or conference</Label>
                    <Input id="workVenue" maxLength={300} value={form.workVenue}
                      onChange={e => set("workVenue")(e.target.value)}
                      placeholder="e.g. Financial Cryptography and Data Security" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="workPublishedOn">Published</Label>
                    <Input id="workPublishedOn" type="date" value={form.workPublishedOn}
                      onChange={e => set("workPublishedOn")(e.target.value)} />
                  </div>
                </div>

                <AuthorPicker authors={authors} onChange={setAuthors} />
              </section>
              )}


              <section className="space-y-4 pt-2 border-t border-border/50">
                <div className="pt-4">
                  <h3 className="text-sm font-medium">Research</h3>
                  <p className="text-xs text-muted-foreground">
                    What the work is about, and how it engages with Bitcoin.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>Research categories</Label>
                  <MultiSelectFilter
                    label="Select categories"
                    options={categoryOptions}
                    selected={categories}
                    onChange={setCategories}
                    searchable
                    className="w-full"
                    contentClassName="w-[var(--radix-popover-trigger-width)]"
                  />
                  <p className="text-xs text-muted-foreground">
                    Broad disciplines. Select all that apply — Bitcoin research is interdisciplinary.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>Research interests</Label>
                  <TopicCombobox
                    selected={topics}
                    proposed={proposedTopics}
                    onChange={(s, p) => { setTopics(s); setProposedTopics(p); }}
                  />
                  <p className="text-xs text-muted-foreground">
                    Specific topics. Start typing to pick an existing one, or add a new one.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="activity">Primary activity</Label>
                  <Select value={primaryActivity} onValueChange={setPrimaryActivity}>
                    <SelectTrigger id="activity"><SelectValue placeholder="Optional" /></SelectTrigger>
                    <SelectContent>
                      {lookups.activities.map(a => (
                        <SelectItem key={a.id} value={a.id}>
                          <span className="flex items-center gap-2">
                            {a.color && (
                              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: a.color }} />
                            )}
                            {a.label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    How the work engages with Bitcoin — teaching, studying, building, or deploying it.
                  </p>
                </div>
              </section>

              {/* A paper has no location; it is reached through its authors. */}
              {kind !== "work" && (
              <section className="space-y-4 pt-2 border-t border-border/50">
                <div className="pt-4">
                  <h3 className="text-sm font-medium">Location</h3>
                  <p className="text-xs text-muted-foreground">
                    Continent and region are worked out from the country — you don't need to enter them.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="country">Country <span className="text-destructive">*</span></Label>
                    <AsyncCombobox
                      id="country"
                      value={place}
                      onChange={setPlace}
                      search={lookupPlaces}
                      placeholder="Search countries…"
                      prompt="Type to search, or browse the list."
                      emptyText="No country by that name."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="city">City</Label>
                    <Input id="city" maxLength={MAX.city} value={form.city}
                      onChange={e => set("city")(e.target.value)} placeholder="e.g. Delft" />
                  </div>
                </div>

                {kind === "entity" ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="addressLine">Street address</Label>
                      <Input id="addressLine" maxLength={MAX.address} value={form.addressLine}
                        onChange={e => set("addressLine")(e.target.value)} placeholder="e.g. Mekelweg 5" />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="stateRegion">State / province</Label>
                        <Input id="stateRegion" maxLength={MAX.stateRegion} value={form.stateRegion}
                          onChange={e => set("stateRegion")(e.target.value)} placeholder="e.g. South Holland" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="postalCode">Postal code</Label>
                        <Input id="postalCode" maxLength={MAX.postal} value={form.postalCode}
                          onChange={e => set("postalCode")(e.target.value)} placeholder="e.g. 2628 CD" />
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground -mt-1">
                      Address is optional. It only sharpens the map pin — an administrator sets the
                      final position during review.
                    </p>
                  </>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="stateRegion">State / province</Label>
                    <Input id="stateRegion" maxLength={MAX.stateRegion} value={form.stateRegion}
                      onChange={e => set("stateRegion")(e.target.value)} placeholder="Optional" />
                    <p className="text-xs text-muted-foreground">
                      We don't collect street addresses for individuals. People are placed at their
                      institution, or at their city.
                    </p>
                  </div>
                )}
              </section>
              )}

              <section className="space-y-4 pt-2 border-t border-border/50">
                {kind === "entity" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                    <div className="space-y-2">
                      <Label htmlFor="founded">Founded</Label>
                      <Input id="founded" type="number" min={1000} max={2200} value={form.founded}
                        onChange={e => set("founded")(e.target.value)} placeholder="e.g. 1842" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="employees">Size</Label>
                      <Input id="employees" maxLength={60} value={form.employees}
                        onChange={e => set("employees")(e.target.value)} placeholder="e.g. 200-500" />
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea id="description" rows={5} maxLength={MAX.description} value={form.description}
                    onChange={e => set("description")(e.target.value)}
                    placeholder="What is the work, and why does it belong on this map?" />
                  <p className="text-xs text-muted-foreground text-right">
                    {form.description.length}/{MAX.description}
                  </p>
                </div>

                {kind === "researcher" && (
                  <div className="space-y-2">
                    <Label>Notable papers</Label>
                    <PaperEditor
                      papers={papers}
                      onChange={setPapers}
                      help="A link is optional — a paper you can name but not link to is still worth listing."
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="sourceLinks">Reference links</Label>
                  <Textarea id="sourceLinks" rows={3} value={form.sourceLinks}
                    onChange={e => set("sourceLinks")(e.target.value)}
                    placeholder={"One URL per line\nhttps://example.edu/research"} />
                  <p className="text-xs text-muted-foreground">
                    Only http:// and https:// links are accepted. Others are ignored.
                  </p>
                </div>
              </section>

              <div className="pt-4 border-t border-border/50 space-y-4">
                <div>
                  <h3 className="text-sm font-medium">Your details</h3>
                  <p className="text-xs text-muted-foreground">
                    Taken from your account and never published. Used only if an
                    administrator needs to check the submission with you.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="submitterName">Your name</Label>
                    <Input id="submitterName" maxLength={120} value={form.submitterName}
                      onChange={e => set("submitterName")(e.target.value)} />
                    <p className="text-xs text-muted-foreground">
                      Change it if you are submitting on behalf of a department.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="submitterEmail">Account email</Label>
                    {/* Read-only: the server overwrites it with the confirmed
                        address on the session. */}
                    <Input id="submitterEmail" type="email" value={form.submitterEmail}
                      readOnly aria-readonly="true"
                      className="bg-muted/40 text-muted-foreground" />
                    <p className="text-xs text-muted-foreground">
                      Submissions are attributed to the address you signed in with.
                    </p>
                  </div>
                </div>
              </div>

              {/* Required acknowledgement, recorded on the row as
                  terms_accepted_at. */}
              <div className="flex items-start gap-3 rounded-md border border-primary/25 bg-primary/5 p-4">
                <Checkbox
                  id="accuracyAck"
                  checked={accuracyAck}
                  onCheckedChange={v => setAccuracyAck(v === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="accuracyAck" className="text-sm font-normal leading-relaxed cursor-pointer">
                  I confirm this information is accurate to the best of my knowledge and that
                  I accept the contribution terms. This submission is attributed to my account.
                </Label>
              </div>

              {TURNSTILE_SITE_KEY && (
                <div className="space-y-2">
                  <Turnstile
                    siteKey={TURNSTILE_SITE_KEY}
                    onToken={setCaptchaToken}
                    onUnavailable={() => setCaptchaBlocked(true)}
                    className="flex justify-center"
                  />
                  {captchaBlocked && (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>
                        The verification check could not load. It may be blocked by a browser
                        extension or network filter — allow challenges.cloudflare.com and reload
                        the page.
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting
                  ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting…</>
                  : <><Send className="mr-2 h-4 w-4" /> Submit for review</>}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
