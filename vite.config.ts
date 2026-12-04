import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// SLF terrain tiles send no CORS headers. The dev/preview server proxies them;
// a plain static build needs a user-supplied CORS proxy prefix (see README).
const proxy = {
  '/proxy/slf-map': {
    target: 'https://map.slf.ch',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/proxy\/slf-map/, ''),
  },
};

export default defineConfig({
  base: './',
  plugins: process.env.SINGLEFILE === '1' ? [viteSingleFile()] : [],
  server: { proxy },
  preview: { proxy },
  // Classic (not module) workers: a module worker cannot start when the page is opened as a file.
  worker: { format: 'iife' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        // The PDF reader's worker comes as .mjs, which many web servers (nginx's stock list among
        // them) hand out as application/octet-stream: browsers then refuse to run it. As .js it
        // works on any static server.
        assetFileNames: (asset) => (asset.names?.some((name) => name.endsWith('.mjs')) ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
});
