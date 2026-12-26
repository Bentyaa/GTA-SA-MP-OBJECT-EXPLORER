import { defineConfig } from "vite";

// Vite is only used for the frontend bundle. Tauri serves this bundle from
// dist/ in production and from the dev server in development.
export default defineConfig({
  root: ".",
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    fs: {
      // Never expose the Tauri source tree to the browser dev server.
      allow: ["."],
      deny: ["src-tauri/**"],
    },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
