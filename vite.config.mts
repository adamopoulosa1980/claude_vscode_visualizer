import { defineConfig } from "vite"
import solid from "vite-plugin-solid"
import { fileURLToPath } from "node:url"

// Builds the webview UI into dist/webview. Fixed file names (no hashes) so the
// extension can point the webview at them with asWebviewUri. three.js is split
// into its own chunk and only loaded when the WebGL map is opened.
export default defineConfig({
  root: fileURLToPath(new URL("./gui", import.meta.url)),
  base: "./",
  plugins: [solid()],
  build: {
    outDir: fileURLToPath(new URL("./dist/webview", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
    modulePreload: false,
    cssCodeSplit: false,
    // three.js lives in its own lazily loaded chunk (WebGL view only).
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: fileURLToPath(new URL("./gui/main.tsx", import.meta.url)),
      output: {
        entryFileNames: "main.js",
        chunkFileNames: "[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
})
