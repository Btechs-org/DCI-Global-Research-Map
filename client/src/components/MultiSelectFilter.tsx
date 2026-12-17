import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * An option label that reveals itself on hover when it doesn't fit. The filter
 * dropdowns are narrow so all five fit on one row, which clips the longer
 * category names. Overflow is measured on hover, so short labels never get a
 * tooltip.
 */
function OptionLabel({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>
        <span
          ref={ref}
          className="flex-1 truncate"
          onMouseEnter={() => {
            const el = ref.current;
            if (el) setClipped(el.scrollWidth > el.clientWidth);
          }}
        >
          {text}
        </span>
      </TooltipTrigger>
      {clipped && (
        // Above the popover, and to the side so it never covers the row
        // you are about to click.
        <TooltipContent side="right" align="center" className="z-[60] max-w-xs">
          {text}
        </TooltipContent>
      )}
    </Tooltip>
  );
}

export interface MultiSelectOption {
  slug: string;
  label: string;
  count?: number;
  color?: string;
}

interface Props {
  label: string;
  icon?: React.ReactNode;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  /** Show a search box inside the dropdown. Worth it once a list grows. */
  searchable?: boolean;
  className?: string;
  /** Widen the dropdown where labels are long, e.g. on the submission form. */
  contentClassName?: string;
}

/**
 * Multi-select in a dropdown. Radix Select is single-value only, so this is
 * Popover + Command, which also gives keyboard navigation and a search box for
 * longer lists.
 */
export function MultiSelectFilter({
  label, icon, options, selected, onChange, searchable, className, contentClassName,
}: Props) {
  const [open, setOpen] = useState(false);

  const toggle = (slug: string) =>
    onChange(selected.includes(slug) ? selected.filter(s => s !== slug) : [...selected, slug]);

  const summary =
    selected.length === 0 ? label
    : selected.length === 1 ? (options.find(o => o.slug === selected[0])?.label ?? label)
    : `${label} · ${selected.length}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn(
            "justify-between font-normal",
            selected.length > 0 && "border-primary/50 text-foreground",
            className,
          )}
        >
          <span className="flex items-center gap-2 truncate">
            {icon}
            <span className="truncate">{summary}</span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {selected.length > 0 && (
              <span
                role="button"
                tabIndex={0}
                aria-label={`Clear ${label}`}
                onClick={e => { e.stopPropagation(); onChange([]); }}
                onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); onChange([]); } }}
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
          "w-[260px] p-0 flex flex-col overflow-hidden",
          "max-h-[var(--radix-popover-content-available-height)]",
          contentClassName,
        )}
        align="start"
      >
        <Command className="flex flex-col overflow-hidden">
          {searchable && <CommandInput placeholder={`Search ${label.toLowerCase()}…`} />}
          <CommandList className="flex-1 min-h-0 dropdown-scroll">
            <CommandEmpty>No matches.</CommandEmpty>
            <CommandGroup>
              {options.map(o => {
                const on = selected.includes(o.slug);
                return (
                  <CommandItem key={o.slug} value={o.label} onSelect={() => toggle(o.slug)}>
                    <div
                      className={cn(
                        "mr-2 flex h-4 w-4 items-center justify-center rounded-sm border",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border",
                      )}
                    >
                      {on && <Check className="h-3 w-3" />}
                    </div>
                    {o.color && (
                      <span
                        className="mr-2 h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: o.color }}
                      />
                    )}
                    <OptionLabel text={o.label} />
                    {o.count !== undefined && (
                      <span className="ml-2 text-xs font-mono text-muted-foreground">{o.count}</span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
