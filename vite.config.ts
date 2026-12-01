import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'
import { existsSync } from 'node:fs'

import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Build number of this APK (GitHub run number). The app compares it with the newest release to offer updates.
    __VERSION_CODE__: JSON.stringify(Number(process.env.VERSION_CODE || 0)),
    // Push notifications need Firebase's google-services.json in the Android project; without it they stay off.
    __PUSH__: JSON.stringify(existsSync('android/app/google-services.json')),
  },
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Sip Sip Spot',
        short_name: 'SipSipSpot',
        description: 'Café management for Sip Sip Spot partners',
        theme_color: '#7c4a2d',
        background_color: '#faf7f2',
        display: 'standalone',
        start_url: '.',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: { navigateFallback: 'index.html', globPatterns: ['**/*.{js,css,html,svg}'] },
    }),
  ],
})
