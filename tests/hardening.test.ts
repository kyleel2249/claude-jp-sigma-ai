/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("android hardening", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  it("blocks cleartext traffic and keeps app data out of backups", () => {
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:networkSecurityConfig="@xml/network_security_config"');
  });
  it("ships the network security config the manifest points at, forbidding cleartext", () => {
    const f = "android/app/src/main/res/xml/network_security_config.xml";
    expect(existsSync(join(root, f))).toBe(true);
    expect(read(f)).toContain('cleartextTrafficPermitted="false"');
  });
});
