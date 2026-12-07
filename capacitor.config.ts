import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.jpsigma.ai",
  appName: "Sigma AI",
  webDir: "dist",
  // The app loads the live site, so every Cloudflare deploy reaches installed APKs without a rebuild.
  server: { url: "https://claude-jp-sigma-ai.pages.dev", androidScheme: "https" },
  android: { allowMixedContent: false },
};
export default config;
