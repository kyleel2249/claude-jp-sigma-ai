import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react";

const buildId = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || String(Date.now());

/** Emits /version.json so running copies of the app can detect a newer deployment. */
const versionFile = (): Plugin => ({
  name: "version-file",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ id: buildId, builtAt: new Date().toISOString() }) });
  },
});

export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  build: {
    outDir: "dist",
    rollupOptions: { output: { manualChunks: { firebase: ["firebase/app", "firebase/auth", "firebase/firestore"], react: ["react", "react-dom"] } } },
  },
});
