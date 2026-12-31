import { Link } from "wouter";
import { Header } from "@/components/Header";
import { Activity, Building2, Users, Microscope, ArrowRight, Map, Database as DbIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { useQuery } from "@tanstack/react-query";
import { fetchContributorCounts } from "@/lib/taxonomy";
import { supabase } from "@/lib/supabase";

interface PublicActivity {
  kind: string;
  ref_id: string;
  actor_name: string | null;
  title: string | null;
  subtype: string | null;
  occurred_at: string;
  target_id: string | null;
}

function sinceWhen(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins || 1}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

/**
 * What the community has been doing lately.
 *
 * Reads public.activity_public, which exposes only approved submissions and
 * visible comments. Names come from the view's public_display_name(), which
 * honours the is_pseudonymous flag; the view has no email column.
 *
 * The section hides itself when empty.
 */
function RecentActivity() {
  const { data } = useQuery<PublicActivity[]>({
    queryKey: ["activity_public"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("activity_public")
        .select("kind, ref_id, actor_name, title, subtype, occurred_at, target_id")
        .order("occurred_at", { ascending: false })
        .limit(6);
      if (error) throw error;
      return (data ?? []) as PublicActivity[];
    },
  });

  if (!data?.length) return null;

  return (
    <section aria-labelledby="recent-activity">
      <div className="flex items-center gap-2 mb-4">
        <Activity className="h-4 w-4 text-primary" />
        <h2 id="recent-activity" className="font-display text-xl font-semibold">
          Recent contributions
        </h2>
      </div>
      <Card className="bg-card/50 border-border/50 backdrop-blur-sm">
        <ul className="divide-y divide-border/40">
          {data.map((a) => (
            <li key={`${a.kind}-${a.ref_id}`} className="px-6 py-3 flex items-center justify-between gap-4">
              <p className="text-sm min-w-0">
                <span className="font-medium">{a.actor_name ?? "A contributor"}</span>
                <span className="text-muted-foreground">
                  {a.kind === "comment" ? " commented on " : " added "}
                </span>
                {a.kind === "comment" ? (
                  <span className="text-muted-foreground">
                    {a.subtype === "entity" ? "an institution" : a.subtype === "researcher" ? "a researcher" : "a paper"}
                  </span>
                ) : a.target_id ? (
                  <Link
                    href={`/${a.subtype === "entity" ? "entity" : "researcher"}/${a.target_id}`}
                    className="text-primary hover:underline"
                  >
                    {a.title}
                  </Link>
                ) : (
                  <span>{a.title}</span>
                )}
              </p>
              <span className="text-xs text-muted-foreground shrink-0">{sinceWhen(a.occurred_at)}</span>
            </li>
          ))}
        </ul>
      </Card>
      <p className="mt-3 text-xs text-muted-foreground">
        Every listing is reviewed before it appears.{" "}
        <Link href="/submit" className="text-primary hover:underline">Add research to the map</Link>.
      </p>
    </section>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "S"}`;

export default function Home() {
  // Counted in the database on every load, so this tracks what is actually
  // published rather than a number someone has to remember to edit.
  const { data: counts, isLoading: countsLoading } = useQuery({
    queryKey: ["contributor-counts"],
    queryFn: fetchContributorCounts,
  });

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans selection:bg-primary/30 selection:text-primary-foreground">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-8 space-y-8">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12 mb-8">
          <div className="absolute inset-0 bg-grid-black/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          
          <div className="relative z-10 max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-mono text-primary mb-4">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
              </span>
              {countsLoading || !counts
                ? "NETWORK ACTIVE"
                : `NETWORK ACTIVE: ${plural(counts.organizations, "INSTITUTION")} · ${plural(counts.researchers, "RESEARCHER")}`}
            </div>
            <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-4 text-foreground">
              Building a global research network for <span className="text-primary">digital currency</span>
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed max-w-xl">
              Part of the <span className="text-foreground font-medium">DCI Global Research Network</span>,
              mapping universities, research institutions, and non-profits working on Bitcoin,
              stablecoins, and financial sovereignty worldwide.
            </p>
            
            <div className="mt-8 flex gap-8 text-xs font-mono text-muted-foreground/70">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary/50" />
                <span>{counts ? plural(counts.organizations, "INSTITUTION") : "—"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-primary/50" />
                <span>{counts ? plural(counts.researchers, "RESEARCHER") : "—"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary/50" />
                <span>LIVE UPDATES</span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Link href="/entities">
            <Card className="group relative overflow-hidden bg-card/50 border-border/50 hover:border-primary/50 transition-all duration-300 hover:shadow-[0_0_20px_-10px_rgba(117,0,20,0.3)] backdrop-blur-sm cursor-pointer h-full">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <DbIcon className="h-8 w-8 text-primary mb-2" />
                  <ArrowRight className="h-5 w-5 text-muted-foreground group-hover:text-primary group-hover:translate-x-1 transition-all" />
                </div>
                <CardTitle className="font-display text-xl">Browse Entities</CardTitle>
                <CardDescription>
                  Explore our comprehensive database of research institutions, universities, 
                  and non-profits working on digital currency research and education.
                </CardDescription>
              </CardHeader>
            </Card>
          </Link>

          <Link href="/map">
            <Card className="group relative overflow-hidden bg-card/50 border-border/50 hover:border-primary/50 transition-all duration-300 hover:shadow-[0_0_20px_-10px_rgba(117,0,20,0.3)] backdrop-blur-sm cursor-pointer h-full">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <Map className="h-8 w-8 text-primary mb-2" />
                  <ArrowRight className="h-5 w-5 text-muted-foreground group-hover:text-primary group-hover:translate-x-1 transition-all" />
                </div>
                <CardTitle className="font-display text-xl">Interactive Map</CardTitle>
                <CardDescription>
                  View research institutions on an interactive world map with 
                  geographic distribution and global research network connections.
                </CardDescription>
              </CardHeader>
            </Card>
          </Link>
        </div>

        <RecentActivity />
      </main>

      <footer className="border-t border-border/40 bg-card/20 mt-12 py-12">
        <div className="container mx-auto px-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            <div className="col-span-1 md:col-span-2">
              <div className="flex items-center gap-2 mb-4">
                <Microscope className="h-5 w-5 text-primary" />
                <span className="flex flex-col leading-tight">
                  <span className="font-display font-bold text-lg">DCI <span className="text-primary">Global Network</span></span>
                  <span className="text-[10px] font-mono text-muted-foreground tracking-widest">MIT DIGITAL CURRENCY INITIATIVE</span>
                </span>
              </div>
              <p className="text-sm text-muted-foreground max-w-sm leading-relaxed">
                Part of the DCI Global Research Network, launched by the MIT Digital Currency Initiative and built
                and maintained by Btechs. We believe in understanding how Bitcoin and stablecoins are being
                used globally, and designing them to empower people to financially flourish.
              </p>
            </div>
            <div>
              <h4 className="font-mono text-sm font-semibold mb-4 text-foreground">Explore</h4>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li><Link href="/entities" className="hover:text-primary transition-colors">Browse the directory</Link></li>
                <li><Link href="/tech" className="hover:text-primary transition-colors">Research focus areas</Link></li>
                <li><Link href="/submit" className="hover:text-primary transition-colors">Submit an entry</Link></li>
                <li><Link href="/about" className="hover:text-primary transition-colors">About the project</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-mono text-sm font-semibold mb-4 text-foreground">Open source</h4>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li><a href="https://github.com/Btechs-org/DCI-Global-Research-Map" target="_blank" rel="noopener noreferrer" className="hover:text-primary transition-colors">Source code on GitHub</a></li>
                <li><a href="https://github.com/Btechs-org/DCI-Global-Research-Map/blob/main/LICENSE" target="_blank" rel="noopener noreferrer" className="hover:text-primary transition-colors">Apache 2.0 license</a></li>
              </ul>
            </div>
          </div>
          <div className="border-t border-border/30 mt-12 pt-8 flex flex-col md:flex-row justify-between items-center gap-4">
            <p className="text-xs text-muted-foreground font-mono">
              © {new Date().getFullYear()} DCI Global Research Map · built by Btechs
            </p>
            <div className="flex items-center gap-4">
              <div className="h-2 w-2 rounded-full bg-primary animate-pulse" />
              <span className="text-xs font-mono text-muted-foreground">System Operational</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
