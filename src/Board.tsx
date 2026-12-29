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
  preview,
  type Board,
  type Cmd,
  type Premove,
} from "./game";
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
  const running = active && !hold;
  const remaining = () =>
    b[c] - (running ? Math.max(0, performance.now() + offset - b.since) : 0);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      if (ref.current) {
        const ms = remaining();
        ref.current.textContent = format(ms);
        ref.current.classList.toggle("low", ms < 10000);
      }
    }, 50);
    return () => clearInterval(id);
  }, [running, b.since, b[c]]);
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
  mini?: boolean;
  sole?: boolean;
  playing: boolean;
  notation: boolean;
  send: Send;
};
// With several boards on screen, the arrow keys follow the mouse.
let hovered = "";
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
    mini,
    sole,
  }: Props) {
    const c = mini || me === b.seat ? opposite(solo) : solo;
    const mine = !mini && playing && !b.end && (me === 0 || me === b.seat);
    const enabled = mine && c === b.turn;
    const [from, select] = useState(""),
      [menu, setMenu] = useState(""),
      [claim, setClaim] = useState(false),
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
        .filter((m) => m.from === from && (!claim || rights.includes(m.san)))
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
    }, [moves, from, claim, rights, mine, enabled, shown, c]);
    useEffect(() => {
      mark([]);
      select("");
      setClaim(false);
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
        send("move", {
          from,
          to,
          promotion,
          premove: true,
          board: b.id,
          version,
        });
      } else queue([]);
    }, [premoves, firing, version, moves, mine, b.id, send]);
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
      if (!m || (claim && !rights.includes(m.san))) return false;
      if (m.promotion && !promotion) promote([source, to]);
      else action(claim ? "claim" : "move", { from: source, to, promotion });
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
      setClaim(false);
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
            b={b}
            c={opposite(solo)}
            solo={false}
            hold={firing && c !== solo}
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
          {mine &&
            (claim ? (
              <button
                className="notice"
                title={rights.join(", ")}
                onClick={() => setClaim(false)}
              >
                Cancel claim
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
          <Clock b={b} c={solo} solo hold={firing && c === solo} />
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
    a.sole === b.sole &&
    a.b === b.b &&
    a.playing === b.playing &&
    a.notation === b.notation &&
    a.me === b.me &&
    a.solo === b.solo &&
    a.name === b.name &&
    a.self === b.self,
);
