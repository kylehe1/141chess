import { test, expect, type Page, type Browser } from "@playwright/test";
import { Chess } from "chess.js";
import { readFileSync, mkdirSync } from "node:fs";
import type { View } from "../src/game";
const base = process.env.BASE || "http://localhost:4173";
const names = [
  "Delta",
  "Orion",
  "Rookby",
  "Finn",
  "Nocturne",
  "June",
  "Maple",
  "Kestrel",
  "Crow",
];
const snapshots = new Map<Page, View>();
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const click = (p: Page, name: string) => button(p, name).click();
const board = (p: Page, n: number) => p.locator('[data-board="' + n + '"]');
const latest = (p: Page) => snapshots.get(p)!;
const shot = async (p: Page, name: string) => {
  mkdirSync("shots", { recursive: true });
  await p.screenshot({ path: "shots/" + name + ".png" });
};
async function move(p: Page, n: number, uci: string, touch = false) {
  const el = board(p, n);
  await expect(el).toHaveAttribute("data-active", "true");
  const plies = Number(await el.getAttribute("data-plies"));
  for (const s of [uci.slice(0, 2), uci.slice(2, 4)]) {
    const square = el.locator('[data-square="' + s + '"]').first();
    if (touch) await square.tap();
    else await square.click();
  }
  await expect(el).toHaveAttribute("data-plies", String(plies + 1));
}
async function open(browser: Browser, url: string, i: number, mobile = false) {
  const p = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1366, height: 768 },
    hasTouch: mobile,
    isMobile: mobile,
    permissions: ["clipboard-read", "clipboard-write"],
    extraHTTPHeaders: process.env.BYPASS
      ? { "x-vercel-protection-bypass": process.env.BYPASS }
      : {},
  });
  p.on("pageerror", (e) => console.log("ERROR", e.message));
  p.on("websocket", (ws) => {
    if (ws.url().includes("/api/ws"))
      ws.on("framereceived", (f) => {
        const m = JSON.parse(f.payload.toString());
        if (m.state) snapshots.set(p, m.state);
        if (m.error) console.log("rejected", m.error);
      });
  });
  await p.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        if (this.url.includes("/api/ws"))
          window.addEventListener("test-renew", () => this.close(), {
            once: true,
          });
      }
    };
  });
  await p.goto(url);
  await p.getByPlaceholder("Your name").fill(names[i]);
  return p;
}
for (const n of [1, 5, 8])
  test("1v" + n, async ({ browser }) => {
    const a = await open(browser, base, 0);
    await click(a, String(n));
    if (n === 1) await shot(a, "home");
    if (n === 5) {
      await a.locator("select").first().selectOption("0");
      await a.getByLabel("Solo seconds").fill("35");
    }
    await click(a, "Create Room");
    await click(a, "Copy Invite Link");
    const url = await a.evaluate(() => navigator.clipboard.readText());
    expect(url).toEqual(a.url());
    const all = [a];
    try {
      for (let i = 1; i <= n; i++) {
        const p = await open(browser, url, i, n === 1);
        all.push(p);
        await click(p, "Join Room");
        await expect(p.locator(".ready")).toBeVisible();
      }
      for (const p of all)
        await expect(p.locator(".player")).toHaveCount(n + 1);
      const b = all[1];
      const positions = () =>
        a
          .locator("article")
          .evaluateAll((els) =>
            els.map((e) => e.getBoundingClientRect().toJSON()),
          );
      const before = await positions();
      if (n === 5) {
        for (const p of all.slice(0, -1)) await click(p, "Ready");
        for (const p of all) {
          await expect(p.locator(".no")).toHaveCount(1);
          await expect(p.locator("[data-active=true]")).toHaveCount(0);
          await expect(p.locator(".clock.active")).toHaveCount(0);
        }
        await click(a, "Not Ready");
        await button(a, "Ready").waitFor();
        await shot(a, "ready");
        await click(a, "Ready");
        await expect(b.locator(".no")).toHaveCount(1);
        await click(all[n], "Ready");
      } else if (n === 1) {
        await click(b, "Ready");
        await expect(a.locator(".yes")).toHaveCount(1);
        await click(a, "Ready");
      } else await Promise.all(all.map((p) => click(p, "Ready")));
      for (const p of all) await expect(p.locator(".ready")).toHaveCount(0);
      expect(await positions()).toEqual(before);
      await expect
        .poll(() => all.every((p) => latest(p).phase === "playing"))
        .toBe(true);
      const round = latest(a);
      expect(
        round.boards.every(
          (b) => b.since === round.start && b.w === round.settings.solo * 1000,
        ),
      ).toBe(true);
      expect(
        all.every(
          (p) =>
            latest(p).round === round.round && latest(p).start === round.start,
        ),
      ).toBe(true);
      expect(latest(b).boards.length).toBe(1);
      await move(a, 1, n === 5 ? "f2f3" : "e2e4");
      await expect(board(a, 1)).toHaveAttribute("data-active", "false");
      await expect(a.locator("[data-active=true]")).toHaveCount(n - 1);
      if (n === 1) {
        await expect(board(b, 1)).toHaveAttribute("data-active", "true");
        await shot(b, "mobile");
      }
      await move(b, 1, "e7e5", n === 1);
      await expect(board(a, 1)).toHaveAttribute("data-active", "true");
      await b.reload();
      await expect(board(b, 1)).toHaveAttribute("data-plies", "2");
      if (n > 1) {
        for (let i = 2; i <= n; i++) await move(a, i, "d2d4");
        await Promise.all(all.slice(2).map((p, i) => move(p, i + 2, "d7d5")));
        await expect(a.locator("[data-active=true]")).toHaveCount(n);
        expect(
          latest(a).boards.every((b) => b.moves.length === 2),
        ).toBeTruthy();
        if (n === 8) {
          for (const [width, height] of [
            [1920, 1080],
            [1366, 768],
            [1024, 768],
            [390, 844],
          ]) {
            await a.setViewportSize({ width, height });
            await a.waitForTimeout(220);
            const boxes = await positions();
            expect(
              boxes.every(
                (x) =>
                  x.right <= width &&
                  x.bottom <= height &&
                  x.width === boxes[0].width,
              ),
            ).toBe(true);
            await shot(a, "eight-" + width);
          }
          await click(a, "3");
          await move(a, 3, "c2c4");
          await click(a, "All");
        }
      }
      if (n === 5) {
        await move(a, 1, "g2g4");
        await move(b, 1, "d8h4");
        await expect(board(a, 1)).toContainText("Checkmate");
        await click(b, "Watch games");
        await expect(b.locator("article")).toHaveCount(5);
        await shot(a, "five");
      }
      for (let i = n === 5 ? 2 : 1; i <= n; i++) {
        if (n === 5 && i === 3) continue;
        const p = all[i];
        await click(p, "Game actions " + names[i]);
        if (n === 5 && i === 4) {
          await click(p, "Offer draw");
          await click(a, "Accept");
        } else {
          await click(p, "Resign");
          await click(p, "Confirm resignation");
        }
      }
      await expect(a.locator("nav .again")).toBeVisible({ timeout: 45000 });
      await expect(a.locator(".results")).toHaveCount(0);
      await expect(a.locator(".finished")).toHaveCount(n);
      expect(latest(a).tally).toEqual(
        n === 5
          ? { wins: 2, losses: 2, draws: 1, active: 0 }
          : { wins: n, losses: 0, draws: 0, active: 0 },
      );
      if (n === 5) {
        expect(latest(a).boards[2].end?.reason).toBe("Timeout");
        await shot(a, "results");
      }
      await click(a, "Settings");
      await click(a, "Match details & PGN");
      const download = a.waitForEvent("download");
      await click(a, "Download PGN");
      const file = readFileSync(await (await download).path(), "utf8");
      const games = file.split(/\n\n(?=\[Event )/);
      expect(games.length).toBe(n);
      games.forEach((text, i) => {
        const g = new Chess();
        g.loadPgn(text);
        expect(g.history()).toEqual(latest(a).boards[i].moves);
      });
      await click(a, "Review games");
      await click(a, "Next");
      await click(a, "Previous");
      await click(a, "Results");
      await click(a, "Close");
      await click(a, "Ready");
      for (const p of all) {
        await expect(p.locator(".no")).toHaveCount(n);
        await expect(p.locator(".yes")).toHaveCount(1);
      }
      await expect(button(a, "Not Ready")).toBeVisible();
      expect(latest(a).round).not.toBe(round.round);
      await Promise.all(all.slice(1).map((p) => click(p, "Ready")));
      await expect(a.locator("[data-active=true]")).toHaveCount(n);
    } finally {
      for (const p of all) await p.context().close();
    }
  });

test("host swap, drag, renewal and promotion recovery at maximum time", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await a.locator("select").first().selectOption("0");
  await a.getByLabel("Solo seconds").fill("7200");
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  try {
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    await click(a, "Ready");
    await expect(a.locator(".yes")).toHaveCount(1);
    await expect(b.locator(".yes")).toHaveCount(1);
    await click(a, "Settings");
    await click(a, "Make solo");
    await expect(a.locator(".no")).toHaveCount(2);
    await expect.poll(() => latest(b).me).toEqual(0);
    expect(latest(b).host).toEqual(1);
    await expect.poll(() => latest(a).me).toEqual(1);
    await expect.poll(() => latest(a).lobby).toEqual(latest(b).lobby);
    await Promise.all([a, b].map((p) => click(p, "Ready")));
    await expect(board(b, 1)).toHaveAttribute("data-active", "true");
    const sq = (s: string) =>
      board(b, 1)
        .locator('[data-square="' + s + '"]')
        .first();
    const drag = await sq("a2").boundingBox(),
      drop = await sq("a4").boundingBox();
    await b.mouse.move(drag!.x + 20, drag!.y + 20);
    await b.mouse.down();
    await b.mouse.move(drop!.x + 20, drop!.y + 20, { steps: 12 });
    await b.mouse.up();
    await expect(board(a, 1)).toHaveAttribute("data-plies", "1");
    await expect(board(b, 1)).toHaveAttribute("data-plies", "1");
    await expect.poll(() => latest(b).boards).toEqual(latest(a).boards);
    const old = latest(b);
    await b.evaluate(() => window.dispatchEvent(new Event("test-renew")));
    await expect.poll(() => latest(b).rev).toBeGreaterThan(old.rev);
    await expect(b.getByRole("alert")).toHaveCount(0);
    await expect(board(b, 1)).toHaveAttribute("data-plies", "1");
    expect(latest(b).round).toEqual(old.round);
    expect(latest(b).boards).toEqual(old.boards);
    for (const [i, m] of [
      "h7h5",
      "a4a5",
      "h5h4",
      "a5a6",
      "h4h3",
      "a6b7",
      "h3g2",
    ].entries())
      await move(i % 2 ? b : a, 1, m);
    await sq("b7").click();
    await sq("a8").click();
    await button(b, "Knight").waitFor();
    await b.reload();
    await click(b, "Knight");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "9");
    expect(latest(a).boards[0].moves[8]).toMatch(/bxa8=N/);
    await click(b, "Game actions Delta");
    await click(b, "Resign");
    await click(b, "Confirm resignation");
    await expect(a.locator("nav .again")).toBeVisible();
    await click(a, "Settings");
    await click(a, "Leave room");
    await expect(a.getByPlaceholder("Your name")).toBeVisible();
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});
