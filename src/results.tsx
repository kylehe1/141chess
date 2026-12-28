import { useState } from "react";
import { Chessboard } from "react-chessboard";
import { format, type Send } from "./Board";
import { replay, type View, type Board } from "./game";
export function score(r: View) {
  const wins = r.boards.filter((b) => b.end?.winner === r.color).length,
    draws = r.boards.filter((b) => b.end?.winner === "draw").length,
    active = r.boards.filter((b) => !b.end).length;
  return {
    wins,
    draws,
    active,
    losses: r.boards.length - wins - draws - active,
    points: wins + draws / 2,
  };
}
export function pgn(r: View, b: Board) {
  const g = replay(b);
  const result =
    b.end?.winner === "draw"
      ? "1/2-1/2"
      : b.end?.winner === "w"
        ? "1-0"
        : "0-1";
  const name = (c: string) => r.players[c === r.color ? 0 : b.seat].name;
  const s = r.settings;
  g.header(
    "Event",
    "Chess 1vX",
    "Site",
    r.code,
    "Date",
    new Date(r.start).toISOString().slice(0, 10).replaceAll("-", "."),
    "Round",
    "1",
    "White",
    name("w"),
    "Black",
    name("b"),
    "Result",
    result,
    "Termination",
    b.end!.reason,
    "TimeControl",
    s.solo === s.other ? s.solo + "+" + s.inc : "?",
    "WhiteTimeControl",
    (r.color === "w" ? s.solo : s.other) + "+" + s.inc,
    "BlackTimeControl",
    (r.color === "b" ? s.solo : s.other) + "+" + s.inc,
  );
  return g.pgn();
}
export function Results({ r, send }: { r: View; send: Send }) {
  const [review, set] = useState(-1),
    [ply, go] = useState(0);
  const s = score(r),
    b = r.boards[review];
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([r.boards.map((b) => pgn(r, b)).join("\n\n")], {
        type: "application/x-chess-pgn",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = r.code + ".pgn";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  return (
    <main className="center">
      <section className="panel results">
        {b ? (
          <>
            <select
              aria-label="Review opponent"
              value={review}
              onChange={(e) => {
                set(+e.target.value);
                go(0);
              }}
            >
              {r.boards.map((b, i) => (
                <option key={i} value={i}>
                  {r.players[b.seat].name}
                </option>
              ))}
            </select>
            <Chessboard
              options={{
                position: replay(b, ply).fen(),
                allowDragging: false,
                boardOrientation: r.color === "w" ? "white" : "black",
              }}
            />
            <div className="row">
              <button disabled={!ply} onClick={() => go(ply - 1)}>
                Previous
              </button>
              {ply}/{b.moves.length} {b.moves[ply - 1]}
              <button
                disabled={ply === b.moves.length}
                onClick={() => go(ply + 1)}
              >
                Next
              </button>
              <button onClick={() => set(-1)}>Results</button>
            </div>
          </>
        ) : (
          <>
            <small>
              MATCH COMPLETE ·{" "}
              {format(Math.max(...r.boards.map((b) => b.end!.at)) - r.start)}
            </small>
            <h1>
              {r.players[0].name} · {s.points} / {r.boards.length}
            </h1>
            <p>
              {s.wins} wins · {s.draws} draws · {s.losses} losses
            </p>
            {r.boards.map((b, i) => (
              <button
                className="summary"
                key={b.id}
                onClick={() => {
                  set(i);
                  go(b.moves.length);
                }}
              >
                <b>{r.players[b.seat].name}</b>{" "}
                {b.end!.winner === "draw"
                  ? "Draw"
                  : b.end!.winner === r.color
                    ? "Win"
                    : "Loss"}{" "}
                · {b.end!.reason}
                <small>
                  {b.moves.length} plies · White {format(b.w)} · Black{" "}
                  {format(b.b)}
                </small>
              </button>
            ))}
            <div className="row">
              <button className="green" onClick={() => send("reset")}>
                Rematch
              </button>
              <button onClick={() => send("reset")}>Return to lobby</button>
              <button
                onClick={() => {
                  set(0);
                  go(0);
                }}
              >
                Review games
              </button>
              <button onClick={download}>Download PGN</button>
              <button onClick={() => send("leave")}>Leave room</button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
