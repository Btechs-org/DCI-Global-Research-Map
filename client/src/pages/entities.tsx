import { useState, useMemo, useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { fetchMyVotes } from "@/lib/participation";
import { normalizePapers } from "@/lib/papers";
import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { EntityCard } from "@/components/EntityCard";
import { ResearcherCard } from "@/components/ResearcherCard";
import { TaxonomyFilterBar } from "@/components/TaxonomyFilterBar";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertCircle, SearchX } from "lucide-react";
import {
  type Contributor, type ContributorFilters,
} from "@/lib/taxonomy";
import { filtersFromSearch } from "@/lib/directory-links";
import { publicContributors, publicFacets, publicInterestCounts } from "@/lib/published";

const PER_PAGE = 12;

/** The cards take the older Entity/Researcher shapes; map rather than rewrite them. */
function toEntity(c: Contributor) {
  return {
    id: c.id, slug: c.slug, name: c.name,
    category: c.contributor_type_label ?? c.legacy_category ?? "",
    type: c.legacy_type ?? "",
    country: c.country_name ?? c.country ?? "",
    headquarters: [c.city, c.country_name ?? c.country].filter(Boolean).join(", ") || c.headquarters,
    latitude: c.latitude ?? 0, longitude: c.longitude ?? 0,
    description: c.description ?? "",
    // Topics, not the legacy tag soup — geography and entity kind have
    // their own dimensions now.
    tags: c.topic_labels ?? [],
    sourceLinks: c.source_links ?? [],
    founded: c.founded ? String(c.founded) : null,
    employees: c.employees, logo: c.logo,
    riskLevel: c.primary_activity
      ? c.primary_activity.charAt(0).toUpperCase() + c.primary_activity.slice(1)
      : c.legacy_risk_level,
  } as any;
}

function toResearcher(c: Contributor) {
  return {
    id: c.id, slug: c.slug, name: c.name,
    currentAffiliation: c.headquarters,   // the view supplies the primary institution
    role: c.role, researchFocus: c.research_focus,
    notablePapers: normalizePapers(c.notable_papers),
    sourceLinks: c.source_links ?? [],
    country: c.country_name ?? c.country, city: c.city,
    entityId: null, type: "Researcher" as const,
  } as any;
}

export default function Entities() {
  const [filters, setFilters] = useState<ContributorFilters>(() => filtersFromSearch(window.location.search));
  const [debounced, setDebounced] = useState<ContributorFilters>(() => filtersFromSearch(window.location.search));
  const [currentPage, setCurrentPage] = useState(1);

  // Only the text input needs debouncing; facet clicks should feel instant.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(filters), filters.search ? 300 : 0);
    return () => clearTimeout(t);
  }, [filters]);

  useEffect(() => { setCurrentPage(1); }, [debounced]);

  const { user } = useAuth();

  const { data: facets } = useQuery({ queryKey: ["facets"], queryFn: publicFacets });

  const { data: results = [], isLoading, error } = useQuery({
    queryKey: ["contributors", debounced],
    queryFn: () => publicContributors(debounced),
  });

  const { data: allResults = [] } = useQuery({
    queryKey: ["contributors", {}],
    queryFn: () => publicContributors({}),
  });

  const counts = useMemo(() => ({
    organizations: results.filter(r => r.kind === "organization").length,
    researchers:   results.filter(r => r.kind === "researcher").length,
  }), [results]);

  const totalPages = Math.ceil(results.length / PER_PAGE);
  const paginated = results.slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE);

  // Interest is fetched for the page being shown, not per card: thirty cards
  // would otherwise mean sixty round trips.
  const visibleEntityIds = useMemo(
    () => paginated.filter(c => c.kind !== "researcher").map(c => c.id),
    [paginated],
  );

  const { data: interestCounts = {} } = useQuery({
    queryKey: ["entity-interest", visibleEntityIds],
    queryFn: () => publicInterestCounts("entity", visibleEntityIds),
    enabled: visibleEntityIds.length > 0,
  });

  const { data: myVotes = new Set<string>() } = useQuery({
    queryKey: ["my-entity-votes", user?.id],
    queryFn: () => fetchMyVotes("entity"),
    enabled: !!user,
  });

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12">
        <div className="mb-8">
          <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-3">
            All Entities
          </h1>
          <p className="text-muted-foreground">
            Displaying {results.length} of {allResults.length} items
            ({counts.organizations} {counts.organizations === 1 ? "institution" : "institutions"},
            {" "}{counts.researchers} {counts.researchers === 1 ? "researcher" : "researchers"})
          </p>
        </div>

        <TaxonomyFilterBar
          facets={facets}
          filters={filters}
          onChange={setFilters}
          resultCount={results.length}
          totalCount={allResults.length}
          researcherCount={allResults.filter(r => r.kind === "researcher").length}
        />

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{(error as any).message}</AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-64 w-full" />)}
          </div>
        ) : results.length === 0 ? (
          <div className="text-center py-16">
            <SearchX className="h-12 w-12 mx-auto text-muted-foreground/40 mb-4" />
            <h2 className="text-xl font-display font-semibold mb-2">Nothing matches those filters</h2>
            <p className="text-muted-foreground mb-4">
              Try removing a filter, or widening the location to a region or continent.
            </p>
            <Button variant="outline" onClick={() => setFilters({})}>Clear all filters</Button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {paginated.map(c =>
                c.kind === "researcher"
                  ? <ResearcherCard key={c.id} researcher={toResearcher(c)} />
                  : <EntityCard    key={c.id} entity={toEntity(c)}
                       interestCount={interestCounts[c.id] ?? 0}
                       interestVoted={myVotes.has(c.id)} />
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 mt-10">
                <Button variant="outline" size="sm" disabled={currentPage === 1}
                  onClick={() => setCurrentPage(p => p - 1)}>Previous</Button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => (
                  <Button key={p} size="sm"
                    variant={p === currentPage ? "default" : "outline"}
                    onClick={() => setCurrentPage(p)}>{p}</Button>
                ))}
                <Button variant="outline" size="sm" disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(p => p + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
