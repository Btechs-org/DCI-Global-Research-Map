import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ExternalLink, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Paper } from '@/lib/papers';

// Display

interface PaperLinkProps {
  paper: Paper;
  className?: string;
  /** Show a small external-link glyph after linked titles. */
  showIcon?: boolean;
}

/**
 * A paper title, linked when there is a URL for it. A linked one always carries
 * rel="noopener": these URLs are submitter-supplied.
 */
export function PaperLink({ paper, className, showIcon }: PaperLinkProps) {
  if (!paper.url) {
    return <span className={cn('text-muted-foreground', className)}>{paper.title}</span>;
  }
  return (
    <a
      href={paper.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={cn('text-primary hover:underline inline-flex items-baseline gap-1.5', className)}
    >
      <span>{paper.title}</span>
      {showIcon && <ExternalLink className="h-3 w-3 shrink-0 self-center" />}
    </a>
  );
}

interface PaperListProps {
  papers: Paper[];
  /** Cap the number shown, with a "+n more" line. */
  limit?: number;
  numbered?: boolean;
  className?: string;
}

export function PaperList({ papers, limit, numbered, className }: PaperListProps) {
  if (!papers.length) return null;
  const shown = limit ? papers.slice(0, limit) : papers;
  const hidden = papers.length - shown.length;

  return (
    <ul className={cn('space-y-2', className)}>
      {shown.map((p, i) => (
        <li key={`${p.title}-${i}`} className="text-sm flex gap-3">
          {numbered && (
            <span className="font-mono text-xs text-primary/60 pt-0.5 shrink-0">
              {String(i + 1).padStart(2, '0')}
            </span>
          )}
          <PaperLink paper={p} showIcon />
        </li>
      ))}
      {hidden > 0 && (
        <li className="text-xs text-muted-foreground/70">+{hidden} more</li>
      )}
    </ul>
  );
}

// Editing

interface PaperEditorProps {
  papers: Paper[];
  onChange: (next: Paper[]) => void;
  disabled?: boolean;
  max?: number;
  /** Rendered above the rows. Omit when the caller supplies its own. */
  label?: string;
  help?: string;
}

/**
 * Title-and-link rows, shared by the public form and the admin form. The link
 * is optional: a paper you can name but not link to is still worth listing.
 */
export function PaperEditor({
  papers, onChange, disabled, max = 20, label, help,
}: PaperEditorProps) {
  const update = (i: number, patch: Partial<Paper>) =>
    onChange(papers.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));

  const badUrl = (url: string | null) =>
    !!url && url.trim() !== '' && !/^https?:\/\//i.test(url.trim());

  return (
    <div className="space-y-2">
      {label && <Label>{label}</Label>}

      {papers.length > 0 && (
        <div className="space-y-2">
          {papers.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-start">
              <Input
                value={p.title}
                onChange={e => update(i, { title: e.target.value })}
                placeholder="Paper title"
                disabled={disabled}
                aria-label={`Paper ${i + 1} title`}
              />
              <div>
                <Input
                  value={p.url ?? ''}
                  onChange={e => update(i, { url: e.target.value || null })}
                  placeholder="https://… (optional)"
                  disabled={disabled}
                  aria-label={`Paper ${i + 1} link`}
                  className={cn(badUrl(p.url) && 'border-destructive')}
                />
                {badUrl(p.url) && (
                  <p className="text-xs text-destructive mt-1">Needs to start with http:// or https://</p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                aria-label={`Remove paper ${i + 1}`}
                onClick={() => onChange(papers.filter((_, idx) => idx !== i))}
                className="text-muted-foreground hover:text-destructive"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || papers.length >= max}
        onClick={() => onChange([...papers, { title: '', url: null }])}
      >
        <Plus className="h-4 w-4 mr-1.5" />
        Add a paper
      </Button>

      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}
