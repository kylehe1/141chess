import { Chess, DEFAULT_POSITION, type Color, type Square } from "chess.js";
import { z } from "zod";
// Nine opponents fill the three-by-three grid.
export const SEATS = 9;
const seconds = z.int().min(10).max(7200);
export const settings = z.object({
  solo: seconds,
  other: seconds,
  inc: z.int().min(0).max(120),
  color: z.enum(["w", "b", "random"]),
});
export type Settings = z.infer<typeof settings>;
export const defaults: Settings = {
  solo: 300,
  other: 300,
  inc: 0,
  color: "w",
};
const square = z.string().regex(/^[a-h][1-8]$/);
export const command = z.object({
  id: z.uuid(),
  room: z
    .string()
    .regex(/^[A-Z2-9]{6}$/)
    .or(z.literal("")),
  round: z.string().max(36),
  lobby: z.int(),
  type: z.enum([
    "create",
    "join",
    "resume",
    "ready",
    "remove",
    "swap",
    "edit",
    "time",
    "leave",
    "move",
    "resign",
    "offer",
    "accept",
    "decline",
    "reset",
    "sync",
  ]),
  name: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[^"\\\x00-\x1f\u202a-\u202e]+$/)
    .optional(),
  settings: settings.optional(),
  value: z.boolean().optional(),
  seat: z.int().optional(),
  time: seconds.optional(),
  board: z.string().optional(),
  version: z.int().optional(),
  from: square.optional(),
  to: square.optional(),
  promotion: z.enum(["q", "r", "b", "n"]).optional(),
  premove: z.boolean().optional(),
});
export type Cmd = z.infer<typeof command>;
export type Player = {
  name: string;
  key: string;
  connection: string;
  seen: number;
  ready: boolean;
  // Seconds on this player's clock as an opponent, if not the room's time.
  time?: number;
};
export type Board = {
  id: string;
  seat: number;
  initial: string;
  fen: string;
  moves: string[];
  w: number;
  b: number;
  turn: Color;
  since: number;
  offer?: Color;
  // How many of each side's draw offers were turned down.
  declined?: { w: number; b: number };
  last?: string[];
  end?: { at: number; reason: string; winner: Color | "draw" };
};
export type Room = {
  code: string;
  rev: number;
  lobby: number;
  round: string;
  rematchOf?: string;
  phase: "lobby" | "playing" | "results";
  players: Player[];
  host: number;
  settings: Settings;
  color: Color;
  boards: Board[];
  start: number;
  requests: string[];
};
export type View = Omit<Room, "players" | "requests"> & {
  tally: { wins: number; draws: number; losses: number; active: number };
  me: number;
  players: { name: string; ready: boolean; online: boolean; time?: number }[];
};
export const timing = (
  r: { settings: Settings; players: { time?: number }[] },
  seat: number,
): Settings => ({
  ...r.settings,
  other: r.players[seat]?.time ?? r.settings.other,
});
export const OFFERS = 3;
export const canOffer = (b: Board, c: Color) =>
  !b.offer && (b.declined?.[c] ?? 0) < OFFERS;
export const opposite = (c: Color) => (c === "w" ? "b" : "w");
export function board(seat: number, s: Settings, c: Color, start = 0): Board {
  return {
    seat,
    id: String(seat),
    initial: DEFAULT_POSITION,
    fen: DEFAULT_POSITION,
    moves: [],
    w: 1000 * (c === "w" ? s.solo : s.other),
    b: 1000 * (c === "b" ? s.solo : s.other),
    since: start,
    turn: "w",
  };
}
export function reset(r: Room) {
  delete r.rematchOf;
  r.lobby++;
  r.players.forEach((p) => (p.ready = false));
}
export function configure(r: Room, s: Settings) {
  r.settings = s;
  r.color = s.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : s.color;
  reset(r);
}
export function create(code: string, p: Player, s: Settings): Room {
  const r: Room = {
    code,
    rev: 0,
    lobby: 0,
    phase: "lobby",
    round: crypto.randomUUID(),
    players: [p],
    host: 0,
    settings: s,
    color: "w",
    boards: [],
    start: 0,
    requests: [],
  };
  configure(r, s);
  return r;
}
export function view(r: Room, me: number): View {
  const { players, requests, boards, ...rest } = r;
  void requests;
  return {
    ...rest,
    players: players.map((p) => ({
      name: p.name,
      ready: p.ready,
      time: p.time,
      online: !!p.connection,
    })),
    me,
    tally: {
      wins: boards.filter((b) => b.end?.winner === r.color).length,
      losses: boards.filter((b) => b.end?.winner === opposite(r.color)).length,
      draws: boards.filter((b) => b.end?.winner === "draw").length,
      active: boards.filter((b) => !b.end).length,
    },
    boards,
  };
}
export function replay(b: Board, n = b.moves.length) {
  const g = new Chess(b.initial);
  for (const san of b.moves.slice(0, n)) g.move(san);
  return g;
}
// The board as it will look once the server accepts this move. Display only.
export function advance(
  b: Board,
  m: { from: string; to: string; promotion?: Cmd["promotion"] },
): Board {
  const g = new Chess(b.fen);
  const { san } = g.move({ from: m.from, to: m.to, promotion: m.promotion });
  return {
    ...b,
    moves: [...b.moves, san],
    fen: g.fen(),
    turn: g.turn(),
    last: [m.from, m.to],
    offer: b.offer === b.turn ? b.offer : undefined,
  };
}
export type Premove = {
  from: string;
  to: string;
  promotion?: Cmd["promotion"];
  at: number;
};
// Where the pieces would stand if every queued premove were played. Display only.
export function preview(fen: string, queue: Premove[]) {
  const g = new Chess(fen);
  for (const m of queue) {
    const from = m.from as Square,
      to = m.to as Square,
      piece = g.get(from);
    if (!piece) break;
    g.remove(from);
    if (piece.type === "k" && from[0] === "e" && "cg".includes(to[0])) {
      const corner = ((to[0] === "g" ? "h" : "a") + from[1]) as Square,
        inside = ((to[0] === "g" ? "f" : "d") + from[1]) as Square,
        rook = g.get(corner);
      if (
        from[1] === to[1] &&
        rook?.type === "r" &&
        rook.color === piece.color &&
        !g.get(inside)
      ) {
        g.remove(corner);
        g.put(rook, inside);
      }
    }
    g.put({ type: m.promotion ?? piece.type, color: piece.color }, to);
  }
  return g;
}
export function canMate(g: Chess, c: Color) {
  const pieces = g
    .board()
    .flat()
    .filter((p) => p && p.type !== "k");
  const own = pieces.filter((p) => p?.color === c);
  if (!own.length || g.isInsufficientMaterial()) return false;
  if (own.length === 1 && own[0]?.type === "n")
    return pieces.some((p) => p?.color !== c && p?.type !== "q");
  if (own.every((p) => p?.type === "b")) {
    const bishops = pieces.filter((p) => p?.type === "b");
    return (
      pieces.some((p) => p?.type === "p" || p?.type === "n") ||
      new Set(bishops.map((p) => g.squareColor(p!.square))).size > 1
    );
  }
  return true;
}
export const deadline = (b: Board) => b.since + b[b.turn];
// A player unseen for this long forfeits every game they are still playing.
export const ABSENT = 30000;
export const due = (r: Room) =>
  Math.min(
    ...r.boards
      .filter((b) => !b.end)
      .flatMap((b) => [
        deadline(b),
        ...[r.players[0], r.players[b.seat]]
          .filter((p) => !p.connection)
          .map((p) => p.seen + ABSENT),
      ]),
  );
export function settle(r: Room, t: number) {
  for (const p of r.players)
    if (p.connection && t - p.seen >= ABSENT) {
      p.connection = "";
      p.ready = false;
      if (r.phase === "lobby") r.lobby++;
    }
  const host = r.players[r.host];
  if (host && !host.connection && t - host.seen >= 60000) {
    const next = r.players.findIndex((p) => p.connection);
    if (next >= 0) r.host = next;
  }
  for (const b of r.boards) {
    if (b.end) continue;
    // If both players are gone, the one who left first loses.
    const solo = r.players[0],
      rival = r.players[b.seat];
    const soloLeft = solo.seen <= rival.seen;
    const at = (soloLeft ? solo : rival).seen + ABSENT;
    if (t >= at && at < deadline(b)) {
      b[b.turn] -= Math.max(0, at - b.since);
      b.end = {
        at,
        reason: "Abandoned",
        winner: soloLeft ? opposite(r.color) : r.color,
      };
      delete b.offer;
    } else if (t >= deadline(b)) {
      const other = opposite(b.turn);
      b.end = {
        at: deadline(b),
        reason: "Timeout",
        winner: canMate(new Chess(b.fen), other) ? other : "draw",
      };
      b[b.turn] = 0;
    }
  }
  if (r.phase === "playing" && r.boards.every((b) => b.end))
    r.phase = "results";
}
function requireThat(ok: unknown, msg = "Action unavailable"): asserts ok {
  if (!ok) throw Error(msg);
}
export function act(r: Room, i: number, a: Cmd, t: number) {
  // Two players can press Ready on the finished boards at the same time.
  // Honor the second intent only in the unchanged, immediately following lobby.
  if (
    a.type === "reset" &&
    a.value &&
    r.phase === "lobby" &&
    r.rematchOf === a.round &&
    r.lobby === a.lobby + 1
  ) {
    a = { ...a, type: "ready", round: r.round, lobby: r.lobby };
  }
  requireThat(r.round === a.round, "Round changed");
  const p = r.players[i];
  requireThat(p?.connection, "Reconnect first");
  if (a.type === "reset" && r.phase === "results") {
    r.phase = "lobby";
    r.boards = [];
    r.start = 0;
    r.round = crypto.randomUUID();
    // Empty seats of players who left would block the next start.
    const host = r.players[r.host];
    r.players = r.players.filter((x) => x.connection || t - x.seen < ABSENT);
    r.host = Math.max(0, r.players.indexOf(host));
    configure(r, r.settings);
    if (a.value) {
      r.rematchOf = a.round;
      p.ready = true;
    }
    return;
  }
  if (r.phase !== "playing") {
    requireThat(r.lobby === a.lobby, "Lobby changed. Try again.");
    if (a.type === "leave" || a.type === "remove") {
      const j = a.type === "leave" ? i : a.seat;
      requireThat(
        j !== undefined &&
          r.players[j] &&
          (j === i || (r.host === i && r.phase === "lobby")),
      );
      const host = r.players[r.host];
      r.players.splice(j, 1);
      r.host = Math.max(0, r.players.indexOf(host));
      if (r.phase === "results") {
        r.phase = "lobby";
        r.round = crypto.randomUUID();
        r.boards = [];
        r.start = 0;
      }
      reset(r);
      return;
    }
    requireThat(r.phase === "lobby", "Match completed");
    if (a.type === "ready") {
      requireThat(a.value !== undefined);
      p.ready = a.value;
      if (
        r.players.length > 1 &&
        r.players.every((x) => x.ready && x.connection)
      ) {
        r.start = t;
        r.phase = "playing";
        r.boards = r.players
          .slice(1)
          .map((_, j) => board(j + 1, timing(r, j + 1), r.color, t));
      }
      return;
    }
    requireThat(i === r.host, "Host only");
    if (a.type === "edit" && a.settings) {
      configure(r, a.settings);
      return;
    }
    if (a.type === "time" && a.seat && r.players[a.seat]) {
      r.players[a.seat].time = a.time;
      reset(r);
      return;
    }
    if (a.type === "swap" && a.seat && r.players[a.seat]) {
      const h = r.players[i];
      [r.players[0], r.players[a.seat]] = [r.players[a.seat], r.players[0]];
      r.host = r.players.indexOf(h);
      reset(r);
      return;
    }
    throw Error("Invalid lobby action");
  }
  const b = r.boards.find((x) => x.id === a.board);
  requireThat(b && !b.end && (i === 0 || i === b.seat), "Board unavailable");
  requireThat(b.moves.length === a.version, "Position changed");
  const c = i === 0 ? r.color : opposite(r.color);
  const finish = (reason: string, winner: Color | "draw") => {
    b.end = { reason, winner, at: t };
    delete b.offer;
  };
  const decline = () => {
    b.declined ??= { w: 0, b: 0 };
    b.declined[opposite(c)]++;
    delete b.offer;
  };
  if (a.type === "offer") {
    requireThat(!b.offer);
    requireThat(canOffer(b, c), "No draw offers left this game");
    b.offer = c;
    return;
  }
  if (a.type === "decline" || a.type === "accept") {
    requireThat(b.offer === opposite(c));
    if (a.type === "decline") {
      decline();
      return;
    }
    b[b.turn] -= t - b.since;
    finish("Agreed draw", "draw");
    return;
  }
  if (a.type === "resign") {
    b[b.turn] -= t - b.since;
    finish("Resigned", opposite(c));
    return;
  }
  requireThat(c === b.turn, "Wait for your turn");
  requireThat(a.type === "move" && a.from && a.to);
  const g = replay(b);
  let san = "";
  try {
    const m = g.move({ from: a.from, to: a.to, promotion: a.promotion });
    requireThat(m.promotion === a.promotion);
    san = m.san;
  } catch {
    throw Error("Illegal move");
  }
  // shortcut: the client reports premoves, so forgive at most one second of
  // travel time. Store premoves on the server if players cannot be trusted.
  const spent = Math.max(0, t - b.since - (a.premove ? 1000 : 0));
  b[c] += r.settings.inc * 1000 - spent;
  b.since = t;
  b.last = [a.from, a.to];
  b.turn = g.turn();
  b.fen = g.fen();
  b.moves.push(san);
  // Playing on instead of answering turns the offer down.
  if (b.offer === opposite(c)) decline();
  if (g.isCheckmate()) finish("Checkmate", c);
  else if (g.isStalemate()) finish("Stalemate", "draw");
  else if (g.isInsufficientMaterial()) finish("Insufficient material", "draw");
  else if (g.isThreefoldRepetition()) finish("Threefold repetition", "draw");
  else if (g.isDrawByFiftyMoves()) finish("50 moves", "draw");
}
