import type { Express } from "express";
import type { Server } from "http";
import { registerUserRoutes } from "./user-routes";
import { registerSubmissionRoutes } from "./submission-routes";
import { registerNotificationRoutes } from "./notification-worker";

/**
 * Everything the server answers under /api. The website reads the public map
 * straight from Supabase; the server exists for the three jobs that need more
 * authority than a visitor has.
 */
export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  // Owner-only user administration.
  registerUserRoutes(app);

  // Submissions: verified account first, then the Turnstile check.
  registerSubmissionRoutes(app);

  // Drains the notification outbox. Never called from the browser.
  registerNotificationRoutes(app);

  // An address under /api that nothing above answered does not exist. Without
  // this the standalone server would hand back the website's page with a 200.
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });

  return httpServer;
}
