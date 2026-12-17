import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Check, ChevronsUpDown, Loader2, Plus, Sparkles, X } from "lucide-react";
import { searchTopics } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

export interface SelectedTopic { slug: string; label: string }

interface Props {
  /** Topics that already exist in the approved vocabulary. */
  selected: SelectedTopic[];
  /** Labels the submitter typed that don't exist yet. */
  proposed: string[];
  onChange: (selected: SelectedTopic[], proposed: string[]) => void;
  maxSelected?: number;
  maxProposed?: number;
  disabled?: boolean;
}

/** Same normalisation the database uses, so the UI and slugify() agree. */
function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
}

/**
 * Research Interests, Google Scholar style: type to match existing topics, or
 * propose a new one. A proposed topic is held as plain text until an
 * administrator publishes the submission, so nothing typed here enters the
 * shared vocabulary at submit time.
 */
export function TopicCombobox({
  selected, proposed, onChange, maxSelected = 20, maxProposed = 5, disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ slug: string; label: string; source: string; usage_count: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await searchTopics(query.trim(), 10);
        if (seq.current === mine) setResults(r);
      } catch {
        if (seq.current === mine) setResults([]);
      } finally {
        if (seq.current === mine) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, open]);

  const typed = query.trim();
  const typedSlug = slugify(typed);

  const alreadyChosen =
    selected.some(s => s.slug === typedSlug) ||
    proposed.some(p => slugify(p) === typedSlug);

  // Only offer to create when nothing existing matches the normalised form —
  // "Bitcoin", "bitcoin" and "  BITCOIN " must not become three topics.
  const canPropose =
    typed.length >= 2 && typed.length <= 80 && !alreadyChosen &&
    !results.some(r => r.slug === typedSlug) &&
    proposed.length < maxProposed;

  function add(t: SelectedTopic) {
    if (selected.length >= maxSelected || selected.some(s => s.slug === t.slug)) return;
    onChange([...selected, t], proposed);
    setQuery("");
    inputRef.current?.focus();
  }

  function addProposed(label: string) {
    onChange(selected, [...proposed, label]);
    setQuery("");
    inputRef.current?.focus();
  }

  const total = selected.length + proposed.length;

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className={cn("w-full justify-between font-normal", total === 0 && "text-muted-foreground")}
          >
            <span className="truncate">
              {total === 0 ? "Start typing to find or add a topic" : `${total} topic${total > 1 ? "s" : ""} selected`}
            </span>
            <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          className={cn(
            "w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0 flex flex-col overflow-hidden",
            "max-h-[var(--radix-popover-content-available-height)]",
          )}
          align="start"
        >
          <Command shouldFilter={false} className="flex flex-col overflow-hidden">
            <CommandInput ref={inputRef} placeholder="e.g. Lightning Network" value={query} onValueChange={setQuery} />
            <CommandList className="flex-1 min-h-0 dropdown-scroll">
              {loading && (
                <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching…
                </div>
              )}
              {!loading && results.length === 0 && !canPropose && (
                <CommandEmpty>{typed ? "No matching topic." : "Type to search topics."}</CommandEmpty>
              )}

              {results.length > 0 && (
                <CommandGroup heading="Existing topics">
                  {results.map(r => {
                    const on = selected.some(s => s.slug === r.slug);
                    return (
                      <CommandItem key={r.slug} value={r.slug} onSelect={() => add({ slug: r.slug, label: r.label })}>
                        <Check className={cn("mr-2 h-4 w-4", on ? "opacity-100" : "opacity-0")} />
                        <span className="flex-1 truncate">{r.label}</span>
                        {r.usage_count > 0 && (
                          <span className="ml-2 text-xs font-mono text-muted-foreground">{r.usage_count}</span>
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {canPropose && (
                <CommandGroup heading="Add a new topic">
                  <CommandItem value={`__new__${typed}`} onSelect={() => addProposed(typed)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add “{typed}”
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {total > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map(t => (
            <Badge key={t.slug} variant="secondary" className="gap-1 pr-1">
              {t.label}
              <button
                type="button"
                aria-label={`Remove ${t.label}`}
                onClick={() => onChange(selected.filter(s => s.slug !== t.slug), proposed)}
                className="rounded-full p-0.5 hover:bg-background/60"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
          {proposed.map(p => (
            <Badge key={`new-${p}`} variant="outline" className="gap-1 pr-1 border-primary/40 text-primary">
              <Sparkles className="h-3 w-3" />
              {p}
              <button
                type="button"
                aria-label={`Remove ${p}`}
                onClick={() => onChange(selected, proposed.filter(x => x !== p))}
                className="rounded-full p-0.5 hover:bg-background/60"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {proposed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          New topics are reviewed by an administrator before they appear in public filters.
        </p>
      )}
    </div>
  );
}
