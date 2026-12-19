import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react()],
    define: {
      'import.meta.env.VITE_NEON_AUTH_URL': JSON.stringify(env.VITE_NEON_AUTH_URL || env.NEON_AUTH_BASE_URL || ''),
    },
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('react') || id.includes('react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('framer-motion') || id.includes('gsap') || id.includes('@gsap')) {
              return 'vendor-motion';
            }
            if (id.includes('lucide-react') || id.includes('@phosphor-icons')) {
              return 'vendor-icons';
            }
            if (id.includes('marked')) {
              return 'vendor-markdown';
            }
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        configure: (proxy) => {
          // Forward Set-Cookie headers from backend to browser for BFF session persistence
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            const setCookie = proxyRes.headers['set-cookie'];
            if (setCookie && Array.isArray(setCookie)) {
              // Append upstream cookies to the response so the browser receives them
              const existing = res.getHeader('Set-Cookie');
              if (Array.isArray(existing)) {
                res.setHeader('Set-Cookie', [...existing, ...setCookie]);
              } else if (typeof existing === 'string') {
                res.setHeader('Set-Cookie', [existing, ...setCookie]);
              } else {
                res.setHeader('Set-Cookie', setCookie.length === 1 ? setCookie[0] : setCookie);
              }
            }
          });
        },
      },
    },
  },
  }
})

