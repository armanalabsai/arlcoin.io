import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ARLCAD_LINKS, deviceFor } from "../../src/content/arlcad.ts";
import { SEARCH_INDEX } from "../../src/content/searchIndex.ts";
import { SITE_PAGES } from "../../src/content/site.ts";

const UA = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  linux: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
};

describe("ARLCAD download page", () => {
  it("picks the installer for Windows and Android, and the browser version for the rest", () => {
    assert.equal(deviceFor(UA.windows), "windows");
    assert.equal(deviceFor(UA.android), "android");
    assert.equal(deviceFor(UA.iphone), "web");
    assert.equal(deviceFor(UA.mac), "web");
    assert.equal(deviceFor(UA.linux), "web");
    assert.equal(deviceFor(""), "web");
  });

  it("links to the files where they are published, never to a copy on this site", () => {
    assert.deepEqual(ARLCAD_LINKS, {
      windows: "https://arlcad.pages.dev/ARLCAD-Kurulum.exe",
      android: "https://arlcad.pages.dev/ARLCAD.apk",
      web: "https://arlcad.pages.dev/",
      steps: "https://arlcad.pages.dev/indir",
      guideTr: "https://arlcad.pages.dev/ARLCAD-Kilavuz-TR.pdf",
      guideEn: "https://arlcad.pages.dev/ARLCAD-Guide-EN.pdf",
      licence: "https://arlcad.pages.dev/LISANS.txt",
    });
  });

  it("is in the sitemap list and in the site search", () => {
    assert.ok((SITE_PAGES as readonly string[]).includes("/arlcad"));
    assert.ok(SEARCH_INDEX.some((e) => e.href === "/arlcad"));
  });
});
