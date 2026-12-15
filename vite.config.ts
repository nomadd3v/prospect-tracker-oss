// Vite config: surface selection (field/desk), PWA plugin and build options.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'

// Build-time surface selection : VITE_SURFACE=desk
// picks the desk registry; everything else (including CAPACITOR_BUILD and the
// plain web build with no VITE_SURFACE set) falls back to field.
const SURFACE = process.env.VITE_SURFACE === 'desk' ? 'desk' : 'field'

// Opt-in for the desk-under-/desk/ prod build (scripts/build.mjs); dev:desk and a
// standalone `build:desk` leave base at '/' unchanged.
const DESK_PATH_BUILD = SURFACE === 'desk' && !!process.env.DESK_PATH_BUILD

// `vite preview` serves the built app with the same response headers vercel.json applies in
// production (CSP included), so the Playwright run exercises the real policy.
const vercelHeaders = (JSON.parse(readFileSync('vercel.json', 'utf8')).headers as { source: string; headers: { key: string; value: string }[] }[])
  .find((h) => h.source === '/(.*)')?.headers ?? []
const previewHeaders = Object.fromEntries(vercelHeaders.map((h) => [h.key, h.value]))

export default defineConfig({
  preview: { headers: previewHeaders },
  // Desk deploys to a Vercel project root — base '/', or '/desk/' when sharing
  // the field deployment. Field web is served from the root of bb-prospects.vercel.app; the APK stays relative.
  base: process.env.CAPACITOR_BUILD ? './' : SURFACE === 'desk' ? (DESK_PATH_BUILD ? '/desk/' : '/') : '/',
  // DESK_PATH_BUILD writes into dist/desk/ alongside the field build already there.
  build: DESK_PATH_BUILD ? { outDir: 'dist/desk', emptyOutDir: false } : undefined,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Capacitor APK serves every asset locally from the bundle, so precaching is
      // redundant AND harmful: a stale precached index.html keeps referencing a
      // code-split chunk hash a newer APK no longer ships, so dynamic imports
      // (e.g. the transistorsoft plugin in useLocationTracking) fail with
      // "Failed to fetch dynamically imported module" — silently breaking tracking
      // on every install. selfDestroying ships a SW that unregisters any existing
      // SW + clears its caches, so the APK runs SW-less against always-current
      // local assets. The web PWA build keeps its normal SW.
      // Desk is a plain always-online web app: no precache staleness class either,
      // so it also runs SW-less.
      selfDestroying: !!process.env.CAPACITOR_BUILD || SURFACE === 'desk',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'BuildBridge Prospects',
        short_name: 'Prospects',
        description: 'BuildBridge walk-ins, fixes and quotes',
        theme_color: '#0f1117',
        background_color: '#0f1117',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Never let an installed field SW answer /desk/* navigations with the field index.html.
        navigateFallbackDenylist: [/^\/desk/],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-api',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 },
              networkTimeoutSeconds: 5,
            },
          },
          {
            urlPattern: /^https:\/\/.*tile.*\.openstreetmap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': '/src',
      '@surface': `/src/surfaces/${SURFACE}/index.tsx`,
    },
  },
  server: {
    host: true,
    port: 5186,
    strictPort: true,
    allowedHosts: true,
  },
})
