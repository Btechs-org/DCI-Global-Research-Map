import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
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
import { Loader2, X, Plus, AlertCircle } from 'lucide-react';
import { MultiSelectFilter } from '@/components/MultiSelectFilter';
import { AsyncCombobox, type AsyncOption } from '@/components/AsyncCombobox';
import { TopicCombobox, type SelectedTopic } from '@/components/TopicCombobox';
import {
  fetchLookups, fetchEditRecord, saveEntity, searchPlaces, type Lookup,
} from '@/lib/taxonomy';

interface EntityFormProps {
  /** Id of the entity being edited, or null to create one. */
  entityId: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}

/**
 * Edits an organisation in terms of the relational model. The pre-taxonomy
 * fields (Category, Type, Risk Level, Tags, free-text Country and Headquarters)
 * are not shown; save_entity() derives the legacy columns until Phase E drops
 * them.
 */
export function EntityForm({ entityId, onSuccess, onCancel }: EntityFormProps) {
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(entityId === null);

  const [form, setForm] = useState({
    name: '', description: '', latitude: '', longitude: '',
    city: '', addressLine: '', stateRegion: '', postalCode: '',
    founded: '', employees: '', logo: '',
  });
  const [place, setPlace] = useState<AsyncOption | null>(null);
  const [contributorType, setContributorType] = useState('');
  const [activity, setActivity] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [topics, setTopics] = useState<SelectedTopic[]>([]);
  const [newTopics, setNewTopics] = useState<string[]>([]);
  const [needsReview, setNeedsReview] = useState(false);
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

  // One read for the record and every join row, so what renders is exactly
  // what save_entity() will replace.
  useEffect(() => {
    if (!entityId) return;
    let alive = true;
    fetchEditRecord('organization', entityId)
      .then(d => {
        if (!alive) return;
        const r = d.record;
        setForm({
          name: r.name ?? '',
          description: r.description ?? '',
          latitude: r.latitude != null ? String(r.latitude) : '',
          longitude: r.longitude != null ? String(r.longitude) : '',
          city: r.city ?? '',
          addressLine: r.address_line ?? '',
          stateRegion: r.state_region ?? '',
          postalCode: r.postal_code ?? '',
          founded: r.founded != null ? String(r.founded) : '',
          employees: r.employees ?? '',
          logo: r.logo ?? '',
        });
        setPlace(d.place ? { value: d.place.id, label: d.place.name } : null);
        setContributorType(r.contributor_type_id ?? '');
        setActivity(d.activity_id ?? '');
        setCategories(d.category_ids ?? []);
        setTopics(d.topics ?? []);
        setNeedsReview(!!r.needs_review);
        setSourceLinks(Array.isArray(r.source_links) ? r.source_links : []);
        setReady(true);
      })
      .catch(e => { if (alive) setLoadError(e.message ?? 'Could not load this record.'); });
    return () => { alive = false; };
  }, [entityId]);

  const lookupPlaces = useCallback(
    async (q: string): Promise<AsyncOption[]> =>
      (await searchPlaces(q, 10)).map(p => ({ value: p.id, label: p.name, hint: p.continent })),
    [],
  );

  /** Fill an empty pin from the country centre, the way admin review does. */
  async function pickPlace(o: AsyncOption | null) {
    setPlace(o);
    if (!o) return;
    const { data } = await supabase.from('places').select('latitude, longitude').eq('id', o.value).maybeSingle();
    if (data?.latitude == null) return;
    setForm(f => (f.latitude ? f : { ...f, latitude: String(data.latitude), longitude: String(data.longitude) }));
  }

  function addSourceLink() {
    const v = newSourceLink.trim();
    if (!v || sourceLinks.includes(v)) return;
    try {
      const u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
    } catch {
      toast({ title: 'Not a valid link', description: 'Use a full http:// or https:// URL.', variant: 'destructive' });
      return;
    }
    setSourceLinks([...sourceLinks, v]);
    setNewSourceLink('');
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.name.trim().length < 2) {
      toast({ title: 'Name is required', variant: 'destructive' });
      return;
    }
    setIsLoading(true);
    try {
      await saveEntity(entityId, {
        name: form.name.trim(),
        description: form.description,
        latitude: form.latitude === '' ? null : Number(form.latitude),
        longitude: form.longitude === '' ? null : Number(form.longitude),
        contributor_type_id: contributorType || null,
        place_id: place?.value ?? null,
        city: form.city.trim() || null,
        address_line: form.addressLine.trim() || null,
        state_region: form.stateRegion.trim() || null,
        postal_code: form.postalCode.trim() || null,
        founded: form.founded || null,
        employees: form.employees.trim() || null,
        logo: form.logo.trim() || null,
        source_links: sourceLinks,
        needs_review: needsReview,
        category_ids: categories,
        activity_id: activity || null,
        topic_slugs: topics.map(t => t.slug),
        new_topics: newTopics,
      });
      toast({ title: entityId ? 'Institution updated' : 'Institution created' });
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
          <Label htmlFor="contributorType">Contributor type</Label>
          <Select value={contributorType} onValueChange={setContributorType} disabled={isLoading}>
            <SelectTrigger id="contributorType"><SelectValue placeholder="Not set" /></SelectTrigger>
            <SelectContent>
              {lookups.contributorTypes.map(t => (
                <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
      </div>

      <div className="space-y-4 pt-4 border-t border-border/50">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Country</Label>
            <AsyncCombobox
              value={place}
              onChange={pickPlace}
              search={lookupPlaces}
              placeholder="Search countries…"
              prompt="Type to search."
            />
            <p className="text-xs text-muted-foreground">
              Continent and region follow from this.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="city">City</Label>
            <Input id="city" value={form.city} onChange={e => set('city')(e.target.value)} disabled={isLoading} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="addressLine">Street address</Label>
            <Input id="addressLine" value={form.addressLine} onChange={e => set('addressLine')(e.target.value)} disabled={isLoading} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="postalCode">Postal code</Label>
            <Input id="postalCode" value={form.postalCode} onChange={e => set('postalCode')(e.target.value)} disabled={isLoading} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="stateRegion">State / province</Label>
            <Input id="stateRegion" value={form.stateRegion} onChange={e => set('stateRegion')(e.target.value)} disabled={isLoading} />
          </div>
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
      </div>

      <div className="space-y-4 pt-4 border-t border-border/50">
        <div className="space-y-2">
          <Label htmlFor="description">Description</Label>
          <Textarea id="description" rows={4} value={form.description}
            onChange={e => set('description')(e.target.value)} disabled={isLoading} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="founded">Founded</Label>
            <Input id="founded" value={form.founded} onChange={e => set('founded')(e.target.value)}
              placeholder="e.g. 1842" disabled={isLoading} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="employees">Size</Label>
            <Input id="employees" value={form.employees} onChange={e => set('employees')(e.target.value)}
              placeholder="e.g. 200-500" disabled={isLoading} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="logo">Logo URL</Label>
            <Input id="logo" value={form.logo} onChange={e => set('logo')(e.target.value)}
              placeholder="https://…" disabled={isLoading} />
          </div>
        </div>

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
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSourceLink(); } }} />
            <Button type="button" variant="outline" size="icon" onClick={addSourceLink} disabled={isLoading}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/50 p-3">
          <div>
            <Label htmlFor="needsReview">Needs review</Label>
            <p className="text-xs text-muted-foreground">
              Flags the record as incomplete. Clear it once the classification and place are right.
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
            : entityId ? 'Update institution' : 'Create institution'}
        </Button>
      </div>
    </form>
  );
}
