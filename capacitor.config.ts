import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.jpsigma.ai",
  appName: "Sigma AI",
  webDir: "dist",
  server: { androidScheme: "https" },
  android: { allowMixedContent: false },
};
export default config;
