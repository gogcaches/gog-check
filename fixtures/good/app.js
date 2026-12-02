// Tic-tac-toe: one board in the Q♧ card's timeline. Back and forth: whoever has the card open plays the next move
// (X or O, whichever is up), but never twice in a row — someone else has to go in between. The Worker says who
// saved last (`last_by`) and who you are (`you`), from each phone's tap, so a board can't be fooled by its own data.
// The board waits between taps. A new game = another board, from the card's + fan.
import { connect, look, size, Expired, Conflict } from "./api.js";

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const POLL_MS = 4000;

// The data box. Keep `version`: if this game graduates to real tables, it's how old boxes get copied over.
const blank = () => ({ version: 1, board: Array(9).fill(""), turn: "X", winner: null, line: null, moves: 0 });
const copy = (o) => JSON.parse(JSON.stringify(o)); // (structuredClone needs Chrome 98+; the test phone has 91)

const $ = (s) => document.querySelector(s);
const room = connect();
let box = null; // { rev, data }
let busy = false;
let shut = false;

const game = () => (box.data.board ? box.data : blank());
const myTurnTaken = () => !!box.last_by && box.last_by === box.you; // you made the last move

function outcome(board) {
  for (const l of LINES) {
    const [a, b, c] = l;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { winner: board[a], line: l };
  }
  return board.every(Boolean) ? { winner: "draw", line: null } : null;
}

function render(note = "") {
  const g = game();
  document.querySelectorAll(".cell").forEach((el, i) => {
    el.textContent = g.board[i].toLowerCase();
    el.className = "cell" + (g.board[i] ? ` ${g.board[i].toLowerCase()}` : "") + (g.line?.includes(i) ? " win" : "");
    el.disabled = shut || busy || !!g.winner || !!g.board[i] || myTurnTaken();
  });
  const st = $("#status");
  st.className = "status" + (g.winner && g.winner !== "draw" ? " won" : "");
  st.textContent = shut ? "// tap the card again"
    : note ? note
    : g.winner === "draw" ? "draw"
    : g.winner ? `${g.winner.toLowerCase()} wins`
    : myTurnTaken() ? `// ${g.turn.toLowerCase()} is someone else's move`
    : `${g.turn.toLowerCase()} to move`;
}

async function save(next) {
  busy = true; render();
  try {
    box = await room.save(box.rev, next);
    busy = false; render();
  } catch (e) {
    busy = false;
    if (e instanceof Conflict) { box = e.box; render("// someone moved first"); }
    else if (e instanceof Expired) { shut = true; render(); }
    else render("// couldn't save");
  }
}

function play(i) {
  const g = copy(game());
  if (g.winner || g.board[i] || myTurnTaken()) return;
  g.board[i] = g.turn;
  g.moves += 1;
  const end = outcome(g.board);
  if (end) { g.winner = end.winner; g.line = end.line; }
  else g.turn = g.turn === "X" ? "O" : "X";
  save(g);
}

async function refresh() {
  if (busy || shut || document.hidden) return;
  try {
    const r = await room.get();
    if (r.rev !== box.rev) { box = r; render(); }
  } catch (e) { if (e instanceof Expired) { shut = true; render(); } }
}

async function start() {
  look();
  size();
  if (room?.mock) document.body.classList.add("mock");
  box = { rev: 0, data: {} };
  if (!room) { shut = true; return render(); }
  try { box = await room.get(); } catch { shut = true; }
  document.querySelectorAll(".cell").forEach((el, i) => el.addEventListener("click", () => play(i)));
  render();
  setInterval(refresh, POLL_MS);
}

start();
