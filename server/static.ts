import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  // The built files are in dist/public; try several paths for different
  // deployment layouts.
  const possiblePaths = [
    path.resolve(process.cwd(), "dist", "public"), // Standard build output
    path.resolve(__dirname, "..", "public"), // Relative to built server file (when server is in dist/)
    path.resolve(process.cwd(), "public"), // Alternative location
    path.join(process.cwd(), "dist", "public"), // Alternative resolution
  ];

  let distPath: string | null = null;
  for (const possiblePath of possiblePaths) {
    if (fs.existsSync(possiblePath) && fs.existsSync(path.join(possiblePath, "index.html"))) {
      distPath = possiblePath;
      break;
    }
  }

  if (!distPath) {
    // On Vercel, static files are served by Vercel itself, so this is OK
    if (process.env.VERCEL) {
      console.warn("Static files will be served by Vercel. Skipping Express static serving.");
      return;
    }
    throw new Error(
      `Could not find the build directory. Tried: ${possiblePaths.join(", ")}. Make sure to build the client first.`,
    );
  }

  app.use(express.static(distPath, { index: "index.html" }));

  // fall through to index.html if the file doesn't exist (SPA routing)
  app.use("*", (_req, res) => {
    res.sendFile(path.resolve(distPath!, "index.html"));
  });
}
