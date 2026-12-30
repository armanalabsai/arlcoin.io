import { expect, test } from "@playwright/test";

import { ARLCAD_LINKS } from "../../src/content/arlcad.ts";
import { DOCS, docPath } from "../../src/content/docs.ts";
import { FAQ } from "../../src/content/faq.ts";
import { SOLUTIONS } from "../../src/content/solutions.ts";

// The landing page, the FAQ, the published documents and site-wide rules: no links to a code
// host, touch targets of at least 44px, no horizontal scroll.

const PAGES = [
  "/",
  "/faq",
  "/docs",
  ...DOCS.map((d) => docPath(d.slug)),
  ...SOLUTIONS.map((s) => `/${s.slug}`),
];

test("the landing page leads to the developer guide and the Core", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Proof that the work was done.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Try a real check" })).toHaveCount(
    1,
  );
  const cta = page.getByRole("main").getByRole("link", { name: "Start building" }).first();
  await cta.click();
  await expect(page).toHaveURL(/\/build\/?$/);
  await page.goto("/");
  await page.getByRole("link", { name: "Explore the Core ›" }).click();
  await expect(page).toHaveURL(/\/core\/?$/);
  await expect(page.getByTestId("arl-core")).toBeVisible();
});

test("the landing page leads with the product: the token in the menu, and every card opens the site", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main).not.toContainText("21,000,000");
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("link", { name: "Token" })).toHaveCount(0);
  await banner.getByRole("button", { name: "Menu" }).click();
  await expect(banner.getByRole("link", { name: "Token" })).toHaveCount(1);
  await expect(page.getByRole("main").locator("video")).toHaveCount(1);
  // The three product cards open the working feature on this site.
  const products = page.locator("section#products a");
  await expect(products).toHaveCount(3);
  for (const href of await products.evaluateAll((as) =>
    as.map((a) => a.getAttribute("href") ?? ""),
  ))
    expect(href.startsWith("/"), href).toBe(true);
});

test("the FAQ page lists every question and carries FAQPage markup", async ({ page }) => {
  await page.goto("/faq");
  for (const f of FAQ) await expect(page.locator("summary", { hasText: f.question })).toBeVisible();
  const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = ld
    .map((t) => JSON.parse(t) as { "@type": string })
    .find((d) => d["@type"] === "FAQPage");
  expect(faq).toBeTruthy();
});

test("every published document renders", async ({ page }) => {
  for (const d of DOCS) {
    const res = await page.goto(docPath(d.slug));
    expect(res?.status(), d.slug).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: d.title })).toBeVisible();
    await expect(page.locator(".doc-prose")).not.toBeEmpty();
  }
});

test("every landing page has its keyword, metadata, structured data and a way into the app", async ({
  page,
}) => {
  for (const s of SOLUTIONS) {
    const res = await page.goto(`/${s.slug}`);
    expect(res?.status(), s.slug).toBe(200);
    await expect(page).toHaveTitle(s.title);
    await expect(page.getByRole("heading", { level: 1, name: s.heading })).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`https://arlcoin\\.io/${s.slug}/?$`),
    );
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      s.description,
    );
    const types = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(
      (t) => (JSON.parse(t) as { "@type": string })["@type"],
    );
    for (const type of ["BreadcrumbList", "TechArticle", "FAQPage"]) expect(types).toContain(type);
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: s.appLabel }).first()).toHaveAttribute(
      "href",
      s.appPath,
    );
    await expect(main.getByRole("link", { name: "Get ARL" }).first()).toBeVisible();
    // Every other landing page is linked from this one, and all five from the footer.
    for (const o of SOLUTIONS.filter((o) => o.slug !== s.slug))
      await expect(main.locator(`a[href^="/${o.slug}"]`)).toHaveCount(1);
    await expect(
      page.getByRole("navigation", { name: "Use cases", exact: true }).getByRole("link"),
    ).toHaveCount(SOLUTIONS.length);
  }
});

test("llms.txt is served", async ({ request }) => {
  const res = await request.get("/llms.txt");
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain("# ARL");
});

for (const path of PAGES) {
  test(`${path} has no broken code-host links and no horizontal scroll`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(path);
    const hrefs = await page
      .locator("a[href]")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    // The project's own code host account is unavailable; links to it would be broken.
    for (const href of hrefs) expect(href, href).not.toMatch(/gokturkalazdaghan-dot/);
    const hscroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(hscroll).toBe(0);
    expect(errors).toEqual([]);
  });
}

test("header, footer and landing controls are at least 44px tall", async ({ page }) => {
  for (const path of ["/", "/faq", "/contact"]) {
    await page.goto(path);
    const small = await page
      .locator("header a, header button, footer a, main a.inline-flex, main button")
      .evaluateAll((els) =>
        els
          // Layout size, so the scale-down of slides that are not in focus does not count.
          .filter((e) => {
            const el = e as HTMLElement;
            return el.offsetWidth > 0 && el.offsetHeight > 0 && el.offsetHeight < 44;
          })
          .map(
            (e) => `${e.textContent?.trim() ?? ""} ${String((e as HTMLElement).offsetHeight)}px`,
          ),
      );
    expect(small, path).toEqual([]);
  }
});

test("the technology previews swipe and run, and say they are simulated", async ({ page }) => {
  await page.goto("/demo");
  const rail = page.getByRole("group", { name: /1 of 4: AI Payments/ });
  await rail.scrollIntoViewIfNeeded();
  await expect(rail).toContainText("simulated");
  await rail.getByRole("button", { name: "Run a request" }).click();
  await expect(rail).toContainText("never left your wallet", { timeout: 5000 });
  await page.getByRole("button", { name: "Show ZK Privacy" }).click();
  const zk = page.getByRole("group", { name: /3 of 4: ZK Privacy/ });
  await expect(zk).toHaveAttribute("data-active", "true", { timeout: 5000 });
  await zk.getByRole("button", { name: "AI payments first" }).click();
  await expect(zk).toContainText("Proof verified", { timeout: 5000 });
});

test("the brand link goes home, reloads its content and starts it at the top", async ({ page }) => {
  await page.goto("/faq");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "ARL home" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("the header shows ARL as live only while Base Mainnet answers with the token", async ({
  page,
}) => {
  // totalSupply() = 21,000,000 ARL (18 decimals).
  await page.route("https://mainnet.base.org/**", (route) =>
    route.fulfill({
      json: { jsonrpc: "2.0", id: 1, result: "0x" + (21_000_000n * 10n ** 18n).toString(16) },
    }),
  );
  await page.goto("/faq");
  const status = page.locator(
    'header a[href="https://basescan.org/token/0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4"]',
  );
  await expect(status).toHaveAttribute("data-state", "live");
  await expect(status).toHaveAttribute("title", /21,000,000 ARL total supply/);

  await page.unroute("https://mainnet.base.org/**");
  await page.route("https://mainnet.base.org/**", (route) => route.abort());
  await page.reload();
  await expect(status).toHaveAttribute("data-state", "down");
});

test("navigation between pages stays in the same document, through header links and plain links", async ({
  page,
}) => {
  await page.goto("/faq");
  await page.evaluate(() => {
    (window as unknown as { sameDocument?: boolean }).sameDocument = true;
  });

  // The menu shows in the header at every width, with Token as its last item.
  await page.locator("header").getByRole("button", { name: "Menu" }).click();
  await page.locator('header a[href="/buy"]').click();
  await expect(page).toHaveURL(/\/buy\/?$/);
  // A plain anchor, as in documents, is navigated inside the app too.
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = `${window.location.origin}/faq/`;
    a.textContent = "plain link";
    a.id = "plain-link";
    document.querySelector("main")?.prepend(a);
  });
  await page.locator("#plain-link").click();
  await expect(page).toHaveURL(/\/faq\/?$/);

  expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
});

test("the drawing proof reads a file in the browser, records its digest and finds it again", async ({
  page,
}) => {
  // SHA-256 of the three bytes "abc": the page must send this and nothing of the file itself.
  const digest = "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const stored: { label?: string } = {};
  const posted: string[] = [];
  await page.route("**/api/v1/drawings**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      posted.push(request.postData() ?? "");
      stored.label = (JSON.parse(request.postData() ?? "{}") as { label: string }).label;
      await route.fulfill({
        status: 201,
        json: { recorded: true, digest, recordedAt: 1_800_000_000, label: stored.label },
      });
    } else if (stored.label === undefined) {
      await route.fulfill({ status: 404, json: { digest, recorded: false } });
    } else {
      await route.fulfill({
        status: 200,
        json: { digest, recordedAt: 1_800_000_000, label: stored.label },
      });
    }
  });

  await page.goto("/arlcad/proof");
  const file = {
    name: "parcel-12.dwg",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("abc"),
  };
  await page.getByTestId("drawing-file").setInputFiles(file);
  await expect(page.getByTestId("drawing-missing")).toContainText("No record for this file.");
  await expect(page.getByTestId("drawing-missing")).toContainText(digest);

  await page.getByTestId("drawing-label").fill("Parcel 12, North Survey Office");
  await page.getByRole("button", { name: "Record this drawing" }).click();
  const found = page.getByTestId("drawing-found");
  await expect(found).toContainText("Recorded.");
  await expect(found).toContainText("15 January 2027, 08:00 UTC");
  await expect(found).toContainText("Parcel 12, North Survey Office");
  expect(posted).toEqual([JSON.stringify({ digest, label: "Parcel 12, North Survey Office" })]);

  // The receiver chooses the same file and sees the record.
  await page.reload();
  await page.getByTestId("drawing-file").setInputFiles(file);
  await expect(page.getByTestId("drawing-found")).toContainText("This file has a record.");
  await expect(page.getByTestId("drawing-found")).toContainText("parcel-12.dwg was recorded on");
});

test("the ARLCAD page links every download to where it is published and leads with the visitor's device", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/arlcad");
  const main = page.getByRole("main");
  await expect(main).toContainText("ARLCAD, an ARL PROTOCOL product · alazdg");
  await expect(main).toContainText("All rights belong to alazdg.");
  await expect(main).toContainText("Free to download and use.");
  await expect(main).toContainText("Languages: English and Turkish.");
  // The site is in English only: the page carries no text marked as Turkish.
  await expect(page.locator('[lang="tr"]')).toHaveCount(0);
  for (const href of Object.values(ARLCAD_LINKS))
    expect(await main.locator(`a[href="${href}"]`).count(), href).toBeGreaterThan(0);
  // Nothing is served from this site: every file link leaves for the program's own address.
  const files = await main
    .locator("a")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  for (const href of files.filter((h) => /\.(exe|apk|pdf|txt)$/.test(h)))
    expect(href.startsWith("https://arlcad.pages.dev/"), href).toBe(true);
  // A release number or a file size would be stale after the next release.
  await expect(main).not.toContainText(/\b\d+(\.\d+)+\b|\b\d+\s?(MB|KB|GB)\b/);

  // The phone project is an Android phone, the desktop project a Windows browser.
  const mine = testInfo.project.name === "mobile" ? "android" : "windows";
  const featured = main.locator('a[data-featured="true"]');
  await expect(featured).toHaveCount(1);
  await expect(featured).toHaveAttribute("data-device", mine);
  const order = await main.locator("a[data-device]").evaluateAll((as) =>
    as
      .map((a) => ({ d: a.getAttribute("data-device"), y: a.getBoundingClientRect().top }))
      .sort((a, b) => a.y - b.y)
      .map((a) => a.d),
  );
  expect(order[0]).toBe(mine);
  expect(order).toHaveLength(3);

  const hscroll = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(hscroll).toBe(0);
  expect(errors).toEqual([]);
});

test("the landing page, the menu and the footer lead to ARLCAD", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('section#arlcad a[href="/arlcad"]')).toHaveCount(1);
  await expect(page.locator('footer a[href="/arlcad"]')).toHaveCount(1);
  await page.getByRole("banner").getByRole("button", { name: "Menu" }).click();
  await page
    .getByRole("banner")
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link", { name: /ARLCAD/ })
    .click();
  await expect(page).toHaveURL(/\/arlcad\/?$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("surveyors");
});
