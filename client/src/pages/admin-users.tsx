import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import {
  Users, UserPlus, ArrowLeft, Loader2, Crown, ShieldCheck, ShieldOff, KeyRound,
  Trash2, Copy, Check, AlertCircle, MailCheck, Clock,
} from "lucide-react";

interface ManagedUser {
  id: string;
  email: string | null;
  full_name: string | null;
  role: "owner" | "admin" | "editor" | "viewer";
  is_active: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed: boolean;
}

const ROLE_HELP: Record<string, string> = {
  admin: "Reviews submissions and recommends them. Cannot publish or manage users.",
  editor: "Reserved for future use. Currently grants nothing beyond viewer.",
  viewer: "Can sign in but has no admin capabilities.",
};

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

export default function AdminUsers() {
  const { toast } = useToast();
  const { session, user: me } = useAuth();
  const queryClient = useQueryClient();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"admin" | "editor" | "viewer">("admin");
  // Default on: custom SMTP is configured. Unticking uses generateLink, which
  // returns a one-time link without sending mail, for when an invitation does
  // not arrive or the link should be handed over privately.
  const [sendEmail, setSendEmail] = useState(true);
  const [actionLink, setActionLink] = useState<{ email: string; link: string; kind: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<ManagedUser | null>(null);

  /** All privileged calls carry the caller's JWT; the server re-verifies it. */
  async function api(path: string, init: RequestInit = {}) {
    const res = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session?.access_token ?? ""}`,
        ...(init.headers ?? {}),
      },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `Request failed (${res.status})`);
    return body;
  }

  const { data: users = [], isLoading, error } = useQuery<ManagedUser[]>({
    queryKey: ["users"],
    queryFn: () => api("/api/users"),
    enabled: !!session?.access_token,
  });

  const invite = useMutation({
    mutationFn: () => api("/api/users/invite", {
      method: "POST",
      body: JSON.stringify({ email: email.trim(), role, full_name: fullName.trim() || null, send: sendEmail }),
    }),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setInviteOpen(false);
      if (data.action_link && !data.emailed) {
        setActionLink({ email: email.trim(), link: data.action_link, kind: "invitation" });
      } else {
        toast({ title: "Invitation sent", description: `${email.trim()} will receive a link to set their password.` });
      }
      setEmail(""); setFullName(""); setRole("admin");
    },
    onError: (e: any) => toast({ title: "Could not invite", description: e.message, variant: "destructive" }),
  });

  const resetTwoStep = useMutation({
    mutationFn: (u: ManagedUser) => api(`/api/users/${u.id}/two-step`, { method: "DELETE" }),
    onSuccess: (data: any, u) => toast({
      title: data.removed ? "Two-step sign-in reset" : "Nothing to reset",
      description: data.removed
        ? `${u.email} will set it up again at their next sign-in.`
        : `${u.email} has not set up two-step sign-in.`,
    }),
    onError: (e: any) => toast({ title: "Could not reset two-step sign-in", description: e.message, variant: "destructive" }),
  });

  const resetPassword = useMutation({
    mutationFn: (u: ManagedUser) => api(`/api/users/${u.id}/reset-password`, { method: "POST" }),
    onSuccess: (data: any, u) => {
      if (data.action_link) setActionLink({ email: u.email ?? "", link: data.action_link, kind: "password reset" });
      else toast({ title: "Reset link sent", description: `${u.email} will receive a link to choose a new password.` });
    },
    onError: (e: any) => toast({ title: "Could not create reset link", description: e.message, variant: "destructive" }),
  });

  const patchUser = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, any> }) =>
      api(`/api/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      toast({ title: "User updated" });
    },
    onError: (e: any) => toast({ title: "Could not update", description: e.message, variant: "destructive" }),
  });

  const removeUser = useMutation({
    mutationFn: (u: ManagedUser) => api(`/api/users/${u.id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setRemoving(null);
      toast({ title: "User removed" });
    },
    onError: (e: any) => toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
  });

  async function copyLink() {
    if (!actionLink) return;
    await navigator.clipboard.writeText(actionLink.link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12 mb-8">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <Link href="/admin">
                <Button variant="ghost" size="sm" className="mb-4 -ml-2">
                  <ArrowLeft className="h-4 w-4 mr-2" /> Back to Admin
                </Button>
              </Link>
              <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-4">
                Manage <span className="text-primary">Users</span>
              </h1>
              <p className="text-lg text-muted-foreground">
                Invite administrators and set what they can do
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-primary/20 bg-primary/5">
                <Crown className="h-4 w-4 text-primary" />
                <span className="text-xs font-mono text-primary">OWNER ONLY</span>
              </div>
              <Button onClick={() => setInviteOpen(true)}>
                <UserPlus className="h-4 w-4 mr-2" /> Invite user
              </Button>
            </div>
          </div>
        </div>

        <Alert className="mb-6">
          <ShieldCheck className="h-4 w-4" />
          <AlertDescription className="text-sm">
            Invited users receive a one-time link and choose their own password.
            No password is ever generated or emailed, so nothing usable is left
            sitting in an inbox. Only you can publish to the map or manage users.
          </AlertDescription>
        </Alert>

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{(error as any).message}</AlertDescription>
          </Alert>
        )}

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Accounts</CardTitle>
            <CardDescription>{users.length} {users.length === 1 ? "user" : "users"}</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="flex items-center justify-center py-12 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading…
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden md:table-cell">Status</TableHead>
                    <TableHead className="hidden lg:table-cell">Last sign-in</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map(u => {
                    const isMe = u.id === me?.id;
                    const isOwnerRow = u.role === "owner";
                    return (
                      <TableRow key={u.id}>
                        <TableCell>
                          <div className="font-medium flex items-center gap-2">
                            {u.email}
                            {isMe && <Badge variant="outline" className="text-xs font-mono">you</Badge>}
                          </div>
                          {u.full_name && (
                            <div className="text-xs text-muted-foreground">{u.full_name}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          {isOwnerRow ? (
                            <Badge variant="outline" className="font-mono text-xs border-primary/30 bg-primary/10 text-primary">
                              <Crown className="h-3 w-3 mr-1" /> owner
                            </Badge>
                          ) : (
                            <Select
                              value={u.role}
                              onValueChange={v => patchUser.mutate({ id: u.id, patch: { role: v } })}
                            >
                              <SelectTrigger className="h-8 w-[110px] text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="admin">admin</SelectItem>
                                <SelectItem value="editor">editor</SelectItem>
                                <SelectItem value="viewer">viewer</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {!u.is_active ? (
                            <Badge variant="outline" className="text-xs border-destructive/30 bg-destructive/10 text-destructive">
                              disabled
                            </Badge>
                          ) : u.confirmed ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                              <MailCheck className="h-3.5 w-3.5" /> active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                              <Clock className="h-3.5 w-3.5" /> invited
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">
                          {fmt(u.last_sign_in_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          {isOwnerRow ? (
                            <span className="text-xs text-muted-foreground pr-2">protected</span>
                          ) : (
                            <div className="flex items-center justify-end gap-1">
                              <Button size="sm" variant="ghost" title="Send password reset link"
                                onClick={() => resetPassword.mutate(u)}
                                disabled={resetPassword.isPending}>
                                <KeyRound className="h-3.5 w-3.5" />
                              </Button>
                              <Button size="sm" variant="ghost" title="Reset two-step sign-in (lost phone)"
                                onClick={() => resetTwoStep.mutate(u)}
                                disabled={resetTwoStep.isPending}>
                                <ShieldOff className="h-3.5 w-3.5" />
                              </Button>
                              <Button size="sm" variant="ghost"
                                onClick={() => patchUser.mutate({ id: u.id, patch: { is_active: !u.is_active } })}>
                                {u.is_active ? "Disable" : "Enable"}
                              </Button>
                              <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive"
                                onClick={() => setRemoving(u)}>
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </main>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Invite a user</DialogTitle>
            <DialogDescription>
              They receive a one-time link and set their own password. The link expires.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Email</Label>
              <Input type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="colleague@btechs.io" />
            </div>
            <div className="space-y-2">
              <Label>Name</Label>
              <Input value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Optional" />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={role} onValueChange={v => setRole(v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">admin</SelectItem>
                  <SelectItem value="editor">editor</SelectItem>
                  <SelectItem value="viewer">viewer</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{ROLE_HELP[role]}</p>
            </div>
            <div className="rounded-md border border-border/50 bg-muted/30 p-3 space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={sendEmail}
                  onChange={e => setSendEmail(e.target.checked)}
                />
                <span className="text-sm">
                  Email the invitation
                  <span className="block text-xs text-muted-foreground">
                    Sent via your configured SMTP provider. Untick to get a one-time
                    link you deliver yourself — useful if an invitation does not
                    arrive, or when you would rather not send it by email.
                  </span>
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
              <Button onClick={() => invite.mutate()} disabled={invite.isPending || !email.trim()}>
                {invite.isPending
                  ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…</>
                  : <><UserPlus className="h-4 w-4 mr-2" /> Send invitation</>}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* One-time link, shown when email delivery is not configured */}
      <Dialog open={!!actionLink} onOpenChange={o => !o && setActionLink(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Share this {actionLink?.kind} link</DialogTitle>
            <DialogDescription>
              Email delivery isn't configured yet, so send this to {actionLink?.email} yourself.
            </DialogDescription>
          </DialogHeader>
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              Treat this like a password. It grants access to whoever opens it first.
              Send it over a private channel, and never paste it into a shared document.
            </AlertDescription>
          </Alert>
          <div className="rounded-md border border-border/50 bg-muted/40 p-3">
            <code className="text-xs break-all">{actionLink?.link}</code>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setActionLink(null)}>Done</Button>
            <Button onClick={copyLink}>
              {copied ? <><Check className="h-4 w-4 mr-2" /> Copied</> : <><Copy className="h-4 w-4 mr-2" /> Copy link</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removing} onOpenChange={o => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their account is deleted permanently and they lose access immediately.
              To keep their review history intact, disable the account instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => removing && removeUser.mutate(removing)}>
              Remove permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
