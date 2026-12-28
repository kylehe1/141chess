import { test } from "node:test";
import assert from "node:assert/strict";
import { create, act, settle, defaults, type Cmd } from "../src/game.js";
function match() {
  const p = { key: "1", name: "A", connection: "a", seen: 0, ready: true };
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
import { canMate, view } from "../src/game.js";
function position(fen?: string) {
  const r = match(),
    b = r.boards[0];
  if (fen) {
    b.initial = b.fen = fen;
    b.turn = new Chess(fen).turn();
  }
  function play(uci: string, claim = false) {
    act(
      r,
      b.turn === "w" ? 0 : 1,
      {
        type: claim ? "claim" : "move",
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
test("claim before intended third occurrence and automatic fifth occurrence", () => {
  const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
  const p = position(),
    q = position();
  for (let i = 0; i < 16; i++) {
    if (i < 8) p.play(cycle[i % 4], i === 7);
    assert.ok(!q.b.end);
    q.play(cycle[i % 4]);
  }
  assert.equal(p.b.moves.length, 7);
  assert.equal(p.b.end?.reason, "Claimed draw");
  assert.equal(q.b.end?.reason, "Fivefold repetition");
});
test("50 and 75 moves with checkmate precedence", () => {
  for (const n of [99, 149]) {
    const { b, play } = position("7k/5K2/8/6Q1/8/8/8/8 w - - " + n + " 80");
    play("g5g4", n === 99);
    assert.equal(b.end?.reason, n === 99 ? "Claimed draw" : "75 moves");
  }
  const { b, play } = position("7k/5K2/8/6Q1/8/8/8/8 w - - 149 80");
  play("g5g7");
  assert.equal(b.end?.reason, "Checkmate");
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
  assert.equal(view(r, 1).boards.length, 1);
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
  r.players[0].connection = "";
  r.players[1].seen = r.players[2].seen = 60000;
  settle(r, 60001);
  assert.equal(r.host, 1);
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
