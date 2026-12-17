import { type Express } from "express";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config";
import fs from "fs";
import path from "path";
import { nanoid } from "nanoid";

const viteLogger = createLogger();

export async function setupVite(server: Server, app: Express) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server, path: "/vite-hmr" },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        // Don't exit on error in development
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  // Use Vite's middleware ONLY for specific asset paths
  app.use((req, res, next) => {
    const url = req.originalUrl;
    if (url.startsWith("/api")) {
      return next();
    }
    
    // Check if this looks like a static file request (has file extension)
    const hasFileExtension = /\.[a-zA-Z0-9]+$/.test(url.split('?')[0]);
    
    // Only use Vite middleware for source files, Vite internal routes, HMR, and static files
    if (url.startsWith("/src/") || 
        url.startsWith("/@") || 
        url.startsWith("/node_modules/") || 
        url.startsWith("/vite-hmr") ||
        url.startsWith("/@vite") ||
        url.startsWith("/@fs") ||
        url.startsWith("/@id") ||
        url.startsWith("/data/") ||
        hasFileExtension) {
      return vite.middlewares(req, res, next);
    }
    
    // For everything else (HTML routes), skip Vite and go to our catch-all
    next();
  });

  // Catch-all route for SPA - handles all HTML routes
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    if (url.startsWith("/api")) {
      return next();
    }

    try {
      const clientTemplate = path.resolve(
        process.cwd(),
        "client",
        "index.html",
      );

      if (!fs.existsSync(clientTemplate)) {
        return res.status(404).send("index.html not found");
      }

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`,
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
