import type { Plugin } from 'vite';
import fs from 'fs';
import path from 'path';

/**
 * Vite plugin that points the og:image and twitter:image meta tags at the app's
 * opengraph image.
 */
export function metaImagesPlugin(): Plugin {
  return {
    name: 'vite-plugin-meta-images',
    transformIndexHtml(html) {
      // Check if Open Graph image exists in public directory
      const publicDir = path.resolve(process.cwd(), 'client', 'public');
      const baseName = 'og-dci-final';
      const pngPath = path.join(publicDir, `${baseName}.png`);
      const jpgPath = path.join(publicDir, `${baseName}.jpg`);
      const jpegPath = path.join(publicDir, `${baseName}.jpeg`);

      let imageExt: string | null = null;
      if (fs.existsSync(pngPath)) {
        imageExt = 'png';
      } else if (fs.existsSync(jpgPath)) {
        imageExt = 'jpg';
      } else if (fs.existsSync(jpegPath)) {
        imageExt = 'jpeg';
      }

      if (!imageExt) {
        log('[meta-images] OpenGraph image not found, skipping meta tag updates');
        return html;
      }

      // Use absolute URL for production (Vercel), relative for development
      const isProduction = process.env.NODE_ENV === 'production';
      // The old dci-global-network deployment is retired; absolute OG URLs
      // pointing at it made link previews load images from a dead host.
      const baseUrl = isProduction
        ? (process.env.PUBLIC_SITE_URL || 'https://dci-global-research-map.vercel.app')
        : '';
      const imageUrl = `${baseUrl}/${baseName}.${imageExt}`;

      log('[meta-images] updating meta image tags to:', imageUrl);

      html = html.replace(
        /<meta\s+property="og:image"\s+content="[^"]*"\s*\/>/g,
        `<meta property="og:image" content="${imageUrl}" />`
      );

      html = html.replace(
        /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/>/g,
        `<meta name="twitter:image" content="${imageUrl}" />`
      );

      return html;
    },
  };
}

function log(...args: any[]): void {
  if (process.env.NODE_ENV === 'production') {
    console.log(...args);
  }
}
