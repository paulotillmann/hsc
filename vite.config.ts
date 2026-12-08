import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig(() => {
    return {
      server: {
        port: 3000,
        host: '127.0.0.1',
        proxy: {
          '/api/n8n-webhook': {
            target: 'https://n8n-n8n.7woir1.easypanel.host',
            changeOrigin: true,
            secure: true,
            rewrite: (p) => p.replace(/^\/api\/n8n-webhook/, '')
          }
        }
      },
      plugins: [
        react(),
        tailwindcss(),
        ...(process.env.CF_PAGES ? [] : [cloudflare()]),
      ],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, './src'),
        }
      },
      build: {
        rollupOptions: {
          output: {
            manualChunks: {
              'vendor-react': ['react', 'react-dom', 'react-router-dom'],
              'vendor-supabase': ['@supabase/supabase-js'],
              'vendor-charts': ['recharts'],
              'vendor-motion': ['framer-motion'],
              'vendor-pdf': ['jspdf', 'jspdf-autotable', 'pdf-lib', 'pdfjs-dist'],
              'vendor-excel': ['exceljs'],
            }
          }
        }
      }
    };
});