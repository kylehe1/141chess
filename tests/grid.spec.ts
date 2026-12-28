import { test, expect } from "@playwright/test";
test("reference crop and zoom", async ({ page }) => {
  test.skip(!!process.env.BASE, "Development fixture");
  await page.setViewportSize({ width: 1454, height: 1654 });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.goto("http://localhost:4173/tests/grid.html");
  await expect(page.locator("article")).toHaveCount(7);
  await expect(page.locator("[data-active=true]")).toHaveCount(2);
  await expect(page.locator(".finished")).toHaveCount(2);
  await page.locator('[data-board="3"] [data-square="b1"]').first().click();
  await page.screenshot({ path: "shots/seven.png" });
  for (const zoom of [1, 1.25, 1.5]) {
    await page.setViewportSize({
      width: Math.floor(1454 / zoom),
      height: Math.floor(1654 / zoom),
    });
    await page.reload();
    await expect(page.locator("article")).toHaveCount(7);
    const boxes = await page
      .locator(".surface")
      .evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().toJSON()),
      );
    expect(boxes[0].x).toEqual(boxes[6].x);
    expect(boxes[3].y).toBeGreaterThan(boxes[0].bottom);
    expect(
      boxes.every(
        (b) =>
          b.width === boxes[0].width &&
          b.height === b.width &&
          b.bottom <= 1654 / zoom,
      ),
    ).toBeTruthy();
  }
});
