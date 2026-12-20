import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'IP Page',
        short_name: 'IP Page',
        description: 'Check your IP address and location, test split tunneling and policy-based routing, and look up your DNS exit IP, CDN edge nodes and WebRTC UDP exit.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Only the app shell is cached. Detection requests (third-party endpoints, /api/*)
        // and the data files (/oui/*.json, /servers.json) always go to the network, so a
        // cached response can never be shown as a current IP result.
        globPatterns: ['**/*.{js,css,html}'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      net: fileURLToPath(new URL('./src/lib/node-net-shim.ts', import.meta.url)),
    },
  },
  build: {
    chunkSizeWarningLimit: 800,
  },
})
