import {
  memo,
  useMemo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Chess, type Color, type Square } from "chess.js";
import { Chessboard } from "react-chessboard";
import { replay, opposite, type Board, type Cmd } from "./game";
export type Send = (type: Cmd["type"], params?: Partial<Cmd>) => void;
let offset = 0;
export function sample(t: number) {
  const next = t - performance.now();
  offset = Math.abs(offset - next) > 250 ? next : 0.8 * offset + 0.2 * next;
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
function Clock({ b, c, solo }: { b: Board; c: Color; solo: boolean }) {
  const active = !b.end && !!b.since && c === b.turn;
  const remaining = () =>
    b[c] - (active ? Math.max(0, performance.now() + offset - b.since) : 0);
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
  }, [active, b.since, b[c]]);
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
  for (let i = 1; i <= n; i++) {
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
type Intent = {
  from: string;
  to: string;
  promotion?: Cmd["promotion"];
  version: number;
};

// Offer a separate claim only when the current position or a specific legal
// continuation qualifies. The server replays the game before honoring it.
function drawRights(b: Board) {
  if (b.moves.length < 7) return [];
  const game = replay(b);
  if (game.isThreefoldRepetition() || game.isDrawByFiftyMoves()) return ["now"];
  const key = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
  const counts = new Map<string, number>();
  for (const m of game.history({ verbose: true })) {
    const k = key(m.before);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return game
    .moves({ verbose: true })
    .filter(
      (m) =>
        Number(m.after.split(" ")[4]) >= 100 ||
        (counts.get(key(m.after)) ?? 0) >= 2,
    )
    .map((m) => m.san);
}
type Props = {
  b: Board;
  solo: Color;
  name: string;
  self: string;
  me: number;
  hidden?: boolean;
  compact?: boolean;
  playing: boolean;
  notation: boolean;
  send: Send;
};
export const Game = memo(
  function Game({
    b,
    solo,
    name,
    self,
    me,
    playing,
    notation,
    send,
    hidden,
    compact,
  }: Props) {
    const c = me === b.seat ? opposite(solo) : solo;
    const mine = playing && !b.end && (me === 0 || me === b.seat);
    const enabled = mine && c === b.turn;
    const [from, select] = useState(""),
      [menu, setMenu] = useState(""),
      [claim, setClaim] = useState(false),
      [marks, mark] = useState<string[]>([]),
      [queued, queue] = useState<Intent>();
    const rightStart = useRef("");
    const version = b.moves.length;
    const rights = useMemo(() => (enabled ? drawRights(b) : []), [b, enabled]);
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
    const moves = useMemo(() => {
      if (!mine) return [];
      if (enabled) return g.moves({ verbose: true });
      // Hints are provisional on a dimmed board. Ignore en passant from
      // the preceding turn. Never use this preview to authorize a move.
      const fields = b.fen.split(" ");
      fields[1] = c;
      fields[3] = "-";
      return new Chess(fields.join(" ")).moves({ verbose: true });
    }, [b.fen, g, mine, c, enabled]);
    useEffect(() => {
      mark([]);
      select("");
      setClaim(false);
    }, [version]);
    useEffect(() => {
      if (!queued) return;
      if (!mine || version > queued.version + 1) {
        queue(undefined);
        return;
      }
      if (!enabled) return;
      queue(undefined);
      if (
        version === queued.version + 1 &&
        moves.some(
          (m) =>
            m.from === queued.from &&
            m.to === queued.to &&
            m.promotion === queued.promotion,
        )
      )
        send("move", { ...queued, board: b.id, version });
    }, [queued, version, moves, mine, enabled, b.id, send]);
    useEffect(() => {
      if (b.offer === opposite(c)) setMenu("");
    }, [b.offer, c]);
    const action = (type: Cmd["type"], params: Partial<Cmd> = {}) => {
      send(type, { board: b.id, version: b.moves.length, ...params });
      setMenu("");
      setClaim(false);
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
        g.get(source as Square)?.color !== c
      )
        return false;
      if (!enabled) {
        if (
          g.get(source as Square)?.type === "p" &&
          to[1] === (c === "w" ? "8" : "1") &&
          !promotion
        ) {
          promote([source, to]);
          return false;
        }
        queue({ from: source, to, promotion, version });
        select("");
        promote([]);
        // Keep the piece on its real square until the server confirms.
        return false;
      }
      const m = moves.find((x) => x.from === source && x.to === to);
      if (!m || (claim && !rights.includes(m.san))) return false;
      if (m.promotion && !promotion) promote([source, to]);
      else action(claim ? "claim" : "move", { from: source, to, promotion });
      return true;
    };
    const click = (square: string) => {
      if (!mine) return;
      mark([]);
      queue(undefined);
      if (g.get(square as Square)?.color === c) {
        select(from === square ? "" : square);
      } else if (!attempt(from, square)) select("");
    };
    const cancel = () => {
      select("");
      queue(undefined);
      mark([]);
      setClaim(false);
    };
    const styles: Record<string, CSSProperties> = {};
    for (const s of b.last || [])
      styles[s] = { boxShadow: "inset 0 0 0 100px #24cced72" };
    if (queued)
      for (const sq of [queued.from, queued.to])
        styles[sq] = { background: "#fc9351" };
    if (from) {
      styles[from] = { background: "#5bc1d8" };
      for (const m of moves.filter(
        (m) => m.from === from && (!claim || rights.includes(m.san)),
      ))
        styles[m.to] = {
          backgroundImage: m.captured
            ? "radial-gradient(transparent 55%,#25343d66 56%)"
            : "radial-gradient(#182c4044 21%,transparent 23%)",
        };
    }
    if (g.inCheck())
      styles[g.findPiece({ type: "k", color: g.turn() })[0]] = {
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
    const label = b.end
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
        data-premove={queued ? queued.from + queued.to : undefined}
      >
        <header>
          <Clock b={b} c={opposite(solo)} solo={false} />
          <button
            disabled={!mine}
            onClick={() => setMenu(menu ? "" : "actions")}
            title={name + " · " + label}
            aria-label={"Game actions " + name}
          >
            {name}
            {mine ? " ⋮" : ""}
          </button>
          {mine &&
            (claim ? (
              <button
                className="notice"
                title={rights.join(", ")}
                onClick={() => setClaim(false)}
              >
                Cancel claim
              </button>
            ) : queued ? (
              <button
                className="notice"
                onClick={cancel}
                title="Cancel premove"
                aria-label="Cancel premove"
              >
                {queued.from}–{queued.to} ×
              </button>
            ) : b.offer === c ? (
              <small className="notice">Offered</small>
            ) : rights.length ? (
              <button
                className="notice"
                onClick={() =>
                  rights[0] === "now" ? action("claim") : setClaim(true)
                }
                title={rights.join(", ")}
              >
                {rights[0] === "now" ? "Claim draw" : "Claim with move"}
              </button>
            ) : null)}
          <Clock b={b} c={solo} solo />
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
                  (g.get(sq)
                    ? (g.get(sq)?.color === "w" ? "White " : "Black ") +
                      {
                        p: "pawn",
                        r: "rook",
                        b: "bishop",
                        n: "knight",
                        q: "queen",
                        k: "king",
                      }[g.get(sq)!.type]
                    : "empty")
                : label}
            </span>
            <Chessboard
              options={{
                id: "game-" + b.id,
                position: b.fen,
                boardOrientation: c === "w" ? "white" : "black",
                showAnimations: false,
                allowDrawingArrows: mine,
                onSquareMouseDown: ({ square }, event) => {
                  if (event.button === 2) {
                    rightStart.current = square;
                    queue(undefined);
                    select("");
                  }
                  if (event.button === 0) mark([]);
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
                  queue(undefined);
                },
                showNotation: notation,
                lightSquareStyle: { backgroundColor: "#dee7ef" },
                darkSquareStyle: { backgroundColor: "#7899b0" },
                squareStyles: styles,
                allowDragging: mine,
                canDragPiece: ({ piece }) => piece.pieceType[0] === c,
                onSquareClick: ({ square }) => click(square),
                onPieceDrop: ({ sourceSquare, targetSquare }) =>
                  !!targetSquare && attempt(sourceSquare, targetSquare),
              }}
            />
          </div>
          {!enabled && (
            <div
              className={
                "shade " + (b.end ? "finished" : playing ? "" : "waiting")
              }
            >
              {b.end && (
                <div className="result">
                  <strong>
                    {["Timeout", "Checkmate", "Stalemate", "Resigned"].includes(
                      b.end.reason,
                    )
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
                        disabled={!!b.offer}
                        onClick={() => action("offer")}
                      >
                        Offer draw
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
    a.b === b.b &&
    a.playing === b.playing &&
    a.notation === b.notation &&
    a.me === b.me &&
    a.solo === b.solo &&
    a.name === b.name &&
    a.self === b.self,
);
