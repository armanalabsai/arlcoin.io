import { expect, test } from "@playwright/test";

import { FORMS, formsOpen } from "../../src/content/forms.ts";
import { SITE } from "../../src/content/site.ts";

// The contact, privacy and terms pages. With no form access key the forms show a closed
// notice; with one, submissions are intercepted here so nothing leaves the test.

const PAGES = [
  ["/contact", "Contact the team"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms of use"],
] as const;

for (const [path, heading] of PAGES) {
  test(`${path} renders without errors or horizontal scroll`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole("link", { name: "ARL home" })).toBeVisible();
    const hscroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(hscroll).toBe(0);
    expect(errors).toEqual([]);
  });
}

test("the Core header and footer link to the buy and contact pages", async ({ page }) => {
  await page.goto("/core");
  const banner = page.getByRole("banner");
  await banner.getByRole("button", { name: "Menu" }).click();
  await banner.locator('a[href="/buy"]').click();
  await expect(page).toHaveURL(/\/buy\/?$/);
  await page.goto("/core");
  const footer = page.getByRole("navigation", { name: "Site" });
  await expect(footer.getByRole("link", { name: "Contact" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Privacy" })).toBeVisible();
});

test("the contact page shows the team email address", async ({ page }) => {
  await page.goto("/contact");
  await expect(page.locator(`main a[href="mailto:${SITE.email}"]`).first()).toBeVisible();
});

test.describe("forms closed", () => {
  test.skip(formsOpen(), "a form access key is configured");

  test("contact shows the closed notice and no form", async ({ page }) => {
    for (const path of ["/contact"]) {
      await page.goto(path);
      await expect(page.getByTestId("form-closed")).toBeVisible();
      await expect(page.locator("form")).toHaveCount(0);
    }
  });
});

test.describe("forms open", () => {
  test.skip(!formsOpen(), "no form access key is configured");

  test("contact shows an error when delivery fails", async ({ page }) => {
    await page.route(FORMS.endpoint, (route) =>
      route.fulfill({ status: 500, json: { success: false } }),
    );
    await page.goto("/contact");
    const form = page.getByRole("form", { name: "Contact" });
    await form.getByLabel("Email", { exact: true }).fill("press@example.com");
    await form.getByLabel("Topic").selectOption("Press");
    await form.getByLabel("Message").fill("A question about the ARL launch timeline.");
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Send message" }).click();
    await expect(form.getByText("The form could not be sent")).toBeVisible();
  });
});
