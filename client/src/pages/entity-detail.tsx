import { useRoute } from "wouter";
import { fetchEntityWorks } from "@/lib/participation";
import { CommentThread } from "@/components/CommentThread";
import { WorksSection } from "@/components/WorksSection";
import { InterestButton } from "@/components/InterestButton";
import { SaveButton } from "@/components/SaveButton";
import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { 
  MapPin, 
  Building2, 
  Calendar, 
  Users, 
  AlertTriangle, 
  Globe, 
  ExternalLink,
  ArrowLeft,
  Map,
  Clock,
  TrendingUp,
  FileText
} from "lucide-react";
import { Link } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { fetchEntityBySlug } from "@/lib/data";
import { fetchTaxonomyFor, fetchPeopleAtEntity, fetchEntityPublications } from "@/lib/taxonomy";
import { PaperLink } from "@/components/PaperList";

interface Entity {
  id: string;
  name: string;
  category: string;
  country: string;
  latitude: number;
  longitude: number;
  description: string;
  logo?: string;
  tags: string[];
  sourceLinks: string[];
  type: string;
  headquarters: string;
  founded?: string;
  employees?: string;
  riskLevel: string;
}


export default function EntityDetail() {
  const [, params] = useRoute("/entity/:slug");
  const slug = params?.slug;

  const { data: entity, isLoading, error } = useQuery({
    queryKey: ["entity", slug],
    queryFn: async () => {
      const found = await fetchEntityBySlug(slug!);
      if (!found) throw new Error("Entity not found");
      return found;
    },
    enabled: !!slug,
  });

  // Read from `affiliations`, so a person affiliated with several institutions
  // appears under each.
  const { data: affiliations = [] } = useQuery({
    queryKey: ["entity-people", entity?.id],
    queryFn: () => fetchPeopleAtEntity(entity!.id),
    enabled: !!entity?.id,
  });

  // Institutions have no papers of their own — this is the work of the
  // people affiliated with them, attributed back to each author.
  const { data: publications = [] } = useQuery({
    queryKey: ["entity-publications", entity?.id],
    enabled: !!entity?.id,
    queryFn: () => fetchEntityPublications(entity!.id),
  });

  const { data: works = [], isLoading: worksLoading } = useQuery({
    queryKey: ["entity-works", entity?.id],
    queryFn: () => fetchEntityWorks(entity!.id),
    enabled: !!entity?.id,
  });

  const { data: taxonomy } = useQuery({
    queryKey: ["entity-taxonomy", entity?.id],
    queryFn: () => fetchTaxonomyFor("organization", entity!.id),
    enabled: !!entity?.id,
  });

  const getRiskColor = (level: string) => {
    switch (level) {
      case "Adoption": return "text-destructive border-destructive/50 bg-destructive/10";
      case "Development": return "text-orange-500 border-orange-500/50 bg-orange-500/10";
      case "Research": return "text-yellow-500 border-yellow-500/50 bg-yellow-500/10";
      case "Education": return "text-blue-500 border-blue-500/50 bg-blue-500/10";
      default: return "text-primary border-primary/50 bg-primary/10";
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 space-y-8">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-96 w-full" />
        </main>
      </div>
    );
  }

  if (error || !entity) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8">
          <Card className="bg-card/50 border-border/50">
            <CardContent className="pt-6">
              <div className="text-center">
                <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
                <h2 className="text-2xl font-display font-semibold mb-2">Entity Not Found</h2>
                <p className="text-muted-foreground mb-4">
                  The entity you're looking for doesn't exist or has been removed.
                </p>
                <Link href="/">
                  <Button variant="outline">
                    <ArrowLeft className="mr-2 h-4 w-4" />
                    Back to Entities
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-8 space-y-8">
        <Link href="/">
          <Button variant="ghost" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Entities
          </Button>
        </Link>

        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          
          <div className="relative z-10 flex flex-col md:flex-row gap-8">
            <div className="flex-shrink-0">
              <div className="h-24 w-24 rounded-lg bg-muted/30 flex items-center justify-center border border-border/50">
                {entity.logo ? (
                  <img src={entity.logo} alt={entity.name} className="h-full w-full object-contain rounded-lg" />
                ) : (
                  <Building2 className="h-12 w-12 text-muted-foreground" />
                )}
              </div>
            </div>
            
            <div className="flex-1 space-y-4">
              <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div>
                  <div className="flex items-start gap-3 mb-2">
                    <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight text-foreground">
                      {entity.name}
                    </h1>
                    <div className="pt-2">
                      <InterestButton kind="entity" id={entity.id} />
                      {/* Interest is a public signal about demand for research;
                          Save is a private bookmark. Side by side on purpose. */}
                      <SaveButton subjectType="entity" subjectId={String(entity.id)} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 mb-4">
                    <Badge variant="outline" className={cn("font-mono text-xs uppercase tracking-wider font-bold border", getRiskColor(entity.riskLevel ?? ''))}>
                      {entity.riskLevel} Focus
                    </Badge>
                    <Badge variant="outline" className="font-mono text-xs">
                      {entity.type}
                    </Badge>
                    <Badge variant="outline" className="font-mono text-xs">
                      {entity.category}
                    </Badge>
                  </div>
                </div>
                <Link href={`/map?entity=${entity.id}`}>
                  <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                    <Map className="mr-2 h-4 w-4" />
                    View on Map
                  </Button>
                </Link>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm font-mono text-muted-foreground">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-primary/70" />
                  <span>{entity.headquarters}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-primary/70" />
                  <span>{entity.country}</span>
                </div>
                {entity.founded && (
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-primary/70" />
                    <span>Est. {entity.founded}</span>
                  </div>
                )}
                {entity.employees && (
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-primary/70" />
                    <span>{entity.employees}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Classification — the four dimensions, each a real relationship */}
        {(taxonomy?.activities?.length || taxonomy?.categories?.length || taxonomy?.topics?.length) ? (
          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <CardTitle className="font-display">Classification</CardTitle>
              <CardDescription>Activity, research category and topics</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!!taxonomy?.activities?.length && (
                <div>
                  <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Activity</p>
                  <div className="flex flex-wrap gap-2">
                    {taxonomy.activities.map((a: any) => (
                      <Badge key={a.id} variant="outline" className="font-mono text-xs"
                             style={a.color ? { borderColor: a.color + "66", color: a.color } : undefined}>
                        {a.label}{a.isPrimary ? " · primary" : ""}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              {!!taxonomy?.categories?.length && (
                <div>
                  <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Category</p>
                  <div className="flex flex-wrap gap-2">
                    {taxonomy.categories.map((c: any) => (
                      <Link key={c.id} href={`/entities?category=${c.id}`}>
                        <Badge variant="outline" className="text-xs hover:border-primary/60 cursor-pointer">
                          {c.label}
                        </Badge>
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
                        <Badge variant="outline" className="font-mono text-xs hover:border-primary/60 cursor-pointer">
                          {t.label}
                        </Badge>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        {affiliations.length > 0 && (
          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <CardTitle className="font-display flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                Researchers
              </CardTitle>
              <CardDescription>
                {affiliations.length} {affiliations.length === 1 ? "person" : "people"} affiliated with this institution
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {affiliations.map((a: any) => {
                  const r = a.researchers;
                  if (!r) return null;
                  return (
                    <Link key={a.id} href={`/researcher/${r.slug ?? r.id}`}>
                      <div className="group rounded-lg border border-border/50 bg-card/40 p-4 hover:border-primary/40 transition-colors cursor-pointer">
                        <div className="font-medium group-hover:text-primary transition-colors">{r.name}</div>
                        {(a.role || r.role) && (
                          <div className="text-sm text-muted-foreground">{a.role || r.role}</div>
                        )}
                        {r.research_focus && (
                          <div className="text-xs text-muted-foreground mt-2 line-clamp-2">{r.research_focus}</div>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Overview</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground leading-relaxed whitespace-pre-line">
              {entity.description}
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary" />
              Timeline & History
            </CardTitle>
            <CardDescription>Key events and milestones</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="relative">
              <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-border/50" />
              
              <div className="space-y-6">
                {entity.founded && (
                  <div className="relative pl-12">
                    <div className="absolute left-2 top-1 h-4 w-4 rounded-full bg-primary border-4 border-background" />
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Calendar className="h-4 w-4 text-primary/70" />
                        <span className="font-mono text-sm font-semibold text-foreground">{entity.founded}</span>
                      </div>
                      <p className="text-sm text-muted-foreground">Entity founded</p>
                    </div>
                  </div>
                )}
                
                <div className="relative pl-12">
                  <div className="absolute left-2 top-1 h-4 w-4 rounded-full bg-primary/50 border-4 border-background" />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="h-4 w-4 text-primary/70" />
                      <span className="font-mono text-sm font-semibold text-foreground">Present</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Currently active with {entity.employees || "unknown"} employees
                    </p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <Badge variant="outline" className="text-xs">
                        {entity.type}
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        {entity.category}
                      </Badge>
                      <Badge variant="outline" className={cn("text-xs", 
                        entity.riskLevel === "Adoption" ? "border-destructive/50 text-destructive" :
                        entity.riskLevel === "Development" ? "border-orange-500/50 text-orange-500" :
                        entity.riskLevel === "Research" ? "border-yellow-500/50 text-yellow-500" :
                        "border-primary/50 text-primary"
                      )}>
                        {entity.riskLevel} Focus
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {entity.tags && entity.tags.length > 0 && (
          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <CardTitle className="font-display">Tags & Technologies</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                {entity.tags.map(tag => (
                  <Badge 
                    key={tag} 
                    variant="outline" 
                    className="text-xs font-mono font-normal text-muted-foreground border-border/50 bg-background/50 hover:bg-primary/10 hover:text-primary hover:border-primary/30 transition-colors"
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Works rather than the JSONB paper list: a work has an id, so it
            can carry responses and an interest count. */}
        <WorksSection works={works} isLoading={worksLoading} showAuthors />

        <CommentThread kind="entity" id={entity.id} />

        {entity.sourceLinks && entity.sourceLinks.length > 0 && (
          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <CardTitle className="font-display">Reference Links</CardTitle>
              <CardDescription>External links and documentation</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {entity.sourceLinks.map((link, index) => (
                  <a
                    key={index}
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-sm text-primary hover:underline p-2 rounded hover:bg-primary/10 transition-colors"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span className="truncate">{link}</span>
                  </a>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Location Data</CardTitle>
            <CardDescription>Geographic coordinates</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4 text-sm font-mono">
              <div>
                <span className="text-muted-foreground">Latitude:</span>
                <span className="ml-2 text-primary">{entity.latitude.toFixed(4)}°</span>
              </div>
              <div>
                <span className="text-muted-foreground">Longitude:</span>
                <span className="ml-2 text-primary">{entity.longitude.toFixed(4)}°</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

