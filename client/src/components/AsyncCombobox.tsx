import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Check, ChevronsUpDown, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface AsyncOption {
  /** Stable key written to the database — a place id, an entity id. */
  value: string;
  label: string;
  /** Secondary line: a continent, a country. */
  hint?: string | null;
}

interface Props {
  id?: string;
  /** Currently chosen option, or a free-text value when `allowFreeText`. */
  value: AsyncOption | null;
  onChange: (next: AsyncOption | null) => void;
  search: (q: string) => Promise<AsyncOption[]>;
  placeholder?: string;
  /** Shown inside the dropdown before anything is typed. */
  prompt?: string;
  emptyText?: string;
  /**
   * Offer "Use «typed text»" when nothing matches. Used for affiliations: an
   * unrecognised institution is kept as free text for an admin to resolve.
   * Free-text picks carry value ''.
   */
  allowFreeText?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Single-select combobox backed by a debounced async lookup. cmdk's built-in
 * filtering is off (`shouldFilter={false}`): the server already decided what
 * matches, and re-filtering would hide results whose label differs from the
 * query.
 */
export function AsyncCombobox({
  id, value, onChange, search, placeholder = "Search…", prompt, emptyText = "No matches.",
  allowFreeText, disabled, className,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<AsyncOption[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const results = await search(q);
        // A slower earlier request must not overwrite a newer one.
        if (seq.current === mine) setOptions(results);
      } catch {
        if (seq.current === mine) setOptions([]);
      } finally {
        if (seq.current === mine) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, search]);

  const exact = options.some(o => o.label.toLowerCase() === query.trim().toLowerCase());
  const canPropose = allowFreeText && query.trim().length >= 2 && !exact;

  function pick(o: AsyncOption | null) {
    onChange(o);
    setOpen(false);
    setQuery("");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground", className)}
        >
          <span className="truncate">{value ? value.label : placeholder}</span>
          <span className="flex items-center gap-1 shrink-0">
            {value && (
              <span
                role="button"
                tabIndex={0}
                aria-label="Clear"
                onClick={e => { e.stopPropagation(); onChange(null); }}
                onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); onChange(null); } }}
                className="rounded p-0.5 hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0 flex flex-col overflow-hidden",
          "max-h-[var(--radix-popover-content-available-height)]",
        )}
        align="start"
      >
        <Command shouldFilter={false} className="flex flex-col overflow-hidden">
          <CommandInput placeholder={placeholder} value={query} onValueChange={setQuery} />
          <CommandList className="flex-1 min-h-0 dropdown-scroll">
            {loading && (
              <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching…
              </div>
            )}
            {!loading && options.length === 0 && !canPropose && (
              <CommandEmpty>{query.trim() ? emptyText : (prompt ?? emptyText)}</CommandEmpty>
            )}
            {options.length > 0 && (
              <CommandGroup>
                {options.map(o => (
                  <CommandItem key={o.value || o.label} value={o.value || o.label} onSelect={() => pick(o)}>
                    <Check className={cn("mr-2 h-4 w-4", value?.value === o.value ? "opacity-100" : "opacity-0")} />
                    <span className="flex-1 truncate">{o.label}</span>
                    {o.hint && <span className="ml-2 text-xs text-muted-foreground truncate">{o.hint}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {canPropose && (
              <CommandGroup heading="Not listed">
                <CommandItem
                  value={`__free__${query}`}
                  onSelect={() => pick({ value: "", label: query.trim() })}
                >
                  Use “{query.trim()}”
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
