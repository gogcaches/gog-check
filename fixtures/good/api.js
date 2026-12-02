// The board's only way into its card. Everything this site shows or saves goes through here.
//
// Where this runs: the Q♧ card page (https://c.gogcaches.app) has a "#" hexagon in its + fan. Each tap of it adds a
// board to the card's timeline, and each board is this site in a sealed frame:
//     <iframe src="https://<this site>/#t=<token>&b=<board id>">
// The token reaches ONLY this card's boards and ends with the visitor's tap. The board id says which board's
// data box to use. Talk with the card page is postMessage only (see look() and size()).
//
// On localhost with no token you get a MOCK board kept in localStorage, so you can build without a card.

const CARD_PAGE = "https://c.gogcaches.app";
const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
// A token on localhost came from a local copy of the Worker (the deck owner's `wrangler dev`), not the live one.
const API = local ? "http://localhost:8787" : CARD_PAGE;
const PARENTS = local ? [CARD_PAGE, "http://localhost:8787"] : [CARD_PAGE];

const hash = new URLSearchParams(location.hash.slice(1));
const token = hash.get("t");
const board = hash.get("b");

export class Expired extends Error {}
export class Conflict extends Error {
  constructor(box) { super("someone else saved first"); this.box = box; }
}

// --- the real board -----------------------------------------------------------------------------------
function liveBoard() {
  const call = async (method, body) => {
    let r;
    try {
      r = await fetch(`${API}/game/box/${board}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Expired(); // a token the Worker doesn't know comes back without CORS headers -> fetch fails
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Expired();
    if (r.status === 409) throw new Conflict(j);
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  return {
    mock: false,
    get: () => call("GET"),                            // { rev, data, updated_at, last_by, you, expires_in }
    save: (rev, data) => call("PUT", { rev, data }),   // { rev, data, updated_at, last_by, you }
  };
}

// --- the mock board (localhost only) ------------------------------------------------------------------
// Same answers and errors as the real one, so code written against it just works live.
// Two tabs = two players (each tab is its own `you`); ?fresh starts over; ?expire=30 for a 30 s tap.
function mockBoard() {
  const KEY = "mock_board";
  const q = new URLSearchParams(location.search);
  if (q.has("fresh")) localStorage.removeItem(KEY);
  const ends = Date.now() + Number(q.get("expire") || 600) * 1000;
  const read = () => JSON.parse(localStorage.getItem(KEY) || '{"rev":0,"data":{},"updated_at":null}');
  const left = () => Math.max(0, Math.round((ends - Date.now()) / 1000));
  const wait = () => new Promise((r) => setTimeout(r, 150)); // feel a little like a network
  if (!sessionStorage.getItem("mock_you")) sessionStorage.setItem("mock_you", Math.random().toString(16).slice(2, 18));
  const you = sessionStorage.getItem("mock_you");
  return {
    mock: true,
    async get() {
      await wait();
      if (!left()) throw new Expired();
      return { last_by: null, ...read(), you, expires_in: left() };
    },
    async save(rev, data) {
      await wait();
      if (!left()) throw new Expired();
      const box = read();
      if (box.rev !== rev) throw new Conflict({ error: "conflict", last_by: null, ...box, you });
      if (JSON.stringify(data).length > 64 * 1024) throw new Error("too big");
      const next = { rev: box.rev + 1, data, updated_at: Math.floor(Date.now() / 1000), last_by: you };
      localStorage.setItem(KEY, JSON.stringify(next));
      return { ...next, you };
    },
  };
}

// null = no board (opened directly, not from a card page)
export function connect() {
  if (token && board) return liveBoard();
  return local ? mockBoard() : null;
}

// The card page's look: its CSS variables (--bg --fg --dim --hi --bad --line --red) and font, put on :root.
// style.css starts from the same values, so the board already matches before they arrive. To restyle, override
// them in style.css (or stop calling this).
export function look() {
  addEventListener("message", (e) => {
    if (!PARENTS.includes(e.origin) || e.data?.type !== "look") return;
    const { vars, font } = e.data.look;
    for (const [k, v] of Object.entries(vars)) if (v) document.documentElement.style.setProperty("--" + k, v);
    if (font) document.documentElement.style.setProperty("--font", font);
  });
  if (parent !== window) parent.postMessage({ type: "hello" }, "*");
}

// Tell the card page how tall the board is, so its frame fits (call once; it follows changes).
export function size() {
  if (parent === window) return;
  const send = () => parent.postMessage({ type: "size", h: document.documentElement.scrollHeight }, "*");
  new ResizeObserver(send).observe(document.body);
  send();
}
