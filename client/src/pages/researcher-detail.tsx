import { useRoute, Link } from "wouter";
import { fetchResearcherWorks } from "@/lib/participation";
import { CommentThread } from "@/components/CommentThread";
import { WorksSection } from "@/components/WorksSection";
import { InterestButton } from "@/components/InterestButton";
import { SaveButton } from "@/components/SaveButton";
import { PaperList } from "@/components/PaperList";
import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ArrowLeft, AlertTriangle, MapPin, Globe, Building2, FileText,
  ExternalLink, User, Microscope, Map as MapIcon,
} from "lucide-react";
import { fetchResearcherBySlug } from "@/lib/data";
import { fetchTaxonomyFor, fetchAffiliationsForResearcher, fetchPeopleAtEntity } from "@/lib/taxonomy";

export default function ResearcherDetail() {
  const [, params] = useRoute("/researcher/:slug");
  const slug = params?.slug;

  const { data: researcher, isLoading, error } = useQuery({
    queryKey: ["researcher", slug],
    queryFn: async () => {
      const found = await fetchResearcherBySlug(slug!);
      if (!found) throw new Error("Researcher not found");
      return found;
    },
    enabled: !!slug,
  });

  // Affiliations, not a single pointer: a person can hold several, and past
  // ones are kept with their end date rather than overwritten.
  const { data: affiliations = [] } = useQuery({
    queryKey: ["researcher-affiliations", researcher?.id],
    queryFn: () => fetchAffiliationsForResearcher(researcher!.id),
    enabled: !!researcher?.id,
  });

  const { data: taxonomy } = useQuery({
    queryKey: ["researcher-taxonomy", researcher?.id],
    queryFn: () => fetchTaxonomyFor("researcher", researcher!.id),
    enabled: !!researcher?.id,
  });

  const { data: works = [], isLoading: worksLoading } = useQuery({
    queryKey: ["researcher-works", researcher?.id],
    queryFn: () => fetchResearcherWorks(researcher!.id),
    enabled: !!researcher?.id,
  });

  const primary: any = affiliations.find((a: any) => a.is_primary) ?? affiliations[0];
  const entity: any = primary?.entities ?? null;

  const { data: colleagueRows = [] } = useQuery({
    queryKey: ["entity-people", entity?.id],
    queryFn: () => fetchPeopleAtEntity(entity!.id),
    enabled: !!entity?.id,
  });

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 space-y-8">{children}</main>
    </div>
  );

  if (isLoading) {
    return shell(<><Skeleton className="h-12 w-64" /><Skeleton className="h-96 w-full" /></>);
  }

  if (error || !researcher) {
    return shell(
      <Card className="bg-card/50 border-border/50">
        <CardContent className="pt-6 text-center">
          <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
          <h2 className="text-2xl font-display font-semibold mb-2">Researcher Not Found</h2>
          <p className="text-muted-foreground mb-4">
            This researcher doesn't exist or has been removed.
          </p>
          <Link href="/entities">
            <Button variant="outline"><ArrowLeft className="mr-2 h-4 w-4" /> Back to Entities</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const others = colleagueRows
    .map((row: any) => row.researchers)
    .filter((c: any) => c && c.id !== researcher.id);
  const location = [researcher.city, researcher.country].filter(Boolean).join(", ");

  return shell(
    <>
      <Link href="/entities">
        <Button variant="ghost" size="sm" className="-ml-2">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to Entities
        </Button>
      </Link>

      <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12">
        <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
        <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
        <div className="relative z-10">
          <div className="flex items-start justify-between flex-wrap gap-4 mb-4">
            <div>
              <div className="flex items-center gap-2 px-3 py-1 mb-4 rounded-full border border-primary/20 bg-primary/5 w-fit">
                <User className="h-4 w-4 text-primary" />
                <span className="text-xs font-mono text-primary">RESEARCHER</span>
              </div>
              <div className="flex items-start gap-3 mb-3">
                <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight">
                  {researcher.name}
                </h1>
                <div className="pt-2">
                  <InterestButton kind="researcher" id={researcher.id} />
                  <SaveButton subjectType="researcher" subjectId={String(researcher.id)} />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {researcher.role && (
                  <Badge variant="outline" className="font-mono text-xs">{researcher.role}</Badge>
                )}
                {researcher.currentAffiliation && (
                  <Badge variant="outline" className="font-mono text-xs">
                    {researcher.currentAffiliation}
                  </Badge>
                )}
              </div>
            </div>
            {entity && (
              <Link href={`/map?entity=${entity.id}`}>
                <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                  <MapIcon className="mr-2 h-4 w-4" /> View on Map
                </Button>
              </Link>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm font-mono text-muted-foreground">
            {location && (
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary/70" /><span>{location}</span>
              </div>
            )}
            {researcher.country && (
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-primary/70" /><span>{researcher.country}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {researcher.researchFocus && (
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2">
              <Microscope className="h-5 w-5 text-primary" /> Research Focus
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground leading-relaxed whitespace-pre-line">
              {researcher.researchFocus}
            </p>
          </CardContent>
        </Card>
      )}

      {(taxonomy?.categories?.length || taxonomy?.topics?.length) ? (
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Classification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!!taxonomy?.categories?.length && (
              <div>
                <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Category</p>
                <div className="flex flex-wrap gap-2">
                  {taxonomy.categories.map((c: any) => (
                    <Link key={c.id} href={`/entities?category=${c.id}`}>
                      <Badge variant="outline" className="text-xs hover:border-primary/60 cursor-pointer">{c.label}</Badge>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {!!taxonomy?.topics?.length && (
              <div>
                <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Topics</p>
                <div className="flex flex-wrap gap-2">
                  {taxonomy.topics.map((t: any) => (
                    <Link key={t.slug} href={`/entities?topic=${t.slug}`}>
                      <Badge variant="outline" className="font-mono text-xs hover:border-primary/60 cursor-pointer">{t.label}</Badge>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Affiliations — every institution, with dates where known */}
      {affiliations.length > 0 && (
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2">
              <Building2 className="h-5 w-5 text-primary" />
              {affiliations.length === 1 ? "Institution" : "Institutions"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {affiliations.map((a: any) => {
              const e = a.entities;
              if (!e) return null;
              return (
                <Link key={a.id} href={`/entity/${e.slug ?? e.id}`}>
                  <div className="group rounded-lg border border-border/50 bg-card/40 p-5 hover:border-primary/40 transition-colors cursor-pointer">
                    <div className="flex items-start justify-between gap-3">
                      <div className="font-display text-lg font-semibold group-hover:text-primary transition-colors">
                        {e.name}
                      </div>
                      {a.is_primary && affiliations.length > 1 && (
                        <Badge variant="outline" className="font-mono text-xs shrink-0">primary</Badge>
                      )}
                    </div>
                    {a.role && <div className="text-sm text-muted-foreground mt-0.5">{a.role}</div>}
                    <div className="text-sm text-muted-foreground mt-1">
                      {[e.city, e.country].filter(Boolean).join(" · ")}
                      {a.started_on && (
                        <> · {new Date(a.started_on).getFullYear()}
                          {a.ended_on ? `–${new Date(a.ended_on).getFullYear()}` : "–present"}</>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Works rather than the JSONB list: a work has an id, so responses
          and interest can attach to it. */}
      <WorksSection works={works} isLoading={worksLoading} />

      <CommentThread kind="researcher" id={researcher.id} />

      {researcher.sourceLinks?.length > 0 && (
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Reference Links</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {researcher.sourceLinks.map((link, i) => (
                <li key={i}>
                  <a href={link} target="_blank" rel="noopener noreferrer"
                     className="text-sm text-primary hover:underline inline-flex items-center gap-1.5 break-all">
                    {link} <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {others.length > 0 && (
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Also at {entity?.name}</CardTitle>
            <CardDescription>{others.length} other {others.length === 1 ? "researcher" : "researchers"}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {others.map(c => (
                <Link key={c.id} href={`/researcher/${c.slug ?? c.id}`}>
                  <div className="group rounded-lg border border-border/50 bg-card/40 p-4 hover:border-primary/40 transition-colors cursor-pointer">
                    <div className="font-medium group-hover:text-primary transition-colors">{c.name}</div>
                    {c.role && <div className="text-sm text-muted-foreground">{c.role}</div>}
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
