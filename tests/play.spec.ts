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
  "Birch",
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
  // The mover sees it at once. Wait for the server to agree as well.
  await expect
    .poll(() => latest(p).boards.find((b) => b.id === String(n))!.moves.length)
    .toBeGreaterThan(plies);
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
for (const n of [1, 4, 5, 9])
  test("1v" + n, async ({ browser }) => {
    const a = await open(browser, base, 0);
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
      if (n > 1) {
        const rows = new Map<number, number>();
        for (const x of before) rows.set(x.y, (rows.get(x.y) ?? 0) + 1);
        expect([...rows.values()]).toEqual(
          { 4: [3, 1], 5: [3, 2], 9: [3, 3, 3] }[n],
        );
        await shot(a, "lobby-" + n);
        await shot(b, "lobby-opponent-" + n);
      }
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
      expect(latest(b).boards.length).toBe(n);
      await expect(b.locator(".others article")).toHaveCount(n - 1);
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
        for (let i = 2; i <= n; i++)
          await expect(board(b, i)).toHaveAttribute("data-plies", "2");
        // Other games are view-only for an opponent.
        await board(b, 2).locator('[data-square="g8"]').first().click();
        await expect(b.locator(".others [data-active=true]")).toHaveCount(0);
        await expect(b.locator(".others header button:enabled")).toHaveCount(0);
        for (const [width, height] of [
          [1920, 1080],
          [1366, 768],
          [1024, 768],
          [844, 390],
          [768, 1024],
          [390, 844],
          [390, 664],
        ]) {
          await b.setViewportSize({ width, height });
          await b.waitForTimeout(220);
          const boxes = await b
            .locator("article, .history")
            .evaluateAll((els) =>
              els.map((e) => e.getBoundingClientRect().toJSON()),
            );
          await shot(b, "others-" + n + "-" + width + "x" + height);
          const [own, history, ...rest] = boxes;
          expect(rest.length).toBe(n - 1);
          // Every piece sits inside its square, even on the smallest boards.
          expect(
            await b.locator(".others [data-piece] svg").evaluateAll((els) =>
              els.every((e) => {
                const x = e.getBoundingClientRect(),
                  y = e.closest("[data-square]")!.getBoundingClientRect();
                return (
                  x.width > y.width * 0.8 &&
                  x.top >= y.top - 1 &&
                  x.bottom <= y.bottom + 1
                );
              }),
            ),
          ).toBe(true);
          for (const x of rest) {
            expect(x.width).toBeGreaterThan(35);
            expect(x.width).toBeLessThan(own.width / 3);
            expect(x.left >= 0 && x.right <= width).toBe(true);
            expect(x.top >= 0 && x.bottom <= height).toBe(true);
            for (const y of [own, history])
              expect(x.left >= y.right || x.top >= y.bottom).toBe(true);
          }
        }
        await b.setViewportSize({ width: 1366, height: 768 });
        if (n === 9) {
          for (const [width, height] of [
            [1920, 1080],
            [1366, 768],
            [1024, 768],
            [1908, 890],
            [390, 844],
          ]) {
            await a.setViewportSize({ width, height });
            await a.waitForTimeout(220);
            const boxes = await positions();
            expect(new Set(boxes.map((x) => x.y)).size).toBe(3);
            expect(
              await a.evaluate(() => {
                const el = document.scrollingElement!;
                return (
                  el.scrollHeight <= innerHeight && el.scrollWidth <= innerWidth
                );
              }),
            ).toBe(true);
            expect(
              boxes.every(
                (x) =>
                  x.right <= width &&
                  x.bottom <= height &&
                  x.width === boxes[0].width,
              ),
            ).toBe(true);
            await shot(a, "nine-" + width);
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
        await expect(board(all[2], 1)).toContainText("Checkmate");
        await shot(all[2], "others-finished");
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

test("captures, annotations, drag hints, premoves and draw controls", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await a.setViewportSize({ width: 1470, height: 755 });
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  try {
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    await Promise.all([a, b].map((p) => click(p, "Ready")));
    await expect(board(a, 1)).toHaveAttribute("data-active", "true");
    const square = (p: Page, s: string) =>
      board(p, 1)
        .locator('[data-square="' + s + '"]')
        .first();
    const at = async (p: Page, s: string) => {
      const box = (await square(p, s).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };
    const drag = async (
      p: Page,
      from: string,
      to: string,
      button: "left" | "right",
    ) => {
      await p.mouse.move(...(await at(p, from)));
      await p.mouse.down({ button });
      await p.mouse.move(...(await at(p, to)), { steps: 12 });
    };
    const dot = (s: string) =>
      square(a, s)
        .locator(":scope > div")
        .evaluate((el) => getComputedStyle(el).backgroundImage);
    await square(a, "e2").click();
    await expect.poll(() => dot("e4")).toContain("radial-gradient");
    await drag(a, "g1", "f3", "left");
    await expect.poll(() => dot("f3")).toContain("radial-gradient");
    expect(await dot("e4")).toEqual("none");
    await a.mouse.move(...(await at(a, "g1")));
    await a.mouse.up();
    const browserMenu = a.evaluate(
      () =>
        new Promise((done) =>
          window.addEventListener(
            "contextmenu",
            (e) => done(!e.defaultPrevented),
            { once: true },
          ),
        ),
    );
    await square(a, "d4").click({ button: "right" });
    await expect(square(a, "d4").locator(":scope > div")).toHaveCSS(
      "background-color",
      "rgb(228, 84, 84)",
    );
    expect(await browserMenu).toBe(false);
    await drag(a, "f3", "e5", "right");
    await a.mouse.up({ button: "right" });
    const arrows = a.locator('path[stroke="#ffaa00"]');
    await expect(arrows).toHaveCount(1);
    await expect(b.locator('path[stroke="#ffaa00"]')).toHaveCount(0);
    await shot(a, "annotations");
    await square(a, "d4").click({ button: "right" });
    await expect(square(a, "d4").locator(":scope > div")).not.toHaveCSS(
      "background-color",
      "rgb(228, 84, 84)",
    );
    await square(a, "a3").click();
    await expect(arrows).toHaveCount(0);
    await move(a, 1, "e2e4");
    // The capture is impossible until black has played d5.
    await square(a, "e4").click();
    await square(a, "d5").click();
    await expect(board(a, 1)).toHaveAttribute("data-premove", "e4d5");
    // Drawing keeps the premove. One left click then wipes only the drawings.
    await square(a, "c6").click({ button: "right" });
    await drag(a, "g1", "f3", "right");
    await a.mouse.up({ button: "right" });
    await expect(arrows).toHaveCount(1);
    await expect(board(a, 1)).toHaveAttribute("data-premove", "e4d5");
    await shot(a, "premove-arrow");
    await square(a, "h5").click();
    await expect(arrows).toHaveCount(0);
    await expect(square(a, "c6").locator(":scope > div")).not.toHaveCSS(
      "background-color",
      "rgb(228, 84, 84)",
    );
    await expect(board(a, 1)).toHaveAttribute("data-premove", "e4d5");
    await expect(a.locator("header .notice")).toHaveCount(0);
    await shot(a, "premove");
    await square(b, "d7").click();
    await square(b, "d5").click();
    for (const p of [a, b])
      await expect(board(p, 1)).toHaveAttribute("data-plies", "3");
    await expect(a.getByLabel("Your captures")).toContainText("♟");
    await expect(b.getByLabel("Their captures")).toContainText("♟");
    await drag(a, "b1", "b5", "left");
    await a.mouse.up();
    await expect(board(a, 1)).toHaveAttribute("data-premove", "b1b5");
    await move(b, 1, "d8d5");
    await expect(board(a, 1)).not.toHaveAttribute("data-premove", "b1b5");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "4");
    await expect(a.getByLabel("Their captures")).toContainText("♙");
    await expect(b.getByLabel("Your captures")).toContainText("♙");
    for (const p of [a, b]) {
      await expect(p.locator(".captures")).toBeInViewport({ ratio: 1 });
      await click(p, "Draw / Resign");
      await expect(p.locator(".popover button")).toHaveText([
        "Offer draw",
        "Resign",
        "Cancel",
      ]);
      await click(p, "Cancel");
    }
    const baselines = await a
      .locator(".captures small")
      .evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().bottom)),
      );
    expect(new Set(baselines).size).toBe(1);
    await shot(a, "solo");
    await click(a, "Draw / Resign");
    await click(a, "Offer draw");
    await expect(board(b, 1).locator(".draw-offer")).toContainText(
      "Draw offered",
    );
    await shot(b, "draw-offer");
    await click(b, "Decline");
    await expect(a.locator(".notice")).toHaveCount(0);
    await click(b, "Draw / Resign");
    await click(b, "Offer draw");
    await click(a, "Accept");
    await expect(a.locator(".finished")).toContainText("Draw");
    await shot(a, "finished");
    await click(b, "Ready");
    await expect(button(b, "Not Ready")).toBeVisible();
    await click(a, "Ready");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "0");
    await expect(a.getByLabel("Your captures")).toHaveText("You —");
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});

test("independent premoves and captures survive switching focused boards", async ({
  browser,
}) => {
  const a = await open(browser, base, 0, true);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  await click(b, "Join Room");
  await expect(a.locator(".player")).toHaveCount(2);
  const c = await open(browser, a.url(), 2);
  try {
    await click(c, "Join Room");
    for (const p of [a, b, c])
      await expect(p.locator(".player")).toHaveCount(3);
    await Promise.all([a, b, c].map((p) => click(p, "Ready")));
    await expect(a.locator("[data-active=true]")).toHaveCount(2);
    for (const i of [1, 2]) {
      await click(a, String(i));
      await move(a, i, "e2e4", true);
      const el = board(a, i);
      for (const sq of ["e4", "d5"])
        await el.locator('[data-square="' + sq + '"]').tap();
      await expect(el).toHaveAttribute("data-premove", "e4d5");
    }
    await board(a, 2).locator('[data-square="h5"]').tap();
    await expect(board(a, 2)).not.toHaveAttribute("data-premove", "e4d5");
    for (const p of [b, c]) {
      for (const sq of ["d7", "d5"])
        await p.locator('.grid [data-square="' + sq + '"]').click();
    }
    await expect(board(b, 1)).toHaveAttribute("data-plies", "3");
    await click(a, "All");
    await expect(board(a, 1).getByLabel("Your captures")).toContainText("♟");
    await expect(board(a, 2).getByLabel("Your captures")).toHaveText("You —");
    await expect(board(a, 2)).toHaveAttribute("data-active", "true");
    await a.setViewportSize({ width: 1366, height: 768 });
    await expect(a.locator(".switch")).toHaveCount(0);
    await shot(a, "pair");
    for (const p of [b, c]) {
      await click(p, "Draw / Resign");
      await click(p, "Resign");
      await click(p, "Confirm resignation");
    }
    await expect(a.locator("nav .again")).toBeVisible();
  } finally {
    for (const p of [a, b, c]) await p.context().close();
  }
});

test("chained premoves cost no time and closed tabs end only their games", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  await click(b, "Join Room");
  await expect(a.locator(".player")).toHaveCount(2);
  const c = await open(browser, a.url(), 2);
  try {
    await click(c, "Join Room");
    for (const p of [a, b, c])
      await expect(p.locator(".player")).toHaveCount(3);
    await Promise.all([a, b, c].map((p) => click(p, "Ready")));
    await expect(a.locator("[data-active=true]")).toHaveCount(2);
    await move(a, 1, "e2e4");
    const clock = latest(a).boards[0].w;
    const square = (s: string) =>
      board(a, 1)
        .locator('[data-square="' + s + '"]')
        .first();
    // The premove answers at once, so move() would miss the single new ply.
    const reply = async (...squares: string[]) => {
      await expect(board(b, 1)).toHaveAttribute("data-active", "true");
      for (const s of squares)
        await b
          .locator('[data-square="' + s + '"]')
          .first()
          .click();
    };
    // The same knight twice by click, then by drag, then an illegal move.
    for (const s of ["g1", "f3", "f3", "g5"]) await square(s).click();
    const from = (await square("g5").boundingBox())!,
      to = (await square("f7").boundingBox())!;
    await a.mouse.move(from.x + 20, from.y + 20);
    await a.mouse.down();
    await a.mouse.move(to.x + 20, to.y + 20, { steps: 10 });
    await a.mouse.up();
    // The drag library ignores clicks for 50ms after a drop.
    await a.waitForTimeout(100);
    for (const s of ["a1", "a5", "b2", "b3"]) await square(s).click();
    await expect(board(a, 1)).toHaveAttribute(
      "data-premove",
      "g1f3,f3g5,g5f7,a1a5,b2b3",
    );
    await expect(square("f7").locator('[data-piece="wN"]')).toHaveCount(1);
    await shot(a, "premove-chain");
    await reply("a7", "a6");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "3");
    await reply("a6", "a5");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "5");
    await reply("h7", "h6");
    await expect(board(a, 1)).toHaveAttribute("data-plies", "7");
    expect(latest(a).boards[0].w).toBe(clock);
    await reply("e8", "f7");
    await expect(board(a, 1)).toHaveAttribute("data-active", "true");
    await expect(board(a, 1)).not.toHaveAttribute("data-premove");
    expect(latest(a).boards[0].moves).toEqual(
      "e4 a6 Nf3 a5 Ng5 h6 Nxf7 Kxf7".split(" "),
    );
    await b.close();
    await expect(board(a, 1)).toContainText("Abandoned", { timeout: 20000 });
    await expect(board(a, 1)).toContainText("Delta wins");
    await expect(board(a, 2)).toHaveAttribute("data-active", "true");
    await a.close();
    await expect(board(c, 2)).toContainText("Rookby wins", { timeout: 20000 });
    await click(c, "Ready");
    await expect(button(c, "Not Ready")).toBeVisible();
    await expect(c.locator(".player")).toHaveCount(1);
    expect(latest(c).host).toBe(0);
  } finally {
    for (const p of [a, b, c]) await p.context().close();
  }
});

test("premoves can recapture on your own piece and cancel if it is not taken", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  try {
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    await Promise.all([a, b].map((p) => click(p, "Ready")));
    const square = (p: Page, s: string) =>
      board(p, 1)
        .locator('[data-square="' + s + '"]')
        .first();
    await move(a, 1, "e2e4");
    await move(b, 1, "d7d5");
    await move(a, 1, "b1c3");
    // The c3 knight covers its own e4 pawn. A piece it does not cover is
    // selected instead, and the king is never a target.
    await square(a, "c3").click();
    await expect(square(a, "e4").locator(":scope > div")).toHaveCSS(
      "background-image",
      /radial-gradient/,
    );
    await square(a, "h2").click();
    await expect(board(a, 1)).not.toHaveAttribute("data-premove");
    await square(a, "c3").click();
    await square(a, "e4").click();
    await expect(board(a, 1)).toHaveAttribute("data-premove", "c3e4");
    await shot(a, "premove-recapture");
    for (const s of ["d5", "e4"]) await square(b, s).click();
    await expect(board(a, 1)).toHaveAttribute("data-plies", "5");
    expect(latest(a).boards[0].moves.at(-1)).toBe("Nxe4");
    // By drag this time, and black leaves the knight alone.
    const from = (await square(a, "d1").boundingBox())!,
      to = (await square(a, "d2").boundingBox())!;
    await a.mouse.move(from.x + 20, from.y + 20);
    await a.mouse.down();
    await a.mouse.move(to.x + 20, to.y + 20, { steps: 10 });
    await a.mouse.up();
    await expect(board(a, 1)).toHaveAttribute("data-premove", "d1d2");
    await move(b, 1, "a7a6");
    await expect(board(a, 1)).not.toHaveAttribute("data-premove");
    await expect(board(a, 1)).toHaveAttribute("data-active", "true");
    await expect(square(a, "d2").locator('[data-piece="wP"]')).toHaveCount(1);
    expect(latest(a).boards[0].moves.length).toBe(6);
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});

test("connections renew without anyone noticing", async ({ browser }) => {
  test.skip(!!process.env.BASE, "Shortens the renewal time in dev source");
  const counts = new Map<Page, number>();
  const seen: string[] = [];
  const watch = async (p: Page) => {
    await p.route("**/src/main.tsx*", async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      expect(body).toMatch(/const RENEW = \w+/);
      await route.fulfill({
        response: res,
        body: body.replace(/const RENEW = \w+/, "const RENEW = 2500"),
      });
    });
    p.on("websocket", (ws) => {
      if (!ws.url().includes("/api/ws")) return;
      counts.set(p, (counts.get(p) ?? 0) + 1);
      ws.on("framereceived", (f) => {
        const m = JSON.parse(f.payload.toString());
        if (m.error) seen.push("error " + m.error);
        if (m.state?.players.some((x: { online: boolean }) => !x.online))
          seen.push("offline");
      });
    });
    await p.reload();
    await p.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector('[role="alert"]'))
          document.documentElement.dataset.alerted = "1";
      }).observe(document.body, { childList: true, subtree: true });
    });
  };
  const a = await open(browser, base, 0);
  await watch(a);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  try {
    await watch(b);
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    // Readiness survives a renewal in the lobby.
    await click(a, "Ready");
    const early = counts.get(a)!;
    await expect.poll(() => counts.get(a)!).toBeGreaterThan(early + 1);
    await expect(button(a, "Not Ready")).toBeVisible();
    await click(b, "Ready");
    await move(a, 1, "e2e4");
    // A queued premove survives too.
    for (const s of ["d2", "d4"])
      await board(a, 1)
        .locator('[data-square="' + s + '"]')
        .first()
        .click();
    const before = [a, b].map((p) => counts.get(p)!);
    await expect
      .poll(() => [a, b].every((p, i) => counts.get(p)! > before[i] + 1))
      .toBe(true);
    await expect(board(a, 1)).toHaveAttribute("data-premove", "d2d4");
    for (const s of ["e7", "e5"])
      await board(b, 1)
        .locator('[data-square="' + s + '"]')
        .first()
        .click();
    for (const p of [a, b])
      await expect(board(p, 1)).toHaveAttribute("data-plies", "3");
    // Keep playing straight through several more swaps.
    const line = "e5d4 d1d4 b8c6 d4d1 g8f6 b1c3 f8b4 c1d2".split(" ");
    for (const [i, m] of line.entries()) {
      await move(i % 2 ? a : b, 1, m);
      await a.waitForTimeout(700);
    }
    expect(seen).toEqual([]);
    for (const p of [a, b])
      expect(
        await p.evaluate(() => document.documentElement.dataset.alerted),
      ).toBeUndefined();
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});

test("arrow keys browse earlier moves until a live move arrives", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  await click(b, "Join Room");
  await expect(a.locator(".player")).toHaveCount(2);
  const c = await open(browser, a.url(), 2);
  try {
    await click(c, "Join Room");
    for (const p of [a, b, c])
      await expect(p.locator(".player")).toHaveCount(3);
    await Promise.all([a, b, c].map((p) => click(p, "Ready")));
    const piece = (p: Page, n: number, s: string) =>
      board(p, n).locator('[data-square="' + s + '"] [data-piece]');
    const past = (p: Page, n: number, ply: string | null) =>
      ply === null
        ? expect(board(p, n)).not.toHaveAttribute("data-past")
        : expect(board(p, n)).toHaveAttribute("data-past", ply);
    await move(a, 2, "d2d4");
    await move(a, 1, "e2e4");
    await move(b, 1, "e7e5");
    await move(a, 1, "g1f3");
    await expect(board(b, 1)).toHaveAttribute("data-plies", "3");
    // An opponent browses straight after clicking their own board.
    await b.keyboard.press("ArrowRight");
    await past(b, 1, null);
    await b.keyboard.press("ArrowLeft");
    await past(b, 1, "2");
    await expect(piece(b, 1, "g1")).toHaveCount(1);
    await expect(piece(b, 1, "f3")).toHaveCount(0);
    for (let i = 0; i < 5; i++) await b.keyboard.press("ArrowLeft");
    await past(b, 1, "0");
    await expect(piece(b, 1, "e2")).toHaveCount(1);
    await b.keyboard.press("ArrowRight");
    await past(b, 1, "1");
    await shot(b, "browse");
    // A click returns to the live board without playing or selecting.
    await board(b, 1).locator('[data-square="d7"]').first().click();
    await past(b, 1, null);
    await expect(piece(b, 1, "f3")).toHaveCount(1);
    await move(b, 1, "b8c6");
    // The solo player's keys follow the mouse, one board at a time.
    await board(a, 2).hover();
    await a.keyboard.press("ArrowLeft");
    await past(a, 2, "0");
    await past(a, 1, null);
    await board(a, 1).hover();
    await a.keyboard.press("ArrowLeft");
    await past(a, 1, "3");
    // A move elsewhere leaves it alone. A live move on it jumps back.
    await move(c, 2, "d7d5");
    await past(a, 2, null);
    await past(a, 1, "3");
    await a.keyboard.press("ArrowRight");
    await past(a, 1, null);
    // A premove queued before browsing still plays, and shows the live board.
    await move(a, 1, "f1c4");
    for (const s of ["d2", "d3"])
      await board(a, 1)
        .locator('[data-square="' + s + '"]')
        .first()
        .click();
    await expect(board(a, 1)).toHaveAttribute("data-premove", "d2d3");
    await a.keyboard.press("ArrowLeft");
    await past(a, 1, "4");
    for (const s of ["g8", "f6"])
      await board(b, 1)
        .locator('[data-square="' + s + '"]')
        .first()
        .click();
    await expect(board(a, 1)).toHaveAttribute("data-plies", "7");
    await past(a, 1, null);
    await expect(piece(a, 1, "d3")).toHaveCount(1);
    // Finished games can be browsed too, without the result in the way.
    await click(b, "Draw / Resign");
    await click(b, "Resign");
    await click(b, "Confirm resignation");
    await expect(board(b, 1).locator(".finished")).toHaveCount(1);
    await b.keyboard.press("ArrowLeft");
    await past(b, 1, "6");
    await expect(board(b, 1).locator(".finished")).toHaveCount(0);
  } finally {
    for (const p of [a, b, c]) await p.context().close();
  }
});

test("the host gives opponents their own times", async ({ browser }) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  await click(b, "Join Room");
  await expect(a.locator(".player")).toHaveCount(2);
  const c = await open(browser, a.url(), 2);
  try {
    await click(c, "Join Room");
    await expect(a.locator(".player")).toHaveCount(3);
    const clock = (p: Page, n: number, who: string) =>
      board(p, n).getByRole("timer", { name: who + " clock" });
    await click(b, "Ready");
    await expect(a.locator(".yes")).toHaveCount(1);
    await click(a, "Settings");
    await a.getByLabel("Time for Orion").selectOption("180");
    // Everyone sees the new time and has to press Ready again.
    for (const p of [a, b, c]) {
      await expect(clock(p, 1, "Opponent")).toHaveText("3:00.0");
      await expect(clock(p, 1, "Solo")).toHaveText("5:00.0");
      await expect(clock(p, 2, "Opponent")).toHaveText("5:00.0");
      await expect(p.locator(".yes")).toHaveCount(0);
    }
    await a.getByLabel("Time for Rookby").selectOption("custom");
    await a.getByLabel("Seconds for Rookby").fill("95");
    await a.getByLabel("Seconds for Rookby").press("Enter");
    await expect(clock(c, 2, "Opponent")).toHaveText("1:35.0");
    await expect(a.getByLabel("Seconds for Rookby")).toHaveValue("95");
    await shot(a, "times");
    await a.setViewportSize({ width: 390, height: 844 });
    await shot(a, "times-phone");
    expect(
      await a
        .locator(".settings")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await a.setViewportSize({ width: 1366, height: 768 });
    // Saving the room settings keeps the individual times.
    const { lobby } = latest(a);
    await click(a, "Save settings");
    // A Ready for the previous settings is refused, so let everyone see these.
    await expect
      .poll(() => [a, b, c].every((p) => latest(p).lobby > lobby))
      .toBe(true);
    await click(b, "Settings");
    await expect(b.locator(".member").nth(1)).toContainText("3 min");
    await expect(b.locator(".settings select")).toHaveCount(0);
    await click(b, "Close");
    await Promise.all([a, b, c].map((p) => click(p, "Ready")));
    await expect.poll(() => latest(a).phase).toBe("playing");
    expect(latest(a).boards.map((x) => [x.w, x.b])).toEqual([
      [300000, 180000],
      [300000, 95000],
    ]);
  } finally {
    for (const p of [a, b, c]) await p.context().close();
  }
});

test("a third repetition ends only that game, on every screen", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  await click(b, "Join Room");
  await expect(a.locator(".player")).toHaveCount(2);
  const c = await open(browser, a.url(), 2);
  try {
    await click(c, "Join Room");
    for (const p of [a, b, c])
      await expect(p.locator(".player")).toHaveCount(3);
    await Promise.all([a, b, c].map((p) => click(p, "Ready")));
    for (const m of ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1"])
      await move(m.startsWith("g1") || m.startsWith("f3") ? a : b, 1, m);
    await expect(a.locator(".finished")).toHaveCount(0);
    await move(b, 1, "f6g8");
    for (const p of [a, b, c])
      await expect(board(p, 1).locator(".finished")).toContainText(
        "Threefold repetition",
      );
    await expect(board(a, 2)).toHaveAttribute("data-active", "true");
    expect(latest(a).tally).toEqual({
      wins: 0,
      draws: 1,
      losses: 0,
      active: 1,
    });
    await shot(a, "repetition");
    await shot(c, "repetition-other");
  } finally {
    for (const p of [a, b, c]) await p.context().close();
  }
});

test("draw offers run out after three are declined", async ({ browser }) => {
  const a = await open(browser, base, 0);
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  try {
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    await Promise.all([a, b].map((p) => click(p, "Ready")));
    await expect(board(a, 1)).toHaveAttribute("data-active", "true");
    for (let i = 0; i < 3; i++) {
      await click(b, "Draw / Resign");
      await click(b, "Offer draw");
      await click(a, "Decline");
      await expect(b.locator(".notice")).toHaveCount(0);
    }
    await click(b, "Draw / Resign");
    await expect(button(b, "No draw offers left")).toBeDisabled();
    await expect(button(b, "Resign")).toBeEnabled();
    await shot(b, "no-offers");
    await click(b, "Cancel");
    await click(a, "Draw / Resign");
    await click(a, "Offer draw");
    await click(b, "Accept");
    await expect(a.locator(".finished")).toContainText("Agreed draw");
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});

test("moves show at once, refused ones go back, and late news never adds time", async ({
  browser,
}) => {
  const a = await open(browser, base, 0);
  await a.locator("select").first().selectOption("0");
  await a.getByLabel("Solo seconds").fill("14");
  await click(a, "Create Room");
  await button(a, "Ready").waitFor();
  const b = await open(browser, a.url(), 1);
  let delay = 0,
    refuse = false,
    keep = false;
  const kept: (() => void)[] = [];
  await b.routeWebSocket(/api\/ws/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const move = JSON.parse(m.toString()).type === "move";
      if (move && refuse) ws.send(JSON.stringify({ error: "Refused" }));
      else if (move && keep) kept.push(() => server.send(m));
      else server.send(m);
    });
    let queue = Promise.resolve();
    server.onMessage((m) => {
      const until = Date.now() + delay;
      delay = 0;
      queue = queue.then(async () => {
        const left = until - Date.now();
        if (left > 5) await new Promise((r) => setTimeout(r, left));
        ws.send(m);
      });
    });
  });
  await b.reload();
  try {
    await click(b, "Join Room");
    await expect(a.locator(".player")).toHaveCount(2);
    await Promise.all([a, b].map((p) => click(p, "Ready")));
    const square = (s: string) =>
      board(b, 1)
        .locator('[data-square="' + s + '"]')
        .first();
    const pawn = (s: string) => square(s).locator('[data-piece="bP"]');
    await move(a, 1, "e2e4");
    await expect(board(b, 1)).toHaveAttribute("data-active", "true");
    refuse = true;
    for (const s of ["e7", "e5"]) await square(s).click();
    await expect(b.getByRole("alert")).toContainText("Refused");
    await expect(pawn("e7")).toHaveCount(1);
    await expect(board(b, 1)).toHaveAttribute("data-active", "true");
    refuse = false;
    keep = true;
    for (const s of ["e7", "e5"]) await square(s).click();
    await expect(pawn("e5")).toHaveCount(1);
    // Nothing has reached the server, and the clock says so.
    await expect(board(a, 1)).toHaveAttribute("data-plies", "1");
    await expect(b.locator(".grid .clock.active")).toHaveAccessibleName(
      "Opponent clock",
    );
    kept.forEach((go) => go());
    keep = false;
    await expect(board(a, 1)).toHaveAttribute("data-plies", "2");
    await b.evaluate(() => {
      const w = window as unknown as { seen: number[] };
      w.seen = [];
      const look = () => {
        const [m, s] = document
          .querySelector(".grid .clock")!
          .textContent!.split(":");
        w.seen.push(+m * 60 + +s);
        requestAnimationFrame(look);
      };
      look();
    });
    delay = 3000;
    await move(a, 1, "g1f3");
    await expect(board(b, 1)).toContainText("Timeout", { timeout: 20000 });
    await b.waitForTimeout(100);
    const seen = await b.evaluate(
      () => (window as unknown as { seen: number[] }).seen,
    );
    const drops = seen.slice(1).map((s, i) => seen[i] - s);
    // The lost time shows on arrival, then the clock runs smoothly to zero.
    expect(Math.max(...drops)).toBeGreaterThan(2);
    expect(seen.at(-1)).toBe(0);
    expect(Math.max(...drops.slice(-60))).toBeLessThan(0.5);
  } finally {
    for (const p of [a, b]) await p.context().close();
  }
});
