import {
  memo,
  useMemo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Chess, SQUARES, type Color, type Square } from "chess.js";
import { Chessboard } from "react-chessboard";
import {
  replay,
  opposite,
  advance,
  canOffer,
  preview,
  type Board,
  type Cmd,
  type Premove,
} from "./game";
export type Send = (type: Cmd["type"], params?: Partial<Cmd>) => void;
// Server time minus local time. A message can only arrive late, never early, so
// one that implies an earlier server time is a delay, not a correction. A round
// trip started at `sent` bounds the answer on both sides and may lower it.
let offset = -Infinity,
  best = Infinity;
export function sample(t: number, sent?: number) {
  const now = performance.now();
  if (sent === undefined) offset = Math.max(offset, t - now);
  else {
    const half = (now - sent) / 2;
    if (half <= best * 1.5 || offset < t - now || offset > t - sent)
      offset = t - now + half;
    best = Math.min(best, half);
  }
}
export function format(ms: number) {
  const n = Math.max(0, Math.ceil(ms / 100));
  return (
    Math.floor(n / 600) +
    ":" +
    String(Math.floor(n / 10) % 60).padStart(2, "0") +
    "." +
    (n % 10)
  );
}
function Clock({
  b,
  c,
  solo,
  hold,
}: {
  b: Board;
  c: Color;
  solo: boolean;
  hold: boolean;
}) {
  const active = !b.end && !!b.since && c === b.turn;
  // The server forgives a premove up to one second of travel time.
  const remaining = () =>
    b[c] -
    (active
      ? Math.max(0, performance.now() + offset - b.since - (hold ? 1000 : 0))
      : 0);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      if (ref.current) {
        const ms = remaining();
        ref.current.textContent = format(ms);
        ref.current.classList.toggle("low", ms < 10000);
      }
    }, 50);
    return () => clearInterval(id);
  }, [active, hold, b.since, b[c]]);
  return (
    <span
      ref={ref}
      role="timer"
      aria-label={solo ? "Solo clock" : "Opponent clock"}
      className={
        "clock " +
        (solo ? "ivory " : "") +
        (active ? "active " : "") +
        (active && remaining() < 10000 ? "low" : "")
      }
    >
      {format(remaining())}
    </span>
  );
}
export function Captures({ b, color }: { b: Board; color: Color }) {
  const pieces = useMemo(() => {
    const taken = { w: "", b: "" };
    for (const m of replay(b).history({ verbose: true }))
      if (m.captured)
        taken[m.color] +=
          (m.color === "w" ? "♟♞♝♜♛" : "♙♘♗♖♕")["pnbrq".indexOf(m.captured)] +
          "\uFE0E";
    return taken;
  }, [b]);
  return (
    <div className="captures">
      <small>Captured</small>
      <span aria-label="Your captures" title="Your captures">
        <small>You </small>
        {pieces[color] || "—"}
      </span>
      <span aria-label="Their captures" title="Their captures">
        <small>Them </small>
        {pieces[opposite(color)] || "—"}
      </span>
    </div>
  );
}
export function layout(n: number, w: number, h: number, compact = false) {
  let size = 0,
    cols = 1;
  const gap = w < 700 ? 6 : Math.min(16, Math.round(w * 0.011));
  // Never more than three in a row. Wide screens always fill rows of three,
  // tall ones (phones) use whichever count gives the largest boards.
  const most = Math.min(3, n);
  for (let i = w > h ? most : 1; i <= most; i++) {
    const rows = Math.ceil(n / i),
      height = (h - gap * (rows - 1)) / rows - (compact ? 22 : 0);
    const s = Math.floor(
      Math.min((w - gap * (i - 1)) / i, height - Math.max(26, height * 0.115)),
    );
    if (s > size) {
      size = s;
      cols = i;
    }
  }
  return { size, cols, gap };
}
// Small view-only boards. Prefers full rows, and only uses fewer columns when
// that makes the boards clearly larger. 32px holds each name and clock pair.
export function miniatures(
  n: number,
  w: number,
  h: number,
  most: number,
  max: number,
) {
  let size = 0,
    cols = 1;
  for (let i = Math.min(most, n); i > 0; i--) {
    const rows = Math.ceil(n / i);
    const s = Math.floor(
      Math.min(max, (w - 6 * (i - 1)) / i, (h - 6 * (rows - 1)) / rows - 32),
    );
    if (s > size * 1.15) {
      size = s;
      cols = i;
    }
  }
  return { size, cols };
}

type Props = {
  b: Board;
  solo: Color;
  name: string;
  self: string;
  me: number;
  hidden?: boolean;
  compact?: boolean;
  mini?: boolean;
  sole?: boolean;
  playing: boolean;
  // Goes up whenever the server turns a command down.
  refused?: number;
  notation: boolean;
  send: Send;
};
// With several boards on screen, the arrow keys follow the mouse.
let hovered = "";
export const Game = memo(
  function Game({
    b: confirmed,
    solo,
    name,
    self,
    me,
    playing,
    refused = 0,
    notation,
    send,
    hidden,
    compact,
    mini,
    sole,
  }: Props) {
    // Show our own move at once. The clocks keep following the server's board.
    const [pending, expect] = useState<
      Omit<Premove, "at"> & { version: number; refused: number; pre: boolean }
    >();
    const ahead =
      !!pending &&
      playing &&
      !confirmed.end &&
      pending.refused === refused &&
      pending.version === confirmed.moves.length;
    const b = useMemo(
      () => (ahead ? advance(confirmed, pending) : confirmed),
      [ahead, confirmed, pending],
    );
    const c = mini || me === b.seat ? opposite(solo) : solo;
    const mine = !mini && playing && !b.end && (me === 0 || me === b.seat);
    const enabled = mine && c === b.turn;
    const [from, select] = useState(""),
      [menu, setMenu] = useState(""),
      [marks, mark] = useState<string[]>([]),
      [queued, queue] = useState<Premove[]>([]);
    const rightStart = useRef("");
    const drawn = useRef(false),
      wiped = useRef(false),
      sent = useRef(-1);
    const version = b.moves.length;
    // Browsing is tied to one version, so any new move returns to the live board.
    const [browse, setBrowse] = useState({ version: 0, ply: 0 });
    const ply = browse.version === version ? browse.ply : version;
    const past = useMemo(
      () => (ply < version ? replay(b, ply) : undefined),
      [b, ply, version],
    );
    useEffect(() => {
      if (hidden || mini) return;
      const key = (e: KeyboardEvent) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (
          !step ||
          e.defaultPrevented ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          !(sole || hovered === b.id) ||
          document.querySelector(".backdrop")
        )
          return;
        e.preventDefault();
        select("");
        setBrowse((old) => ({
          version,
          ply: Math.max(
            0,
            Math.min(
              version,
              (old.version === version ? old.ply : version) + step,
            ),
          ),
        }));
      };
      addEventListener("keydown", key);
      return () => removeEventListener("keydown", key);
    }, [version, hidden, mini, sole, b.id]);
    // Premove n waits for ply `at`. Played ones drop out as the version advances.
    const premoves = useMemo(
      () => queued.filter((q) => q.at >= version),
      [queued, version],
    );
    const firing = enabled && premoves[0]?.at === version;
    const held = firing || (ahead && pending.pre);
    const promoKey =
      "promotion:" + self + ":" + name + ":" + b.since + ":" + b.id;
    const [promo, promote] = useState<string[]>(() =>
      JSON.parse(sessionStorage.getItem(promoKey) || "[]"),
    );
    useEffect(() => {
      if (promo.length) sessionStorage.setItem(promoKey, JSON.stringify(promo));
      else sessionStorage.removeItem(promoKey);
    }, [promo, promoKey]);
    const [cursor, focus] = useState(-1);
    const g = useMemo(() => new Chess(b.fen), [b.fen]);
    const shown = useMemo(
      () => (premoves.length ? preview(b.fen, premoves) : g),
      [b.fen, g, premoves],
    );
    const moves = useMemo(() => {
      if (!mine) return [];
      if (enabled) return g.moves({ verbose: true });
      // Hints are provisional on a dimmed board. Ignore en passant from
      // the preceding turn. Never use this preview to authorize a move.
      const fields = shown.fen().split(" ");
      fields[1] = c;
      fields[3] = "-";
      return new Chess(fields.join(" "), { skipValidation: true }).moves({
        verbose: true,
      });
    }, [shown, g, mine, c, enabled]);
    // Everything a premove could plausibly reach: the moves above, plus squares
    // the piece covers, such as your own piece you expect to be taken.
    const targets = useMemo(() => {
      const list = moves
        .filter((m) => m.from === from)
        .map((m) => ({ to: m.to as Square, capture: !!m.captured }));
      if (from && mine && !enabled)
        for (const to of SQUARES) {
          const piece = shown.get(to);
          if (
            !(piece?.type === "k" && piece.color === c) &&
            !list.some((t) => t.to === to) &&
            shown.attackers(to, c).includes(from as Square)
          )
            list.push({ to, capture: !!piece });
        }
      return list;
    }, [moves, from, mine, enabled, shown, c]);
    useEffect(() => {
      mark([]);
      select("");
    }, [version]);
    useEffect(() => {
      if (!mine) queue((old) => (old.length ? [] : old));
      if (!firing || sent.current === version) return;
      const { from, to, promotion } = premoves[0];
      if (
        moves.some(
          (m) => m.from === from && m.to === to && m.promotion === promotion,
        )
      ) {
        sent.current = version;
        expect({ from, to, promotion, version, refused, pre: true });
        send("move", {
          from,
          to,
          promotion,
          premove: true,
          board: b.id,
          version,
        });
      } else queue([]);
    }, [premoves, firing, version, moves, mine, b.id, send, refused]);
    useEffect(() => queue([]), [refused]);
    useEffect(() => {
      if (b.offer === opposite(c)) setMenu("");
    }, [b.offer, c]);
    const action = (type: Cmd["type"], params: Partial<Cmd> = {}) => {
      send(type, { board: b.id, version: b.moves.length, ...params });
      setMenu("");
      select("");
      promote([]);
    };
    const attempt = (
      source: string,
      to: string,
      promotion?: Cmd["promotion"],
    ) => {
      if (
        !mine ||
        !source ||
        source === to ||
        shown.get(source as Square)?.color !== c
      )
        return false;
      if (!enabled) {
        const target = shown.get(to as Square);
        if (target?.type === "k" && target.color === c) return false;
        if (
          shown.get(source as Square)?.type === "p" &&
          to[1] === (c === "w" ? "8" : "1") &&
          !promotion
        ) {
          promote([source, to]);
          return false;
        }
        queue((old) => {
          const live = old.filter((q) => q.at > version);
          const at = (live.at(-1)?.at ?? version - 1) + 2;
          return [...live, { from: source, to, promotion, at }];
        });
        select("");
        promote([]);
        // The queue moves the piece, so the renderer should not.
        return false;
      }
      const m = moves.find((x) => x.from === source && x.to === to);
      if (!m) return false;
      if (m.promotion && !promotion) promote([source, to]);
      else {
        expect({ from: source, to, promotion, version, refused, pre: false });
        action("move", { from: source, to, promotion });
      }
      return true;
    };
    const click = (square: string) => {
      if (past) {
        setBrowse({ version, ply: version });
        return;
      }
      if (!mine) return;
      mark([]);
      if (enabled) queue([]);
      if (
        shown.get(square as Square)?.color === c &&
        (enabled || !targets.some((t) => t.to === square))
      ) {
        select(from === square ? "" : square);
      } else {
        // The click that wipes drawings does not also cancel premoves.
        if (!from && !wiped.current) queue([]);
        if (!attempt(from, square)) select("");
      }
      wiped.current = false;
    };
    const cancel = () => {
      select("");
      queue([]);
      mark([]);
    };
    const styles: Record<string, CSSProperties> = {};
    const played = past?.history({ verbose: true }).at(-1);
    for (const s of (past ? played && [played.from, played.to] : b.last) || [])
      styles[s] = { boxShadow: "inset 0 0 0 100px #24cced72" };
    for (const m of past ? [] : premoves)
      for (const sq of [m.from, m.to]) styles[sq] = { background: "#d62020" };
    if (from) {
      styles[from] = { background: "#5bc1d8" };
      for (const m of targets)
        styles[m.to] = {
          backgroundImage: m.capture
            ? "radial-gradient(transparent 55%,#25343d66 56%)"
            : "radial-gradient(#182c4044 21%,transparent 23%)",
        };
    }
    const position = past ?? g;
    if (position.inCheck())
      styles[position.findPiece({ type: "k", color: position.turn() })[0]] = {
        background: "#ef6161",
      };
    for (const square of marks) styles[square] = { background: "#e45454" };
    function squareAt(i: number) {
      const n = c === "w" ? i : 63 - i;
      return ("abcdefgh"[n % 8] + (8 - Math.floor(n / 8))) as Square;
    }
    const sq = squareAt(cursor < 0 ? 0 : cursor);
    if (cursor >= 0)
      styles[sq] = {
        ...styles[sq],
        outline: "3px solid #f6b728",
        outlineOffset: -3,
      };
    const label = past
      ? `Viewing move ${ply} of ${version}`
      : b.end
        ? b.end.reason
        : enabled
          ? "Your move"
          : playing
            ? (b.turn === "w" ? "White" : "Black") + " to move"
            : "Waiting";
    const result =
      b.end?.winner === "draw"
        ? ["Timeout", "Stalemate"].includes(b.end.reason)
          ? "Draw"
          : b.end.reason
        : (b.end?.winner === solo ? self : name) + " wins";
    return (
      <article
        hidden={hidden}
        data-board={b.id}
        data-plies={b.moves.length}
        data-active={enabled}
        data-past={past ? ply : undefined}
        onPointerEnter={() => {
          if (!mini) hovered = b.id;
        }}
        data-premove={premoves.map((m) => m.from + m.to).join(",") || undefined}
      >
        <header>
          <Clock
            b={confirmed}
            c={opposite(solo)}
            solo={false}
            hold={held && c !== solo}
          />
          <button
            disabled={!mine}
            onClick={() => setMenu(menu ? "" : "actions")}
            title={name + " · " + label}
            aria-label={"Game actions " + name}
          >
            {name}
            {mine ? " ⋮" : ""}
          </button>
          {mine && b.offer === c && <small className="notice">Offered</small>}
          <Clock b={confirmed} c={solo} solo hold={held && c === solo} />
        </header>
        <div className="surface">
          <div
            className="position"
            role="group"
            tabIndex={mine ? 0 : -1}
            aria-label={
              name +
              ", " +
              label +
              ", " +
              (c === "w" ? "White" : "Black") +
              " perspective"
            }
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) focus(0);
            }}
            onBlur={() => focus(-1)}
            onKeyDown={(e) => {
              // Without a keyboard cursor, arrows browse the game instead.
              if (cursor < 0 && e.key.startsWith("Arrow")) return;
              const d: Record<string, number> = {
                ArrowLeft: -1,
                ArrowRight: 1,
                ArrowUp: -8,
                ArrowDown: 8,
              };
              if (e.key in d)
                focus(Math.max(0, Math.min(63, cursor + d[e.key])));
              else if (["Enter", " "].includes(e.key)) click(sq);
              else if (e.key === "Escape") cancel();
              else return;
              e.preventDefault();
            }}
          >
            <span className="sr" aria-live="polite">
              {cursor >= 0
                ? sq +
                  " " +
                  (shown.get(sq)
                    ? (shown.get(sq)?.color === "w" ? "White " : "Black ") +
                      {
                        p: "pawn",
                        r: "rook",
                        b: "bishop",
                        n: "knight",
                        q: "queen",
                        k: "king",
                      }[shown.get(sq)!.type]
                    : "empty")
                : premoves.length
                  ? "Premoves " +
                    premoves.map((m) => m.from + " " + m.to).join(", ")
                  : label}
            </span>
            <Chessboard
              options={{
                id: "game-" + b.id,
                position: (past ?? shown).fen(),
                boardOrientation: c === "w" ? "white" : "black",
                showAnimations: false,
                allowDrawingArrows: mine,
                onSquareMouseDown: ({ square }, event) => {
                  if (event.button === 2) {
                    rightStart.current = square;
                    drawn.current = true;
                    select("");
                  }
                  if (event.button === 0) {
                    mark([]);
                    wiped.current = drawn.current;
                    drawn.current = false;
                  }
                },
                onSquareMouseUp: ({ square }, event) => {
                  if (event.button !== 2) return;
                  if (mine && rightStart.current === square)
                    mark((old) =>
                      old.includes(square)
                        ? old.filter((s) => s !== square)
                        : [...old, square],
                    );
                  rightStart.current = "";
                },
                onPieceDrag: ({ square }) => {
                  select(square ?? "");
                  mark([]);
                  if (enabled) queue([]);
                },
                showNotation: notation,
                lightSquareStyle: { backgroundColor: "#dee7ef" },
                darkSquareStyle: { backgroundColor: "#7899b0" },
                squareStyles: styles,
                allowDragging: mine && !past,
                canDragPiece: ({ piece }) => piece.pieceType[0] === c,
                onSquareClick: ({ square }) => click(square),
                onPieceDrop: ({ sourceSquare, targetSquare }) =>
                  !!targetSquare && attempt(sourceSquare, targetSquare),
              }}
            />
          </div>
          {!enabled && !past && (
            <div
              className={
                "shade " + (b.end ? "finished" : playing ? "" : "waiting")
              }
            >
              {b.end && (
                <div className="result">
                  <strong>
                    {[
                      "Timeout",
                      "Checkmate",
                      "Stalemate",
                      "Resigned",
                      "Abandoned",
                    ].includes(b.end.reason)
                      ? b.end.reason
                      : "Draw"}
                  </strong>
                  <small>{result}</small>
                </div>
              )}
            </div>
          )}
          {mine && (
            <>
              {promo.length > 0 ? (
                <div className="popover">
                  {(["q", "r", "b", "n"] as const).map((p, i) => (
                    <button
                      key={p}
                      onClick={() => attempt(promo[0], promo[1], p)}
                    >
                      {["Queen", "Rook", "Bishop", "Knight"][i]}
                    </button>
                  ))}
                  <button onClick={() => promote([])}>Cancel</button>
                </div>
              ) : menu ? (
                <div className="popover">
                  {menu === "resign" ? (
                    <button className="danger" onClick={() => action("resign")}>
                      Confirm resignation
                    </button>
                  ) : (
                    <>
                      <button
                        disabled={!canOffer(b, c)}
                        onClick={() => action("offer")}
                      >
                        {b.offer || canOffer(b, c)
                          ? "Offer draw"
                          : "No draw offers left"}
                      </button>
                      <button
                        className="danger"
                        onClick={() => setMenu("resign")}
                      >
                        Resign
                      </button>
                    </>
                  )}
                  <button onClick={() => setMenu("")}>Cancel</button>
                </div>
              ) : b.offer === opposite(c) ? (
                <div role="status" className="popover draw-offer">
                  <strong>Draw offered</strong>
                  <button onClick={() => action("accept")}>Accept</button>
                  <button onClick={() => action("decline")}>Decline</button>
                </div>
              ) : null}
            </>
          )}
        </div>
        {compact && <Captures b={b} color={c} />}
      </article>
    );
  },
  (a, b) =>
    a.hidden === b.hidden &&
    a.compact === b.compact &&
    a.sole === b.sole &&
    a.b === b.b &&
    a.playing === b.playing &&
    a.refused === b.refused &&
    a.notation === b.notation &&
    a.me === b.me &&
    a.solo === b.solo &&
    a.name === b.name &&
    a.self === b.self,
);
