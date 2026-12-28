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
