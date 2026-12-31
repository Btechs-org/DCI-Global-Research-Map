/**
 * Discussion on an institution, researcher or work. Every comment carries a
 * declared relationship to its subject, so that several connected voices
 * promoting one thing are visible as such.
 */
import { useState } from 'react';
import { CLICKABLE_SOLID } from "@/lib/interactive";
import { Link } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Loader2, Send, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  postComment, RELATIONSHIPS, type SubjectKind,
} from '@/lib/participation';
import { publicComments } from '@/lib/published';

const MAX_BODY = 5000;

function relationshipLabel(value: string): string {
  return RELATIONSHIPS.find(r => r.value === value)?.label ?? value;
}

export function CommentThread({ kind, id }: { kind: SubjectKind; id: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [body, setBody] = useState('');
  const [relationship, setRelationship] = useState('none');
  const [detail, setDetail] = useState('');

  const queryKey = ['comments', kind, id];
  const { data: comments = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => publicComments(kind, id),
  });

  const post = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('Not signed in');
      await postComment({
        kind, id, authorId: user.id, body,
        relationship, relationshipDetail: detail,
      });
    },
    onSuccess: () => {
      setBody(''); setDetail(''); setRelationship('none');
      queryClient.invalidateQueries({ queryKey });
      toast({ title: 'Comment posted' });
    },
    onError: (e: any) => toast({
      title: 'Could not post that',
      // The database messages here are written to be read by a person —
      // rate limits and eligibility both surface through this path.
      description: e?.message ?? 'Please try again.',
      variant: 'destructive',
    }),
  });

  const tooLong = body.length > MAX_BODY;
  const needsDetail = relationship === 'other' && !detail.trim();
  const canSubmit = body.trim().length >= 2 && !tooLong && !needsDetail && !post.isPending;

  return (
    <Card className="bg-card/50 border-border/50">
      <CardHeader>
        <CardTitle className="font-display flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-primary" />
          Discussion
          {comments.length > 0 && (
            <span className="font-mono text-sm text-muted-foreground">({comments.length})</span>
          )}
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-6">
        {user ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="relationship" className="text-xs">
                  Your connection to this <span className="text-destructive">*</span>
                </Label>
                <Select value={relationship} onValueChange={setRelationship}>
                  <SelectTrigger id="relationship"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RELATIONSHIPS.map(r => (
                      <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {relationship === 'other' && (
                <div className="space-y-1.5">
                  <Label htmlFor="relationshipDetail" className="text-xs">
                    Please say how <span className="text-destructive">*</span>
                  </Label>
                  <Input id="relationshipDetail" maxLength={200} value={detail}
                    onChange={e => setDetail(e.target.value)} placeholder="One line" />
                </div>
              )}
            </div>

            <Textarea
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="Add context, a correction, or a pointer to related work."
              rows={4}
            />
            <div className="flex items-center justify-between">
              <span className={`text-xs font-mono ${tooLong ? 'text-destructive' : 'text-muted-foreground'}`}>
                {body.length}/{MAX_BODY}
              </span>
              <Button onClick={() => post.mutate()} disabled={!canSubmit} size="sm"
                className={CLICKABLE_SOLID}>
                {post.isPending
                  ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Posting…</>
                  : <><Send className="mr-2 h-4 w-4" /> Post comment</>}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            <Link href="/login" className="text-primary hover:underline">Sign in</Link>
            {' '}or{' '}
            <Link href="/signup" className="text-primary hover:underline">create an account</Link>
            {' '}to join the discussion.
          </p>
        )}

        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading discussion…
          </div>
        ) : comments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No comments yet.
          </p>
        ) : (
          <ul className="space-y-4">
            {comments.map(c => (
              <li key={c.id} className="border-t border-border/30 pt-4 first:border-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="text-sm font-medium">{c.author_name}</span>
                  {c.author_is_pseudonymous && (
                    <Badge variant="outline" className="text-[10px]">pseudonymous</Badge>
                  )}
                  {c.is_mine && <Badge variant="secondary" className="text-[10px]">you</Badge>}
                  {/* Shown on every comment, including "no connection" — the
                      declaration only means something if it is always visible. */}
                  <Badge variant="outline" className="text-[10px] gap-1">
                    <ShieldCheck className="h-3 w-3" />
                    {relationshipLabel(c.relationship)}
                    {c.relationship_detail ? `: ${c.relationship_detail}` : ''}
                  </Badge>
                  <span className="text-xs text-muted-foreground font-mono ml-auto">
                    {new Date(c.created_at).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">
                  {c.body}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
