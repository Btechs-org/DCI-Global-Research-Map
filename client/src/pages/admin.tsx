import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Header } from "@/components/Header";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { searchContributors, type Contributor } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Trash2, Edit, Plus, Shield, AlertTriangle, LogOut, User, Building2, Users, Inbox, MessageSquareWarning } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { EntityForm } from "@/components/admin/EntityForm";
import { ResearcherForm } from "@/components/admin/ResearcherForm";


/**
 * Delete through the admin RPC, falling back to a direct table delete.
 * phase-h-1b revokes DELETE on these tables from `authenticated` and adds
 * delete_entity() / delete_researcher(). Before that migration the RPCs do not
 * exist; after it a direct delete affects zero rows and reports success. Trying
 * the RPC first works either side of it.
 */
async function deleteViaRpc(fn: 'delete_entity' | 'delete_researcher', id: string) {
  const { error } = await supabase.rpc(fn, { p_id: id });
  if (!error) return;

  // PGRST202 = no such function in the schema cache.
  const missing = error.code === 'PGRST202' || /Could not find the function/i.test(error.message ?? '');
  if (!missing) throw error;

  const table = fn === 'delete_entity' ? 'entities' : 'researchers';
  const { error: fallbackError } = await supabase.from(table).delete().eq('id', id);
  if (fallbackError) throw fallbackError;
}

export default function Admin() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user, logout, isOwner } = useAuth();

  const [activeTab, setActiveTab] = useState("entities");
  // Only the id is held. The forms load their own record, so the list and
  // the editor can read different shapes without one constraining the other.
  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);
  const [editingResearcherId, setEditingResearcherId] = useState<string | null>(null);
  const [isEntityDialogOpen, setIsEntityDialogOpen] = useState(false);
  const [isResearcherDialogOpen, setIsResearcherDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'entity' | 'researcher'; id: string | number; name: string } | null>(null);

  // Read through the same view the public filters use, so the admin list shows
  // what the site shows.
  const { data: entities = [], isLoading: entitiesLoading } = useQuery<Contributor[]>({
    queryKey: ["admin-entities"],
    queryFn: () => searchContributors({ kind: "organization" }),
  });

  const { data: researchers = [], isLoading: researchersLoading } = useQuery<Contributor[]>({
    queryKey: ["admin-researchers"],
    queryFn: () => searchContributors({ kind: "researcher" }),
  });

  const needsReview =
    entities.filter(e => e.needs_review).length +
    researchers.filter(r => r.needs_review).length;

  const deleteEntityMutation = useMutation({
    mutationFn: async (id: string) => {
      await deleteViaRpc('delete_entity', id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-entities"] });
      queryClient.invalidateQueries({ queryKey: ["entities"] });
      toast({ title: "Entity deleted", description: "The entity has been removed." });
    },
    onError: (error: any) => {
      toast({
        title: "Delete failed",
        description: error.message || "Failed to delete the entity.",
        variant: "destructive",
      });
    },
  });

  const deleteResearcherMutation = useMutation({
    mutationFn: async (id: string) => {
      await deleteViaRpc('delete_researcher', id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-researchers"] });
      queryClient.invalidateQueries({ queryKey: ["researchers"] });
      toast({ title: "Researcher deleted", description: "The researcher has been removed." });
    },
    onError: (error: any) => {
      toast({
        title: "Delete failed",
        description: error.message || "Failed to delete the researcher.",
        variant: "destructive",
      });
    },
  });

  const handleDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.type === 'entity') {
      deleteEntityMutation.mutate(String(deleteTarget.id));
    } else {
      deleteResearcherMutation.mutate(String(deleteTarget.id));
    }
    setDeleteTarget(null);
  };

  const handleEntitySuccess = () => {
    setIsEntityDialogOpen(false);
    setEditingEntityId(null);
    // Invalidate both admin and map query caches so changes appear everywhere
    queryClient.invalidateQueries({ queryKey: ["admin-entities"] });
    queryClient.invalidateQueries({ queryKey: ["entities"] });
  };

  const handleResearcherSuccess = () => {
    setIsResearcherDialogOpen(false);
    setEditingResearcherId(null);
    // Invalidate both admin and map query caches so changes appear everywhere
    queryClient.invalidateQueries({ queryKey: ["admin-researchers"] });
    queryClient.invalidateQueries({ queryKey: ["researchers"] });
  };

  const handleLogout = async () => {
    await logout();
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-12">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12 mb-8">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />

          <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-4 text-foreground">
                Admin <span className="text-primary">Panel</span>
              </h1>
              <p className="text-lg text-muted-foreground">
                Manage entities and researchers in the database
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border/50 bg-card/50">
                <User className="h-4 w-4 text-muted-foreground" />
                <div className="text-sm">
                  <p className="font-medium">{user?.email}</p>
                  <p className="text-xs text-muted-foreground">Admin</p>
                </div>
              </div>
              <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-primary/20 bg-primary/5">
                <Shield className="h-4 w-4 text-primary" />
                <span className="text-xs font-mono text-primary">ADMIN MODE</span>
              </div>
              {isOwner && (
                <Link href="/admin/users">
                  <Button variant="outline" size="sm">
                    <Users className="h-4 w-4 mr-2" />
                    Manage Users
                  </Button>
                </Link>
              )}
              <Link href="/admin/review">
                <Button variant="outline" size="sm">
                  <Inbox className="h-4 w-4 mr-2" />
                  Review Submissions
                </Button>
              </Link>
              <Link href="/admin/moderation">
                <Button variant="outline" size="sm">
                  <MessageSquareWarning className="h-4 w-4 mr-2" />
                  Moderation
                </Button>
              </Link>
              <Button variant="outline" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
          <Card className="bg-card/50 border-border/50">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary" />
                <div className="text-2xl font-bold">{entities.length}</div>
              </div>
              <p className="text-xs text-muted-foreground mt-1">Total Entities</p>
            </CardContent>
          </Card>
          <Card className="bg-card/50 border-border/50">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                <div className="text-2xl font-bold">{researchers.length}</div>
              </div>
              <p className="text-xs text-muted-foreground mt-1">Total Researchers</p>
            </CardContent>
          </Card>
          <Card className="bg-card/50 border-border/50">
            <CardContent className="pt-6">
              <div className="text-2xl font-bold">
                {new Set([...entities, ...researchers].map(c => c.country_name ?? c.country).filter(Boolean)).size}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Countries</p>
            </CardContent>
          </Card>
          <Card className="bg-card/50 border-border/50">
            <CardContent className="pt-6">
              <div className={cn("text-2xl font-bold", needsReview > 0 && "text-amber-600 dark:text-amber-400")}>
                {needsReview}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Need review</p>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="mb-6">
            <TabsTrigger value="entities" className="gap-2">
              <Building2 className="h-4 w-4" />
              Entities
            </TabsTrigger>
            <TabsTrigger value="researchers" className="gap-2">
              <Users className="h-4 w-4" />
              Researchers
            </TabsTrigger>
          </TabsList>

          <TabsContent value="entities">
            <Card className="bg-card/50 border-border/50">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="font-display">Entities Management</CardTitle>
                    <CardDescription>
                      View, edit, and delete research institutions
                    </CardDescription>
                  </div>
                  <Button onClick={() => { setEditingEntityId(null); setIsEntityDialogOpen(true); }}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add institution
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {entitiesLoading ? (
                  <div className="text-center py-8 text-muted-foreground">Loading entities...</div>
                ) : entities.length === 0 ? (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                      No entities found. Click "Add Entity" to create one.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Contributor type</TableHead>
                          <TableHead>Location</TableHead>
                          <TableHead>Activity</TableHead>
                          <TableHead>Categories</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {entities.map((entity) => (
                          <TableRow key={entity.id}>
                            <TableCell className="font-medium">
                              <div className="flex items-center gap-2">
                                {entity.name}
                                {entity.needs_review && (
                                  <Badge variant="outline" className="text-[10px] font-mono border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                    REVIEW
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              {entity.contributor_type_label ? (
                                <Badge variant="outline" className="text-xs">
                                  {entity.contributor_type_label}
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">Not set</span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm">
                              {[entity.city, entity.country_name ?? entity.country].filter(Boolean).join(", ") || (
                                <span className="text-muted-foreground">Not set</span>
                              )}
                            </TableCell>
                            <TableCell>
                              {entity.primary_activity ? (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-xs capitalize",
                                    entity.primary_activity === "adoption" ? "border-destructive text-destructive" :
                                    entity.primary_activity === "development" ? "border-orange-500 text-orange-500" :
                                    entity.primary_activity === "research" ? "border-yellow-500 text-yellow-500" :
                                    "border-blue-500 text-blue-500"
                                  )}
                                >
                                  {entity.primary_activity}
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">Not set</span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm font-mono text-muted-foreground">
                              {entity.category_ids?.length || 0}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Link href={`/entity/${entity.slug ?? entity.id}`}>
                                  <Button variant="ghost" size="sm">View</Button>
                                </Link>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => { setEditingEntityId(entity.id); setIsEntityDialogOpen(true); }}
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setDeleteTarget({ type: 'entity', id: entity.id, name: entity.name })}
                                  className="text-destructive hover:text-destructive"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="researchers">
            <Card className="bg-card/50 border-border/50">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="font-display">Researchers Management</CardTitle>
                    <CardDescription>
                      View, edit, and delete researchers
                    </CardDescription>
                  </div>
                  <Button onClick={() => { setEditingResearcherId(null); setIsResearcherDialogOpen(true); }}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add Researcher
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {researchersLoading ? (
                  <div className="text-center py-8 text-muted-foreground">Loading researchers...</div>
                ) : researchers.length === 0 ? (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                      No researchers found. Click "Add Researcher" to create one.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Affiliation</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Location</TableHead>
                          <TableHead>Categories</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {researchers.map((researcher) => (
                          <TableRow key={researcher.id}>
                            <TableCell className="font-medium">
                              <div className="flex items-center gap-2">
                                {researcher.name}
                                {researcher.needs_review && (
                                  <Badge variant="outline" className="text-[10px] font-mono border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                    REVIEW
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            {/* From the affiliations join table, via the contributors view —
                                not the old free-text column. */}
                            <TableCell className="text-sm">
                              {researcher.headquarters || (
                                <span className="text-muted-foreground">Unlinked</span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm">{researcher.role || '—'}</TableCell>
                            <TableCell className="text-sm">
                              {[researcher.city, researcher.country_name ?? researcher.country].filter(Boolean).join(", ") || (
                                <span className="text-muted-foreground">Not set</span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm font-mono text-muted-foreground">
                              {researcher.category_ids?.length || 0}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => { setEditingResearcherId(researcher.id); setIsResearcherDialogOpen(true); }}
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setDeleteTarget({ type: 'researcher', id: researcher.id, name: researcher.name })}
                                  className="text-destructive hover:text-destructive"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Dialog open={isEntityDialogOpen} onOpenChange={setIsEntityDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingEntityId ? 'Edit institution' : 'Add institution'}</DialogTitle>
            </DialogHeader>
            {/* Keyed so switching rows remounts the form rather than showing
                the previous record's values while the new one loads. */}
            <EntityForm
              key={editingEntityId ?? 'new'}
              entityId={editingEntityId}
              onSuccess={handleEntitySuccess}
              onCancel={() => { setIsEntityDialogOpen(false); setEditingEntityId(null); }}
            />
          </DialogContent>
        </Dialog>

        <Dialog open={isResearcherDialogOpen} onOpenChange={setIsResearcherDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingResearcherId ? 'Edit researcher' : 'Add researcher'}</DialogTitle>
            </DialogHeader>
            <ResearcherForm
              key={editingResearcherId ?? 'new'}
              researcherId={editingResearcherId}
              onSuccess={handleResearcherSuccess}
              onCancel={() => { setIsResearcherDialogOpen(false); setEditingResearcherId(null); }}
            />
          </DialogContent>
        </Dialog>

        <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Are you sure?</AlertDialogTitle>
              <AlertDialogDescription>
                This will permanently delete "{deleteTarget?.name}". This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </div>
  );
}
