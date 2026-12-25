import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { pwa, rapierWasm } from './tools/pwa'

// noDiscovery + a complete include list keeps the dep cache stable, so several
// dev servers (tools/shot.mjs starts its own) can share it without re-optimising.
export default defineConfig({
  // relative, so the build runs from any folder of any host
  base: './',
  plugins: [react(), rapierWasm(), pwa()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }, dedupe: ['three', 'react', 'react-dom'] },
  server: { hmr: process.env.NO_HMR ? false : undefined, watch: process.env.NO_HMR ? null : undefined },
  worker: { format: 'es' },
  optimizeDeps: {
    noDiscovery: true,
    include: [
      'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'three',
      '@react-three/fiber', '@react-three/drei', '@react-three/postprocessing', 'postprocessing', 'n8ao',
      'zustand', '@dimforge/rapier3d-compat',
      'three/examples/jsm/loaders/GLTFLoader.js', 'three/examples/jsm/loaders/KTX2Loader.js',
      'three/examples/jsm/utils/BufferGeometryUtils.js', 'three/examples/jsm/utils/SkeletonUtils.js',
      'three/examples/jsm/libs/meshopt_decoder.module.js',
    ],
  },
  build: { target: ['es2022', 'safari16.4', 'chrome109', 'firefox115'], chunkSizeWarningLimit: 6000, rollupOptions: { input: { main: 'index.html' } } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], maxWorkers: 2 },
} as any)
