import { Switch, Route } from "wouter";
import AdminModeration from "@/pages/admin-moderation";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import MapPage from "@/pages/map";
import Entities from "@/pages/entities";
import EntityDetail from "@/pages/entity-detail";
import ResearcherDetail from "@/pages/researcher-detail";
import About from "@/pages/about";
import Technologies from "@/pages/technologies";
import Submit from "@/pages/submit";
import Admin from "@/pages/admin";
import AdminReview from "@/pages/admin-review";
import AdminNotifications from "@/pages/admin-notifications";
import AdminRelevance from "@/pages/admin-relevance";
import AdminUsers from "@/pages/admin-users";
import Login from "@/pages/login";
import Signup from "@/pages/signup";
import Dashboard from "@/pages/dashboard";
import SetPassword from "@/pages/set-password";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/entities" component={Entities} />
      {/* Readable slug URLs. The old /entities/:id form is retired. */}
      <Route path="/entity/:slug" component={EntityDetail} />
      <Route path="/researcher/:slug" component={ResearcherDetail} />
      <Route path="/map" component={MapPage} />
      <Route path="/tech" component={Technologies} />
      {/* The page is public; submitting requires a signed-in account, which the
          server enforces. */}
      <Route path="/submit" component={Submit} />
      <Route path="/about" component={About} />
      <Route path="/login" component={Login} />
      <Route path="/signup" component={Signup} />
      {/* Member dashboard: any signed-in account. Members have no route
          into /admin; ProtectedRoute's requireAdmin keeps them out there. */}
      <Route path="/dashboard">
        <ProtectedRoute><Dashboard /></ProtectedRoute>
      </Route>
      {/* Invitation and password-reset landing. Must be public: the
          visitor has a session but no password yet. */}
      <Route path="/set-password" component={SetPassword} />
      <Route path="/admin">
        <ProtectedRoute requireAdmin>
          <Admin />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/moderation">
        <ProtectedRoute requireAdmin>
          <AdminModeration />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/review">
        <ProtectedRoute requireAdmin>
          <AdminReview />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/notifications">
        <ProtectedRoute requireAdmin>
          <AdminNotifications />
        </ProtectedRoute>
      </Route>
      {/* The relevance queue. Admin, not owner, matching the other review
          screens; the RPCs enforce is_admin() regardless of this guard. */}
      <Route path="/admin/relevance">
        <ProtectedRoute requireAdmin>
          <AdminRelevance />
        </ProtectedRoute>
      </Route>
      {/* Owner only. The server enforces this too — the route guard is
          convenience, not the control. */}
      <Route path="/admin/users">
        <ProtectedRoute requireOwner>
          <AdminUsers />
        </ProtectedRoute>
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
