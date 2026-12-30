import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ARLCAD_FEEDBACK,
  ARLCAD_FORMATS,
  ARLCAD_LINKS,
  ARLCAD_PRIVACY,
  ARLCAD_QUESTIONS,
  ARLCAD_VIDEO,
  arlcadFaqJsonLd,
  arlcadSoftwareJsonLd,
  arlcadVideoJsonLd,
  deviceFor,
  drawingDigest,
  recordedOn,
} from "../../src/content/arlcad.ts";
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

  it("says for each file type it opens what the file is, without naming another program", () => {
    assert.deepEqual(
      ARLCAD_FORMATS.map((f) => f.ext),
      ["DWG", "DXF", "NCZ", "NCN", "GSI", "LandXML"],
    );
    for (const f of ARLCAD_FORMATS) {
      assert.ok(f.question.includes(f.ext), f.ext);
      assert.ok(f.answer.length > 60, f.ext);
      assert.doesNotMatch(
        `${f.question} ${f.answer}`,
        /autocad|netcad|leica|civil 3d|microstation/i,
      );
    }
  });

  it("gives search engines the same questions and answers the page shows", () => {
    const faq = arlcadFaqJsonLd();
    assert.equal(faq["@type"], "FAQPage");
    assert.deepEqual(
      faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]),
      [...ARLCAD_QUESTIONS, ...ARLCAD_FORMATS].map((f) => [f.question, f.answer]),
    );
  });

  it("answers the questions a visitor asks first, the Windows warning among them", () => {
    assert.ok(ARLCAD_QUESTIONS.length >= 5);
    const text = ARLCAD_QUESTIONS.map((q) => `${q.question} ${q.answer}`).join(" ");
    assert.match(text, /free/i);
    assert.match(text, /without an internet connection|offline/i);
    assert.match(text, /Install/);
    // No way around the warning that weakens the computer's protection.
    assert.doesNotMatch(text, /turn(ing)? (it|your protection|protection) off|disable/i);
    assert.doesNotMatch(text, /autocad|netcad|leica|civil 3d|microstation/i);
    // Nothing that goes stale with a release.
    assert.doesNotMatch(text, /\b\d+(\.\d+)+\b|\b\d+\s?(MB|KB|GB)\b/);
  });

  it("describes the program to search engines as free software, with no version or rating", () => {
    const app = arlcadSoftwareJsonLd();
    assert.equal(app["@type"], "SoftwareApplication");
    assert.equal(app.name, "ARLCAD");
    assert.equal(app.offers.price, "0");
    assert.equal(app.url, "https://arlcoin.io/arlcad/");
    assert.equal(app.downloadUrl, ARLCAD_LINKS.windows);
    assert.ok(app.operatingSystem.includes("Windows") && app.operatingSystem.includes("Android"));
    assert.ok(!("softwareVersion" in app) && !("aggregateRating" in app) && !("fileSize" in app));
  });

  it("is in the file answer engines read, with its page and what it opens", () => {
    const llms = readFileSync(
      join(fileURLToPath(new URL("../..", import.meta.url)), "public/llms.txt"),
      "utf8",
    );
    assert.match(llms, /\[ARLCAD\]\(https:\/\/arlcoin\.io\/arlcad\)/);
    assert.match(llms, /DWG, DXF, NCZ, NCN, GSI and LandXML/);
  });

  it("names one address for problems and requests", () => {
    assert.equal(ARLCAD_FEEDBACK, "team@arlcoin.io");
  });
});

describe("ARLCAD tour video", () => {
  const site = fileURLToPath(new URL("../..", import.meta.url));

  it("is served by this site with a poster, small enough to publish", () => {
    assert.equal(ARLCAD_VIDEO.src, "/arlcad-tour.mp4");
    assert.equal(ARLCAD_VIDEO.poster, "/arlcad-tour-poster.jpg");
    const video = statSync(join(site, "public", ARLCAD_VIDEO.src));
    const poster = statSync(join(site, "public", ARLCAD_VIDEO.poster));
    // The host refuses a file over 25 MiB; a short tour should stay far below that.
    assert.ok(video.size > 100_000 && video.size < 8_000_000, `video is ${video.size} bytes`);
    assert.ok(poster.size > 10_000 && poster.size < 400_000, `poster is ${poster.size} bytes`);
  });

  it("is shown on the ARLCAD page under the downloads", () => {
    const page = readFileSync(join(site, "app/arlcad/page.tsx"), "utf8");
    assert.ok(page.indexOf("<ArlcadDownloads />") < page.indexOf("ARLCAD_VIDEO.src"));
    assert.match(page, /poster=\{ARLCAD_VIDEO\.poster\}/);
    assert.match(page, /arlcadVideoJsonLd\(\)/);
  });

  it("describes itself to search engines with its file, picture, date and length", () => {
    const video = arlcadVideoJsonLd();
    assert.equal(video["@type"], "VideoObject");
    assert.equal(video.contentUrl, "https://arlcoin.io/arlcad-tour.mp4");
    assert.equal(video.thumbnailUrl, "https://arlcoin.io/arlcad-tour-poster.jpg");
    assert.match(video.uploadDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(video.duration, `PT${ARLCAD_VIDEO.seconds}S`);
    assert.ok(ARLCAD_VIDEO.seconds > 20 && ARLCAD_VIDEO.seconds < 90);
    assert.ok(video.description.length > 40 && !/\d+\.\d+\.\d+/.test(video.description));
  });

  it("is in the file answer engines read", () => {
    const llms = readFileSync(join(site, "public/llms.txt"), "utf8");
    assert.match(llms, /\[ARLCAD tour video\]\(https:\/\/arlcoin\.io\/arlcad-tour\.mp4\)/);
  });
});

describe("ARLCAD drawing proof", () => {
  it("computes the SHA-256 digest of a file's bytes, the same on every device", async () => {
    assert.equal(
      await drawingDigest(new TextEncoder().encode("abc").buffer as ArrayBuffer),
      "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("writes the time of a record in UTC, so two readers see the same words", () => {
    assert.equal(recordedOn(1_800_000_000), "15 January 2027, 08:00 UTC");
  });

  it("is a page of the site and can be found in its search", () => {
    assert.ok((SITE_PAGES as readonly string[]).includes("/arlcad/proof"));
    assert.ok(SEARCH_INDEX.some((e) => e.href === "/arlcad/proof"));
  });
});

describe("the site's language", () => {
  // The site is in English only (owner, 29 December 2026). Pages, components and the search
  // index carry no Turkish text. Not scanned: the parsers that read what a visitor pastes, which
  // must know words of other languages, and the team list, which holds people's names.
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? files(join(dir, e.name))
        : /\.tsx?$/.test(e.name)
          ? [join(dir, e.name)]
          : [],
    );
  const TURKISH = /[ğĞşŞıİ]|lang="tr"/;

  it("has no Turkish text in pages, components or the search index", () => {
    const scanned = [...files("app"), ...files("src/site"), "src/content/searchIndex.ts"];
    assert.ok(scanned.length > 40, String(scanned.length));
    const found = scanned.filter((f) => TURKISH.test(readFileSync(join(root, f), "utf8")));
    assert.deepEqual(found, []);
  });
});

describe("ARLCAD privacy page", () => {
  const all = ARLCAD_PRIVACY.flatMap((s) => [s.title, ...s.items]).join(" ");

  it("says what leaves the device by itself, what leaves only when a feature is used, and what stays", () => {
    assert.deepEqual(
      ARLCAD_PRIVACY.map((s) => s.id),
      ["by-itself", "when-you-use-it", "location", "on-your-device", "contact"],
    );
    for (const word of ["update", "map", "remote", "feedback", "correction service"]) {
      assert.match(all, new RegExp(word, "i"), word);
    }
    assert.match(all, /no ads?|no advert/i);
    assert.match(all, /team@arlcoin\.io/);
  });

  it("names the one case where a position leaves the phone", () => {
    const location = ARLCAD_PRIVACY.find((s) => s.id === "location");
    assert.match(location?.items.join(" ") ?? "", /approximate position/i);
    assert.match(location?.items.join(" ") ?? "", /Android/);
  });

  it("is listed in the site map and the search index, and linked from the ARLCAD page", () => {
    assert.ok((SITE_PAGES as readonly string[]).includes("/arlcad/privacy"));
    assert.ok(SEARCH_INDEX.some((e) => e.href === "/arlcad/privacy"));
    const page = readFileSync(
      join(fileURLToPath(new URL("../..", import.meta.url)), "app/arlcad/page.tsx"),
      "utf8",
    );
    assert.match(page, /\/arlcad\/privacy/);
  });
});
