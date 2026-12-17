import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel,
  SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { Search, Globe, Building2, Activity, Layers, Tag, X } from "lucide-react";
import type { Facets, ContributorFilters } from "@/lib/taxonomy";

interface Props {
  facets: Facets | undefined;
  filters: ContributorFilters;
  onChange: (next: ContributorFilters) => void;
  resultCount: number;
  totalCount: number;
  /** Researchers on the map, shown beside that option like the other counts. */
  researcherCount?: number;
}

export function TaxonomyFilterBar({ facets, filters, onChange, resultCount, totalCount, researcherCount }: Props) {
  const activeCount =
    (filters.place ? 1 : 0) + (filters.type ? 1 : 0) + (filters.kind ? 1 : 0) +
    (filters.categories?.length ?? 0) + (filters.activities?.length ?? 0) + (filters.topics?.length ?? 0);

  const places = facets?.places ?? [];
  const byKind = (k: string) => places.filter(p => p.kind === k);

  return (
    <div className="rounded-xl border border-border/50 bg-card/30 p-4 md:p-5 mb-8 space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Search names, descriptions, or topics…"
          value={filters.search ?? ""}
          onChange={e => onChange({ ...filters, search: e.target.value })}
        />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {/* One control for every level of geography — the server resolves
            continent, region or country from the slug alone. */}
        <Select
          value={filters.place ?? "all"}
          onValueChange={v => onChange({ ...filters, place: v === "all" ? null : v })}
        >
          <SelectTrigger className={filters.place ? "border-primary/50" : undefined}>
            <Globe className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
            <SelectValue placeholder="Location" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Anywhere</SelectItem>
            {byKind("continent").length > 0 && (
              <SelectGroup>
                <SelectLabel>Continent</SelectLabel>
                {byKind("continent").map(p => (
                  <SelectItem key={p.slug} value={p.slug}>{p.label} ({p.count})</SelectItem>
                ))}
              </SelectGroup>
            )}
            {byKind("region").length > 0 && (
              <SelectGroup>
                <SelectLabel>Region</SelectLabel>
                {byKind("region").map(p => (
                  <SelectItem key={p.slug} value={p.slug}>{p.label} ({p.count})</SelectItem>
                ))}
              </SelectGroup>
            )}
            {byKind("country").length > 0 && (
              <SelectGroup>
                <SelectLabel>Country</SelectLabel>
                {byKind("country").map(p => (
                  <SelectItem key={p.slug} value={p.slug}>{p.label} ({p.count})</SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>

        {/* Contributor type is single-select: an institution is one kind of thing. */}
        <Select
          value={filters.type ?? filters.kind ?? "all"}
          onValueChange={v => {
            if (v === "all")             onChange({ ...filters, type: null, kind: null });
            else if (v === "researcher") onChange({ ...filters, type: null, kind: "researcher" });
            else                         onChange({ ...filters, type: v, kind: "organization" });
          }}
        >
          <SelectTrigger className={filters.type || filters.kind ? "border-primary/50" : undefined}>
            <Building2 className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
            <SelectValue placeholder="Contributor" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone</SelectItem>
            <SelectItem value="researcher">
              Individual Researchers{researcherCount ? ` (${researcherCount})` : ""}
            </SelectItem>
            {(facets?.types ?? []).map(t => (
              <SelectItem key={t.slug} value={t.slug}>{t.label} ({t.count})</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* The remaining three are multi-valued. */}
        <MultiSelectFilter
          label="Activity"
          icon={<Activity className="h-4 w-4 shrink-0 text-muted-foreground" />}
          options={facets?.activities ?? []}
          selected={filters.activities ?? []}
          onChange={v => onChange({ ...filters, activities: v })}
        />

        <MultiSelectFilter
          label="Category"
          icon={<Layers className="h-4 w-4 shrink-0 text-muted-foreground" />}
          options={facets?.categories ?? []}
          selected={filters.categories ?? []}
          onChange={v => onChange({ ...filters, categories: v })}
          searchable
        />

        <MultiSelectFilter
          label="Topic"
          icon={<Tag className="h-4 w-4 shrink-0 text-muted-foreground" />}
          options={facets?.topics ?? []}
          selected={filters.topics ?? []}
          onChange={v => onChange({ ...filters, topics: v })}
          searchable
        />
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-border/40">
        <p className="text-sm text-muted-foreground">
          <span className="text-foreground font-medium">{resultCount}</span>
          {resultCount !== totalCount && <> of {totalCount}</>} {resultCount === 1 ? "result" : "results"}
        </p>
        {activeCount > 0 && (
          <Button variant="ghost" size="sm" onClick={() => onChange({ search: filters.search })}>
            <X className="h-3.5 w-3.5 mr-1.5" />
            Clear {activeCount} {activeCount === 1 ? "filter" : "filters"}
          </Button>
        )}
      </div>
    </div>
  );
}
