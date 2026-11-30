import { expect, test, type Page } from '@playwright/test';

// The map zooms between pages (src/scripts/map-zoom.js): a cross-document view transition that
// runs only from one visible map to another, and leaves nothing behind.

declare global {
  interface Window {
    zoom?: { transition: boolean; classes?: string; mapAnimations?: number };
  }
}

/** What the new page's transition did, read after the page's own handlers ran. */
async function recordZoom(page: Page) {
  await page.addInitScript(() => {
    addEventListener('pagereveal', (e) => {
      const vt = (e as PageRevealEvent).viewTransition;
      const zoom: NonNullable<Window['zoom']> = { transition: !!vt };
      window.zoom = zoom;
      vt?.ready
        .then(() => new Promise((r) => setTimeout(r, 30)))
        .then(() => {
          zoom.classes = document.documentElement.className;
          zoom.mapAnimations = document.getAnimations().filter((a) => /\(map\)$/.test((a.effect as KeyframeEffect | null)?.pseudoElement ?? '')).length;
        })
        .catch(() => {});
    });
  });
}
const zoomOf = (page: Page) => page.evaluate(() => window.zoom);
const leftovers = (page: Page) =>
  page.evaluate(() => document.documentElement.className.includes('map-zoom') || !!document.querySelector('[style*="view-transition-name"]'));

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await recordZoom(page);
});

test('a click on a capability zooms the map in, and clears up after', async ({ page }) => {
  await page.goto('/skills-map/measurement/');
  await page.locator('figure[data-map-zoom] a.n-c[data-id="product-instrumentation"]').click();
  await expect(page).toHaveURL(/\/skills-map\/measurement\/product-instrumentation\/$/);
  await expect.poll(async () => (await zoomOf(page))?.classes).toContain('map-zoom-in');
  // the UA's group animation, plus the script's own on the two snapshots
  expect((await zoomOf(page))?.mapAnimations).toBeGreaterThan(1);
  await expect.poll(() => leftovers(page)).toBe(false);
});

test('a breadcrumb up zooms the map out', async ({ page }) => {
  await page.goto('/skills-map/measurement/product-instrumentation/');
  await page.locator('nav.crumbs a[href="/skills-map/measurement/"]').click();
  await expect(page).toHaveURL(/\/skills-map\/measurement\/$/);
  await expect.poll(async () => (await zoomOf(page))?.classes).toContain('map-zoom-out');
  await expect.poll(() => leftovers(page)).toBe(false);
});

test('a page without a map gets no transition', async ({ page }) => {
  await page.goto('/skills-map/measurement/');
  await page.locator('nav.nav a[href="/about/"]').click();
  await expect(page).toHaveURL(/\/about\/$/);
  expect(await zoomOf(page)).toEqual({ transition: false });
});
