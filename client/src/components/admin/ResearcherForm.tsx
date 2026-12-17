import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { Loader2, X, Plus, AlertCircle, Link2Off } from 'lucide-react';
import { MultiSelectFilter } from '@/components/MultiSelectFilter';
import { AsyncCombobox, type AsyncOption } from '@/components/AsyncCombobox';
import { TopicCombobox, type SelectedTopic } from '@/components/TopicCombobox';
import { PaperEditor } from '@/components/PaperList';
import { normalizePapers, serializePapers, type Paper } from '@/lib/papers';
import {
  fetchLookups, fetchEditRecord, saveResearcher, searchPlaces, searchOrganizations, type Lookup,
} from '@/lib/taxonomy';

interface ResearcherFormProps {
  /** Id of the researcher being edited, or null to create one. */
  researcherId: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}

/**
 * Edits a person in terms of the relational model. Picking an institution
 * writes a real `affiliations` row, replacing the old free-text
 * `current_affiliation`.
 *
 * No street address or postcode: this is a public map, and publishing where an
 * individual lives is a privacy problem.
 */
export function ResearcherForm({ researcherId, onSuccess, onCancel }: ResearcherFormProps) {
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(researcherId === null);

  const [form, setForm] = useState({
    name: '', role: '', description: '', researchFocus: '',
    city: '', latitude: '', longitude: '',
  });
  const [place, setPlace] = useState<AsyncOption | null>(null);
  const [affiliation, setAffiliation] = useState<AsyncOption | null>(null);
  const [unresolvedAffiliation, setUnresolvedAffiliation] = useState<string | null>(null);
  const [activity, setActivity] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [topics, setTopics] = useState<SelectedTopic[]>([]);
  const [newTopics, setNewTopics] = useState<string[]>([]);
  const [needsReview, setNeedsReview] = useState(false);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [sourceLinks, setSourceLinks] = useState<string[]>([]);
  const [newSourceLink, setNewSourceLink] = useState('');

  const [lookups, setLookups] = useState<{ contributorTypes: Lookup[]; categories: Lookup[]; activities: Lookup[] }>({
    contributorTypes: [], categories: [], activities: [],
  });

  const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    let alive = true;
    fetchLookups().then(l => { if (alive) setLookups(l); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!researcherId) return;
    let alive = true;
    fetchEditRecord('researcher', researcherId)
      .then(d => {
        if (!alive) return;
        const r = d.record;
        setForm({
          name: r.name ?? '',
          role: d.affiliation?.role ?? r.role ?? '',
          description: r.description ?? '',
          researchFocus: r.research_focus ?? '',
          city: r.city ?? '',
          latitude: r.latitude != null ? String(r.latitude) : '',
          longitude: r.longitude != null ? String(r.longitude) : '',
        });
        setPlace(d.place ? { value: d.place.id, label: d.place.name } : null);
        setAffiliation(d.affiliation ? { value: d.affiliation.id, label: d.affiliation.name } : null);
        // Text left over from before this record had a real affiliation.
        setUnresolvedAffiliation(!d.affiliation && r.current_affiliation ? r.current_affiliation : null);
        setActivity(d.activity_id ?? '');
        setCategories(d.category_ids ?? []);
        setTopics(d.topics ?? []);
        setNeedsReview(!!r.needs_review);
        setPapers(normalizePapers(r.notable_papers));
        setSourceLinks(Array.isArray(r.source_links) ? r.source_links : []);
        setReady(true);
      })
      .catch(e => { if (alive) setLoadError(e.message ?? 'Could not load this record.'); });
    return () => { alive = false; };
  }, [researcherId]);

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

  function addLink(
    value: string, list: string[], setList: (v: string[]) => void, clear: () => void, requireUrl: boolean,
  ) {
    const v = value.trim();
    if (!v || list.includes(v)) return;
    if (requireUrl) {
      try {
        const u = new URL(v);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
      } catch {
        toast({ title: 'Not a valid link', description: 'Use a full http:// or https:// URL.', variant: 'destructive' });
        return;
      }
    }
    setList([...list, v]);
    clear();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.name.trim().length < 2) {
      toast({ title: 'Name is required', variant: 'destructive' });
      return;
    }
    setIsLoading(true);
    try {
      await saveResearcher(researcherId, {
        name: form.name.trim(),
        role: form.role.trim() || null,
        description: form.description,
        research_focus: form.researchFocus,
        place_id: place?.value ?? null,
        city: form.city.trim() || null,
        latitude: form.latitude === '' ? null : Number(form.latitude),
        longitude: form.longitude === '' ? null : Number(form.longitude),
        affiliation_entity_id: affiliation?.value ?? null,
        current_affiliation: affiliation?.label ?? unresolvedAffiliation ?? null,
        notable_papers: serializePapers(papers),
        source_links: sourceLinks,
        needs_review: needsReview,
        category_ids: categories,
        activity_id: activity || null,
        topic_slugs: topics.map(t => t.slug),
        new_topics: newTopics,
      });
      toast({ title: researcherId ? 'Researcher updated' : 'Researcher created' });
      onSuccess();
    } catch (err: any) {
      toast({ title: 'Could not save', description: err.message, variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  }

  if (loadError) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{loadError}</AlertDescription>
      </Alert>
    );
  }

  if (!ready) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading…
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="name">Name <span className="text-destructive">*</span></Label>
          <Input id="name" value={form.name} onChange={e => set('name')(e.target.value)} disabled={isLoading} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="role">Role</Label>
          <Input id="role" value={form.role} onChange={e => set('role')(e.target.value)}
            placeholder="e.g. Associate Professor" disabled={isLoading} />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Affiliation</Label>
        <AsyncCombobox
          value={affiliation}
          onChange={o => { setAffiliation(o); if (o) setUnresolvedAffiliation(null); }}
          search={lookupOrgs}
          placeholder="Search institutions…"
          prompt="Type an institution name."
          emptyText="No institution by that name on the map."
        />
        {unresolvedAffiliation && (
          <Alert>
            <Link2Off className="h-4 w-4" />
            <AlertDescription className="text-xs">
              Recorded as &ldquo;{unresolvedAffiliation}&rdquo; in the old free-text field, with no
              matching institution. Link one above, or add the institution first and come back —
              until then this person won't appear on any institution's page.
            </AlertDescription>
          </Alert>
        )}
      </div>

      <div className="space-y-4 pt-4 border-t border-border/50">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Research categories</Label>
            <MultiSelectFilter
              label="Select categories"
              options={lookups.categories.map(c => ({ slug: c.id, label: c.label }))}
              selected={categories}
              onChange={setCategories}
              searchable
              className="w-full"
              contentClassName="w-[var(--radix-popover-trigger-width)]"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="activity">Primary activity</Label>
            <Select value={activity} onValueChange={setActivity} disabled={isLoading}>
              <SelectTrigger id="activity"><SelectValue placeholder="Not set" /></SelectTrigger>
              <SelectContent>
                {lookups.activities.map(a => (
                  <SelectItem key={a.id} value={a.id}>
                    <span className="flex items-center gap-2">
                      {a.color && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: a.color }} />}
                      {a.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Topics</Label>
          <TopicCombobox
            selected={topics}
            proposed={newTopics}
            onChange={(sel, prop) => { setTopics(sel); setNewTopics(prop); }}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="researchFocus">Research focus</Label>
          <Input id="researchFocus" value={form.researchFocus}
            onChange={e => set('researchFocus')(e.target.value)}
            placeholder="One line, shown on cards" disabled={isLoading} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="description">Description</Label>
          <Textarea id="description" rows={4} value={form.description}
            onChange={e => set('description')(e.target.value)} disabled={isLoading} />
        </div>
      </div>

      <div className="space-y-4 pt-4 border-t border-border/50">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Country</Label>
            <AsyncCombobox
              value={place}
              onChange={setPlace}
              search={lookupPlaces}
              placeholder="Search countries…"
              prompt="Type to search."
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="city">City</Label>
            <Input id="city" value={form.city} onChange={e => set('city')(e.target.value)} disabled={isLoading} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="latitude">Latitude</Label>
            <Input id="latitude" type="number" step="any" value={form.latitude}
              onChange={e => set('latitude')(e.target.value)} disabled={isLoading} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="longitude">Longitude</Label>
            <Input id="longitude" type="number" step="any" value={form.longitude}
              onChange={e => set('longitude')(e.target.value)} disabled={isLoading} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground -mt-1">
          Leave the coordinates empty to place this person at their institution.
        </p>
      </div>

      <div className="space-y-4 pt-4 border-t border-border/50">
        <PaperEditor
          label="Notable papers"
          papers={papers}
          onChange={setPapers}
          disabled={isLoading}
          help="The link is what makes the title clickable everywhere the paper appears."
        />

        <div className="space-y-2">
          <Label>Reference links</Label>
          <div className="space-y-2">
            {sourceLinks.map(link => (
              <div key={link} className="flex items-center gap-2 text-sm">
                <a href={link} target="_blank" rel="noopener noreferrer nofollow"
                   className="text-primary hover:underline truncate flex-1">{link}</a>
                <button type="button" onClick={() => setSourceLinks(sourceLinks.filter(l => l !== link))}
                  className="text-muted-foreground hover:text-destructive">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={newSourceLink} onChange={e => setNewSourceLink(e.target.value)}
              placeholder="https://…" disabled={isLoading}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addLink(newSourceLink, sourceLinks, setSourceLinks, () => setNewSourceLink(''), true);
                }
              }} />
            <Button type="button" variant="outline" size="icon" disabled={isLoading}
              onClick={() => addLink(newSourceLink, sourceLinks, setSourceLinks, () => setNewSourceLink(''), true)}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/50 p-3">
          <div>
            <Label htmlFor="needsReview">Needs review</Label>
            <p className="text-xs text-muted-foreground">
              Flags the record as incomplete. Clear it once the affiliation and classification are right.
            </p>
          </div>
          <Switch id="needsReview" checked={needsReview} onCheckedChange={setNeedsReview} disabled={isLoading} />
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isLoading}>Cancel</Button>
        <Button type="submit" disabled={isLoading}>
          {isLoading
            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</>
            : researcherId ? 'Update researcher' : 'Create researcher'}
        </Button>
      </div>
    </form>
  );
}
