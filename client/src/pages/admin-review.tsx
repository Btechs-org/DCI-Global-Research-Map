import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Inbox, Check, X, Building2, User, ArrowLeft, Loader2,
  ExternalLink, Clock, ShieldCheck, AlertCircle, Sparkles, Link2Off, FileText } from "lucide-react";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { PaperList } from "@/components/PaperList";
import { normalizePapers } from "@/lib/papers";
import { AsyncCombobox, type AsyncOption } from "@/components/AsyncCombobox";
import { TopicCombobox, type SelectedTopic } from "@/components/TopicCombobox";
import { fetchLookups, searchPlaces, searchOrganizations, type Lookup } from "@/lib/taxonomy";
import { AuthorResolver, unresolvedCount, type ResolvedAuthor } from "@/components/AuthorResolver";

type Status = "pending" | "recommended" | "approved" | "denied";

interface Submission {
  id: string;
  submission_type: "entity" | "researcher" | "work";
  status: Status;
  name: string;
  country: string | null;
  city: string | null;
  description: string | null;
  source_links: string[];
  tags: string[];
  category: string | null;
  entity_type: string | null;
  focus_level: string | null;
  founded: number | null;
  employees: string | null;
  current_affiliation: string | null;
  role: string | null;
  research_focus: string | null;
  notable_papers: { title: string; url: string | null }[];
  submitter_name: string | null;
  submitter_email: string | null;
  review_note: string | null;
  recommend_note: string | null;
  recommended_at: string | null;
  reviewed_at: string | null;
  published_entity_id: string | null;
  published_researcher_id: string | null;
  published_work_id: string | null;
  work_doi: string | null;
  work_url: string | null;
  work_venue: string | null;
  work_published_on: string | null;
  work_author_ids: string[] | null;
  work_author_names: string[] | null;
  created_at: string;

  /* Phase D taxonomy, as submitted. */
  contributor_type_id: string | null;
  primary_activity: string | null;
  activity_ids: string[];
  category_ids: string[];
  topic_slugs: string[];
  proposed_topics: string[];
  place_id: string | null;
  address_line: string | null;
  state_region: string | null;
  postal_code: string | null;
  affiliation_entity_id: string | null;
}

/** Approximate country centres, so an admin starts from a sane pin. */
const COUNTRY_COORDS: Record<string, [number, number]> = {
  "United States": [39.8283, -98.5795], "Netherlands": [52.1326, 5.2913],
  "United Kingdom": [55.3781, -3.4360], "Germany": [51.1657, 10.4515],
  "Switzerland": [46.8182, 8.2275], "Sweden": [60.1282, 18.6435],
  "Canada": [56.1304, -106.3468], "Brazil": [-14.2350, -51.9253],
  "Nigeria": [9.0820, 8.6753], "India": [20.5937, 78.9629],
  "Argentina": [-38.4161, -63.6167], "Uganda": [1.3733, 32.2903],
  "Turkey": [38.9637, 35.2433], "Kenya": [-0.0236, 37.9062],
  "South Africa": [-30.5595, 22.9375], "Japan": [36.2048, 138.2529],
  "Australia": [-25.2744, 133.7751], "France": [46.2276, 2.2137],
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function StatusBadge({ status }: { status: Status }) {
  const map = {
    pending:     { label: "Pending",  cls: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400" },
    recommended: { label: "Awaiting final", cls: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400" },
    approved: { label: "Approved", cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
    denied:   { label: "Denied",   cls: "border-destructive/30 bg-destructive/10 text-destructive" },
  }[status];
  return <Badge variant="outline" className={`font-mono text-xs ${map.cls}`}>{map.label}</Badge>;
}

export default function AdminReview() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isOwner } = useAuth();
  const [tab, setTab] = useState<Status | "all">("pending");
  const [reviewing, setReviewing] = useState<Submission | null>(null);
  const [denying, setDenying] = useState<Submission | null>(null);
  const [denyReason, setDenyReason] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});

  // Work submissions only. The author list lives outside `draft`: it is an
  // ordered list of researcher ids that becomes work_authors.author_order at
  // publication, and some may still be unresolved names when the dialog opens.
  const [authors, setAuthors] = useState<ResolvedAuthor[]>([]);
  const [workReviewStatus, setWorkReviewStatus] = useState("unknown");

  /* A paper is reviewed on different evidence from a place: no coordinates,
     no taxonomy, but a DOI, a venue and an author list. */
  const isWork = reviewing?.submission_type === "work";

  // Taxonomy lives outside `draft` because none of it is a plain string.
  const [txType, setTxType] = useState("");
  const [txActivity, setTxActivity] = useState("");
  const [txCategories, setTxCategories] = useState<string[]>([]);
  const [txTopics, setTxTopics] = useState<SelectedTopic[]>([]);
  const [txNewTopics, setTxNewTopics] = useState<string[]>([]);
  const [txPlace, setTxPlace] = useState<AsyncOption | null>(null);
  const [txAffiliation, setTxAffiliation] = useState<AsyncOption | null>(null);
  const [lookups, setLookups] = useState<{ contributorTypes: Lookup[]; categories: Lookup[]; activities: Lookup[] }>({
    contributorTypes: [], categories: [], activities: [],
  });

  useEffect(() => {
    let alive = true;
    fetchLookups().then(l => { if (alive) setLookups(l); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const lookupPlaces = useCallback(
    async (q: string): Promise<AsyncOption[]> =>
      (await searchPlaces(q, 10)).map(pl => ({ value: pl.id, label: pl.name, hint: pl.continent })),
    [],
  );
  const lookupOrgs = useCallback(
    async (q: string): Promise<AsyncOption[]> =>
      (await searchOrganizations(q, 10)).map(o => ({ value: o.id, label: o.name, hint: o.country })),
    [],
  );

  /** Picking a country fills the pin from the place's own centre, if empty. */
  async function pickPlace(o: AsyncOption | null) {
    setTxPlace(o);
    setDraft(d => ({ ...d, country: o?.label ?? "" }));
    if (!o) return;
    const { data } = await supabase
      .from("places").select("latitude, longitude").eq("id", o.value).maybeSingle();
    if (data?.latitude == null) return;
    setDraft(d => (d.latitude ? d : { ...d, latitude: String(data.latitude), longitude: String(data.longitude) }));
  }

  const { data: submissions = [], isLoading, error } = useQuery<Submission[]>({
    queryKey: ["submissions"],
    queryFn: async () => {
      // phase-h-1b revokes SELECT on submissions from `authenticated` and adds
      // review_queue(), a SECURITY DEFINER function gated on is_admin(). Try
      // the function first and fall back to the table, so this screen works
      // either side of that migration.
      const viaRpc = await supabase.rpc("review_queue");

      if (!viaRpc.error) {
        return ((viaRpc.data ?? []) as Submission[])
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      }

      const missing = viaRpc.error.code === "PGRST202"
        || /Could not find the function/i.test(viaRpc.error.message ?? "");
      if (!missing) throw viaRpc.error;

      const { data, error } = await supabase
        .from("submissions").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Submission[];
    },
  });

  const counts = useMemo(() => ({
    pending:     submissions.filter(s => s.status === "pending").length,
    recommended: submissions.filter(s => s.status === "recommended").length,
    approved: submissions.filter(s => s.status === "approved").length,
    denied:   submissions.filter(s => s.status === "denied").length,
    all:      submissions.length,
  }), [submissions]);

  const visible = tab === "all" ? submissions : submissions.filter(s => s.status === tab);

  const approve = useMutation({
    mutationFn: async ({ sub, payload }: { sub: Submission; payload: Record<string, any> }) => {
      // Publications go through their own function. publish_submission()
      // handles entities and researchers and refuses a work.
      // publish_work_submission() links work_authors and will not publish while
      // author names are unresolved.
      const rpc = sub.submission_type === "work"
        ? "publish_work_submission"
        : "publish_submission";
      const { data, error } = await supabase.rpc(rpc, { p_id: sub.id, p_payload: payload });
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["submissions"] });
      queryClient.invalidateQueries({ queryKey: ["entities"] });
      queryClient.invalidateQueries({ queryKey: ["researchers"] });
      queryClient.invalidateQueries({ queryKey: ["admin-entities"] });
      queryClient.invalidateQueries({ queryKey: ["admin-researchers"] });
      // Publishing a paper writes work_authors rows, which the publications
      // lists on researcher and institution pages read. Both keys carry an id,
      // and a prefix match covers every one of them.
      queryClient.invalidateQueries({ queryKey: ["researcher-works"] });
      queryClient.invalidateQueries({ queryKey: ["entity-works"] });
      setReviewing(null);
      toast({
        title: "Published",
        description: variables.sub.submission_type === "work"
          // A paper is not pinned anywhere. It appears under each author.
          ? "The paper is live and credited to its authors."
          : "The entry is now live on the map.",
      });
    },
    onError: (e: any) =>
      toast({ title: "Could not publish", description: e.message, variant: "destructive" }),
  });

  // Stage one. Any admin may recommend; nothing is published.
  const recommend = useMutation({
    mutationFn: async ({ sub, note }: { sub: Submission; note: string }) => {
      const { error } = await supabase.rpc("recommend_submission", { p_id: sub.id, p_note: note });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["submissions"] });
      setReviewing(null);
      toast({
        title: "Recommended",
        description: "Sent to the owner for final approval. Nothing is public yet.",
      });
    },
    onError: (e: any) =>
      toast({ title: "Could not recommend", description: e.message, variant: "destructive" }),
  });

  const deny = useMutation({
    mutationFn: async ({ sub, reason }: { sub: Submission; reason: string }) => {
      const { error } = await supabase.rpc("deny_submission", { p_id: sub.id, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["submissions"] });
      setDenying(null); setDenyReason("");
      toast({ title: "Submission denied" });
    },
    onError: (e: any) =>
      toast({ title: "Could not deny", description: e.message, variant: "destructive" }),
  });

  async function openReview(sub: Submission) {
    const [lat, lng] = COUNTRY_COORDS[sub.country ?? ""] ?? ["", ""];

    setTxType(sub.contributor_type_id ?? "");
    setTxActivity(sub.primary_activity ?? "");
    setTxCategories(sub.category_ids ?? []);
    setTxNewTopics([]);              // accepted one at a time, never in bulk
    setTxPlace(sub.place_id ? { value: sub.place_id, label: sub.country ?? "Selected country" } : null);
    setTxAffiliation(
      sub.affiliation_entity_id
        ? { value: sub.affiliation_entity_id, label: sub.current_affiliation ?? "Linked institution" }
        : null,
    );

    // Turn the submitted slugs back into labels for the chips.
    if (sub.topic_slugs?.length) {
      const { data } = await supabase.from("topics").select("slug, label").in("slug", sub.topic_slugs);
      setTxTopics((data ?? []).map((t: any) => ({ slug: t.slug, label: t.label })));
    } else {
      setTxTopics([]);
    }

    // Rebuild the author list the contributor submitted. Ids and typed names
    // are stored in separate columns: picked authors first, then the typed
    // ones, in the order each array holds them.
    setWorkReviewStatus("unknown");
    if (sub.submission_type === "work") {
      const ids = sub.work_author_ids ?? [];
      let picked: ResolvedAuthor[] = [];
      if (ids.length) {
        const { data } = await supabase.from("researchers").select("id, name").in("id", ids);
        const byId = new Map<string, string>((data ?? []).map((r: any) => [r.id, r.name]));
        // An id with no row behind it means the researcher was deleted after
        // the paper was submitted. Shown as unresolved so the reviewer can
        // re-point the credit.
        picked = ids.map(id => ({
          id: byId.has(id) ? id : null,
          name: byId.get(id) ?? "Researcher record no longer exists",
          origin: "picked" as const,
        }));
      }
      setAuthors([
        ...picked,
        ...(sub.work_author_names ?? []).map(n => ({
          id: null, name: n, origin: "typed" as const,
        })),
      ]);
    } else {
      setAuthors([]);
    }

    setDraft({
      name: sub.name,
      country: sub.country ?? "",
      city: sub.city ?? "",
      description: sub.description ?? "",
      category: sub.category ?? "Research Network",
      type: sub.entity_type ?? "Research",
      risk_level: sub.focus_level ?? "",
      founded: sub.founded?.toString() ?? "",
      employees: sub.employees ?? "",
      headquarters: [sub.city, sub.country].filter(Boolean).join(", "),
      current_affiliation: sub.current_affiliation ?? "",
      role: sub.role ?? "",
      research_focus: sub.research_focus ?? "",
      address_line: sub.address_line ?? "",
      state_region: sub.state_region ?? "",
      postal_code: sub.postal_code ?? "",
      latitude: String(lat), longitude: String(lng),
      work_doi: sub.work_doi ?? "",
      work_url: sub.work_url ?? "",
      work_venue: sub.work_venue ?? "",
      work_published_on: sub.work_published_on ?? "",
      review_note: "",
    });
    setReviewing(sub);
  }

  function publish() {
    if (!reviewing) return;

    if (isWork) {
      const title = (draft.name ?? "").trim();
      if (title.length < 3) {
        toast({
          title: "Title required",
          description: "works.title has a three-character minimum.",
          variant: "destructive",
        });
        return;
      }
      /* works.url is constrained to ^https?:// — catching it here gives a
         sentence instead of a Postgres constraint name. */
      const url = (draft.work_url ?? "").trim();
      if (url && !/^https?:\/\//i.test(url)) {
        toast({
          title: "Check the link",
          description: "A paper's link has to start with http:// or https://. Fix it or clear the field.",
          variant: "destructive",
        });
        return;
      }
      if (authors.length === 0) {
        toast({
          title: "No authors credited",
          description: "A paper is reached through its authors, so it cannot publish without one.",
          variant: "destructive",
        });
        return;
      }
      const pending = unresolvedCount(authors);
      if (pending > 0) {
        toast({
          title: pending === 1 ? "One author is unresolved" : `${pending} authors are unresolved`,
          description: "Match each remaining name to a researcher, add it as a new one, or remove it from the credit list.",
          variant: "destructive",
        });
        return;
      }
      approve.mutate({
        sub: reviewing,
        // Only the keys publish_work_submission() reads. work_doi is sent even
        // when empty: the function reads a present-but-empty value as "this
        // paper has no DOI", which is how a reviewer clears a wrong one.
        payload: {
          name: title,
          work_doi: (draft.work_doi ?? "").trim(),
          work_url: url,
          work_venue: (draft.work_venue ?? "").trim(),
          work_published_on: draft.work_published_on ?? "",
          review_status: workReviewStatus,
          work_author_ids: authors.map(a => a.id),
          review_note: draft.review_note ?? "",
        },
      });
      return;
    }

    // A paper has no coordinates; it is reached through its authors.
    if (!draft.latitude || !draft.longitude) {
      toast({
        title: "Coordinates required",
        description: "Set a latitude and longitude so the entry appears on the map.",
        variant: "destructive",
      });
      return;
    }
    approve.mutate({
      sub: reviewing,
      payload: {
        ...draft,
        // Every key below is explicit, so publish_submission() uses what is
        // on screen rather than falling back to what was submitted.
        place_id: txPlace?.value ?? null,
        contributor_type_id: txType || null,
        primary_activity: txActivity || null,
        activity_ids: txActivity ? [txActivity] : [],
        category_ids: txCategories,
        topic_slugs: txTopics.map(t => t.slug),
        new_topics: txNewTopics,
        affiliation_entity_id: txAffiliation?.value || null,
        current_affiliation: txAffiliation?.label ?? draft.current_affiliation ?? "",
        tags: reviewing.tags ?? [],
        source_links: reviewing.source_links ?? [],
        notable_papers: reviewing.notable_papers ?? [],
      },
    });
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12 mb-8">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <Link href="/admin">
                <Button variant="ghost" size="sm" className="mb-4 -ml-2">
                  <ArrowLeft className="h-4 w-4 mr-2" /> Back to Admin
                </Button>
              </Link>
              <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-4">
                Review <span className="text-primary">Submissions</span>
              </h1>
              <p className="text-lg text-muted-foreground">
                Public submissions awaiting approval before they appear on the map
              </p>
            </div>
            <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-primary/20 bg-primary/5">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span className="text-xs font-mono text-primary">ADMIN MODE</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {([
            ["Pending", counts.pending, Clock],
            ["Approved", counts.approved, Check],
            ["Denied", counts.denied, X],
            ["Total", counts.all, Inbox],
          ] as const).map(([label, n, Icon]) => (
            <Card key={label} className="bg-card/50 border-border/50">
              <CardContent className="pt-6">
                <div className="flex items-center gap-2">
                  <Icon className="h-5 w-5 text-primary" />
                  <div className="text-2xl font-bold">{n}</div>
                </div>
                <p className="text-xs text-muted-foreground mt-1">{label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              Could not load submissions: {(error as any).message}
            </AlertDescription>
          </Alert>
        )}

        <Tabs value={tab} onValueChange={v => setTab(v as any)}>
          <TabsList className="mb-6 h-auto flex-wrap justify-start gap-1">
            <TabsTrigger value="pending" className="gap-2">
              Pending
              {counts.pending > 0 && (
                <Badge variant="outline" className="ml-1 h-5 px-1.5 font-mono text-xs border-primary/30 bg-primary/10 text-primary">
                  {counts.pending}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="recommended" className="gap-2">
              Awaiting final
              {counts.recommended > 0 && (
                <Badge variant="outline" className="ml-1 h-5 px-1.5 font-mono text-xs border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  {counts.recommended}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="approved">Approved</TabsTrigger>
            <TabsTrigger value="denied">Denied</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>

          <TabsContent value={tab} className="mt-0">
            <Card className="bg-card/50 border-border/50">
              <CardHeader>
                <CardTitle className="font-display">
                  {tab === "all" ? "All submissions" : `${tab[0].toUpperCase()}${tab.slice(1)}`}
                </CardTitle>
                <CardDescription>
                  {visible.length} {visible.length === 1 ? "submission" : "submissions"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading…
                  </div>
                ) : visible.length === 0 ? (
                  <div className="text-center py-12">
                    <Inbox className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
                    <p className="text-muted-foreground">
                      {tab === "pending" ? "Nothing waiting for review." : `No ${tab} submissions.`}
                    </p>
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead className="hidden md:table-cell">Location</TableHead>
                        <TableHead className="hidden lg:table-cell">Submitted</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map(s => (
                        <TableRow key={s.id}>
                          <TableCell className="font-medium max-w-[260px]">
                            <div className="truncate">{s.name}</div>
                            {s.current_affiliation && (
                              <div className="text-xs text-muted-foreground truncate">{s.current_affiliation}</div>
                            )}
                          </TableCell>
                          <TableCell>
                            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                              {s.submission_type === "entity"
                                ? <><Building2 className="h-3.5 w-3.5" /> Institution</>
                                : s.submission_type === "work"
                                  ? <><FileText className="h-3.5 w-3.5" /> Publication</>
                                  : <><User className="h-3.5 w-3.5" /> Researcher</>}
                            </span>
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                            {[s.city, s.country].filter(Boolean).join(", ") || "—"}
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">
                            {fmtDate(s.created_at)}
                          </TableCell>
                          <TableCell><StatusBadge status={s.status} /></TableCell>
                          <TableCell className="text-right">
                            {(s.status === "pending" || s.status === "recommended") ? (
                              <div className="flex items-center justify-end gap-2">
                                <Button size="sm" variant="outline" onClick={() => openReview(s)}>
                                  <Check className="h-3.5 w-3.5 mr-1.5" />
                                  {isOwner ? "Review" : s.status === "recommended" ? "View" : "Review"}
                                </Button>
                                <Button size="sm" variant="ghost"
                                  className="text-destructive hover:text-destructive"
                                  onClick={() => { setDenying(s); setDenyReason(""); }}>
                                  <X className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            ) : s.published_entity_id ? (
                              <Link href={`/entity/${s.published_entity_id}`}>
                                <Button size="sm" variant="ghost">
                                  View <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                                </Button>
                              </Link>
                            ) : (
                              <span className="text-xs text-muted-foreground pr-2">
                                {s.review_note ? s.review_note.slice(0, 40) : "—"}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      <Dialog open={!!reviewing} onOpenChange={o => !o && setReviewing(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">Review submission</DialogTitle>
            <DialogDescription>
              {isOwner
                ? "Edit anything that needs correcting, set the map position, then publish. Nothing is public until you do."
                : "Check the details and recommend this to the owner. Only the owner can publish to the map."}
            </DialogDescription>
          </DialogHeader>

          {reviewing && (
            <div className="space-y-4">
              {(reviewing.submitter_name || reviewing.submitter_email) && (
                <Alert>
                  <User className="h-4 w-4" />
                  <AlertDescription className="text-xs">
                    Submitted by {reviewing.submitter_name || "anonymous"}
                    {reviewing.submitter_email && ` · ${reviewing.submitter_email}`}
                    {" · never published"}
                  </AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label>{isWork ? "Title" : "Name"}</Label>
                <Input value={draft.name ?? ""} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} />
              </div>

              {/* A paper has no country, city or pin: it appears on the map
                  through its authors. */}
              {!isWork && (<>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Country <span className="text-destructive">*</span></Label>
                  <AsyncCombobox
                    value={txPlace}
                    onChange={pickPlace}
                    search={lookupPlaces}
                    placeholder="Search countries…"
                    prompt="Type to search."
                  />
                </div>
                <div className="space-y-2">
                  <Label>City</Label>
                  <Input value={draft.city ?? ""} onChange={e => setDraft(d => ({ ...d, city: e.target.value }))} />
                </div>
              </div>
              {!txPlace && (
                <p className="text-xs text-amber-600 dark:text-amber-400 -mt-2">
                  No country linked. Publishing without one flags the entry for review and
                  keeps it out of continent and region filters.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Latitude <span className="text-destructive">*</span></Label>
                  <Input value={draft.latitude ?? ""} placeholder="e.g. 52.0116"
                    onChange={e => setDraft(d => ({ ...d, latitude: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>Longitude <span className="text-destructive">*</span></Label>
                  <Input value={draft.longitude ?? ""} placeholder="e.g. 4.3571"
                    onChange={e => setDraft(d => ({ ...d, longitude: e.target.value }))} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                Prefilled from the country centre where known. Replace with the exact
                position so entries don't stack on one pin.
              </p>
              </>)}

              {isWork ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>DOI</Label>
                      <Input
                        value={draft.work_doi ?? ""}
                        placeholder="10.1145/3372297.3417278"
                        onChange={e => setDraft(d => ({ ...d, work_doi: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Venue</Label>
                      <Input
                        value={draft.work_venue ?? ""}
                        placeholder="Journal, conference or publisher"
                        onChange={e => setDraft(d => ({ ...d, work_venue: e.target.value }))}
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground -mt-2">
                    A doi.org prefix is stripped on publish. The DOI decides identity: a
                    paper whose DOI already exists is merged into that record rather than
                    added twice, so check it before publishing. Clearing the box publishes
                    the paper with no DOI.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Published on</Label>
                      <Input
                        type="date"
                        value={draft.work_published_on ?? ""}
                        onChange={e => setDraft(d => ({ ...d, work_published_on: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Review status</Label>
                      <Select value={workReviewStatus} onValueChange={setWorkReviewStatus}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="peer_reviewed">Peer reviewed</SelectItem>
                          <SelectItem value="preprint">Preprint</SelectItem>
                          <SelectItem value="independent">Independent</SelectItem>
                          <SelectItem value="unknown">Unknown</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground -mt-2">
                    Contributors cannot claim a review status. It stays unknown until
                    somebody here decides, so leaving it alone is an honest answer.
                  </p>

                  <div className="space-y-2">
                    <Label>Link</Label>
                    <Input
                      value={draft.work_url ?? ""}
                      placeholder="https://…"
                      onChange={e => setDraft(d => ({ ...d, work_url: e.target.value }))}
                    />
                    {!!(draft.work_url ?? "").trim()
                      && !/^https?:\/\//i.test((draft.work_url ?? "").trim()) && (
                      <p className="text-xs text-destructive">
                        Needs a http:// or https:// prefix — anything else is rejected
                        by the works table.
                      </p>
                    )}
                  </div>

                  <AuthorResolver
                    value={authors}
                    onChange={setAuthors}
                    disabled={approve.isPending}
                  />
                </>
              ) : reviewing.submission_type === "entity" ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Contributor type</Label>
                      <Select value={txType} onValueChange={setTxType}>
                        <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
                        <SelectContent>
                          {lookups.contributorTypes.map(t => (
                            <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Primary activity</Label>
                      <Select value={txActivity} onValueChange={setTxActivity}>
                        <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
                        <SelectContent>
                          {lookups.activities.map(a => (
                            <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-2 sm:col-span-2">
                      <Label>Street address</Label>
                      <Input value={draft.address_line ?? ""}
                        onChange={e => setDraft(d => ({ ...d, address_line: e.target.value }))} />
                    </div>
                    <div className="space-y-2">
                      <Label>Postal code</Label>
                      <Input value={draft.postal_code ?? ""}
                        onChange={e => setDraft(d => ({ ...d, postal_code: e.target.value }))} />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>State / province</Label>
                    <Input value={draft.state_region ?? ""}
                      onChange={e => setDraft(d => ({ ...d, state_region: e.target.value }))} />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Affiliation</Label>
                      <AsyncCombobox
                        value={txAffiliation}
                        onChange={setTxAffiliation}
                        search={lookupOrgs}
                        placeholder="Search institutions..."
                        prompt="Type an institution name."
                        emptyText="No institution by that name on the map."
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Role</Label>
                      <Input value={draft.role ?? ""} onChange={e => setDraft(d => ({ ...d, role: e.target.value }))} />
                    </div>
                  </div>
                  {!txAffiliation?.value && reviewing.current_affiliation && (
                    <Alert>
                      <Link2Off className="h-4 w-4" />
                      <AlertDescription className="text-xs">
                        Submitted as &ldquo;{reviewing.current_affiliation}&rdquo;, which isn't on
                        the map. Link it to an existing institution above, or publish as-is &mdash;
                        the person will be flagged for review and won't appear on any institution's
                        page until an affiliation exists.
                      </AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-2">
                    <Label>Primary activity</Label>
                    <Select value={txActivity} onValueChange={setTxActivity}>
                      <SelectTrigger><SelectValue placeholder="Not set" /></SelectTrigger>
                      <SelectContent>
                        {lookups.activities.map(a => (
                          <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}

              {/* publish_work_submission() reads no categories and no topics,
                  so they are not offered on a paper. */}
              {!isWork && (<>
              <div className="space-y-2">
                <Label>Research categories</Label>
                <MultiSelectFilter
                  label="Select categories"
                  options={lookups.categories.map(c => ({ slug: c.id, label: c.label }))}
                  selected={txCategories}
                  onChange={setTxCategories}
                  searchable
                  className="w-full"
                  contentClassName="w-[var(--radix-popover-trigger-width)]"
                />
                {txCategories.length === 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    Nothing selected &mdash; the entry will publish flagged for review.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label>Topics</Label>
                <TopicCombobox
                  selected={txTopics}
                  proposed={txNewTopics}
                  onChange={(sel, prop) => { setTxTopics(sel); setTxNewTopics(prop); }}
                />
              </div>

              {/* Topics the submitter typed. Nothing enters the shared
                  vocabulary until it is accepted here or merged into an
                  existing topic with the picker above. */}
              {!!reviewing.proposed_topics?.length && (
                <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <Label className="text-primary">Proposed by the submitter</Label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Accept one to create it as a new topic, or pick an existing topic above to
                    merge the intent into. Anything left unaccepted is discarded on publish.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {reviewing.proposed_topics.map(t => {
                      const accepted = txNewTopics.includes(t);
                      return (
                        <Button
                          key={t}
                          type="button"
                          size="sm"
                          variant={accepted ? "default" : "outline"}
                          onClick={() =>
                            setTxNewTopics(list =>
                              accepted ? list.filter(x => x !== t) : [...list, t])}
                        >
                          {accepted
                            ? <Check className="h-3.5 w-3.5 mr-1.5" />
                            : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
                          {t}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
              </>)}

              {isWork ? (
                !!reviewing.description && (
                  <div className="space-y-1">
                    <Label>Why it belongs on the map</Label>
                    <p className="text-sm whitespace-pre-wrap rounded-lg border border-border/60 bg-card/40 p-3">
                      {reviewing.description}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      The contributor's reasoning, for this review only. A paper record
                      holds no description, so this is not published with it.
                    </p>
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  <Label>Description</Label>
                  <Textarea rows={5} value={draft.description ?? ""}
                    onChange={e => setDraft(d => ({ ...d, description: e.target.value }))} />
                </div>
              )}

              {!!reviewing.notable_papers?.length && (
                <div className="space-y-1">
                  <Label>Notable papers</Label>
                  <PaperList papers={normalizePapers(reviewing.notable_papers)} numbered />
                  <p className="text-xs text-muted-foreground">
                    Submitter-supplied. Open them before publishing.
                  </p>
                </div>
              )}

              {!!reviewing.source_links?.length && (
                <div className="space-y-1">
                  <Label>Reference links</Label>
                  <ul className="text-sm space-y-1">
                    {reviewing.source_links.map((l, i) => (
                      <li key={i}>
                        <a href={l} target="_blank" rel="noopener noreferrer nofollow"
                           className="text-primary hover:underline break-all">{l}</a>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Open these before publishing — they are submitter-supplied.
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <Label>Internal note</Label>
                <Input value={draft.review_note ?? ""} placeholder="Optional, admin-only"
                  onChange={e => setDraft(d => ({ ...d, review_note: e.target.value }))} />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setReviewing(null)}>Cancel</Button>
                {isOwner ? (
                  <Button onClick={publish} disabled={approve.isPending}>
                    {approve.isPending
                      ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Publishing…</>
                      : <><Check className="h-4 w-4 mr-2" /> Approve &amp; publish</>}
                  </Button>
                ) : reviewing.status === "pending" ? (
                  <Button
                    onClick={() => recommend.mutate({ sub: reviewing, note: draft.review_note ?? "" })}
                    disabled={recommend.isPending}>
                    {recommend.isPending
                      ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…</>
                      : <><Check className="h-4 w-4 mr-2" /> Recommend to owner</>}
                  </Button>
                ) : (
                  <Button disabled variant="outline">Awaiting owner approval</Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!denying} onOpenChange={o => !o && setDenying(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Deny submission</DialogTitle>
            <DialogDescription>
              "{denying?.name}" will be marked denied and kept with your reason, so the
              same entry isn't reviewed from scratch later.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason</Label>
            <Textarea rows={3} value={denyReason} onChange={e => setDenyReason(e.target.value)}
              placeholder="e.g. Duplicate of an existing entry / no verifiable sources" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDenying(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deny.isPending}
              onClick={() => denying && deny.mutate({ sub: denying, reason: denyReason })}>
              {deny.isPending
                ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Denying…</>
                : <><X className="h-4 w-4 mr-2" /> Deny</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
