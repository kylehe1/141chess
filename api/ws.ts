import http from "node:http";
import { randomBytes, randomInt, createHash } from "node:crypto";
import { WebSocketServer } from "ws";
import { Redis } from "ioredis";
import {
  act,
  command,
  create,
  due,
  reset,
  settle,
  view,
  type Room,
  type Cmd,
} from "../src/game.js";
const env = process.env;
const prefix =
  "sim3:" +
  (env.VERCEL_ENV === "preview"
    ? "preview:" + (env.VERCEL_GIT_COMMIT_REF || env.VERCEL_URL)
    : env.VERCEL_ENV || "local") +
  ":";
const db = new Redis(env.REDIS_URL || "redis://127.0.0.1:6391", {
  maxRetriesPerRequest: 2,
});
const sub = db.duplicate();
for (const client of [db, sub])
  client.on("error", () => console.error("Redis unavailable"));
const listeners = new Set<(r: Room, t: number) => void>();
const subscribed = sub.subscribe(prefix + "updates");
sub.on("message", (_, raw) => {
  const [r, t] = JSON.parse(raw);
  for (const send of listeners) send(r, t);
});
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const cookie = (req: http.IncomingMessage) =>
  req.headers.cookie?.match(/(?:^|; )simul=([a-f0-9]{64})(?:;|$)/)?.[1];
const server = http.createServer((req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!cookie(req))
    res.setHeader(
      "Set-Cookie",
      "simul=" +
        randomBytes(32).toString("hex") +
        "; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax" +
        (env.VERCEL ? "; Secure" : ""),
    );
  res.end("ok");
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
server.on("upgrade", (req, socket, head) => {
  if (
    req.headers.origin !==
      (env.VERCEL ? "https://" : "http://") + req.headers.host ||
    !cookie(req)
  ) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});
// A successful CAS linearizes the whole command. A lost race replays it
// against a new Redis timestamp, membership list and board version.
const commit = `
if (redis.call('get',KEYS[1]) or '')~=ARGV[1] then return 0 end
redis.call('set',KEYS[1],ARGV[2],'EX',86400)
if ARGV[4]~='' then
redis.call('xadd',KEYS[2],'MAXLEN',64,'*','rev',ARGV[3])
redis.call('expire',KEYS[2],86400)
redis.call('publish',KEYS[3],ARGV[4])
end
return 1`;
async function transaction(
  code: string,
  apply: (r: Room | null, t: number) => Room,
) {
  const key = prefix + "{" + code + "}";
  for (let attempt = 0; attempt < 40; attempt++) {
    const [raw, sec, usec] = (await db.eval(
      "local t=redis.call('time'); return {redis.call('get',KEYS[1]) or '',t[1],t[2]}",
      1,
      key,
    )) as string[];
    const t = +sec * 1000 + Math.floor(+usec / 1000);
    const r: Room | null = raw ? JSON.parse(raw) : null;
    const visible = () =>
      JSON.stringify(r, (k, v) =>
        k === "seen" || k === "requests" ? undefined : v,
      );
    const before = visible();
    if (r) settle(r, t);
    const next = apply(r, t);
    settle(next, t);
    const changed = !r || before !== visible();
    if (changed) next.rev++;
    const data = JSON.stringify(next);
    if (
      data === raw ||
      (await db.eval(
        commit,
        3,
        key,
        key + ":events",
        prefix + "updates",
        raw,
        data,
        next.rev,
        changed ? JSON.stringify([next, t]) : "",
      ))
    )
      return { r: next, t };
  }
  throw Error("Room busy");
}
wss.on("connection", (ws, req) => {
  const key = digest(cookie(req)!),
    connection = crypto.randomUUID();
  const ip = digest(
    String(req.headers["x-vercel-forwarded-for"] || req.socket.remoteAddress),
  );
  let code = "",
    rev = -1,
    closed = false,
    queued = 0,
    lastPong = Date.now();
  let timer: NodeJS.Timeout | undefined;
  // Subscribe before reading and buffer the newest full snapshot during admission.
  let joining = "",
    pending: { r: Room; t: number } | undefined;
  function flushPending() {
    const event = pending;
    joining = "";
    pending = undefined;
    if (event) deliver(event.r, event.t);
  }
  function send(data: object) {
    if (ws.readyState === 1) ws.send(JSON.stringify(data));
  }
  function deliver(r: Room, t: number, force = false) {
    if (!code && joining === r.code && (!pending || pending.r.rev < r.rev))
      pending = { r, t };
    if (closed || code !== r.code || r.rev < rev || (!force && r.rev === rev))
      return;
    const me = r.players.findIndex((p) => p.key === key);
    if (me < 0 || r.players[me].connection !== connection) {
      if (rev >= 0) {
        if (me >= 0 && !r.players[me].connection) {
          ws.close(1012);
          return;
        }
        send({ exit: me < 0 ? "Seat removed" : "Active in another tab" });
        ws.close(4000);
      }
      return;
    }
    clearTimeout(timer);
    const next = due(r);
    if (isFinite(next))
      timer = setTimeout(() => enqueue(), Math.max(1, next - t));
    rev = r.rev;
    send({ state: view(r, me), t });
  }
  listeners.add(deliver);
  async function processAction(a?: Cmd, disconnect?: number) {
    await subscribed;
    if (a && ["create", "join", "resume"].includes(a.type)) {
      const k = prefix + "limit:" + ip + a.type;
      const n = await db.incr(k);
      if (n === 1) await db.expire(k, 60);
      if (n > (a.type === "create" ? 20 : 90)) {
        send({ error: "Too many attempts. Wait a minute." });
        return;
      }
    }
    const creating = a?.type === "create";
    if (a && code && (a.room !== code || creating)) {
      send({ error: "Already seated" });
      return;
    }
    const room =
      code ||
      (creating
        ? Array.from(
            { length: 6 },
            () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[randomInt(32)],
          ).join("")
        : a?.room);
    if (!room) {
      if (a) send({ error: "Enter a room code" });
      return;
    }
    if (!code) joining = room;
    let error = "",
      exit = "";
    const { r, t } = await transaction(room, (r, t) => {
      error = "";
      exit = "";
      const player = {
        name: a?.name || "",
        connection,
        key,
        seen: t,
        ready: false,
      };
      if (!r) {
        if (creating && a.name && a.settings)
          return create(room, player, a.settings);
        throw Error("Room not found");
      }
      const i = r.players.findIndex((p) => p.key === key),
        p = r.players[i];
      if (!code) {
        if (creating) {
          error = "Please create again";
          return r;
        }
        if (a?.type !== "resume" && a?.type !== "join") {
          error = "Join first";
          return r;
        }
        if (p) {
          if (r.phase === "lobby" && p.ready) {
            p.ready = false;
            r.lobby++;
          }
          p.connection = connection;
          p.seen = t;
        } else if (a.type === "resume") exit = "Enter your name to join";
        else if (r.phase !== "lobby") error = "Match in progress";
        else if (r.players.length > r.settings.capacity) error = "Room full";
        else if (!player.name) error = "Name required";
        else {
          r.players.push(player);
          reset(r);
        }
        return r;
      }
      if (!p || p.connection !== connection) {
        exit = "Seat no longer active";
        return r;
      }
      if (disconnect) {
        p.connection = "";
        // 1001 is a closed or refreshed tab: leave 10 seconds to come back.
        // Lost connections and locked phones keep the full allowance.
        p.seen = disconnect === 1001 ? t - 20000 : t;
        p.ready = false;
        if (r.phase === "lobby") r.lobby++;
        return r;
      }
      p.seen = t;
      if (!a || a.type === "sync") return r;
      const request = digest(key + a.id);
      if (r.requests.includes(request)) return r;
      try {
        act(r, i, a, t);
        r.requests = [...r.requests.slice(-255), request];
      } catch (e) {
        error = (e as Error).message;
      }
      return r;
    });
    if (disconnect) return;
    if (exit) {
      flushPending();
      send({ exit });
      return;
    }
    if (error) send({ error });
    if (!code && !error) code = room;
    deliver(r, t, !!error || a?.type === "sync");
    flushPending();
    if (a?.type === "sync") send({ sample: t, id: a.id });
  }
  let chain = Promise.resolve();
  function enqueue(a?: Cmd, disconnect?: number) {
    queued++;
    chain = chain
      .then(() => processAction(a, disconnect))
      .catch((e) => {
        if (e.message === "Room not found") send({ exit: e.message });
        else {
          console.error("Room transaction failed", e.name);
          ws.close(1011);
        }
      })
      .finally(() => queued--);
  }
  let count = 0;
  const rate = setInterval(() => (count = 0), 1000);
  ws.on("message", (raw) => {
    if (++count > 15 || queued > 20) {
      ws.close(1008);
      return;
    }
    try {
      enqueue(command.parse(JSON.parse(raw.toString())));
    } catch {
      send({ error: "Check your name and room settings" });
    }
  });
  ws.on("pong", () => (lastPong = Date.now()));
  const beat = setInterval(() => {
    if (Date.now() - lastPong > 24000) return ws.terminate();
    ws.ping();
    if (code) {
      enqueue();
      send({ alive: true });
    }
  }, 10000);
  ws.on("error", () => ws.terminate());
  ws.on("close", (reason) => {
    closed = true;
    listeners.delete(deliver);
    clearTimeout(timer);
    clearInterval(rate);
    clearInterval(beat);
    enqueue(undefined, reason);
  });
});
export default server;
