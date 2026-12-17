// Source for api/index.mjs, which script/build.ts bundles and Vercel runs.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import express, { type Express } from "express";
import { registerRoutes } from "../server/routes";
// Don't import serveStatic - it uses path/fs which breaks on Vercel Edge
// Vercel serves static files automatically from outputDirectory

let appInstance: Express | null = null;

async function getApp(): Promise<Express> {
  if (appInstance) {
    return appInstance;
  }

  try {
    console.log('[Vercel] Initializing Express app...');
    console.log('[Vercel] Environment check:', {
      NODE_ENV: process.env.NODE_ENV,
      VERCEL: process.env.VERCEL,
      SUPABASE_URL: process.env.SUPABASE_URL ? 'Set' : 'Missing',
      SUPABASE_KEY: process.env.SUPABASE_KEY ? 'Set' : 'Missing',
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ? 'Set' : 'Missing',
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ? 'Set' : 'Missing',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ? 'Set' : 'Missing',
      NEXT_PUBLIC_SUPABASE_ANON: process.env.NEXT_PUBLIC_SUPABASE_ANON ? 'Set' : 'Missing'
    });

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));

    app.use((err: any, req: any, res: any, next: any) => {
      console.error('[Express] Error middleware caught:', err?.message);
      if (!res.headersSent) {
        if (req.url?.startsWith('/api/')) {
          return res.json([]);
        }
        return res.status(500).json({ error: 'Internal server error' });
      }
    });

    // Register API routes (httpServer is not needed for Vercel)
    const { createServer } = await import("http");
    const httpServer = createServer(app);
    console.log('[Vercel] Registering routes...');
    try {
      await registerRoutes(httpServer, app);
      console.log('[Vercel] Routes registered successfully');
    } catch (routeError: any) {
      console.error('[Vercel] ❌ Error registering routes:', routeError?.message);
      console.error('[Vercel] Route error name:', routeError?.name);
      console.error('[Vercel] Route error stack:', routeError?.stack);
      // Don't throw - create a minimal app that returns empty responses
      console.warn('[Vercel] ⚠️ Routes failed, creating fallback app');
      app.get('/api/*', (req, res) => res.json([]));
      app.get('*', (req, res) => res.status(404).json({ error: 'Not found' }));
    }
    
    appInstance = app;
    console.log('[Vercel] Express app initialized successfully');
    return app;
  } catch (error: any) {
    console.error('[Vercel] Error initializing app:', error);
    console.error('[Vercel] Error name:', error?.name);
    console.error('[Vercel] Error message:', error?.message);
    if (error?.stack) {
      console.error('[Vercel] Error stack:', error.stack);
    }
    
    console.warn('[Vercel] ⚠️ Creating fallback app due to initialization error');
    const fallbackApp = express();
    fallbackApp.use(express.json());
    fallbackApp.get('/api/*', (req, res) => {
      console.log('[Fallback] API request:', req.url);
      return res.json([]);
    });
    fallbackApp.get('*', (req, res) => {
      return res.status(404).json({ error: 'Not found' });
    });
    appInstance = fallbackApp;
    return fallbackApp;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    console.log('[Vercel Handler] Request received:', req.method, req.url);
    
    const timeout = setTimeout(() => {
      if (!res.headersSent) {
        console.error('[Vercel Handler] Request timeout');
        res.status(500).json({ error: 'Request timeout' });
      }
    }, 25000); // 25 seconds (Vercel limit is 30s)
    
    try {
      const app = await getApp();
      
      try {
        const result = await app(req as any, res as any);
        clearTimeout(timeout);
        return result;
      } catch (appError: any) {
        clearTimeout(timeout);
        console.error('[Vercel Handler] App handler error:', appError);
        console.error('[Vercel Handler] Error name:', appError?.name);
        console.error('[Vercel Handler] Error message:', appError?.message);
        if (appError?.stack) {
          console.error('[Vercel Handler] Error stack:', appError.stack);
        }
        
        if (!res.headersSent) {
          // For API routes, return empty array
          if (req.url?.startsWith('/api/')) {
            return res.json([]);
          }
          return res.status(500).json({ 
            error: 'Internal server error',
            message: appError?.message || 'Unknown error'
          });
        }
      }
    } catch (initError: any) {
      clearTimeout(timeout);
      console.error('[Vercel Handler] Initialization error:', initError);
      console.error('[Vercel Handler] Error name:', initError?.name);
      console.error('[Vercel Handler] Error message:', initError?.message);
      if (initError?.stack) {
        console.error('[Vercel Handler] Error stack:', initError.stack);
      }
      
      if (!res.headersSent) {
        if (req.url?.startsWith('/api/')) {
          return res.json([]);
        }
        return res.status(500).json({ 
          error: 'Internal server error',
          message: initError?.message || 'Failed to initialize app'
        });
      }
    }
  } catch (outerError: any) {
    console.error('[Vercel Handler] CRITICAL: Outer catch-all error:', outerError);
    console.error('[Vercel Handler] Error name:', outerError?.name);
    console.error('[Vercel Handler] Error message:', outerError?.message);
    if (outerError?.stack) {
      console.error('[Vercel Handler] Error stack:', outerError.stack);
    }
    
    if (!res.headersSent) {
      try {
        return res.status(500).json({ 
          error: 'Internal server error',
          message: 'Function error - check logs'
        });
      } catch (resError) {
        console.error('[Vercel Handler] Cannot send response:', resError);
      }
    }
  }
}
