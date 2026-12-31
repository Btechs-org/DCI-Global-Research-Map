import { Header } from "@/components/Header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  AlertCircle, Cpu, Fingerprint, Globe, GraduationCap, Landmark, Layers, LineChart,
  Network, Scale, Users, Zap, type LucideIcon,
} from "lucide-react";
import { Link } from "wouter";
import { publicContributors, publicFacets } from "@/lib/published";
import { directoryHref, topicCountsByCategory } from "@/lib/directory-links";

/** Icon and colour per research category. A category added later gets the fallback. */
const CATEGORY_STYLE: Record<string, { icon: LucideIcon; color: string }> = {
  "computer-science": { icon: Cpu, color: "text-cyan-500" },
  "cryptography": { icon: Fingerprint, color: "text-indigo-500" },
  "economics": { icon: Landmark, color: "text-primary" },
  "finance": { icon: LineChart, color: "text-blue-500" },
  "law-policy": { icon: Scale, color: "text-purple-500" },
  "energy-mining": { icon: Zap, color: "text-yellow-500" },
  "payments": { icon: Network, color: "text-green-500" },
  "adoption-inclusion": { icon: Globe, color: "text-orange-500" },
  "social-behavioral": { icon: Users, color: "text-pink-500" },
  "education-workforce": { icon: GraduationCap, color: "text-teal-500" },
};
const FALLBACK_STYLE = { icon: Layers, color: "text-muted-foreground" };

const BADGE = "cursor-pointer hover:bg-primary/10 hover:text-primary hover:border-primary/50 transition-colors";

export default function Technologies() {
  // Same queries, and so the same cache, as the Entities page.
  const facetsQuery = useQuery({ queryKey: ["facets"], queryFn: publicFacets });
  const listQuery = useQuery({ queryKey: ["contributors", {}], queryFn: () => publicContributors({}) });

  const isLoading = facetsQuery.isLoading || listQuery.isLoading;
  const error = facetsQuery.error ?? listQuery.error;

  const categories = (facetsQuery.data?.categories ?? []).filter(c => c.count > 0);
  const topics = useMemo(
    () => (facetsQuery.data?.topics ?? []).filter(t => t.count > 0).sort((a, b) => b.count - a.count),
    [facetsQuery.data],
  );

  const topicsByCategory = useMemo(() => topicCountsByCategory(listQuery.data ?? []), [listQuery.data]);

  const topicLabel = useMemo(() => new Map(topics.map(t => [t.slug, t.label])), [topics]);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12 space-y-12">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />

          <div className="relative z-10 max-w-3xl">
            <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-6 text-foreground">
              Research <span className="text-primary">Focus Areas</span>
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed">
              The research areas and topics studied by the institutions and researchers on the map.
              The counts come from the live directory. Select a topic to see who works on it.
            </p>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{(error as any).message}</AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-64 w-full" />
            ))}
          </div>
        ) : (
          <div className="space-y-8">
            {categories.map((category) => {
              const { icon: Icon, color } = CATEGORY_STYLE[category.slug] ?? FALLBACK_STYLE;
              const categoryTopics = Array.from(topicsByCategory.get(category.slug) ?? [])
                .sort((a, b) => b[1] - a[1]);

              return (
                <Card key={category.slug} className="bg-card/50 border-border/50">
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <Icon className={`h-6 w-6 ${color}`} />
                      <CardTitle className="font-display text-xl">
                        <Link href={directoryHref({ category: category.slug })} className="hover:text-primary transition-colors">
                          {category.label}
                        </Link>
                      </CardTitle>
                    </div>
                    <CardDescription>
                      {category.count} {category.count === 1 ? "entry" : "entries"} in the directory
                      {" · "}
                      {categoryTopics.length} topic{categoryTopics.length !== 1 ? "s" : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {categoryTopics.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No topics tagged yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {categoryTopics.map(([slug, count]) => (
                          <Link
                            key={slug}
                            href={directoryHref({ category: category.slug, topic: slug })}
                          >
                            <Badge variant="outline" className={BADGE}>
                              {topicLabel.get(slug) ?? slug}
                              <span className="ml-2 text-xs opacity-70">({count})</span>
                            </Badge>
                          </Link>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}

            {topics.length > 0 && (
              <Card className="bg-card/50 border-border/50">
                <CardHeader>
                  <CardTitle className="font-display text-xl">All Topics</CardTitle>
                  <CardDescription>
                    All {topics.length} topics on the map, with the number of directory entries tagged with each
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-2">
                    {topics.map((topic) => (
                      <Link key={topic.slug} href={directoryHref({ topic: topic.slug })}>
                        <Badge variant="outline" className={BADGE}>
                          {topic.label}
                          <span className="ml-2 text-xs opacity-70">({topic.count})</span>
                        </Badge>
                      </Link>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
