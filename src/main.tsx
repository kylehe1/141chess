import { createRoot } from "react-dom/client";
import { useState, useEffect } from "react";
import {
  ChessKnight,
  Volume2,
  VolumeX,
  Maximize,
  Settings2,
  Copy,
  X,
  Check,
} from "lucide-react";
import {
  board,
  defaults,
  opposite,
  SEATS,
  timing,
  type Settings,
  type View,
  type Cmd,
} from "./game";
import { Game, layout, miniatures, sample, Captures } from "./Board";
import { Results } from "./results";
import "./style.css";
let pendingLobby: number | undefined;
let lastPacket = performance.now(),
  probe = "",
  sentAt = 0,
  refused = 0;
// The host cuts every connection at 300 seconds. Swap to a fresh one first.
const RENEW = 200000;
let renewing = false,
  openedAt = 0,
  commandAt = 0;
let socket: WebSocket | undefined,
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
    refused++;
    render();
    return;
  }
  const id = crypto.randomUUID();
  if (state && ["swap", "remove", "edit", "time"].includes(type)) {
    pendingLobby = state.lobby;
    render();
  }
  if (type === "sync") {
    probe = id;
    sentAt = performance.now();
  } else commandAt = performance.now();
  if (type === "move") tick();
  socket.send(
    JSON.stringify({
      type,
      id,
      room: state?.code || path(),
      round: state?.round || "",
      lobby: state?.lobby || 0,
      ...args,
    }),
  );
}
async function connect(old?: WebSocket) {
  try {
    await fetch("/api/ws", { cache: "no-store" });
    const ws = new WebSocket(location.origin.replace("http", "ws") + "/api/ws");
    if (!old) socket = ws;
    ws.onopen = () => {
      renewing = false;
      if (old) {
        // A drop or a fresh command during the handshake: leave things alone.
        if (socket !== old || old.readyState !== 1 || !quiet()) {
          ws.onclose = null;
          ws.close();
          return;
        }
        // The server retires the old socket once this one resumes the seat.
        old.onmessage = old.onclose = null;
        socket = ws;
      } else online = !state;
      openedAt = lastPacket = performance.now();
      retry = 500;
      if (/^[A-Z2-9]{6}$/.test(path())) send("resume");
      render();
    };
    ws.onmessage = (e) => {
      lastPacket = performance.now();
      const m = JSON.parse(e.data);
      if (m.alive) return;
      if (m.sample && m.id === probe) {
        sample(m.sample, sentAt);
        return;
      }
      online = true;
      if (m.exit === "Seat removed") {
        location.replace("/");
        return;
      }
      if (m.exit) {
        state = undefined;
        error = m.exit === "Enter your name to join" ? "" : m.exit;
      }
      if (m.error) {
        pendingLobby = undefined;
        refused++;
        error = m.error;
        render();
        return;
      }
      if (m.state) {
        if (!state) error = "";
        if (!state || state.code !== m.state.code)
          setTimeout(() => send("sync"), 100);
        sample(m.t);
        const next: View = m.state;
        if (next.lobby !== pendingLobby) pendingLobby = undefined;
        if (state?.round === next.round)
          for (const [i, b] of next.boards.entries()) {
            const old = state.boards.find((x) => x.id === b.id);
            if (old && JSON.stringify(old) === JSON.stringify(b))
              next.boards[i] = old;
            else if (
              old &&
              b.moves.length > old.moves.length &&
              // Other games stay silent while you are still playing yours.
              (!next.me ||
                b.seat === next.me ||
                next.boards[next.me - 1].end) &&
              // Your own move already made its sound.
              !(
                b.moves.length === old.moves.length + 1 &&
                (!next.me || b.seat === next.me) &&
                old.turn === (next.me ? opposite(next.color) : next.color)
              )
            )
              tick();
          }
        state = next;
        history.replaceState(null, "", "/room/" + state!.code);
      }
      render();
    };
    ws.onclose = (e) => {
      renewing = false;
      if (socket !== ws) return;
      pendingLobby = undefined;
      online = false;
      render();
      if (e.code !== 4000)
        setTimeout(() => connect(), (retry = Math.min(6000, retry * 2)));
    };
  } catch {
    renewing = false;
    if (!old) setTimeout(() => connect(), 2000);
  }
}
// A command still in flight on the old socket would be refused after the swap.
const quiet = () => performance.now() - commandAt > 1000;
setInterval(() => {
  if (
    !renewing &&
    state &&
    online &&
    socket?.readyState === 1 &&
    performance.now() - openedAt > RENEW &&
    quiet()
  ) {
    renewing = true;
    void connect(socket);
  }
}, 1000);
setInterval(() => {
  if (socket?.readyState !== 1) return;
  if (performance.now() - lastPacket > 35000) socket.close();
  else if (state && online) send("sync");
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && online && state) send("sync");
});
let audio: AudioContext | undefined,
  lastSound = 0;
document.addEventListener("pointerdown", () => {
  if (window.AudioContext) {
    audio ??= new AudioContext();
    void audio.resume();
  }
});
function tick() {
  if (
    !audio ||
    localStorage.muted === "1" ||
    performance.now() - lastSound < 150
  )
    return;
  lastSound = performance.now();
  const tone = audio.createOscillator(),
    gain = audio.createGain();
  tone.frequency.value = 440;
  tone.frequency.exponentialRampToValueAtTime(120, audio.currentTime + 0.05);
  gain.gain.value = 0.09;
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.08);
  tone.connect(gain).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.09);
}
function Controls({ s, set }: { s: Settings; set: (s: Settings) => void }) {
  const [custom, setCustom] = useState(
    ![60, 180, 300, 600, 900].includes(s.solo),
  );
  const [extra, setExtra] = useState(![0, 1, 2, 3, 5].includes(s.inc));
  const [different, diff] = useState(s.other !== s.solo);
  const time = (v: number) =>
    set({ ...s, solo: v, other: different ? s.other : v });
  return (
    <>
      <div className="fields">
        <label>
          Time per player
          <select
            value={custom ? 0 : s.solo}
            onChange={(e) => {
              setCustom(!+e.target.value);
              if (+e.target.value) time(+e.target.value);
            }}
          >
            {[1, 3, 5, 10, 15].map((n) => (
              <option key={n} value={n * 60}>
                {n} min
              </option>
            ))}
            <option value={0}>Custom</option>
          </select>
          {custom && (
            <input
              aria-label="Solo seconds"
              type="number"
              min={10}
              max={7200}
              value={s.solo || ""}
              onChange={(e) => time(+e.target.value)}
            />
          )}
        </label>
        <label>
          Increment
          <select
            value={extra ? -1 : s.inc}
            onChange={(e) => {
              setExtra(+e.target.value < 0);
              if (+e.target.value >= 0) set({ ...s, inc: +e.target.value });
            }}
          >
            {[0, 1, 2, 3, 5].map((n) => (
              <option key={n} value={n}>
                + {n} sec
              </option>
            ))}
            <option value={-1}>Custom</option>
          </select>
          {extra && (
            <input
              aria-label="Increment seconds"
              type="number"
              min={0}
              max={120}
              value={s.inc}
              onChange={(e) => set({ ...s, inc: +e.target.value })}
            />
          )}
        </label>
      </div>
      {(custom || extra) && (
        <small>Time in seconds (10–7200) · Increment (0–120)</small>
      )}
      <label>Solo color</label>
      <div className="choices">
        {(["w", "b", "random"] as const).map((v, i) => (
          <button
            key={v}
            aria-pressed={s.color === v}
            onClick={() => set({ ...s, color: v })}
          >
            {["○ White", "● Black", "Random"][i]}
          </button>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          checked={different}
          onChange={() => {
            diff(!different);
            set({ ...s, other: s.solo });
          }}
        />{" "}
        Set a different opponent time
      </label>
      {different && (
        <label>
          Opponent seconds
          <input
            type="number"
            value={s.other || ""}
            onChange={(e) => set({ ...s, other: +e.target.value })}
          />
        </label>
      )}
    </>
  );
}
function Landing() {
  const [name, rename] = useState<string>(localStorage.getItem("player") || "");
  const [code, change] = useState(path());
  const [join, toggle] = useState(!!path());
  const [s, set] = useState(defaults);
  function submit() {
    if (join && !/^[A-Z2-9]{6}$/.test(code)) {
      error = "Enter a six-character room code";
      render();
      return;
    }
    if (name.trim() && online)
      return join
        ? send("join", { room: code, name })
        : send("create", { room: "", settings: s, name });
  }
  return (
    <main className="center">
      <div className="home">
        <h1>
          <ChessKnight size={40} strokeWidth={2.4} />
          <span>
            141<em>chess</em>
          </span>
        </h1>
        <p>Play up to nine friends at once.</p>
        <section className="panel">
          <div className="tabs">
            <button aria-pressed={!join} onClick={() => toggle(false)}>
              Create room
            </button>
            <button aria-pressed={join} onClick={() => toggle(true)}>
              Join room
            </button>
          </div>
          <label>
            Display name
            <input
              placeholder="Your name"
              maxLength={20}
              value={name}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
              onChange={(e) => {
                rename(e.target.value);
                localStorage.setItem("player", e.target.value);
              }}
            />
          </label>
          {join ? (
            <label>
              Room code
              <input
                placeholder="ABC123"
                value={code}
                onChange={(e) =>
                  change(
                    e.target.value.trim().toUpperCase().split("/").pop() || "",
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") submit();
                }}
              />
            </label>
          ) : (
            <Controls s={s} set={set} />
          )}
          <button
            className="green primary"
            disabled={!online || !name.trim() || (join && !code)}
            onClick={submit}
          >
            {join ? "Join Room" : "Create Room"}
          </button>
        </section>
      </div>
    </main>
  );
}
const clockName = (s: number) => (s % 60 ? s + " sec" : s / 60 + " min");
// One opponent's own time. Applies right away, like Make solo and Remove.
function TimeFor({
  name,
  time,
  room,
  set,
}: {
  name: string;
  time?: number;
  room: number;
  set: (time?: number) => void;
}) {
  const presets = [60, 180, 300, 600, 900];
  const [custom, setCustom] = useState(!!time && !presets.includes(time));
  const save = (value: string) => {
    if (!value) return;
    const next = Math.max(10, Math.min(7200, Math.round(+value)));
    if (next !== time) set(next);
  };
  return (
    <>
      <select
        aria-label={"Time for " + name}
        value={custom ? "custom" : (time ?? "")}
        onChange={(e) => {
          const v = e.target.value;
          setCustom(v === "custom");
          if (v !== "custom") set(v ? +v : undefined);
        }}
      >
        <option value="">Room time ({clockName(room)})</option>
        {presets.map((s) => (
          <option key={s} value={s}>
            {clockName(s)}
          </option>
        ))}
        <option value="custom">Custom</option>
      </select>
      {custom && (
        <input
          aria-label={"Seconds for " + name}
          title="Seconds (10–7200)"
          placeholder="Seconds"
          type="number"
          min={10}
          max={7200}
          autoFocus={!time}
          defaultValue={time}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save(e.currentTarget.value);
          }}
        />
      )}
    </>
  );
}
function SettingsPanel({
  review,
  r,
  close,
  notation,
  change,
}: {
  r: View;
  close: () => void;
  review: () => void;
  notation: boolean;
  change: (n: boolean) => void;
}) {
  const [s, set] = useState(r.settings);
  const host = r.host === r.me,
    waiting = r.phase === "lobby";
  return (
    <div className="backdrop">
      <section
        className="panel settings"
        role="dialog"
        aria-label="Room settings"
      >
        <div className="row">
          <b>Room {r.code}</b>
          <button onClick={close} aria-label="Close">
            <X />
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            checked={notation}
            onChange={() => {
              localStorage.coords = notation ? "0" : "1";
              change(!notation);
            }}
          />{" "}
          Board coordinates
        </label>
        <p>
          Solo {r.color === "w" ? "White" : "Black"} · {r.settings.solo}s vs{" "}
          {r.settings.other}s · +{r.settings.inc}s
        </p>
        {r.players.map((p, i) => (
          <div className="member" key={i}>
            <span>
              {p.name} {i === 0 ? "· Solo" : ""} {i === r.host ? "· Host" : ""}
            </span>
            <small>
              {i > 0 && p.time && !(host && waiting)
                ? clockName(p.time) + " · "
                : ""}
              {p.online ? "Online" : "Offline"}
            </small>
            {host && waiting && i > 0 && (
              <TimeFor
                key={p.name + p.time}
                name={p.name}
                time={p.time}
                room={r.settings.other}
                set={(time) => send("time", { seat: i, time })}
              />
            )}
            {host && waiting && (
              <>
                {i > 0 && (
                  <button
                    onClick={() => {
                      send("swap", { seat: i });
                      close();
                    }}
                  >
                    Make solo
                  </button>
                )}
                {i !== r.me && (
                  <button
                    onClick={() => {
                      send("remove", { seat: i });
                      close();
                    }}
                  >
                    Remove
                  </button>
                )}
              </>
            )}
          </div>
        ))}
        {host && waiting && (
          <>
            <Controls s={s} set={set} />
            <button
              className="green primary"
              onClick={() => {
                send("edit", { settings: s });
                close();
              }}
            >
              Save settings
            </button>
          </>
        )}
        {r.phase === "results" && (
          <button className="primary" onClick={review}>
            Match details & PGN
          </button>
        )}
        {r.phase !== "playing" && (
          <button
            className="danger primary"
            onClick={() => {
              send("leave");
              close();
            }}
          >
            Leave room
          </button>
        )}
      </section>
    </div>
  );
}
function Room({ r }: { r: View }) {
  const [dims, resize] = useState([innerWidth, innerHeight]);
  const [settings, show] = useState(false),
    [notation, change] = useState(localStorage.coords === "1"),
    [muted, mute] = useState(localStorage.muted === "1"),
    [copied, copy] = useState(false);
  const [review, setReview] = useState(false);
  const [focused, focus] = useState(""),
    [watch, spectate] = useState(false);
  useEffect(() => {
    const update = () => resize([innerWidth, innerHeight]);
    addEventListener("resize", update);
    return () => removeEventListener("resize", update);
  }, []);
  useEffect(() => {
    show(false);
  }, [r.phase]);
  const [w, h] = dims,
    waiting = r.phase === "lobby",
    me = r.players[r.me],
    solo = r.players[0],
    opponent = !!r.me && !watch;
  const boards = waiting
    ? Array.from({ length: Math.max(1, r.players.length - 1) }, (_, i) =>
        board(i + 1, timing(r, i + 1), r.color),
      )
    : r.boards;
  const own = boards.find((b) => b.seat === r.me);
  const visible = opponent
    ? [own!]
    : focused && boards.some((b) => b.id === focused)
      ? boards.filter((b) => b.id === focused)
      : boards;
  const detail = opponent || (boards.length === 1 && !!r.players[1]);
  const single = detail ? visible[0] : undefined;
  const done = r.phase === "results";
  const mine = r.me ? opposite(r.color) : r.color;
  const need = boards.filter(
    (b) => !b.end && b.turn === mine && (!r.me || b.seat === r.me),
  );
  const nav = !opponent && boards.length > 1 && (w < 900 || !!focused);
  // Opponents see the other games beside their board, or below it on phones.
  const others = opponent ? boards.filter((b) => b !== own) : [];
  const beside = w > h;
  const { size, cols, gap } = layout(
    visible.length,
    w - 12,
    h -
      56 -
      (detail ? 106 : 0) -
      (nav ? 40 : 0) -
      (others.length && !beside ? 90 : 0),
    !detail,
  );
  const mini = beside
    ? miniatures(
        others.length,
        (w - Math.max(280, size)) / 2 - 20,
        h - 72,
        3,
        size * 0.22,
      )
    : miniatures(
        others.length,
        w - 12,
        h - 168 - size - Math.max(26, size * 0.13),
        others.length,
        size * 0.22,
      );
  const s = r.tally;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      copy(true);
      setTimeout(() => copy(false), 1800);
    } catch {
      prompt("Copy invite link", location.href);
    }
  };
  return (
    <main className="room">
      <nav>
        <ChessKnight className="logo" />
        <b>1 vs {r.players.length - 1}</b>
        {waiting ? (
          <>
            <button onClick={copyLink} aria-label="Copy Invite Link">
              {copied ? <Check /> : <Copy />}
              {r.code}{" "}
              <span className="wide">
                {copied ? "Copied" : "Copy Invite Link"}
              </span>
            </button>
            <small>
              {r.players.length - 1}/{SEATS} seats ·{" "}
              {r.color === "w" ? "White" : "Black"}{" "}
              <span className="wide">
                solo · {r.settings.solo}s /{" "}
                {r.me
                  ? timing(r, r.me).other + "s"
                  : new Set(boards.map((b) => timing(r, b.seat).other)).size > 1
                    ? "mixed"
                    : timing(r, 1).other + "s"}{" "}
                +{r.settings.inc}
              </span>
            </small>
          </>
        ) : (
          <>
            <span className="score">
              {s.wins}W {s.draws}D {s.losses}L
            </span>
            {done ? (
              <button
                className="green again"
                disabled={!online}
                onClick={() => send("reset", { value: true })}
              >
                Ready
              </button>
            ) : (
              <>
                <small>{s.active} active</small>
                <b className="accent">{need.length} to move</b>
              </>
            )}
          </>
        )}
        <div className="tools">
          <button
            aria-label="Sound"
            aria-pressed={!muted}
            onClick={() => {
              localStorage.muted = muted ? "0" : "1";
              mute(!muted);
            }}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          {document.fullscreenEnabled && (
            <button
              aria-label="Fullscreen"
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen()
              }
            >
              <Maximize />
            </button>
          )}
          <button aria-label="Settings" onClick={() => show(true)}>
            <Settings2 />
          </button>
        </div>
      </nav>
      {nav && (
        <div className="switch">
          <button onClick={() => focus("")}>All</button>
          {boards.map((b) => (
            <button
              key={b.id}
              className={!waiting && need.includes(b) ? "accent" : ""}
              aria-pressed={focused === b.id}
              onClick={() => focus(b.id)}
            >
              {b.id}
            </button>
          ))}
        </div>
      )}
      <div className="arena">
        <div
          className="grid"
          style={{
            gridTemplateColumns: "repeat(" + cols + "," + size + "px)",
            gap,
          }}
        >
          {(opponent ? visible : boards).map((b) => (
            <Game
              key={b.id}
              b={b}
              solo={r.color}
              name={r.players[b.seat]?.name || "Open seat"}
              self={solo.name}
              me={r.me}
              playing={!waiting && online}
              hidden={!visible.includes(b)}
              compact={!detail}
              sole={visible.length === 1}
              refused={refused}
              notation={notation}
              send={send}
            />
          ))}
        </div>
        {single && (
          <section className="history" style={{ width: Math.max(280, size) }}>
            <div className="row">
              <b>
                {solo.name} {solo.online ? "●" : "Offline"} vs{" "}
                {r.players[single.seat].name}
              </b>
              <strong className="accent">
                {waiting
                  ? "Waiting"
                  : single.end?.reason ||
                    (need.length ? "Your move" : "Their move")}
              </strong>
            </div>
            <div
              className="moves"
              ref={(el) => {
                if (el) el.scrollLeft = el.scrollWidth;
              }}
            >
              {single.moves
                .map((m, i) => (i % 2 ? "" : 1 + i / 2 + ". ") + m)
                .join(" ") || "No moves yet"}
            </div>
            <div className="row">
              <Captures b={single} color={mine} />
              {done ? null : single.end ? (
                <button onClick={() => spectate(true)}>Watch games</button>
              ) : (
                !waiting && (
                  <button
                    onClick={() =>
                      document
                        .querySelector<HTMLButtonElement>(
                          "article header button",
                        )
                        ?.click()
                    }
                  >
                    Draw / Resign
                  </button>
                )
              )}
            </div>
          </section>
        )}
        {mini.size > 0 && (
          <section
            aria-label="Other games"
            className={"others " + (beside ? "beside" : "")}
            style={{
              gridTemplateColumns:
                "repeat(" + mini.cols + "," + mini.size + "px)",
            }}
          >
            {others.map((b) => (
              <Game
                key={b.id}
                b={b}
                solo={r.color}
                name={r.players[b.seat].name}
                self={solo.name}
                me={r.me}
                playing={!waiting && online}
                notation={false}
                send={send}
                mini
              />
            ))}
          </section>
        )}
      </div>
      {waiting && (
        <section
          className={
            "ready " + (!opponent && boards.length >= 5 ? "right" : "")
          }
        >
          <h2>Waiting for players...</h2>
          {r.players.map((p, i) => (
            <div key={i} className="player">
              <i
                style={{
                  background: [
                    "#865648",
                    "#496478",
                    "#576346",
                    "#745675",
                    "#695845",
                  ][i % 5],
                }}
              >
                {p.name[0].toUpperCase()}
              </i>
              <b title={p.name}>{p.name}</b>
              <small className={p.ready ? "yes" : "no"}>
                {!p.online ? "OFFLINE" : p.ready ? "READY" : "NOT READY"}
              </small>
            </div>
          ))}
          <button
            disabled={!online || pendingLobby !== undefined}
            className={me.ready ? "neutral" : "green"}
            onClick={() => send("ready", { value: !me.ready })}
          >
            {me.ready ? "Not Ready" : "Ready"}
          </button>
        </section>
      )}
      {review && done && <Results r={r} close={() => setReview(false)} />}
      {settings && (
        <SettingsPanel
          r={r}
          review={() => {
            show(false);
            setReview(true);
          }}
          close={() => show(false)}
          notation={notation}
          change={change}
        />
      )}
    </main>
  );
}
function App() {
  return (
    <>
      {!state ? <Landing /> : <Room key={state.round} r={state} />}
      {(!online || error) && (
        <button
          role="alert"
          className="alert"
          onClick={() => {
            if (!online) location.reload();
            error = "";
            render();
          }}
        >
          {error || "Reconnecting…"} ×
        </button>
      )}
    </>
  );
}
render();
connect();
