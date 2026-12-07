/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../capacitor.config";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const res = "android/app/src/main/res";
const semver = (v: string) => v.split(".").map(Number);
const lte = (a: string, b: string) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return true; };

/** Latest versions confirmed on Google's release notes. Raise these only after checking the new version is published. */
const LATEST_GOOGLE_SERVICES = "4.5.0";
const LATEST_FIREBASE_BOM = "35.1.0";

const appGradle = read("android/app/build.gradle");
const applicationId = /applicationId "([^"]+)"/.exec(appGradle)![1];
const namespace = /namespace "([^"]+)"/.exec(appGradle)![1];

describe("android build config", () => {
  it("pins only published Gradle dependency versions (a nonexistent version breaks the whole APK build)", () => {
    const gs = /google-services:([\d.]+)/.exec(read("android/build.gradle"))![1];
    const bom = /firebase-bom:([\d.]+)/.exec(appGradle)![1];
    expect(lte(gs, LATEST_GOOGLE_SERVICES), `google-services ${gs}`).toBe(true);
    expect(lte(bom, LATEST_FIREBASE_BOM), `firebase-bom ${bom}`).toBe(true);
  });
  it("keeps app id consistent across Capacitor, Gradle, strings and google-services.json", () => {
    const gsj = JSON.parse(read("android/app/google-services.json"));
    expect(config.appId).toBe(applicationId);
    expect(gsj.client[0].client_info.android_client_info.package_name).toBe(applicationId);
    expect(read(`${res}/values/strings.xml`)).toContain(`>${applicationId}<`);
  });
  it("has MainActivity in the declared namespace", () => {
    const f = `android/app/src/main/java/${namespace.replace(/\./g, "/")}/MainActivity.java`;
    expect(existsSync(join(root, f))).toBe(true);
    expect(read(f)).toContain(`package ${namespace};`);
  });
  it("targets API 24+ so Firebase BoM 35 libraries can be added later", () => {
    expect(Number(/minSdkVersion = (\d+)/.exec(read("android/variables.gradle"))![1])).toBeGreaterThanOrEqual(24);
  });
});

describe("android resources", () => {
  const xml = ["AndroidManifest.xml", ...["mipmap-anydpi-v26/ic_launcher.xml", "mipmap-anydpi-v26/ic_launcher_round.xml", "values/styles.xml"].map((f) => `../res/${f}`)]
    .map((f) => read(`android/app/src/main/${f.startsWith("../res") ? f.slice(3).replace(/^/, "res/").replace("res/res/", "res/") : f}`)).join("\n");
  const defined = (kind: string, name: string) => {
    const dirs = readdirSync(join(root, res)).filter((d) => d.startsWith(kind === "color" ? "values" : kind));
    return dirs.some((d) => readdirSync(join(root, res, d)).some((f) => f.replace(/\.[^.]+$/, "") === name) || (kind === "color" && /<color name="/.test(read(`${res}/${d}/ic_launcher_background.xml`)) && read(`${res}/${d}/ic_launcher_background.xml`).includes(`name="${name}"`)));
  };
  it("resolves every @mipmap, @drawable and @color reference (colorPrimary* come from capacitor-android)", () => {
    const fromLib = new Set(["colorPrimary", "colorPrimaryDark", "colorAccent"]);
    for (const m of xml.matchAll(/@(mipmap|drawable|color)\/(\w+)/g)) {
      if (m[1] === "color" && fromLib.has(m[2])) continue;
      expect(defined(m[1], m[2]), m[0]).toBe(true);
    }
  });
  it("ships launcher icons with the right pixel sizes", () => {
    const sizes: Record<string, number> = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [d, px] of Object.entries(sizes))
      for (const [name, size] of [["ic_launcher", px], ["ic_launcher_round", px], ["ic_launcher_foreground", (px * 108) / 48]] as const) {
        const b = readFileSync(join(root, `${res}/mipmap-${d}/${name}.png`));
        expect([b.readUInt32BE(16), b.readUInt32BE(20)], `${d}/${name}`).toEqual([size, size]);
      }
  });
});

describe("branding and offline fallback", () => {
  it("has every icon the page and manifest point at", () => {
    const html = read("index.html");
    const manifest = JSON.parse(read("public/manifest.webmanifest"));
    const hrefs = [...html.matchAll(/href="\/([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(expect.arrayContaining(["favicon.svg", "manifest.webmanifest"]));
    for (const f of [...hrefs, ...manifest.icons.map((i: { src: string }) => i.src.slice(1))]) expect(existsSync(join(root, "public", f)), f).toBe(true);
  });
  it("bundles the offline page that errorPath points to, linking back to the live site", () => {
    expect(config.server?.errorPath).toBe("offline.html");
    expect(read("public/offline.html")).toContain(`href="${config.server?.url}"`);
  });
});

describe("APK workflow", () => {
  const wf = read(".github/workflows/android.yml");
  it("runs after the ci workflow on main and only for successful pushes", () => {
    const ci = /^name: (\S+)/m.exec(read(".github/workflows/ci.yml"))![1];
    expect(wf).toContain(`workflows: [${ci}]`);
    expect(wf).toContain("conclusion == 'success'");
    expect(wf).toContain("workflow_run.event == 'push'");
    expect(wf).toContain("workflow_dispatch:");
  });
});
