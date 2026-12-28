import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Chemins relatifs : l'application marche quel que soit le nom du dossier d'hébergement.
  base: './',
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectManifest: { globPatterns: ['**/*.{js,css,html,woff2,png,svg}'] },
      manifest: {
        name: 'Mon Assistant',
        short_name: 'Assistant',
        description: "L'essentiel de la journée, partagé à la maison.",
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#FBF6EA',
        theme_color: '#FBF6EA',
        // Appui long sur l'icône ; chacun peut être glissé sur l'écran d'accueil et devenir une icône.
        shortcuts: [
          { name: 'Ajouter', url: './#/ajouter', icons: [{ src: 'raccourci-ajouter.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }] },
          { name: 'Parler', url: './#/parler', icons: [{ src: 'raccourci-parler.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }] },
        ],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
