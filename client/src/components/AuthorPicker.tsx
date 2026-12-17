/**
 * Credit the authors of a submitted paper.
 *
 * work_authors.researcher_id is NOT NULL, so a published paper can only link to
 * researchers already on the map. Authors who are not listed are kept as plain
 * names on the submission, and a reviewer resolves them before publishing.
 *
 * Built on AsyncCombobox. The search returns the first page alphabetically when
 * nothing is typed, so the picker opens on a list.
 */
import { useCallback } from "react";
import { AsyncCombobox, type AsyncOption } from "@/components/AsyncCombobox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { X, UserPlus } from "lucide-react";
import { searchResearchers } from "@/lib/taxonomy";

export interface PickedAuthor {
  /** A researcher id when they are on the map, null when typed by hand. */
  id: string | null;
  name: string;
}

export function AuthorPicker({
  authors,
  onChange,
  disabled,
}: {
  authors: PickedAuthor[];
  onChange: (next: PickedAuthor[]) => void;
  disabled?: boolean;
}) {
  const search = useCallback(async (q: string): Promise<AsyncOption[]> => {
    const rows = await searchResearchers(q);
    return rows
      /* Someone already credited should not appear again in the list —
         picking them twice would send a duplicate to work_authors. */
      .filter(r => !authors.some(a => a.id === r.id))
      .map(r => ({
        value: r.id,
        label: r.name,
        hint: r.current_affiliation ?? r.country ?? null,
      }));
  }, [authors]);

  function add(option: AsyncOption | null) {
    if (!option) return;
    const name = option.label.trim();
    if (!name) return;

    // Free-text picks arrive with value '' — that is the "not on the map" case.
    const id = option.value || null;
    const already = authors.some(a => (id ? a.id === id : a.id === null && a.name.toLowerCase() === name.toLowerCase()));
    if (already) return;

    onChange([...authors, { id, name }]);
  }

  function remove(index: number) {
    onChange(authors.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="authorSearch">Authors</Label>

      <AsyncCombobox
        id="authorSearch"
        value={null}
        onChange={add}
        search={search}
        placeholder="Search researchers on the map…"
        prompt="Start typing a name, or pick from the list."
        emptyText="Nobody by that name is on the map yet."
        allowFreeText
        disabled={disabled}
      />

      <p className="text-xs text-muted-foreground">
        Pick each author from the list. If someone is not on the map yet, type their
        name and choose the <span className="font-medium">add</span> option — a reviewer
        will link or add them before the paper is published.
      </p>

      {authors.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1">
          {authors.map((a, i) => (
            <li key={`${a.id ?? "new"}-${a.name}-${i}`}>
              <Badge
                variant={a.id ? "secondary" : "outline"}
                className="pl-2.5 pr-1 py-1 gap-1.5 font-normal"
              >
                {!a.id && <UserPlus className="h-3 w-3 text-muted-foreground" aria-hidden="true" />}
                <span>{a.name}</span>
                {!a.id && <span className="text-[10px] text-muted-foreground">new</span>}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5"
                  onClick={() => remove(i)}
                  disabled={disabled}
                  aria-label={`Remove ${a.name}`}
                >
                  <X className="h-3 w-3" />
                </Button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
