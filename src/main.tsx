import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Chessboard } from "react-chessboard";
import { defaults, type View, type Cmd } from "./game";
let socket: WebSocket,
  state: View | undefined,
  online = false,
  error = "",
  retry = 500;
const root = createRoot(document.getElementById("root")!);
function render() {
  root.render(<App />);
}
const path = () => location.pathname.split("/")[2]?.toUpperCase() || "";
function send(type: Cmd["type"], args: Partial<Cmd> = {}) {
  error = "";
  if (socket?.readyState !== 1) {
    error = "Reconnecting…";
    render();
    return;
  }
  socket.send(
    JSON.stringify({
      type,
      id: crypto.randomUUID(),
      room: state?.code || path(),
      round: state?.round || "",
      lobby: state?.lobby || 0,
      ...args,
    }),
  );
}
async function connect() {
  try {
    await fetch("/api/ws", { cache: "no-store" });
    socket = new WebSocket(location.origin.replace("http", "ws") + "/api/ws");
    socket.onopen = () => {
      online = true;
      retry = 500;
      if (path()) send("resume");
      render();
    };
    socket.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.exit) {
        state = undefined;
        error = m.exit;
      }
      if (m.error) error = m.error;
      if (m.state) {
        state = m.state;
        history.replaceState(null, "", "/room/" + state!.code);
      }
      render();
    };
    socket.onclose = (e) => {
      online = false;
      render();
      if (e.code !== 4000)
        setTimeout(connect, (retry = Math.min(6000, retry * 2)));
    };
  } catch {
    setTimeout(connect, 2000);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && online && state) send("sync");
});
function App() {
  const [name, setName] = useState(localStorage.name || "");
  const [code, setCode] = useState(path());
  const [from, setFrom] = useState("");
  const r = state;
  return (
    <>
      <div>
        {online ? "Connected" : "Reconnecting…"} {error}
      </div>
      {!r ? (
        <>
          <input
            placeholder="Display name"
            value={name}
            onChange={(e) => setName((localStorage.name = e.target.value))}
          />
          <button onClick={() => send("create", { name, settings: defaults })}>
            Create Room
          </button>
          <input
            placeholder="Room code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button onClick={() => send("join", { name, room: code })}>
            Join Room
          </button>
        </>
      ) : r.phase === "lobby" ? (
        <>
          {r.code} {r.players.map((p) => p.name).join(" ")}
          <button onClick={() => send("ready", { value: true })}>Ready</button>
        </>
      ) : (
        r.boards.map((b) => (
          <div style={{ width: 480 }} key={b.id}>
            <Chessboard
              options={{
                position: b.fen,
                onSquareClick: ({ square }) => {
                  if (from)
                    send("move", {
                      from,
                      to: square,
                      board: b.id,
                      version: b.moves.length,
                    });
                  setFrom(from ? "" : square);
                },
              }}
            />
            {b.moves.join(" ")}
          </div>
        ))
      )}
    </>
  );
}
render();
connect();
