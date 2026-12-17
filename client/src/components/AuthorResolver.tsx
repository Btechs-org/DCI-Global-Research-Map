/**
 * Resolve the author list on a submitted paper, in review.
 *
 * A work submission stores its authors in two columns: work_author_ids for
 * people picked off the map and work_author_names for typed names.
 * work_authors.researcher_id is NOT NULL, so publish_work_submission() refuses
 * while any typed name remains.
 *
 * Each typed name can be matched to an existing researcher, turned into a new
 * researcher record, or dropped. The result is one ordered list of researcher
 * ids, which becomes work_authors.author_order.
 *
 * Order is editable because the two arrays do not preserve the interleaving,
 * and author order is a claim about credit.
 */
import { useCallback, useState } from "react";
import { AsyncCombobox, type AsyncOption } from "@/components/AsyncCombobox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ChevronUp, ChevronDown, X, UserPlus, Loader2, AlertCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { searchResearchers } from "@/lib/taxonomy";
import { useToast } from "@/hooks/use-toast";

export interface ResolvedAuthor {
  /** The researcher id. Null means still an unresolved typed name. */
  id: string | null;
  name: string;
  /** How this row entered the list — picked by the contributor, or typed. */
  origin: "picked" | "typed";
  /** Set when this review created the researcher record. */
  createdHere?: boolean;
  /** Set when this review matched a typed name to an existing researcher. */
  matchedHere?: boolean;
}

export const unresolvedCount = (authors: ResolvedAuthor[]) =>
  authors.filter(a => !a.id).length;

export function AuthorResolver({
  value,
  onChange,
  disabled,
}: {
  value: ResolvedAuthor[];
  onChange: (next: ResolvedAuthor[]) => void;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const [creating, setCreating] = useState<number | null>(null);

  const usedIds = value.map(a => a.id).filter(Boolean) as string[];

  const search = useCallback(async (q: string): Promise<AsyncOption[]> => {
    const rows = await searchResearchers(q);
    return rows
      // Somebody already credited must not be offered again: two rows with
      // the same researcher_id would collide in work_authors.
      .filter(r => !usedIds.includes(r.id))
      .map(r => ({
        value: r.id,
        label: r.name,
        hint: r.current_affiliation ?? r.country ?? null,
      }));
  }, [usedIds.join(",")]);

  function patch(index: number, next: Partial<ResolvedAuthor>) {
    onChange(value.map((a, i) => (i === index ? { ...a, ...next } : a)));
  }

  function remove(index: number) {
    onChange(value.filter((_, i) => i !== index));
  }

  function move(index: number, delta: -1 | 1) {
    const to = index + delta;
    if (to < 0 || to >= value.length) return;
    const next = [...value];
    [next[index], next[to]] = [next[to], next[index]];
    onChange(next);
  }

  function match(index: number, option: AsyncOption | null) {
    if (!option?.value) return;
    if (usedIds.includes(option.value)) {
      toast({
        title: "Already credited",
        description: `${option.label} is on this paper's author list already.`,
        variant: "destructive",
      });
      return;
    }
    patch(index, { id: option.value, name: option.label, matchedHere: true });
  }

  /**
   * Create a researcher from the typed name. The function reuses an existing
   * researcher when the name already matches one, and reports whether it
   * created or matched.
   */
  async function create(index: number) {
    const row = value[index];
    if (!row || row.id) return;
    setCreating(index);
    try {
      const { data, error } = await supabase.rpc("create_researcher_for_authorship", {
        p_name: row.name,
      });
      if (error) throw error;
      const res = data as { id: string; name: string; created: boolean };
      patch(index, {
        id: res.id,
        name: res.name,
        createdHere: res.created,
        matchedHere: !res.created,
      });
      toast({
        title: res.created ? "Researcher added" : "Matched an existing researcher",
        description: res.created
          ? `${res.name} was created with a name only and flagged for review — add a country and coordinates on the Researchers tab so they appear on the map.`
          : `${res.name} was already on the map and has been linked instead of duplicated.`,
      });
    } catch (e: any) {
      toast({ title: "Could not add researcher", description: e.message, variant: "destructive" });
    } finally {
      setCreating(null);
    }
  }

  const pending = unresolvedCount(value);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Label>Authors</Label>
        <span className="text-xs text-muted-foreground">
          {value.length} credited{pending > 0 && `, ${pending} unresolved`}
        </span>
      </div>

      {value.length === 0 && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            No authors credited. A paper cannot be published without at least one —
            it is reached through its authors, so with none it would sit on the map
            unlinked to anybody.
          </AlertDescription>
        </Alert>
      )}

      <ol className="space-y-2">
        {value.map((a, i) => (
          <li
            key={`${a.id ?? "typed"}-${a.name}-${i}`}
            className={`rounded-lg border p-3 space-y-2 ${
              a.id ? "border-border/60 bg-card/40" : "border-amber-500/40 bg-amber-500/5"
            }`}
          >
            <div className="flex items-start gap-2">
              <span className="font-mono text-xs text-muted-foreground pt-1 w-5 shrink-0">
                {i + 1}.
              </span>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium break-words">{a.name}</span>
                  {a.id ? (
                    a.createdHere ? (
                      <Badge variant="outline" className="text-[10px] border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
                        added, needs detail
                      </Badge>
                    ) : a.matchedHere ? (
                      <Badge variant="outline" className="text-[10px] border-sky-500/30 text-sky-600 dark:text-sky-400">
                        matched
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px]">on the map</Badge>
                    )
                  ) : (
                    <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-400">
                      not on the map
                    </Badge>
                  )}
                  {a.origin === "typed" && !a.matchedHere && !a.createdHere && (
                    <span className="text-[10px] text-muted-foreground">typed by submitter</span>
                  )}
                </div>

                {!a.id && (
                  <div className="space-y-2 pt-1">
                    <AsyncCombobox
                      value={null}
                      onChange={o => match(i, o)}
                      search={search}
                      placeholder="Match to a researcher on the map…"
                      prompt="Type part of the name."
                      emptyText="Nobody by that name is on the map."
                      disabled={disabled || creating === i}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => create(i)}
                      disabled={disabled || creating === i}
                    >
                      {creating === i
                        ? <><Loader2 className="h-3 w-3 mr-1.5 animate-spin" /> Adding…</>
                        : <><UserPlus className="h-3 w-3 mr-1.5" /> Add &ldquo;{a.name}&rdquo; as a researcher</>}
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-0.5 shrink-0">
                <Button
                  type="button" variant="ghost" size="icon" className="h-6 w-6"
                  onClick={() => move(i, -1)} disabled={disabled || i === 0}
                  aria-label={`Move ${a.name} earlier`}
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button" variant="ghost" size="icon" className="h-6 w-6"
                  onClick={() => move(i, 1)} disabled={disabled || i === value.length - 1}
                  aria-label={`Move ${a.name} later`}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button" variant="ghost" size="icon" className="h-6 w-6"
                  onClick={() => remove(i)} disabled={disabled}
                  aria-label={`Remove ${a.name} from the author list`}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>

      {pending > 0 && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            {pending === 1 ? "One author is" : `${pending} authors are`} not on the map yet.
            Match {pending === 1 ? "them" : "each"} to an existing researcher, add{" "}
            {pending === 1 ? "them" : "them"} as a new one, or remove{" "}
            {pending === 1 ? "them" : "them"} from the credit list. Publishing is blocked
            until none are left, because a published paper can only link to researchers
            who exist.
          </AlertDescription>
        </Alert>
      )}

      <p className="text-xs text-muted-foreground">
        Order is the credit order and is saved with the paper. The submission stores
        picked and typed authors separately, so the original sequence is not preserved —
        check it against the paper before publishing.
      </p>
    </div>
  );
}
