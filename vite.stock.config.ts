import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * Isolated Production Build Configuration for Magic Bus Stock Management System ONLY.
 * Outputs to ./dist-stock with ZERO Budget Monitoring code, configs, Sheet IDs, or Folder IDs.
 * Compatible with GitHub Pages subpaths (e.g. /Magic-Bus-Stock-Management/).
 */
export default defineConfig(() => {
  const base = process.env.VITE_BASE_PATH || './';

  return {
    base,
    publicDir: false as const,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'stock-standalone-bundle-finalize',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) return;
          const outDir = path.resolve(import.meta.dirname, 'dist-stock');
          if (!fs.existsSync(outDir)) return;

          const stockHtml = path.join(outDir, 'stock.html');
          const indexHtml = path.join(outDir, 'index.html');
          const notFoundHtml = path.join(outDir, '404.html');

          if (fs.existsSync(stockHtml)) {
            fs.renameSync(stockHtml, indexHtml);
          }
          if (fs.existsSync(indexHtml)) {
            fs.copyFileSync(indexHtml, notFoundHtml);
          }

          // Copy only Stock-required public assets (never Budget config.js)
          const publicDir = path.resolve(import.meta.dirname, 'public');
          for (const filename of ['icon.svg', 'apple-touch-icon.png', 'stock-config.js']) {
            const src = path.join(publicDir, filename);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, path.join(outDir, filename));
            }
          }

          // Inject runtime VITE_STOCK_GAS_URL into stock-config.js if provided at build time
          const envGasUrl = (process.env.VITE_STOCK_GAS_URL || '').trim();
          const envClientId = (process.env.VITE_GOOGLE_OAUTH_CLIENT_ID || '').trim();
          if (envGasUrl || envClientId) {
            const cfgPath = path.join(outDir, 'stock-config.js');
            fs.writeFileSync(
              cfgPath,
              `window.__MB_STOCK_CONFIG__ = ${JSON.stringify(
                {
                  backendMode: 'gas',
                  appsScriptWebAppUrl: envGasUrl,
                  googleOAuthClientId: envClientId,
                },
                null,
                2,
              )};\n`,
              'utf8',
            );
          }

          // Copy Stock visual assets referenced via ./assets/aistudio/...
          const assetsSrc = path.join(publicDir, 'assets', 'aistudio');
          const assetsDst = path.join(outDir, 'assets', 'aistudio');
          if (fs.existsSync(assetsSrc)) {
            fs.mkdirSync(assetsDst, { recursive: true });
            for (const entry of fs.readdirSync(assetsSrc)) {
              if (
                entry.startsWith('MBIF_LOGO') ||
                entry.startsWith('magic_bus_hero')
              ) {
                fs.copyFileSync(path.join(assetsSrc, entry), path.join(assetsDst, entry));
              }
            }
          }
        },
      },
    ],
    build: {
      outDir: 'dist-stock',
      emptyOutDir: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        input: {
          stock: path.resolve(import.meta.dirname, 'stock.html'),
        },
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('xlsx')) return 'vendor-xlsx';
            if (id.includes('jspdf')) return 'vendor-pdf';
            if (id.includes('chart.js')) return 'vendor-charts';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('firebase')) return 'vendor-firebase';
            if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
  };
});
