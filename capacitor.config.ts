import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.jpsigma.ai",
  appName: "Sigma AI",
  webDir: "dist",
  // errorPath: if the live site cannot load (offline, DNS), show the bundled branded page instead of the WebView error.
  // The app loads the live site, so every Cloudflare deploy reaches installed APKs without a rebuild.
  server: { url: "https://claude-jp-sigma-ai.pages.dev", androidScheme: "https", errorPath: "offline.html" },
  android: { allowMixedContent: false },
};
export default config;
