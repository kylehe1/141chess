import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { defaults, type View, type Cmd } from "../src/game.js";
const port = 4287;
async function start() {
  const p = spawn(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    "import server from './api/ws.ts';server.listen(" +
      port +
      ",'127.0.0.1',()=>console.log('started'))",
  ]);
  p.stderr.pipe(process.stderr);
  await once(p.stdout, "data");
  return p;
}
async function stop(p: ChildProcess) {
  p.kill("SIGKILL");
  await once(p, "exit");
}
async function until(fn: () => unknown) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await wait(15);
  }
  assert.fail("Timed out waiting for " + fn.toString());
}
async function client(previous?: string) {
  const origin = "http://127.0.0.1:" + port;
  const cookie =
    previous ||
    (await fetch(origin + "/api/ws")).headers.get("set-cookie")!.split(";")[0];
  const ws = new WebSocket(origin.replace("http", "ws") + "/api/ws", {
    origin,
    headers: { Cookie: cookie },
  });
  let state: View,
    error = "";
  ws.on("message", (data) => {
    const m = JSON.parse(data.toString());
    if (m.state) state = m.state;
    if (m.error) error = m.error;
  });
  await once(ws, "open");
  return {
    cookie,
    ws,
    get state() {
      return state;
    },
    get error() {
      return error;
    },
    send(type: Cmd["type"], params: Partial<Cmd> = {}) {
      const a = {
        room: state?.code || "",
        lobby: state?.lobby || 0,
        round: state?.round || "",
        type,
        id: crypto.randomUUID(),
        ...params,
      };
      error = "";
      ws.send(JSON.stringify(a));
      return a;
    },
  };
}
test(
  "seat race, stale lobby, concurrent ready, retries, instance death and offline expiry",
  { timeout: 40000 },
  async () => {
    let server = await start();
    try {
      const a = await client(),
        b = await client(),
        c = await client();
      a.send("create", {
        name: "Host",
        settings: { ...defaults, solo: 10, other: 10, inc: 2 },
      });
      await until(() => a.state);
      const room = a.state.code;
      const host = await client();
      host.send("create", { name: "Full", settings: defaults });
      await until(() => host.state);
      const crowd = await Promise.all(
        Array.from({ length: 10 }, () => client()),
      );
      for (const x of crowd)
        x.send("join", { room: host.state.code, name: "X" });
      await until(() => crowd.every((x) => x.state || x.error));
      assert.deepEqual(
        crowd.filter((x) => x.error).map((x) => x.error),
        ["Room full"],
      );
      await until(() => host.state.players.length === 10);
      const p = b,
        extra = c;
      p.send("join", { room, name: "B" });
      await until(() => p.state && a.state.players.length === 2);
      const stale = p.state.lobby;
      a.send("edit", { settings: a.state.settings });
      await until(() => p.state.lobby !== stale);
      p.send("ready", { value: true, lobby: stale });
      await until(() => p.error.includes("Lobby changed"));
      p.send("ready", { value: true });
      await until(() => a.state.players[1].ready);
      p.ws.close();
      await until(() => !a.state.players[1].online);
      assert.equal(a.state.players[1].ready, false);
      a.send("ready", { value: true });
      await until(() => a.state.players[0].ready);
      a.send("remove", { seat: 1 });
      await until(() => a.state.players.length === 1);
      assert.equal(a.state.phase, "lobby");
      assert.equal(a.state.players[0].ready, false);
      const d = await client();
      d.send("join", { room, name: "D" });
      await until(() => d.state);
      extra.send("join", { room, name: "E" });
      await until(
        () =>
          a.state.players.length === 3 &&
          d.state.players.length === 3 &&
          extra.state,
      );
      a.send("ready", { value: true });
      await until(() => extra.state.players[0].ready);
      d.send("ready", { value: true });
      const last = extra.send("ready", { value: true });
      extra.send("ready", last);
      await until(
        () =>
          a.state.phase === "playing" &&
          extra.state.phase === "playing" &&
          d.state.phase === "playing",
      );
      const { start: stamp, round } = a.state;
      assert.equal(d.state.round, round);
      assert.equal(extra.state.start, stamp);
      const move = { board: "1", version: 0, from: "e2", to: "e4" };
      d.send("move", { ...move, board: "2" });
      await until(() => d.error === "Board unavailable");
      a.send("move", { ...move, to: "e5" });
      await until(() => a.error === "Illegal move");
      const first = a.send("move", move);
      a.send("move", first);
      a.send("move", { ...move, board: "2" });
      await until(() => a.state.boards.every((b) => b.moves.length === 1));
      assert.ok(a.state.boards.every((b) => b.w <= 12000 && b.w > 10000));
      await stop(server);
      server = await start();
      const back = await client(a.cookie);
      back.send("resume", { room });
      await until(() => back.state);
      assert.equal(back.state.round, round);
      assert.deepEqual(back.state.boards, a.state.boards);
      const newTab = await client(a.cookie);
      newTab.send("resume", { room });
      await until(() => newTab.state && back.ws.readyState === 3);
      await stop(server);
      await wait(10100);
      server = await start();
      const late = await client(a.cookie);
      late.send("resume", { room });
      await until(() => late.state);
      assert.equal(late.state.phase, "results");
      assert.deepEqual(late.state.tally, {
        wins: 2,
        losses: 0,
        draws: 0,
        active: 0,
      });
      for (const b of late.state.boards)
        assert.equal(b.end?.at, b.since + 10000);
    } finally {
      if (!server.killed) await stop(server);
    }
  },
);
