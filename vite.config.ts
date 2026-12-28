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
    rollupOptions: {
      output: {
        // P10-13 code-splitting: views are lazy chunks (src/main.ts);
        // three.js core and its examples are separate vendor chunks so
        // no single chunk carries the whole app + renderer. The chunk
        // size warning limit is NOT raised to hide this.
        manualChunks(id) {
          if (id.includes("node_modules/three/examples/")) return "three-examples";
          if (id.includes("node_modules/three/")) return "three-core";
          if (id.includes("node_modules/@tauri-apps/")) return "tauri-api";
          return undefined;
        },
      },
    },
  },
});
