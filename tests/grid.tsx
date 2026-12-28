import { createRoot } from "react-dom/client";
import { Chess } from "chess.js";
import { Game, layout, sample } from "../src/Board";
import { board, defaults } from "../src/game";
import "../src/style.css";
const grid = document.querySelector<HTMLElement>(".grid")!;
const { size, cols, gap } = layout(7, innerWidth - 12, innerHeight - 12);
grid.style.gridTemplateColumns = "repeat(" + cols + "," + size + "px)";
grid.style.gap = gap + "px";
const lines = [
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4",
  "c4 e6 Nc3 d5 d4 Nf6 Bg5",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6",
  "d4 d5 c4 e6 Nc3 Nf6",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4",
  "e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#",
  "f3 e5 g4 Qh4#",
];
sample(1000);
createRoot(grid).render(
  lines.map((line, i) => {
    const g = new Chess(),
      b = board(i + 1, defaults, "w", 1000);
    for (const san of line.split(" ")) {
      const m = g.move(san);
      b.last = [m.from, m.to];
    }
    b.moves = g.history();
    b.turn = g.turn();
    b.fen = g.fen();
    b.w = 216600 + i * 900;
    b.b = 177300 + i * 7700;
    if (g.isCheckmate())
      b.end = { winner: i === 5 ? "w" : "b", reason: "Checkmate", at: 1000 };
    return (
      <Game
        key={i}
        b={b}
        solo="w"
        name={
          [
            "Orion",
            "Slate",
            "Ariadne",
            "Kestrel",
            "Nightfall",
            "Theo",
            "Sable",
          ][i]
        }
        self="Delta"
        me={0}
        playing
        notation={false}
        send={() => {}}
      />
    );
  }),
);
