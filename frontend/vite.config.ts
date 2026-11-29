import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import { defineConfig, type Plugin } from "vite";
import { generateRevision } from "./gen-revision.ts";

const HERE = new URL(".", import.meta.url);

function lymphWasmPreflight(): Plugin {
  return {
    name: "lymph-wasm-preflight",
    async buildStart() {
      const required = [
        "../core/pkg/lymph_core.js",
        "../core/pkg/lymph_core_bg.wasm",
      ];
      for (const rel of required) {
        try {
          await access(new URL(rel, HERE));
        } catch {
          throw new Error(
            `Missing ${rel} — run \`wasm-pack build core/crates/lymph-core --target web --out-dir ../../pkg --release\` before building or running dev.`,
          );
        }
      }
    },
  };
}

function lymphPwaRevision(): Plugin {
  return {
    name: "lymph-pwa-revision",
    apply: "build",
    async closeBundle() {
      await generateRevision();
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [preact(), lymphWasmPreflight(), lymphPwaRevision()],
  resolve: {
    alias: {
      "lymph-core": fileURLToPath(
        new URL("./src/lymph-core.ts", import.meta.url),
      ),
    },
  },
  server: {
    port: 8080,
    fs: {
      // Allow Vite dev server to read ../core/pkg/lymph_core{.js,_bg.wasm}
      allow: [".."],
    },
  },
  preview: {
    port: 8080,
    headers: {
      // Dev/preview parity with old serve.ts; the PWA SW owns caching.
      "cache-control": "no-store",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // Never inline .wasm as a data: URI so instantiateStreaming + application/wasm stay intact.
    assetsInlineLimit: (filePath) =>
      filePath.endsWith(".wasm") ? false : undefined,
  },
});
