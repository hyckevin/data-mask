import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Inject self-hosted Umami script ONLY for production web builds when VITE_UMAMI_WEBSITE_ID is set.
 * Local dev and offline desktop builds omit the script completely (0 external requests).
 */
function injectWebAnalyticsPlugin(): Plugin {
  return {
    name: 'inject-web-analytics',
    transformIndexHtml(html) {
      const isDesktopBuild = process.env.VITE_DESKTOP_OFFLINE === '1';
      const siteId = (process.env.VITE_UMAMI_WEBSITE_ID || '').trim();
      if (isDesktopBuild || !siteId || html.includes('/_a/script.js')) {
        return html;
      }
      return html.replace(
        '</head>',
        `    <script defer src="/_a/script.js" data-website-id="${siteId}"></script>\n  </head>`
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), injectWebAnalyticsPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) => {
          const isMjs =
            assetInfo.names?.some((n) => n.endsWith('.mjs')) ||
            (typeof assetInfo.name === 'string' && assetInfo.name.endsWith('.mjs'));
          return isMjs ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
});
