/**
 * Community moderation: responses and comments. Rebuttals have no UPDATE grant
 * for `authenticated`, so the queue moves only through the SECURITY DEFINER
 * functions these buttons call. Verifying a response asserts that it exists and
 * resolves, not that it is right.
 */
import { useState } from "react";
import { CLICKABLE_OUTLINE, CLICKABLE_SOLID, CLICKABLE_DANGER } from "@/lib/interactive";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Loader2, Check, X, EyeOff, Eye, Trash2, MessageSquareWarning,
  MessageSquare, Radar, ExternalLink,
} from "lucide-react";
import { Header } from "@/components/Header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  fetchModerationRebuttals, reviewRebuttal,
  fetchModerationComments, moderateComment,
  fetchCoordinationSignals, RELATIONSHIPS,
} from "@/lib/participation";

function relLabel(v: string) {
  return RELATIONSHIPS.find(r => r.value === v)?.label ?? v;
}

function RebuttalQueue({ status }: { status: string | null }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const queryKey = ["moderation-rebuttals", status];
  const { data: rows = [], isLoading } = useQuery({
    queryKey, queryFn: () => fetchModerationRebuttals(status),
  });

  const act = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "verified" | "declined" }) =>
      reviewRebuttal(id, decision, reasons[id]),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["moderation-rebuttals"] });
      qc.invalidateQueries({ queryKey: ["rebuttals"] });
      toast({ title: v.decision === "verified" ? "Response published" : "Response declined" });
    },
    onError: (e: any) => toast({
      title: "Could not record that", description: e?.message, variant: "destructive",
    }),
  });

  if (isLoading) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading…
    </div>;
  }
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground py-8">Nothing here.</p>;
  }

  return (
    <ul className="space-y-4">
      {rows.map(r => (
        <li key={r.id} className="rounded-lg border border-border/50 p-4 space-y-3">
          <div>
            <p className="text-xs text-muted-foreground mb-1">Response to</p>
            <p className="text-sm font-medium">{r.work_title}</p>
          </div>

          <div className="rounded border border-border/40 bg-background/50 p-3 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-[10px] capitalize">
                {r.response_kind.replace(/_/g, " ")}
              </Badge>
              {r.on_map_title && <Badge variant="secondary" className="text-[10px]">already on this map</Badge>}
              <Badge variant="outline" className="text-[10px]">{relLabel(r.relationship)}</Badge>
            </div>
            <p className="text-sm">
              {r.response_url ? (
                <a href={r.response_url} target="_blank" rel="noopener noreferrer nofollow"
                   className="text-primary hover:underline inline-flex items-center gap-1">
                  {r.response_title} <ExternalLink className="h-3 w-3" />
                </a>
              ) : r.response_title}
            </p>
            {r.response_venue && (
              <p className="text-xs text-muted-foreground">{r.response_venue}</p>
            )}
            <p className="text-xs text-muted-foreground">
              Submitted by {r.submitter_name} · {new Date(r.created_at).toLocaleDateString()}
            </p>
          </div>

          {r.status === "declined" && r.decline_reason && (
            <p className="text-xs text-muted-foreground">Declined: {r.decline_reason}</p>
          )}

          {r.status === "pending" && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Check the link resolves and is attributable. You are not judging whether it is right.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  className="h-8 text-xs"
                  placeholder="Reason — required only to decline"
                  value={reasons[r.id] ?? ""}
                  onChange={e => setReasons(s => ({ ...s, [r.id]: e.target.value }))}
                />
                <div className="flex gap-2">
                  <Button size="sm" className={`h-8 ${CLICKABLE_SOLID}`}
                    disabled={act.isPending}
                    onClick={() => act.mutate({ id: r.id, decision: "verified" })}>
                    <Check className="mr-1 h-3.5 w-3.5" /> Verify
                  </Button>
                  <Button size="sm" variant="destructive" className={`h-8 ${CLICKABLE_DANGER}`}
                    disabled={act.isPending || !(reasons[r.id] ?? "").trim()}
                    onClick={() => act.mutate({ id: r.id, decision: "declined" })}>
                    <X className="mr-1 h-3.5 w-3.5" /> Decline
                  </Button>
                </div>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function CommentQueue({ state }: { state: string | null }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["moderation-comments", state],
    queryFn: () => fetchModerationComments(state),
  });

  const act = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "visible" | "hidden" | "removed" }) =>
      moderateComment(id, next, notes[id]),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["moderation-comments"] });
      qc.invalidateQueries({ queryKey: ["comments"] });
      toast({ title: "Comment updated" });
    },
    onError: (e: any) => toast({
      title: "Could not update that", description: e?.message, variant: "destructive",
    }),
  });

  if (isLoading) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading…
    </div>;
  }
  if (!rows.length) return <p className="text-sm text-muted-foreground py-8">Nothing here.</p>;

  return (
    <ul className="space-y-4">
      {rows.map(c => (
        <li key={c.id} className="rounded-lg border border-border/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={c.state === "visible" ? "secondary" : "destructive"} className="text-[10px]">
              {c.state}
            </Badge>
            <span className="text-xs text-muted-foreground">
              on {c.subject_name ?? `${c.subject_type} ${c.subject_id.slice(0, 8)}`}
            </span>
            <Badge variant="outline" className="text-[10px]">
              {relLabel(c.relationship)}{c.relationship_detail ? `: ${c.relationship_detail}` : ""}
            </Badge>
            <span className="text-xs text-muted-foreground ml-auto font-mono">
              {new Date(c.created_at).toLocaleDateString()}
            </span>
          </div>

          <p className="text-sm whitespace-pre-wrap leading-relaxed">{c.body}</p>
          <p className="text-xs text-muted-foreground">— {c.author_name}</p>

          {c.moderation_note && (
            <p className="text-xs text-muted-foreground">Note: {c.moderation_note}</p>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              className="h-8 text-xs"
              placeholder="Note — required to hide or remove"
              value={notes[c.id] ?? ""}
              onChange={e => setNotes(s => ({ ...s, [c.id]: e.target.value }))}
            />
            <div className="flex gap-2">
              {c.state !== "visible" && (
                <Button size="sm" variant="outline" className={`h-8 ${CLICKABLE_OUTLINE}`}
                  disabled={act.isPending}
                  onClick={() => act.mutate({ id: c.id, next: "visible" })}>
                  <Eye className="mr-1 h-3.5 w-3.5" /> Restore
                </Button>
              )}
              {c.state === "visible" && (
                <Button size="sm" variant="outline" className={`h-8 ${CLICKABLE_OUTLINE}`}
                  disabled={act.isPending || !(notes[c.id] ?? "").trim()}
                  onClick={() => act.mutate({ id: c.id, next: "hidden" })}>
                  <EyeOff className="mr-1 h-3.5 w-3.5" /> Hide
                </Button>
              )}
              <Button size="sm" variant="destructive" className={`h-8 ${CLICKABLE_DANGER}`}
                disabled={act.isPending || !(notes[c.id] ?? "").trim()}
                onClick={() => act.mutate({ id: c.id, next: "removed" })}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Remove
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function SignalsPanel() {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["coordination-signals"],
    queryFn: fetchCoordinationSignals,
  });

  if (isLoading) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading…
    </div>;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Records where three or more accounts contributed within a week and at least two
        of those accounts are less than a fortnight old. This is a prompt to look, not a
        finding — coordinated promotion and genuine sudden interest look identical from here.
      </p>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">No clusters worth a look right now.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((s, i) => (
            <li key={i} className="rounded border border-border/50 p-3 text-sm">
              <div className="flex flex-wrap gap-3">
                <span className="font-medium">{s.subject_type} {s.subject_id.slice(0, 8)}</span>
                <span className="text-muted-foreground">{s.contributions_7d} contributions</span>
                <span className="text-muted-foreground">{s.distinct_accounts} accounts</span>
                <span className="text-muted-foreground">{s.from_new_accounts} from new accounts</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AdminModeration() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 space-y-6">
        <Link href="/admin" className="text-sm text-muted-foreground hover:text-primary inline-flex items-center gap-1">
          <ArrowLeft className="h-4 w-4" /> Back to Admin
        </Link>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display text-2xl">Community moderation</CardTitle>
            <CardDescription>
              Responses stay private until verified. Comments are visible on posting and
              reviewed afterwards.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="pending">
              <TabsList className="mb-6 h-auto flex-wrap justify-start gap-1">
                <TabsTrigger value="pending">
                  <MessageSquareWarning className="mr-1.5 h-3.5 w-3.5" /> Pending responses
                </TabsTrigger>
                <TabsTrigger value="reviewed">Reviewed</TabsTrigger>
                <TabsTrigger value="comments">
                  <MessageSquare className="mr-1.5 h-3.5 w-3.5" /> Comments
                </TabsTrigger>
                <TabsTrigger value="moderated">Hidden &amp; removed</TabsTrigger>
                <TabsTrigger value="signals">
                  <Radar className="mr-1.5 h-3.5 w-3.5" /> Signals
                </TabsTrigger>
              </TabsList>

              <TabsContent value="pending"><RebuttalQueue status="pending" /></TabsContent>
              <TabsContent value="reviewed"><RebuttalQueue status="verified" /></TabsContent>
              <TabsContent value="comments"><CommentQueue state="visible" /></TabsContent>
              <TabsContent value="moderated"><CommentQueue state="hidden" /></TabsContent>
              <TabsContent value="signals"><SignalsPanel /></TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
