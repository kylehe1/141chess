import { test } from "node:test";
import assert from "node:assert/strict";
import {
  command,
  create,
  act,
  settle,
  defaults,
  type Cmd,
} from "../src/game.js";
function match() {
  const p = { key: "1", name: "A", connection: "a", seen: 1e9, ready: true };
  const r = create("ABCDEF", p, { ...defaults, inc: 2 });
  r.players.push({ ...p, ready: true }, { ...p, ready: true });
  act(
    r,
    0,
    { round: r.round, lobby: r.lobby, type: "ready", value: true } as Cmd,
    0,
  );
  return r;
}
test("independent 5+2 deadlines", () => {
  const r = match(),
    [a, b] = r.boards;
  const cmd = {
    round: r.round,
    board: a.id,
    type: "move",
    version: 0,
    from: "e2",
    to: "e4",
  } as Cmd;
  assert.throws(() => act(r, 1, cmd, 4000));
  assert.throws(() => act(r, 0, { ...cmd, to: "e5" }, 4000));
  act(r, 0, cmd, 4000);
  assert.throws(() => act(r, 0, cmd, 4000));
  assert.deepEqual([a.w, a.b, b.w - 4000], [298000, 300000, 296000]);
  assert.deepEqual([a.b + a.since - 7000, b.w - 7000], [297000, 293000]);
  settle(r, 300000);
  assert.equal(b.end?.winner, "b");
  assert.ok(!a.end);
  settle(r, 400000);
  assert.equal(r.boards[0].end?.at, 304000);
  assert.equal(r.phase, "results");
});
import { Chess } from "chess.js";
import { canMate, due, preview, view } from "../src/game.js";
function position(fen?: string) {
  const r = match(),
    b = r.boards[0];
  if (fen) {
    b.initial = b.fen = fen;
    b.turn = new Chess(fen).turn();
  }
  function play(uci: string) {
    act(
      r,
      b.turn === "w" ? 0 : 1,
      {
        type: "move",
        board: b.id,
        round: r.round,
        version: b.moves.length,
        from: uci.slice(0, 2) || undefined,
        to: uci.slice(2, 4) || undefined,
        promotion: uci[4],
      } as Cmd,
      1,
    );
  }
  return { r, b, play };
}
test("legal castling, en passant, underpromotion and stalemate", () => {
  const { b, play } = position();
  "e2e4 a7a6 e4e5 d7d5 e5d6 e7d6 g1f3 b8c6 f1e2 c8g4 e1g1"
    .split(" ")
    .forEach((m) => play(m));
  assert.equal(b.moves.at(-1), "O-O");
  assert.equal(b.moves[4], "exd6");
  const p = position("7k/P7/8/8/8/8/8/7K w - - 0 1");
  assert.throws(() => p.play("a7a8"));
  p.play("a7a8n");
  assert.equal(p.b.end?.reason, "Insufficient material");
  const s = position("7k/5K2/8/6Q1/8/8/8/8 w - - 0 1");
  s.play("g5g6");
  assert.equal(s.b.end?.reason, "Stalemate");
});
test("third occurrence of a position is an automatic draw", () => {
  const { b, play } = position();
  // The starting position is the first occurrence.
  const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
  for (let i = 0; i < 8; i++) {
    assert.ok(!b.end);
    play(cycle[i % 4]);
  }
  assert.deepEqual(
    [b.end?.reason, b.end?.winner],
    ["Threefold repetition", "draw"],
  );
  // Losing the right to castle makes it a different position.
  const p = position();
  "e2e4 e7e5 e1e2 e8e7 e2e1 e7e8 e1e2 e8e7 e2e1"
    .split(" ")
    .forEach((m) => p.play(m));
  // Same squares for the third time, but the first time castling was possible.
  p.play("e7e8");
  p.play("e1e2");
  assert.equal(p.b.end, undefined);
  p.play("e8e7");
  assert.equal(view(p.r, 1).boards[0].end?.reason, "Threefold repetition");
});
test("50 moves is an automatic draw unless it is checkmate", () => {
  const queen = (n: number) =>
    position("7k/5K2/8/6Q1/8/8/8/8 w - - " + n + " 80");
  const early = queen(98);
  early.play("g5g4");
  assert.ok(!early.b.end);
  const draw = queen(99);
  draw.play("g5g4");
  assert.deepEqual(
    [draw.b.end?.reason, draw.b.end?.winner],
    ["50 moves", "draw"],
  );
  const mate = queen(99);
  mate.play("g5g7");
  assert.equal(mate.b.end?.reason, "Checkmate");
});
test("flag against bare king, bishop and knight material", () => {
  const { b, r } = position("7k/8/8/8/8/8/8/R6K w - - 0 1");
  settle(r, 300000);
  assert.equal(b.end?.winner, "draw");
  assert.equal(
    canMate(new Chess("7k/8/8/8/8/8/8/R4b1K w - - 0 1"), "b"),
    false,
  );
  assert.equal(canMate(new Chess("7k/8/8/8/8/8/8/R4n1K w - - 0 1"), "b"), true);
});
test("rematch ignores old deadline, rejects stale round, hides other games", () => {
  const r = match(),
    old = r.round;
  assert.equal(view(r, 1).boards.length, r.boards.length);
  assert.ok(!JSON.stringify(view(r, 1)).includes("connection"));
  settle(r, 400000);
  r.players.forEach((p) => {
    p.connection = "session";
    p.seen = 400000;
  });
  act(r, 0, { type: "reset", round: old } as Cmd, 400001);
  assert.throws(() => act(r, 0, { type: "ready", round: old } as Cmd, 400002));
  for (let i = 0; i < 3; i++)
    act(
      r,
      i,
      { type: "ready", round: r.round, lobby: r.lobby, value: true } as Cmd,
      400003,
    );
  settle(r, 400004);
  assert.equal(r.phase, "playing");
  assert.ok(r.boards.every((b) => !b.end && b.w === 300000));
});
test("administrative transfer cannot take over the solo pieces", () => {
  const r = match();
  r.host = 1;
  assert.throws(() =>
    act(
      r,
      1,
      {
        round: r.round,
        type: "move",
        board: "1",
        version: 0,
        from: "e2",
        to: "e4",
      } as Cmd,
      60002,
    ),
  );
  assert.equal(r.boards[0].moves.length, 0);
  r.host = 0;
  r.players[0].connection = "";
  r.players[0].seen = 0;
  settle(r, 60001);
  assert.equal(r.host, 1);
});
test("draw offers are per board and expire on decline or recipient move", () => {
  const r = match();
  const cmd = { round: r.round, board: "1", version: 0 } as Cmd;
  act(r, 1, { ...cmd, type: "offer" }, 100);
  assert.equal(r.boards[0].offer, "b");
  assert.ok(!r.boards[1].offer);
  act(r, 0, { ...cmd, type: "decline" }, 120);
  assert.ok(!r.boards[0].offer);
  act(r, 1, { ...cmd, type: "offer" }, 150);
  act(r, 0, { ...cmd, type: "move", from: "e2", to: "e4" }, 200);
  assert.ok(!r.boards[0].offer);
});
test("simultaneous rematch clicks count once in the next lobby", () => {
  const r = match();
  settle(r, 400000);
  r.players.forEach((p) => {
    p.connection = "here";
    p.seen = 400000;
  });
  const ready = {
    type: "reset",
    value: true,
    lobby: r.lobby,
    round: r.round,
  } as Cmd;
  act(r, 1, ready, 400001);
  assert.deepEqual(
    r.players.map((p) => p.ready),
    [false, true, false],
  );
  act(r, 0, ready, 400002);
  assert.equal(r.phase, "lobby");
  act(r, 2, ready, 400003);
  assert.equal(r.phase, "playing");
  assert.equal(r.start, 400003);
  assert.throws(() => act(r, 2, ready, 400004));
});

test("leaving forfeits only the games that player is in", () => {
  const r = match(),
    [a, b] = r.boards;
  const leave = (i: number, seen: number) =>
    Object.assign(r.players[i], { connection: "", seen });
  leave(1, 5000);
  assert.equal(due(r), 35000);
  settle(r, 34999);
  assert.ok(!a.end);
  settle(r, 35000);
  assert.deepEqual(a.end, { at: 35000, reason: "Abandoned", winner: "w" });
  assert.ok(!b.end);
  leave(0, 40000);
  settle(r, 90000);
  assert.deepEqual(b.end, { at: 70000, reason: "Abandoned", winner: "b" });
  assert.equal(r.phase, "results");
  act(
    r,
    2,
    { type: "reset", value: true, round: r.round, lobby: r.lobby } as Cmd,
    90000,
  );
  assert.equal(r.players.length, 1);
  assert.equal(r.host, 0);
  assert.equal(r.players[0].ready, true);
});
test("a flag before the forfeit still counts as a timeout", () => {
  const r = match();
  Object.assign(r.players[0], { connection: "", seen: 280000 });
  settle(r, 400000);
  assert.ok(r.boards.every((b) => b.end?.reason === "Timeout"));
});
test("premoves cost no time but cannot hide a long think", () => {
  for (const [t, left] of [
    [300, 302000],
    [5000, 298000],
  ]) {
    const r = match();
    act(
      r,
      0,
      {
        type: "move",
        premove: true,
        round: r.round,
        board: "1",
        version: 0,
        from: "e2",
        to: "e4",
      } as Cmd,
      t,
    );
    assert.equal(r.boards[0].w, left);
  }
});
test("premove preview chains one piece, castles, promotes and never throws", () => {
  const at = 1;
  const twice = preview(new Chess().fen(), [
    { from: "g1", to: "f3", at },
    { from: "f3", to: "g5", at: 3 },
  ]);
  assert.equal(twice.get("g5")?.type, "n");
  assert.ok(!twice.get("g1") && !twice.get("f3"));
  const castle = preview("4k3/P7/8/8/8/8/8/4K2R b K - 0 1", [
    { from: "e1", to: "g1", at },
    { from: "a7", to: "a8", promotion: "q", at: 3 },
  ]);
  assert.equal(castle.fen().split(" ")[0], "Q3k3/8/8/8/8/8/8/5RK1");
  const squares = [..."abcdefgh"].flatMap((f) =>
    [..."12345678"].map((n) => f + n),
  );
  let seed = 7;
  const pick = <T>(list: T[]) =>
    list[(seed = (seed * 48271) % 2147483647) % list.length];
  for (let game = 0; game < 60; game++) {
    const g = new Chess();
    for (let i = 0; i < 40 && !g.isGameOver(); i++) {
      g.move(pick(g.moves()));
      const mine = g.turn() === "w" ? "b" : "w";
      const queue = [];
      for (let n = 0; n < 4; n++) {
        const now = preview(g.fen(), queue);
        const from = pick(
          squares.filter((s) => now.get(s as "a1")?.color === mine),
        );
        const to = pick(
          squares.filter((s) => {
            const p = now.get(s as "a1");
            return s !== from && !(p?.type === "k" && p.color === mine);
          }),
        );
        // The board always asks for a piece before a pawn reaches the last rank.
        const promotes =
          now.get(from as "a1")?.type === "p" &&
          to[1] === (mine === "w" ? "8" : "1");
        queue.push({
          from,
          to,
          promotion: promotes ? ("q" as const) : undefined,
          at: n,
        });
        const fields = preview(g.fen(), queue).fen().split(" ");
        fields[1] = mine;
        fields[3] = "-";
        new Chess(fields.join(" "), { skipValidation: true }).moves({
          verbose: true,
        });
      }
    }
  }
});

test("the host sets one opponent's time and it lasts through a rematch", () => {
  const r = match();
  r.boards.forEach((b) => (b.end = { at: 1, reason: "Resigned", winner: "w" }));
  r.phase = "results";
  r.players.forEach((p) => (p.seen = 1000));
  const go = (i: number, a: Partial<Cmd>) =>
    act(r, i, { round: r.round, lobby: r.lobby, ...a } as Cmd, 1000);
  const start = () =>
    r.players.forEach((_, i) => go(i, { type: "ready", value: true }));
  go(0, { type: "reset" });
  go(1, { type: "ready", value: true });
  assert.throws(() => go(1, { type: "time", seat: 1, time: 60 }), /Host only/);
  assert.throws(() => go(0, { type: "time", seat: 0, time: 60 }));
  assert.throws(() => go(0, { type: "time", seat: 9, time: 60 }));
  go(0, { type: "time", seat: 2, time: 60 });
  assert.ok(r.players.every((p) => !p.ready));
  start();
  const clocks = () => r.boards.map((b) => [b.w, b.b]);
  const mixed = [
    [300000, 300000],
    [300000, 60000],
  ];
  assert.deepEqual(clocks(), mixed);
  assert.throws(() => go(0, { type: "time", seat: 2, time: 90 }));
  r.boards.forEach((b) => (b.end = { at: 1, reason: "Resigned", winner: "w" }));
  r.phase = "results";
  go(0, { type: "reset" });
  start();
  assert.deepEqual(clocks(), mixed);
  r.boards.forEach((b) => (b.end = { at: 1, reason: "Resigned", winner: "w" }));
  r.phase = "results";
  go(0, { type: "reset" });
  go(0, { type: "time", seat: 2 });
  start();
  assert.deepEqual(clocks()[1], [300000, 300000]);
  for (const time of [9, 7201, 60.5])
    assert.ok(
      !command.safeParse({
        id: crypto.randomUUID(),
        room: r.code,
        round: r.round,
        lobby: 0,
        type: "time",
        seat: 1,
        time,
      }).success,
    );
});

test("three declined draw offers use up that player's offers in that game", () => {
  const r = match(),
    b = r.boards[0];
  const go = (i: number, a: Partial<Cmd>) =>
    act(
      r,
      i,
      { round: r.round, board: "1", version: b.moves.length, ...a } as Cmd,
      1,
    );
  for (let i = 0; i < 2; i++) {
    go(1, { type: "offer" });
    go(0, { type: "decline" });
  }
  // Moving without answering counts as the third.
  go(1, { type: "offer" });
  go(0, { type: "move", from: "e2", to: "e4" });
  assert.equal(b.offer, undefined);
  assert.throws(() => go(1, { type: "offer" }), /No draw offers left/);
  assert.equal(b.offer, undefined);
  // The other player and the other games are unaffected.
  go(2, { type: "offer", board: "2", version: 0 });
  assert.equal(r.boards[1].offer, "b");
  go(0, { type: "offer" });
  go(1, { type: "accept" });
  assert.equal(b.end?.reason, "Agreed draw");
});
