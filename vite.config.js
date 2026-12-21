import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  base: "./",
  worker: {
    format: "es",
  },
  build: {
    outDir: "dist",
    assetsInlineLimit: 0,
    // Chunk splitting for faster incremental loads
    rollupOptions: {
      output: {
        manualChunks: {
          "react-core": ["react", "react-dom"],
          "ove-core": ["@teselagen/ove"],
          "bio-parsers": ["@teselagen/bio-parsers"],
        },
      },
    },
    // Minify and tree-shake aggressively
    minify: "esbuild",
    target: "esnext",
  },
  optimizeDeps: {
    include: ["@teselagen/ove", "@teselagen/bio-parsers"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  define: {
    // Required for some BlueprintJS / Redux code
    global: "globalThis",
    "process.env.NODE_ENV": '"production"',
  },
});
