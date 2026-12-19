"use strict";

const symbols = {
  wk: "♔", wq: "♕", wr: "♖", wb: "♗", wn: "♘", wp: "♙",
  bk: "♚", bq: "♛", br: "♜", bb: "♝", bn: "♞", bp: "♟",
};
const gradeColors = {
  "Missed win": "#a8433d", Blunder: "#a8433d", Mistake: "#bb633f",
  Inaccuracy: "#9a713d", Good: "#66758a", Excellent: "#4d6687",
  Best: "#354e70", Great: "#765b83", Brilliant: "#765b3c", Book: "#8a6a47",
};
const gradeIcons = {
  Brilliant: "✦", Book: "📖", Best: "★", Great: "◆", Excellent: "✓", Good: "✓",
  Inaccuracy: "?!", Mistake: "!", Blunder: "⚠",
  "Missed win": "×",
};
const pieceValues = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const boardElement = document.querySelector("#board");
const toastElement = document.querySelector("#toast");
const trySkinMatch = new URLSearchParams(window.location.search)
  .get("try")?.match(/^(board|piece):([a-z0-9-]+)$/);
const isSpectatorPage = new URLSearchParams(window.location.search).get("spectate") === "1";
const defaultBoardSettings = {
  theme: null,
  premoves: "multiple",
  coordinates: true,
  highlights: true,
  autoflip: true,
  sound: true,
  animations: true,
  mateEffect: "edit",
  mateSound: "built-in",
};
function loadBoardSettings() {
  try {
    return { ...defaultBoardSettings, ...JSON.parse(localStorage.getItem("chessBoardSettings") || "{}") };
  } catch (_error) {
    return { ...defaultBoardSettings };
  }
}
if (trySkinMatch) {
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("try");
  window.history.replaceState(null, "", cleanUrl);
}
const state = {
  game: null,
  trySkin: trySkinMatch && !isSpectatorPage
    ? { type: trySkinMatch[1], id: trySkinMatch[2] }
    : null,
  isSkinPreview: false,
  constellationKey: null,
  atlasSquareDetails: {},
  roomCode: new URLSearchParams(window.location.search).get("room")?.toUpperCase() || "",
  isSpectator: isSpectatorPage,
  selected: null,
  premoves: [],
  drag: null,
  suppressClick: false,
  requiresAcceptance: false,
  flipped: false,
  orientationInitialized: false,
  clockSyncAt: Date.now(),
  engineReady: null,
  enginePending: null,
  busy: false,
  botThinking: false,
  startedAt: Date.now(),
  modalShown: false,
  mateFxActive: false,
  reviewPly: null,
  reviewOpen: false,
  reviewTimer: null,
  reviewPlaying: false,
  reviewAnalysisPly: null,
  reviewCandidates: [],
  reviewSelectedCandidate: null,
  reviewTopMoveSan: null,
  reviewAnalysisStatus: "",
  toastTimer: null,
  gradePopupTimer: null,
  animatedPly: 0,
  gradeAnimationPlayedPly: 0,
  lowTimeWarningActive: false,
  chatMessages: [],
  chatTyping: {},
  chatPlayerSide: null,
  chatBubbleKey: { w: "", b: "" },
  chatMessageKey: "",
  chatPollTimer: null,
  lastTypingSentAt: 0,
  boardSettings: loadBoardSettings(),
};
const squares = new Map();
const gridSquares = new Map();
const squareParts = new Map();
let stockfish = null;
const gradePopupNames = new Set([
  "Brilliant", "Great", "Best", "Blunder", "Missed win",
]);

function initializeStockfish() {
  if (state.engineReady) return state.engineReady;
  state.engineReady = new Promise((resolve, reject) => {
    const worker = new Worker("/engine/stockfish-19-lite-single.js");
    stockfish = worker;
    const timeout = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("Stockfish took too long to start."));
    }, 15000);
    worker.onerror = () => {
      window.clearTimeout(timeout);
      worker.terminate();
      reject(new Error("The Stockfish analysis engine could not be loaded."));
    };
    worker.onmessage = (event) => {
      const line = String(event.data);
      if (line === "uciok") {
        worker.postMessage("setoption name Threads value 1");
        worker.postMessage("setoption name Hash value 16");
        worker.postMessage("isready");
      } else if (line === "readyok") {
        window.clearTimeout(timeout);
        resolve();
      }
      const pending = state.enginePending;
      if (!pending) return;
      const score = line.match(/\bscore (cp|mate) (-?\d+)/);
      if (pending.kind === "candidates" && score) {
        const variation = line.match(/\bmultipv (\d+)\b.*?\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/);
        if (variation) {
          pending.candidates.set(Number(variation[1]), {
            uci: variation[2].trim().split(/\s+/)[0],
            rank: Number(variation[1]),
            value: score[1] === "mate"
              ? (Number(score[2]) > 0 ? 10000 : -10000)
              : Number(score[2]),
            mate: score[1] === "mate" ? Number(score[2]) : null,
          });
        }
      }
      if (score) {
        const mate = score[1] === "mate" ? Number(score[2]) : null;
        pending.score = {
          value: mate === null ? Number(score[2]) : (mate > 0 ? 10000 : -10000),
          mate,
        };
      }
      if (line.startsWith("bestmove")) {
        window.clearTimeout(pending.timeout);
        state.enginePending = null;
        if (pending.kind === "move") {
          const bestMove = line.match(/^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/);
          if (bestMove) pending.resolve(bestMove[1]);
          else pending.reject(new Error("Stockfish did not return a legal move."));
        } else if (pending.kind === "candidates") {
          const candidates = [...pending.candidates.values()]
            .sort((left, right) => left.rank - right.rank);
          if (candidates.length) pending.resolve(candidates);
          else pending.reject(new Error("Stockfish did not return review variations."));
        } else if (pending.score === null) {
          pending.reject(new Error("Stockfish did not return an evaluation."));
        } else {
          pending.resolve(pending.score);
        }
      }
    };
    worker.postMessage("uci");
  });
  return state.engineReady;
}

let engineQueue = Promise.resolve();

const scoreCache = new Map();

// Chess.com-style expected points (must match expected_points() in app.py).
function expectedPoints(centipawns, rating) {
  const cp = Math.max(-1500, Math.min(1500, centipawns));
  const clamped = Math.max(400, Math.min(2000, Number.isFinite(rating) ? rating : 800));
  const scale = 272 + (2000 - clamped) * 0.12;
  return 1 / (1 + Math.exp(-cp / scale));
}

// Best and second-best evaluation for the side to move (cached per position).
function stockfishTop2(fen) {
  const key = `top2:${fen}`;
  if (scoreCache.has(key)) return scoreCache.get(key);
  const request = stockfishCandidates(fen, 2, 140).then((candidates) => ({
    best: { value: candidates[0].value, mate: candidates[0].mate },
    second: candidates[1] ? { value: candidates[1].value, mate: candidates[1].mate } : null,
    bestMove: candidates[0].uci,
  }));
  scoreCache.set(key, request);
  request.catch(() => scoreCache.delete(key));
  if (scoreCache.size > 60) scoreCache.delete(scoreCache.keys().next().value);
  return request;
}

function stockfishScore(fen) {
  if (scoreCache.has(fen)) return scoreCache.get(fen);
  const request = engineQueue.then(async () => {
    await initializeStockfish();
    return new Promise((resolve, reject) => {
      const pending = {
        kind: "score",
        score: null,
        resolve,
        reject,
        timeout: window.setTimeout(() => {
          state.enginePending = null;
          reject(new Error("Stockfish analysis timed out."));
        }, 12000),
      };
      state.enginePending = pending;
      stockfish.postMessage("setoption name UCI_LimitStrength value false");
      stockfish.postMessage("setoption name MultiPV value 1");
      stockfish.postMessage("setoption name Skill Level value 20");
      stockfish.postMessage(`position fen ${fen}`);
      stockfish.postMessage("go movetime 100");
    });
  });
  engineQueue = request.catch(() => {});
  scoreCache.set(fen, request);
  request.catch(() => scoreCache.delete(fen));
  if (scoreCache.size > 40) scoreCache.delete(scoreCache.keys().next().value);
  return request;
}

// Check the server's "looks brilliant" moves while it is the player's turn, so the
// effect can play the moment the move is made instead of after the grade arrives.
async function verifyBrilliantCandidates(game) {
  state.confirmedBrilliant = null;
  const candidates = game.brilliantCandidates || [];
  if (!candidates.length || !mateEffectEnabled() || state.isSkinPreview) return;
  const fen = game.fen;
  const rating = game.playerSide === "w" ? game.whiteRating : game.blackRating;
  try {
    const before = (await stockfishTop2(fen)).best;
    if (before.mate !== null && before.mate > 0) return;
    const beforePoints = expectedPoints(before.value, rating);
    if (beforePoints >= 0.85) return; // already completely winning
    const confirmed = {};
    for (const candidate of candidates) {
      if (state.game?.fen !== fen) return;
      const after = await stockfishScore(candidate.afterFen);
      if (after.mate !== null && after.mate > 0) continue;
      const afterPoints = expectedPoints(-after.value, rating);
      if (beforePoints - afterPoints <= 0.02 && afterPoints >= 0.50) {
        confirmed[`${candidate.from}${candidate.to}${candidate.promotion || ""}`] = candidate.targets || [];
      }
    }
    if (state.game?.fen === fen) state.confirmedBrilliant = { fen, moves: confirmed };
  } catch {
    // Not confirming is harmless: the effect then plays after the grade, as before.
  }
}

function stockfishBestMove(fen, elo, skillLevel = BOT_SKILL_LEVELS[elo], movetime = BOT_MOVETIME[elo] ?? 350) {
  const request = engineQueue.then(async () => {
    await initializeStockfish();
    return new Promise((resolve, reject) => {
      const pending = {
        kind: "move",
        resolve,
        reject,
        timeout: window.setTimeout(() => {
          state.enginePending = null;
          reject(new Error("Stockfish bot search timed out."));
        }, 12000),
      };
      state.enginePending = pending;
      stockfish.postMessage("setoption name UCI_LimitStrength value false");
      stockfish.postMessage("setoption name MultiPV value 1");
      stockfish.postMessage(`setoption name Skill Level value ${skillLevel}`);
      stockfish.postMessage(`position fen ${fen}`);
      stockfish.postMessage(`go movetime ${movetime}`);
    });
  });
  engineQueue = request.catch(() => {});
  return request;
}

function stockfishCandidates(fen, count = 4, movetime = 450) {
  const request = engineQueue.then(async () => {
    await initializeStockfish();
    return new Promise((resolve, reject) => {
      const pending = {
        kind: "candidates",
        candidates: new Map(),
        resolve,
        reject,
        timeout: window.setTimeout(() => {
          state.enginePending = null;
          reject(new Error("Stockfish review analysis timed out."));
        }, 15000),
      };
      state.enginePending = pending;
      stockfish.postMessage("setoption name UCI_LimitStrength value false");
      stockfish.postMessage(`setoption name MultiPV value ${count}`);
      stockfish.postMessage("setoption name Skill Level value 20");
      stockfish.postMessage(`position fen ${fen}`);
      stockfish.postMessage(`go movetime ${movetime}`);
    });
  });
  engineQueue = request.catch(() => {});
  return request;
}

// Bots are deliberately gentler than raw Stockfish "skill" numbers suggest:
// lower skill, much shorter thinking time, and a chance of a careless move.
const BOT_SKILL_LEVELS = { 200: 0, 400: 0, 1000: 0, 1200: 1, 1600: 3, 1800: 5 };
const BOT_MOVETIME = { 200: 15, 400: 25, 1000: 45, 1200: 110, 1600: 220, 1800: 350 };
const BOT_SLIP_CHANCE = { 200: 0.75, 400: 0.42, 1000: 0.24, 1200: 0.12, 1600: 0.05, 1800: 0 };

// Strength for any rating (used by matchmaking opponents, which play at their own Elo).
function lerpTable(rating, table) {
  const points = Object.entries(table).map(([k, v]) => [Number(k), v]).sort((a, b) => a[0] - b[0]);
  if (rating <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    if (rating <= points[i][0]) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      return y0 + ((y1 - y0) * (rating - x0)) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}
function botProfileForRating(rating) {
  if (rating >= 1350) return { limit: true, uciElo: Math.min(3190, Math.round(rating)), movetime: rating >= 2000 ? 400 : 150, slip: 0 };
  return {
    limit: false,
    skill: Math.round(lerpTable(rating, { 200: 0, 400: 1, 800: 5, 1000: 8, 1200: 11, 1350: 14 })),
    movetime: Math.round(lerpTable(rating, { 200: 20, 400: 40, 800: 140, 1000: 180, 1200: 240, 1350: 280 })),
    slip: lerpTable(rating, { 200: 0.7, 400: 0.4, 800: 0.14, 1000: 0.09, 1200: 0.05, 1350: 0.03 }),
  };
}

function stockfishMoveAtRating(fen, rating) {
  const profile = botProfileForRating(rating);
  const request = engineQueue.then(async () => {
    await initializeStockfish();
    return new Promise((resolve, reject) => {
      const pending = {
        kind: "move",
        resolve,
        reject,
        timeout: window.setTimeout(() => {
          state.enginePending = null;
          reject(new Error("Stockfish bot search timed out."));
        }, 12000),
      };
      state.enginePending = pending;
      stockfish.postMessage("setoption name MultiPV value 1");
      if (profile.limit) {
        stockfish.postMessage("setoption name UCI_LimitStrength value true");
        stockfish.postMessage(`setoption name UCI_Elo value ${profile.uciElo}`);
      } else {
        stockfish.postMessage("setoption name UCI_LimitStrength value false");
        stockfish.postMessage(`setoption name Skill Level value ${profile.skill}`);
      }
      stockfish.postMessage(`position fen ${fen}`);
      stockfish.postMessage(`go movetime ${profile.movetime}`);
    });
  });
  engineQueue = request.catch(() => {});
  return { request, profile };
}

async function analyzeLastMove(beforeFen, next, ply) {
  const before = await stockfishTop2(beforeFen);
  const bestBefore = before.best;
  // A move that ends the game has no engine score afterwards: mate is the best
  // possible result, any other ending (stalemate, draw) is worth 0.
  const matedOpponent = next.over && /checkmate/i.test(next.result || "");
  const afterScore = next.over
    ? { value: matedOpponent ? -10000 : 0, mate: matedOpponent ? -0 : null }
    : await stockfishScore(next.fen);
  const bestMove = before.bestMove;
  const missedWin = !matedOpponent && bestBefore.mate !== null && bestBefore.mate > 0 &&
    !(afterScore.mate !== null && afterScore.mate < 0);
  const centipawnLoss = missedWin
    ? 3000
    : matedOpponent
      ? 0
      : Math.max(0, Math.min(3000, Math.round(bestBefore.value + afterScore.value)));
  const whiteEvaluation = next.over
    ? (matedOpponent ? (/^white/i.test(next.result) ? 10000 : -10000) : 0)
    : Math.max(
      -10000,
      Math.min(10000, Math.round(next.turn === "w" ? afterScore.value : -afterScore.value)),
    );
  const clampValue = (v) => Math.max(-10000, Math.min(10000, Math.round(v)));
  const analyzed = await api(roomApiPath("/analysis"), {
    method: "POST",
    body: JSON.stringify({
      ply,
      centipawnLoss,
      evaluation: whiteEvaluation,
      missedWin,
      bestMove,
      beforeValue: clampValue(bestBefore.value),
      afterValue: clampValue(-afterScore.value),
      secondValue: before.second ? clampValue(before.second.value) : null,
    }),
  });
  await updateGame(analyzed);
}

async function playBotMove() {
  if (state.botThinking || state.busy || !state.game ||
      state.game.botElo === null || state.game.botElo === undefined ||
      state.game.status !== "active" || state.game.over ||
      state.game.playerSide !== "w" || state.game.turn !== "b") return;
  state.botThinking = true;
  const fen = state.game.fen;
  const elo = state.game.botElo;
  try {
    const persona = botPersona();
    if (persona && Math.random() < 0.35) botSay(BotPersonas.pick(persona.thinking));
    else botTyping();
    // A matchmaking opponent keeps its clock within about 30 seconds of yours, so it
    // never looks like it is playing on a different timer than a person would.
    const ratedDelay = () => {
      const g = state.game;
      const botLeft = g.blackTimeMs - (g.clockStartedAt !== null ? Date.now() - state.clockSyncAt : 0);
      const gap = botLeft - g.whiteTimeMs; // positive: the bot has more time than you
      const target = (Math.random() * 30000) - 15000; // wander inside +/- 15s so it is not exact
      let delay = 900 + Math.random() * 2600;
      if (gap - target > 15000) delay += Math.min(gap - target - 10000, 90000); // ahead: think longer
      else if (gap - target < -15000) delay = 500 + Math.random() * 700; // behind: move quickly
      return Math.max(400, Math.min(delay, botLeft * 0.4));
    };
    const coachDelay = state.game.ratedBot ? ratedDelay() : elo === 200 ? 1800 : elo === 400 ? 2200 :
      elo === 1000 ? 1400 : elo === 1200 ? 1900 :
      elo === 1600 ? 1050 : 1600;
    let slipChance = BOT_SLIP_CHANCE[elo] ?? 0;
    let engineRequest;
    if (state.game.ratedBot) {
      const rated = stockfishMoveAtRating(fen, state.game.blackRating);
      engineRequest = rated.request;
      slipChance = rated.profile.slip;
    } else if (elo >= 2000) {
      // Named master-level bots: full-strength engine limited to their rating.
      const strong = stockfishMoveAtRating(fen, elo);
      engineRequest = strong.request;
      slipChance = 0;
    } else {
      engineRequest = stockfishBestMove(fen, elo);
    }
    const [bestMove] = await Promise.all([
      engineRequest,
      new Promise((resolve) => window.setTimeout(resolve, coachDelay)),
    ]);
    if (state.game?.fen !== fen || state.game?.over) return;
    const move = state.game.legalMoves.length > 1 && Math.random() < slipChance
      ? state.game.legalMoves[Math.floor(Math.random() * state.game.legalMoves.length)]
      : {
        from: bestMove.slice(0, 2),
        to: bestMove.slice(2, 4),
        promotion: bestMove[4],
      };
    const beforeFen = state.game.fen;
    const next = await api(roomApiPath("/bot-move"), {
      method: "POST",
      body: JSON.stringify({
        from: move.from,
        to: move.to,
        ...(move.promotion ? { promotion: move.promotion } : {}),
      }),
    });
    await updateGame(next, true);
    botCommentOnOwnMove(next);
    void analyzeLastMove(beforeFen, next, next.history.length).catch((error) => {
      if (error.status !== 409) showToast(error.message);
    });
  } catch (error) {
    showToast(error.message);
  } finally {
    state.botThinking = false;
    if (state.game?.fen !== fen) void playBotMove();
  }
}

function squareName(row, col) {
  return `${"abcdefgh"[col]}${8 - row}`;
}

function pieceSkinClass(color) {
  const side = color === "w" ? "white" : "black";
  const skin = color === "w" && state.trySkin?.type === "piece"
    ? state.trySkin.id
    : state.game?.[`${side}PieceSkin`] || "neo";
  // Neo is the default set; the retired "classic" set also maps to it.
  if (!skin || skin === "neo" || skin === "classic") return `skin-${side}-neo`;
  return `skin-${side}-${skin}`;
}

function squareCoords(name) {
  return { row: 8 - Number(name[1]), col: name.charCodeAt(0) - 97 };
}

function castleDestinationForRook(from, rookSquare) {
  if (!state.game || from === rookSquare) return null;
  const { row, col } = squareCoords(from);
  const rookCoords = squareCoords(rookSquare);
  const king = state.game.board[row][col];
  if (king?.[1] !== "k" || rookCoords.row !== row ||
      ![0, 7].includes(rookCoords.col) ||
      state.game.board[rookCoords.row][rookCoords.col] !== `${king[0]}r`) return null;
  const destinationCol = col + (rookCoords.col > col ? 2 : -2);
  if (destinationCol < 0 || destinationCol > 7) return null;
  const destination = squareName(row, destinationCol);
  return state.game.legalMoves.some((move) => move.from === from && move.to === destination)
    ? destination
    : null;
}

const darkSurfaceCache = new Map();
function hasDarkSurface(square) {
  const key = `${square.className}|${document.body.className}`;
  if (!darkSurfaceCache.has(key)) darkSurfaceCache.set(key, measureDarkSurface(square));
  return darkSurfaceCache.get(key);
}

function measureDarkSurface(square) {
  const color = window.getComputedStyle(square).backgroundColor.match(
    /rgba?\((\d+),\s*(\d+),\s*(\d+)/,
  );
  if (!color) return false;
  const channels = color.slice(1).map((value) => {
    const channel = Number(value) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] +
    0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance < 0.14;
}

function seededRandom(seedText) {
  let seed = 2166136261;
  for (const character of seedText) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  return () => {
    seed += 0x6D2B79F5;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function atlasSquareDetails(side) {
  const gameKey = `${state.roomCode}:${state.game.gameRound || 1}`;
  const key = `${gameKey}:${side}`;
  if (state.atlasSquareDetails[key]) return state.atlasSquareDetails[key];

  const startingRows = side === "white" ? [6, 7] : [0, 1];
  const middleRows = side === "white" ? [4, 5] : [2, 3];
  const startingSquares = startingRows.flatMap((row) =>
    Array.from({ length: 8 }, (_, col) => squareName(row, col)));
  const middleSquares = middleRows.flatMap((row) =>
    Array.from({ length: 8 }, (_, col) => squareName(row, col)));
  const random = seededRandom(`${key}:square-details`);
  const choose = (squares, count) => {
    const shuffled = [...squares];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
    }
    return shuffled.slice(0, count);
  };
  const details = new Map();
  for (const name of [
    ...choose(startingSquares, 8),
    ...choose(middleSquares, 2),
  ]) {
    details.set(name, {
      "--atlas-star-a-x": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-star-a-y": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-star-b-x": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-star-b-y": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-star-c-x": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-star-c-y": `${(12 + random() * 76).toFixed(1)}%`,
      "--atlas-orbit-size": `${34 + random() * 28}%`,
      "--atlas-orbit-rotation": `${Math.floor(random() * 180)}deg`,
    });
  }
  state.atlasSquareDetails[key] = details;
  return details;
}

function renderConstellations() {
  const overlay = document.querySelector("#constellation-overlay");
  if (!overlay || !state.game) return;
  const mySide = state.game.playerSide === "b" ? "black" : "white";
  const mySkin = state.isSkinPreview && state.trySkin?.type === "board"
    ? state.trySkin.id
    : state.game[`${mySide}BoardSkin`];
  // One skin over the whole board: the viewer's constellation is drawn on both halves.
  const halves = [
    { side: mySide, skin: mySkin, y: state.flipped ? 0 : 400 },
    { side: mySide === "white" ? "black" : "white", skin: mySkin, y: state.flipped ? 400 : 0 },
  ];
  const gameKey = `${state.roomCode}:${state.game.gameRound || 1}`;
  const key = `${gameKey}:${halves.map(({ side, skin, y }) =>
    `${side}:${skin}:${y}`).join("|")}`;
  if (key === state.constellationKey) return;
  state.constellationKey = key;
  overlay.replaceChildren();
  for (const { side, skin, y } of halves) {
    if (skin !== "nebula") continue;
    const random = seededRandom(`${gameKey}:${side}:constellation`);
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute(
      "transform",
      `translate(0 ${y})${side === "black" ? " translate(0 400) scale(1 -1)" : ""}`,
    );
    const patterns = [
      {
        points: [
          [0.12, 0.08, 1.7], [0.79, 0.12, 1.9], [0.22, 0.42, 1.4],
          [0.46, 0.45, 2.4], [0.69, 0.43, 1.5], [0.31, 0.72, 1.8],
          [0.58, 0.71, 1.4], [0.1, 0.94, 1.6], [0.82, 0.91, 1.9],
        ],
        edges: [[0, 2], [2, 3], [3, 4], [4, 1], [3, 5], [5, 7], [3, 6], [6, 8]],
      },
      {
        points: [
          [0.08, 0.24, 1.5], [0.27, 0.72, 1.7], [0.47, 0.32, 2.2],
          [0.67, 0.74, 1.6], [0.9, 0.25, 1.8],
        ],
        edges: [[0, 1], [1, 2], [2, 3], [3, 4]],
      },
      {
        points: [
          [0.08, 0.28, 1.4], [0.27, 0.64, 1.7], [0.46, 0.82, 2.1],
          [0.65, 0.7, 1.6], [0.86, 0.59, 1.9], [0.81, 0.25, 1.5],
          [0.59, 0.12, 1.8],
        ],
        edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]],
      },
      {
        points: [
          [0.13, 0.51, 1.5], [0.37, 0.45, 1.8], [0.53, 0.48, 2.5],
          [0.73, 0.39, 1.7], [0.91, 0.28, 1.4], [0.54, 0.12, 1.6],
          [0.52, 0.84, 1.8],
        ],
        edges: [[0, 1], [1, 2], [2, 3], [3, 4], [5, 2], [2, 6]],
      },
    ];
    const rowTwoConstellationIndex = random() < 0.65
      ? 1 + Math.floor(random() * (patterns.length - 1))
      : -1;
    for (let index = 0; index < patterns.length; index += 1) {
      const pattern = patterns[index];
      const centerX = Math.max(
        76,
        Math.min(724, 100 + index * 200 + (random() - 0.5) * 90),
      );
      const centerY = index === 0
        ? 100 + (random() - 0.5) * 10
        : index === rowTwoConstellationIndex
          ? 210 + random() * 18
          : 132 + random() * 22;
      const width = 112 + random() * 32;
      const height = 72 + random() * 14;
      const scale = 0.88 + random() * 0.2;
      const rotation = (random() - 0.5) * 20 * Math.PI / 180;
      const points = pattern.points.map(([x, pointY, magnitude]) => {
        const offsetX = (x - 0.5) * width * scale;
        const offsetY = (pointY - 0.5) * height * scale;
        return {
          x: centerX + offsetX * Math.cos(rotation) - offsetY * Math.sin(rotation),
          y: centerY + offsetX * Math.sin(rotation) + offsetY * Math.cos(rotation),
          magnitude,
        };
      });
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pattern.edges.map(([from, to]) =>
        `M${points[from].x.toFixed(1)} ${points[from].y.toFixed(1)} L${points[to].x.toFixed(1)} ${points[to].y.toFixed(1)}`).join(" "));
      path.setAttribute("class", "constellation-line");
      group.append(path);
      for (const point of points) {
        const star = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        star.setAttribute("cx", point.x.toFixed(1));
        star.setAttribute("cy", point.y.toFixed(1));
        star.setAttribute("r", (point.magnitude + random() * 0.4).toFixed(1));
        star.setAttribute("class", "constellation-star");
        group.append(star);
      }
    }
    const distantStarColors = ["#d7c8f1", "#b9dbe0", "#e7c2ce", "#c5d6b7", "#e9d8a8"];
    for (let index = 0; index < 36; index += 1) {
      const star = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      star.setAttribute("cx", (12 + random() * 776).toFixed(1));
      star.setAttribute("cy", (8 + random() * 284).toFixed(1));
      star.setAttribute("r", (0.35 + random() * 0.45).toFixed(1));
      star.setAttribute("fill", distantStarColors[Math.floor(random() * distantStarColors.length)]);
      star.setAttribute("opacity", (0.2 + random() * 0.2).toFixed(2));
      star.setAttribute("class", "constellation-distant-star");
      group.append(star);
    }
    overlay.append(group);
  }
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toastElement.classList.remove("show"), 2200);
}

// The piece a move captured, rebuilt from the position before that move.
function capturedPieceElement(move) {
  if (!/x/.test(move.san || "")) return null;
  const history = state.game.history;
  const index = history.findIndex((entry) => entry.fen === move.fen);
  const beforeFen = index > 0
    ? history[index - 1].fen
    : "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const rows = beforeFen.split(" ")[0].split("/");
  const { row, col } = squareCoords(move.to);
  let column = 0;
  let found = null;
  for (const ch of rows[row]) {
    if (/\d/.test(ch)) column += Number(ch);
    else {
      if (column === col) found = ch;
      column += 1;
    }
  }
  // En passant leaves the target square empty: the victim is a pawn.
  const code = found
    ? `${found === found.toUpperCase() ? "w" : "b"}${found.toLowerCase()}`
    : `${move.color === "w" ? "b" : "w"}p`;
  const node = document.createElement("span");
  node.className = `piece ${code[0] === "w" ? "white" : "black"} ${pieceSkinClass(code[0])}`;
  node.dataset.piece = code;
  node.textContent = symbols[code];
  return node;
}

// After a brilliant move, the same side's next capture slices the victim in two.
function maybePlayBrilliantSlash(previousHistory, nextHistory) {
  if (nextHistory.length !== previousHistory.length + 1 || state.reviewPly !== null) return;
  if (!mateEffectEnabled() || state.isSkinPreview) return;
  const move = nextHistory[nextHistory.length - 1];
  const earlier = nextHistory[nextHistory.length - 3];
  if (!move || !/x/.test(move.san || "") || earlier?.grade !== "Brilliant" || earlier.color !== move.color) return;
  const attackerEl = squares.get(move.to)?.querySelector(".piece");
  const capturedEl = capturedPieceElement(move);
  if (!attackerEl || !capturedEl) return;
  state.mateFxActive = true;
  window.setTimeout(() => {
    void window.ChessMate.slash({
      sound: state.boardSettings.sound,
      attackerEl,
      capturedEl,
      boardFrame: document.querySelector(".board-frame"),
    }).catch(() => {}).finally(() => {
      state.mateFxActive = false;
      render();
    });
  }, 450);
}

function showGradePopup(move) {
  if (state.mateFxActive) {
    window.setTimeout(() => showGradePopup(move), 600);
    return;
  }
  if (move.grade === "Brilliant" && state.earlyBrilliant &&
      state.earlyBrilliant.from === move.from && state.earlyBrilliant.to === move.to) {
    state.earlyBrilliant = null;
    return;
  }
  if (move.grade === "Brilliant" && !/#$/.test(move.san || "") && mateEffectEnabled() && state.reviewPly === null) {
    const target = squares.get(move.to);
    if (target?.querySelector(".piece")?.dataset.piece) {
      void window.ChessMate.brilliant({
        sound: state.boardSettings.sound,
        squareEl: target,
        fromEl: squares.get(move.from),
        targetEls: (move.targets || []).map((name) => squares.get(name)).filter(Boolean),
        boardFrame: document.querySelector(".board-frame"),
        san: move.san,
      }).catch(() => {});
      return;
    }
  }
  document.querySelector(".move-grade-popup")?.remove();
  clearTimeout(state.gradePopupTimer);
  const popup = document.createElement("div");
  popup.className = "move-grade-popup";
  popup.dataset.grade = move.grade.toLowerCase().replaceAll(" ", "-");
  popup.setAttribute("role", "status");
  popup.setAttribute("aria-live", "polite");
  const card = document.createElement("div");
  card.className = "move-grade-popup-card";
  const icon = gradeIcon(move.grade, "move-grade-popup-icon");
  const piece = document.createElement("span");
  piece.className = `move-grade-piece ${move.color === "w" ? "white-piece" : "black-piece"}`;
  piece.textContent = symbols[`${move.color}${move.piece}`] || "";
  piece.setAttribute("aria-label", `${move.color === "w" ? "White" : "Black"} piece`);
  const grade = document.createElement("strong");
  grade.textContent = move.grade.toUpperCase();
  const san = document.createElement("span");
  san.textContent = move.san;
  card.append(icon, piece, grade, san);
  popup.append(card);
  document.body.append(popup);
  state.gradePopupTimer = window.setTimeout(
    () => popup.remove(),
    move.grade === "Best" ? 900 : 1800,
  );
}

function roomApiPath(action = "") {
  return `/api/rooms/${encodeURIComponent(state.roomCode)}${action}`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "The request failed.");
    error.status = response.status;
    throw error;
  }
  return result;
}

// ---- premoves: the board as it will look once the queued moves have been played ----
function premoveMode() {
  return Boolean(state.game && state.game.status === "active" && !state.game.over &&
    state.game.playerSide !== state.game.turn);
}
function inputBoard() {
  if (!state.premoves.length || !premoveMode()) return state.game.board;
  let board = state.game.board;
  for (const move of state.premoves) {
    const next = optimisticBoard(board, move.from, move.to, move.promotion);
    if (next) board = next;
  }
  return board;
}
// Pseudo-legal reach, ignoring blockers: what the opponent does in between is unknown.
function premoveReach(board, from, to, side) {
  const f = squareCoords(from), t = squareCoords(to);
  const piece = board[f.row][f.col];
  if (!piece || piece[0] !== side) return false;
  const target = board[t.row][t.col];
  if (target && target[0] === side) return false;
  const dr = t.row - f.row, dc = t.col - f.col, adr = Math.abs(dr), adc = Math.abs(dc);
  if (!dr && !dc) return false;
  switch (piece[1]) {
    case "n": return adr * adc === 2;
    case "b": return adr === adc;
    case "r": return !dr || !dc;
    case "q": return adr === adc || !dr || !dc;
    case "k": return (adr <= 1 && adc <= 1) || (dr === 0 && adc === 2 && f.col === 4 && f.row === (side === "w" ? 7 : 0));
    case "p": {
      const dir = side === "w" ? -1 : 1;
      const home = side === "w" ? 6 : 1;
      if (dc === 0) return (dr === dir && !target) || (dr === 2 * dir && f.row === home && !target);
      return dr === dir && adc === 1;
    }
    default: return false;
  }
}
function premoveDestinations(from) {
  const out = new Set();
  const board = inputBoard();
  for (let r = 0; r < 8; r += 1) for (let c = 0; c < 8; c += 1) {
    const name = squareName(r, c);
    if (premoveReach(board, from, name, state.game.playerSide)) out.add(name);
  }
  return out;
}
function syncPremoveButton() {
  const frame = document.querySelector(".board-frame");
  if (!frame) return;
  let button = frame.querySelector(".premove-cancel");
  const show = state.premoves.length > 0 && premoveMode();
  if (!show) { button?.remove(); return; }
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "premove-cancel";
    button.addEventListener("click", () => clearPremoves(false));
    frame.append(button);
  }
  button.textContent = `Cancel premove${state.premoves.length > 1 ? "s" : ""} (${state.premoves.length})`;
}
function clearPremoves(announce = false) {
  if (!state.premoves.length) return;
  state.premoves = [];
  state.selected = null;
  if (announce) showToast("Premoves cleared.");
  renderBoard();
}

// Fair play: count how often the player leaves the tab while it is their turn in a human game.
let focusLosses = 0, focusReportedAt = 0, hiddenOnTurn = false;
document.addEventListener("visibilitychange", () => {
  const g = state.game;
  if (!g || state.isSpectator || g.over || g.status !== "active" || g.botElo !== null && g.botElo !== undefined && !g.ratedBot) return;
  if (document.hidden) { hiddenOnTurn = g.turn === g.playerSide; return; }
  if (!hiddenOnTurn) return;
  hiddenOnTurn = false;
  focusLosses += 1;
  if (focusLosses >= 3 && Date.now() - focusReportedAt > 15000) {
    focusReportedAt = Date.now();
    void api(roomApiPath("/focus"), { method: "POST", body: JSON.stringify({ count: focusLosses }) }).catch(() => {});
  }
});

function isVariantGame() { return Boolean(state.game?.variant && state.game.variant !== "standard"); }

function renderSpectatorBanner() {
  const banner = document.querySelector("#spectator-banner");
  const viewers = state.game.viewers || 1;
  const label = state.game.isBotGame ? "SPECTATING BOT GAME" : "SPECTATING LIVE MATCH";
  const text = `${label} · 👁 ${viewers} watching · VIEW ONLY`;
  let span = banner.querySelector(".spec-text");
  if (!span) {
    banner.replaceChildren();
    span = document.createElement("span");
    span.className = "spec-text";
    const flip = document.createElement("button");
    flip.type = "button";
    flip.className = "spec-flip";
    flip.textContent = "⇅ Flip";
    flip.addEventListener("click", () => { state.flipped = !state.flipped; renderBoard(); });
    banner.append(span, flip);
  }
  span.textContent = text;
}

function startPieceDrag(drag, x, y) {
  if (drag.started) return;
  drag.started = true;
  const pieceCode = inputBoard()[squareCoords(drag.from).row][squareCoords(drag.from).col];
  const ghost = document.createElement("span");
  const color = pieceCode[0] === "w" ? "white" : "black";
  ghost.className = `drag-piece ${color} ${pieceSkinClass(pieceCode[0])}`;
  ghost.dataset.piece = pieceCode;
  ghost.textContent = symbols[pieceCode];
  const originRect = squares.get(drag.from)?.getBoundingClientRect();
  if (originRect) ghost.style.setProperty("--ds", `${originRect.width}px`);
  document.body.append(ghost);
  drag.ghost = ghost;
  movePieceGhost(drag, x, y);
  renderBoard();
}

function movePieceGhost(drag, x, y) {
  if (!drag.ghost) return;
  drag.ghost.style.left = `${x}px`;
  drag.ghost.style.top = `${y}px`;
}

function beginPiecePointer(event) {
  if (event.button !== 0 || !state.game || state.game.adminBlocked || state.busy || state.isSpectator ||
      state.reviewPly !== null || state.game.over || state.game.status !== "active") return;
  const square = event.target.closest(".square");
  if (!square) return;
  const from = square.dataset.square;
  const piece = inputBoard()[squareCoords(from).row][squareCoords(from).col];
  if (!piece || piece[0] !== state.game.playerSide) return;
  const drag = {
    pointerId: event.pointerId,
    from,
    startX: event.clientX,
    startY: event.clientY,
    target: from,
    started: false,
    timer: null,
    ghost: null,
  };
  state.drag = drag;
  square.setPointerCapture(event.pointerId);
  drag.timer = window.setTimeout(
    () => startPieceDrag(drag, drag.startX, drag.startY),
    140,
  );
  square.classList.add("piece-pressed");
}

function movePiecePointer(event) {
  const drag = state.drag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
  if (!drag.started && distance < 5) return;
  window.clearTimeout(drag.timer);
  startPieceDrag(drag, event.clientX, event.clientY);
  event.preventDefault();
  movePieceGhost(drag, event.clientX, event.clientY);
  const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest(".square");
  const hoveredSquare = hovered?.dataset.square || null;
  const nextTarget = hoveredSquare
    ? castleDestinationForRook(drag.from, hoveredSquare) || hoveredSquare
    : null;
  if (drag.target !== nextTarget) {
    drag.target = nextTarget;
    renderBoard();
  }
}

function clearPiecePointer(drag) {
  window.clearTimeout(drag.timer);
  drag.ghost?.remove();
  squares.get(drag.from)?.classList.remove("piece-pressed");
  state.drag = null;
  renderBoard();
}

function endPiecePointer(event) {
  const drag = state.drag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const moved = drag.started;
  const hovered = moved
    ? document.elementFromPoint(event.clientX, event.clientY)?.closest(".square")
    : null;
  const hoveredSquare = hovered?.dataset.square || drag.from;
  const destination = castleDestinationForRook(drag.from, hoveredSquare) || hoveredSquare;
  clearPiecePointer(drag);
  if (!moved) return;
  state.suppressClick = true;
  window.setTimeout(() => { state.suppressClick = false; }, 0);
  state.dropped = true;
  // dropping back where it came from, or onto another of our own pieces, just puts it down
  const destCoords = squareCoords(destination);
  const destPiece = inputBoard()[destCoords.row][destCoords.col];
  if (destination === drag.from || (destPiece && destPiece[0] === state.game.playerSide && !castleDestinationForRook(drag.from, destination))) {
    state.selected = null;
    renderBoard();
    return;
  }
  state.selected = drag.from;
  void onSquareClick(destination);
}

function cancelPiecePointer(event) {
  const drag = state.drag;
  if (drag && drag.pointerId === event.pointerId) clearPiecePointer(drag);
}

function makeBoard() {
  for (let displayRow = 0; displayRow < 8; displayRow += 1) {
    for (let displayCol = 0; displayCol < 8; displayCol += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "square";
      button.setAttribute("role", "gridcell");
      button.addEventListener("click", () => {
        if (state.suppressClick) {
          state.suppressClick = false;
          return;
        }
        onSquareClick(button.dataset.square);
      });
      const rank = document.createElement("span");
      rank.className = "coordinate rank";
      const file = document.createElement("span");
      file.className = "coordinate file";
      const dot = document.createElement("span");
      dot.className = "legal-dot";
      const detail = document.createElement("span");
      detail.className = "nebula-square-detail";
      detail.setAttribute("aria-hidden", "true");
      const piece = document.createElement("span");
      piece.className = "piece";
      const premoveNumber = document.createElement("span");
      premoveNumber.className = "premove-number hidden";
      button.append(rank, file, dot, detail, piece, premoveNumber);
      gridSquares.set(`${displayRow},${displayCol}`, button);
      squareParts.set(button, { rank, file, dot, detail, piece, premoveNumber });
      boardElement.append(button);
    }
  }
  const constellationOverlay = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  );
  constellationOverlay.id = "constellation-overlay";
  constellationOverlay.setAttribute("viewBox", "0 0 800 800");
  constellationOverlay.setAttribute("aria-hidden", "true");
  constellationOverlay.classList.add("constellation-overlay");
  boardElement.append(constellationOverlay);
  const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  overlay.id = "review-arrow-overlay";
  overlay.setAttribute("viewBox", "0 0 1000 1000");
  overlay.setAttribute("aria-hidden", "true");
  // One filled polygon per arrow (shaft + head), so it scales with the board exactly.
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrow.id = "review-move-arrow";
  arrow.classList.add("review-move-arrow");
  overlay.append(arrow);
  boardElement.append(overlay);
  boardElement.addEventListener("contextmenu", (event) => {
    if (state.premoves.length || (state.selected && premoveMode())) { event.preventDefault(); clearPremoves(true); }
  });
  boardElement.addEventListener("pointerdown", beginPiecePointer);
  boardElement.addEventListener("pointermove", movePiecePointer, { passive: false });
  boardElement.addEventListener("pointerup", endPiecePointer);
  boardElement.addEventListener("pointercancel", cancelPiecePointer);
}

function setBoardOrientation() {
  const isReviewing = state.reviewPly !== null;
  const positionBoard = isReviewing
    ? reviewPositionBoard(state.reviewPly)
    : (state.premoves.length ? inputBoard() : state.game.board);
  const reviewMove = isReviewing && state.reviewPly > 0
    ? state.game.history[state.reviewPly - 1]
    : null;
  const positionTurn = isReviewing
    ? reviewPlyTurn(state.reviewPly)
    : state.game.turn;
  const positionCheck = isReviewing
    ? (state.reviewPly > 0 ? Boolean(state.game.history[state.reviewPly - 1]?.check) : false)
    : state.game.check;
  const selectedCandidate = state.reviewCandidates.find(
    (candidate) => candidate.uci === state.reviewSelectedCandidate,
  ) || state.reviewCandidates[0];
  const selectedThreat = selectedCandidate?.attackedTarget?.square;
  const lastMove = isReviewing ? null : state.game.lastMove;
  const legalMoveSource = !isReviewing
    ? state.drag?.started ? state.drag.from : state.selected
    : null;
  const legalDestinations = legalMoveSource && premoveMode()
    ? premoveDestinations(legalMoveSource)
    : legalMoveSource
    ? new Set(
      state.game.legalMoves
        .filter((move) => move.from === legalMoveSource)
        .map((move) => move.to),
    )
    : new Set();
  const currentKing = positionCheck
    ? positionBoard.flatMap((row, r) => row.map((piece, c) => ({
      piece, square: squareName(r, c),
    }))).find(({ piece }) => piece === `${positionTurn}k`)?.square
    : null;
  squares.clear();

  for (let displayRow = 0; displayRow < 8; displayRow += 1) {
    for (let displayCol = 0; displayCol < 8; displayCol += 1) {
      const row = state.flipped ? 7 - displayRow : displayRow;
      const col = state.flipped ? 7 - displayCol : displayCol;
      const name = squareName(row, col);
      const pieceCode = positionBoard[row][col];
      const square = gridSquares.get(`${displayRow},${displayCol}`);
      const parts = squareParts.get(square);
      square.style.gridRow = String(displayRow + 1);
      square.style.gridColumn = String(displayCol + 1);
      square.className = `square ${(row + col) % 2 === 0 ? "light" : "dark"}`;
      // The viewer's own board skin covers the whole board, not just their half.
      const boardSide = state.game.playerSide === "b" ? "black" : "white";
      const boardSkin = state.isSkinPreview && state.trySkin?.type === "board"
        ? state.trySkin.id
        : state.game[`${boardSide}BoardSkin`] || "classic";
      if (boardSkin !== "classic") {
        square.classList.add(`board-skin-${boardSide}-${boardSkin}`);
      }
      if (boardSkin === "nebula") {
        const detail = atlasSquareDetails("white").get(name) || atlasSquareDetails("black").get(name);
        if (detail) {
          square.classList.add("nebula-detail");
          for (const [property, value] of Object.entries(detail)) {
            square.style.setProperty(property, value);
          }
        }
      }
      square.dataset.square = name;
      squares.set(name, square);
      square.setAttribute("aria-label", `${pieceCode ? `${pieceCode[0] === "w" ? "White" : "Black"} ${pieceCode[1]}` : "Empty"} ${name}`);
      if (lastMove && [lastMove.from, lastMove.to].includes(name)) {
        square.classList.add("last-move");
      }
      if (isReviewing && reviewMove &&
          [reviewMove.from, reviewMove.to].includes(name)) {
        square.classList.add("review-played-square");
        if (name === reviewMove.to && reviewMove.grade && REVIEW_ICONS[reviewMove.grade] && reviewMove.grade !== "Book") {
          square.classList.add("review-grade-badge");
          square.style.setProperty("--gc", REVIEW_COLORS[reviewMove.grade] || "#9aa0a8");
          square.dataset.grade = REVIEW_ICONS[reviewMove.grade];
        }
      }
      if (isReviewing && selectedCandidate &&
          selectedCandidate.from === name) {
        square.classList.add("review-candidate-from");
      }
      if (isReviewing && selectedCandidate &&
          selectedCandidate.to === name) {
        square.classList.add("review-candidate-to");
      }
      if (isReviewing && selectedThreat === name) {
        square.classList.add("review-threat-target");
      }
      if (!square.classList.contains("review-grade-badge")) delete square.dataset.grade;
      if (state.selected === name) square.classList.add("selected");
      if (state.drag?.from === name && !state.drag.started) {
        square.classList.add("piece-pressed");
      }
      const premoveIndices = state.premoves
        .map((move, index) => move.from === name ? index + 1 : null)
        .filter((index) => index !== null);
      if (premoveIndices.length) {
        square.classList.add("premove-from");
        square.setAttribute(
          "aria-label",
          `${pieceCode ? `${pieceCode[0] === "w" ? "White" : "Black"} ${pieceCode[1]}` : "Empty"} ${name}, premove ${premoveIndices.join(", ")}`,
        );
        parts.premoveNumber.textContent = String(premoveIndices[0]);
        parts.premoveNumber.title = `Premove ${premoveIndices.join(", ")}`;
        parts.premoveNumber.classList.remove("hidden");
      } else {
        parts.premoveNumber.textContent = "";
        parts.premoveNumber.title = "";
        parts.premoveNumber.classList.add("hidden");
      }
      if (state.premoves.some((move) => move.to === name)) square.classList.add("premove-to");
      if (state.drag?.from === name) square.classList.add("drag-origin");
      if (state.drag?.target === name && state.drag.from !== name) square.classList.add("drag-target");
      if (currentKing === name) square.classList.add("check");
      if (premoveMode() ? (legalMoveSource && legalDestinations.has(name)) : state.game.legalMoves.some((move) => move.from === legalMoveSource && move.to === name)) {
        square.classList.add("capture-target");
      }

      parts.rank.textContent = String(8 - row);
      parts.rank.hidden = displayCol !== 0;
      parts.file.textContent = "abcdefgh"[col];
      parts.file.hidden = displayRow !== 7;
      parts.dot.hidden = !legalDestinations.has(name) || Boolean(pieceCode);
      parts.piece.textContent = pieceCode ? symbols[pieceCode] : "";
      parts.piece.dataset.piece = pieceCode || "";
      parts.piece.className = pieceCode
        ? `piece ${pieceCode[0] === "w" ? "white" : "black"} ${pieceSkinClass(pieceCode[0])}`
        : "piece";
      if (pieceCode?.[0] === "b" && hasDarkSurface(square)) {
        parts.piece.classList.add("contrast-outline");
      }
      if (isReviewing && selectedCandidate?.from === name) {
        parts.piece.classList.add("review-candidate-piece");
      }
      parts.piece.draggable = false;
    }
  }
  renderConstellations();
  renderReviewArrow(selectedCandidate);
}

function arrowPolygon(x1, y1, x2, y2) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (!length) return "";
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const nx = -uy;
  const ny = ux;
  const shaft = 17;
  const headWidth = 40;
  const headLength = Math.min(46, length * 0.55);
  const bx = x2 - ux * headLength;
  const by = y2 - uy * headLength;
  const pts = [
    [x1 + nx * shaft, y1 + ny * shaft], [bx + nx * shaft, by + ny * shaft], [bx + nx * headWidth, by + ny * headWidth],
    [x2, y2],
    [bx - nx * headWidth, by - ny * headWidth], [bx - nx * shaft, by - ny * shaft], [x1 - nx * shaft, y1 - ny * shaft],
  ];
  return `M ${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" L ")} Z`;
}

function renderReviewArrow(candidate) {
  const arrow = document.querySelector("#review-move-arrow");
  if (!arrow) return;
  if (!candidate || state.reviewPly === null) {
    arrow.setAttribute("d", "");
    return;
  }
  const from = squareCoords(candidate.from);
  const to = squareCoords(candidate.to);
  const centre = (row, col) => [(( state.flipped ? 7 - col : col) + 0.5) * 125, ((state.flipped ? 7 - row : row) + 0.5) * 125];
  const [x1, y1] = centre(from.row, from.col);
  const [x2, y2] = centre(to.row, to.col);
  // Start just off the piece's centre so the arrow does not hide it.
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const startInset = 18;
  const sx = x1 + ((x2 - x1) / length) * startInset;
  const sy = y1 + ((y2 - y1) / length) * startInset;
  arrow.setAttribute("d", arrowPolygon(sx, sy, x2, y2));
}

function reviewPositionBoard(ply) {
  const placement = ply === 0
    ? "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR"
    : state.game.history[ply - 1]?.fen?.split(" ")[0];
  if (!placement) return state.game.board;
  return placement.split("/").map((rank) => {
    const row = [];
    for (const token of rank) {
      if (/\d/.test(token)) {
        row.push(...Array(Number(token)).fill(null));
      } else {
        row.push(`${token === token.toUpperCase() ? "w" : "b"}${token.toLowerCase()}`);
      }
    }
    return row;
  });
}

function reviewPlyTurn(ply) {
  if (ply === null) return state.game.turn;
  return ply === 0 ? "w" : state.game.history[ply - 1]?.fen?.split(" ")[1] || "w";
}

function renderBoard() {
  if (state.game) { setBoardOrientation(); syncPremoveButton(); }
}

function gradeIcon(grade, className) {
  const icon = document.createElement("span");
  icon.className = className;
  icon.textContent = gradeIcons[grade] || "·";
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function historyMove(move, index) {
  const wrapper = document.createElement("button");
  wrapper.type = "button";
  wrapper.className = "history-move";
  wrapper.dataset.ply = String(index + 1);
  if (index === state.game.history.length - 1) wrapper.classList.add("latest");
  if (state.reviewPly === index + 1) wrapper.classList.add("review-selected");
  wrapper.disabled = !state.game.over || state.isSpectator;
  wrapper.setAttribute("aria-label", `Review move ${Math.floor(index / 2) + 1}${index % 2 ? "... " : ". "}${move.san}`);
  wrapper.addEventListener("click", () => {
    if (state.game.over && !state.isSpectator) openGameReview(index + 1);
  });
  const san = document.createElement("span");
  san.textContent = move.san;
  wrapper.append(san);
  if (move.grade) {
    const grade = document.createElement("span");
    grade.className = `history-grade${move.grade === "Brilliant" ? " brilliant-grade" : ""}`;
    grade.style.color = gradeColors[move.grade] || "var(--cyan)";
    grade.append(gradeIcon(move.grade, "history-grade-icon"));
    const label = document.createElement("span");
    label.textContent = move.grade.toUpperCase();
    grade.append(label);
    wrapper.append(grade);
  }
  return wrapper;
}

function newlyHighlightedGrade(previousMoves, nextMoves) {
  for (let index = nextMoves.length - 1; index >= 0; index -= 1) {
    const move = nextMoves[index];
    if (gradePopupNames.has(move.grade) && move.grade !== previousMoves[index]?.grade) {
      return move;
    }
  }
  return null;
}

// Game rating, in the spirit of chess.com's: how the moves compare with what a player of that
// rating plays. Accuracy is mapped to a performance rating (typical accuracy at each level),
// then pulled toward the player's real rating, more strongly in short games, and capped so
// one game never swings wildly.
function estimatedElo(acc, rating = null, plies = 40) {
  if (!Number.isFinite(acc)) return null;
  const pts = [[30, 100], [45, 400], [55, 700], [62, 1000], [68, 1200], [74, 1500], [80, 1800], [86, 2100], [91, 2400], [95, 2700], [98, 3000], [100, 3200]];
  let perf = 3200;
  if (acc <= pts[0][0]) perf = pts[0][1];
  else {
    for (let i = 1; i < pts.length; i += 1) {
      if (acc <= pts[i][0]) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        perf = y0 + ((acc - x0) / (x1 - x0)) * (y1 - y0);
        break;
      }
    }
  }
  const value = perf; // purely this game's performance: no cap, no pull toward the rating
  return Math.max(100, Math.round(value / 25) * 25);
}

function accuracy(moves) {
  const analyzedMoves = moves.filter(
    (move) => Number.isFinite(move.expectedLoss) || Number.isFinite(move.centipawnLoss),
  );
  if (!analyzedMoves.length) return "—";
  // Per-move score from the win chance given up. This curve is deliberately a little harsher than
  // the Lichess one so ordinary mistakes show up instead of vanishing into easy moves.
  const scores = analyzedMoves.map((move) => {
    if (Number.isFinite(move.expectedLoss)) {
      const lossPercent = move.expectedLoss * 100 * 1.35;
      const value = 103.1668 * Math.exp(-0.04354 * lossPercent) - 3.1669;
      return Math.max(1, Math.min(100, value));
    }
    return Math.max(1, Math.exp(-Math.min(move.centipawnLoss || 0, 1000) / 220) * 100);
  });
  // Blend of the plain average and the harmonic mean: the harmonic mean is dragged down by bad
  // moves, which is what stops long games full of obvious moves from reading as near-perfect.
  const mean = scores.reduce((t, v) => t + v, 0) / scores.length;
  const harmonic = scores.length / scores.reduce((t, v) => t + 1 / v, 0);
  return Math.round((mean + harmonic) / 2);
}

function renderHistory() {
  const list = document.querySelector("#move-list");
  list.replaceChildren();
  const moves = state.game.history;
  if (!moves.length) {
    const empty = document.createElement("div");
    empty.className = "empty-history";
    empty.textContent = "No moves yet.";
    list.append(empty);
  } else {
    for (let index = 0; index < moves.length; index += 2) {
      const row = document.createElement("div");
      row.className = "move-row";
      const number = document.createElement("span");
      number.className = "move-number";
      number.textContent = `${Math.floor(index / 2) + 1}.`;
      row.append(number, historyMove(moves[index], index));
      if (moves[index + 1]) row.append(historyMove(moves[index + 1], index + 1));
      list.append(row);
    }
    list.scrollTop = list.scrollHeight;
  }
  document.querySelector("#move-total").textContent = `${moves.length} PLY${moves.length === 1 ? "" : "S"}`;
  for (const [color, selector] of [["w", "#white-accuracy"], ["b", "#black-accuracy"]]) {
    const value = accuracy(moves.filter((move) => move.color === color));
    document.querySelector(selector).textContent = value === "—" ? value : `${value}%`;
  }

  const last = moves.at(-1);
  document.querySelector("#last-move").textContent = last ? `${last.san}  ·  ${last.from} → ${last.to}` : "—";
  const chip = document.querySelector("#last-grade");
  chip.replaceChildren();
  if (last?.grade) {
    const animate = state.animatedPly === moves.length &&
      state.gradeAnimationPlayedPly !== moves.length;
    const icon = gradeIcon(last.grade, `grade-icon${animate ? " grade-icon-pop" : ""}`);
    const label = document.createElement("span");
    label.textContent = last.grade.toUpperCase();
    chip.append(icon, label);
    if (animate) state.gradeAnimationPlayedPly = moves.length;
  } else {
    chip.textContent = last ? (isVariantGame() ? "VARIANT" : "ANALYZING") : "—";
  }
  chip.className = `grade-chip ${last?.grade ? last.grade.toLowerCase().replaceAll(" ", "-") : last ? "analyzing" : "idle"}`;
  const explanation = last && isVariantGame()
    ? "Move grading is only available in standard chess."
    : last
    ? (last.centipawnLoss === undefined
      ? "Stockfish is analyzing this move."
      : `${last.centipawnLoss} centipawn loss · Stockfish 19 Lite`)
    : "Move details appear here.";
  document.querySelector("#last-explanation").textContent = explanation;
  renderGameReview();
}

function reviewExplanation(ply) {
  if (ply === 0) return "Starting position. Step through the moves to see Stockfish’s assessment and best line.";
  const move = state.game.history[ply - 1];
  if (!move?.grade) {
    return "Stockfish is still analyzing this move. The replay is available while its analysis catches up.";
  }
  const loss = Number.isFinite(move.centipawnLoss)
    ? move.centipawnLoss
    : null;
  if (move.grade === "Book") {
    return move.opening
      ? `${move.san} is a standard opening move: ${move.opening}.`
      : `${move.san} is a standard opening move.`;
  }
  let explanation;
  if (loss === null) {
    explanation = `Stockfish rates ${move.san} as ${move.grade.toLowerCase()}.`;
  } else if (Number.isFinite(move.expectedLoss)) {
    const pct = Math.round(move.expectedLoss * 1000) / 10;
    explanation = move.grade === "Great"
      ? `${move.san} is a great move: it was the critical move that kept the position together.`
      : move.expectedLoss === 0
        ? `${move.san} is ${move.grade === "Brilliant" ? "a brilliant move" : "the best move"} here.`
        : `${move.san} is ${/^[aeiou]/i.test(move.grade) ? "an" : "a"} ${move.grade.toLowerCase()}: it costs about ${pct}% of your winning chances.`;
  } else if (loss <= 10) {
    explanation = `Stockfish rates ${move.san} as ${move.grade.toLowerCase()}: it keeps the position within 0.1 pawns of its preferred evaluation.`;
  } else {
    explanation = `Stockfish rates ${move.san} as ${move.grade.toLowerCase()}: it gives up about ${(loss / 100).toFixed(1)} pawns of evaluation compared with the best line.`;
  }
  const bestMoveSan = state.reviewTopMoveSan || move.bestMoveSan;
  if (bestMoveSan) {
    explanation += bestMoveSan === move.san
      ? " This was also Stockfish’s top move."
      : ` Stockfish preferred ${bestMoveSan}.`;
  }
  return explanation;
}

const BAD_GRADES = new Set(["Mistake", "Blunder", "Missed win"]);
const SUMMARY_GRADES = [
  "Brilliant", "Great", "Best", "Excellent", "Good", "Book",
  "Inaccuracy", "Mistake", "Blunder", "Missed win",
];

function summaryNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function moveLabel(index) {
  const move = state.game.history[index];
  return `${Math.floor(index / 2) + 1}${index % 2 ? "…" : "."} ${move.san}`;
}

// Review colours and wording, modelled on a classic game-review panel.
const REVIEW_COLORS = {
  Brilliant: "#26c2a3", Book: "#a88865", Great: "#5b8bb0", Best: "#81b64c", Excellent: "#96bc4b", Good: "#95a88a",
  Inaccuracy: "#f0b72f", Mistake: "#e58f2a", Blunder: "#ca3431", "Missed win": "#dbac16",
};
const REVIEW_ICONS = {
  Brilliant: "!!", Book: "📖", Great: "!", Best: "★", Excellent: "👍", Good: "✓",
  Inaccuracy: "?!", Mistake: "?", Blunder: "??", "Missed win": "✕",
};
const REVIEW_VERDICTS = {
  Brilliant: "a brilliant move", Book: "a book move", Great: "a great move", Best: "the best move", Excellent: "excellent",
  Good: "a good move", Inaccuracy: "an inaccuracy", Mistake: "a mistake", Blunder: "a blunder", "Missed win": "a missed win",
};

function reviewBadge(grade, className = "gr-badge") {
  const badge = summaryNode("span", className, REVIEW_ICONS[grade] || "·");
  badge.style.setProperty("--c", REVIEW_COLORS[grade] || "#9aa0a8");
  badge.setAttribute("aria-hidden", "true");
  return badge;
}

function renderReviewSummary() {
  const host = document.querySelector("#review-summary");
  host.replaceChildren();
  const moves = state.game.history;
  const graded = moves.filter((move) => move.grade);
  if (!graded.length) {
    host.append(summaryNode("p", "gr-pending", "Stockfish is still grading the game…"));
    return;
  }
  const accuracies = ["w", "b"].map((color) => accuracy(moves.filter((m) => m.color === color)));

  // Players and accuracy.
  const heads = summaryNode("div", "gr-players");
  for (const [index, color] of ["w", "b"].entries()) {
    const card = summaryNode("div", `gr-player ${color === "w" ? "white" : "black"}`);
    const name = color === "w" ? "White" : "Black";
    const mine = state.game.playerSide === color;
    card.append(
      summaryNode("span", "gr-player-piece", color === "w" ? "♔" : "♚"),
      summaryNode("span", "gr-player-name", mine ? `${name} · you` : name),
      summaryNode("strong", "gr-player-acc", accuracies[index] === "—" ? "—" : `${accuracies[index]}%`),
      summaryNode("small", "gr-player-label", "Accuracy"),
      summaryNode("span", "gr-player-elo", accuracies[index] === "—" ? "" : `Game rating ≈ ${estimatedElo(accuracies[index], color === "w" ? state.game.whiteRating : state.game.blackRating, moves.filter((m) => m.color === color).length * 2)}`),
    );
    heads.append(card);
  }
  host.append(heads);

  // Move-quality graph: one bar per ply, taller = bigger loss.
  const graphWrap = summaryNode("div", "gr-graph-wrap");
  const graph = summaryNode("div", "review-graph gr-graph");
  graph.setAttribute("role", "img");
  graph.setAttribute("aria-label", "Move quality by move. Taller bars lost more.");
  moves.forEach((move, index) => {
    const bar = summaryNode("button", `review-bar ${move.color === "w" ? "white" : "black"}`);
    bar.type = "button";
    const loss = Number.isFinite(move.expectedLoss)
      ? Math.min(move.expectedLoss, 0.4) * 1000
      : Number.isFinite(move.centipawnLoss) ? Math.min(move.centipawnLoss, 400) : 0;
    bar.style.setProperty("--h", `${Math.max(5, (loss / 400) * 100)}%`);
    bar.style.setProperty("--c", REVIEW_COLORS[move.grade] || "#9aa0a8");
    bar.title = `${moveLabel(index)} · ${move.grade || "analyzing"}`;
    bar.addEventListener("click", () => openGameReview(index + 1));
    if (state.reviewPly === index + 1) bar.classList.add("current");
    graph.append(bar);
  });
  graphWrap.append(graph, summaryNode("small", "gr-graph-caption", "Tap a bar to jump to that move"));
  host.append(graphWrap);

  // Classification table: white count · icon + name · black count.
  const table = summaryNode("div", "gr-table");
  const header = summaryNode("div", "gr-table-row gr-table-head");
  header.append(summaryNode("span", "", "White"), summaryNode("span", "", "Move type"), summaryNode("span", "", "Black"));
  table.append(header);
  for (const grade of SUMMARY_GRADES) {
    const white = moves.filter((m) => m.color === "w" && m.grade === grade).length;
    const black = moves.filter((m) => m.color === "b" && m.grade === grade).length;
    const row = summaryNode("div", `gr-table-row${!white && !black ? " empty" : ""}`);
    row.style.setProperty("--c", REVIEW_COLORS[grade]);
    const label = summaryNode("span", "gr-table-label");
    label.append(reviewBadge(grade, "gr-badge gr-badge-sm"), document.createTextNode(grade));
    row.append(summaryNode("b", white ? "" : "zero", String(white)), label, summaryNode("b", black ? "" : "zero", String(black)));
    table.append(row);
  }
  host.append(table);

  // Key moments.
  const key = [];
  moves.forEach((move, index) => { if (BAD_GRADES.has(move.grade) || move.grade === "Brilliant" || move.grade === "Great") key.push(index); });
  if (key.length) {
    host.append(summaryNode("h3", "gr-section-title", "Key moments"));
    const list = summaryNode("div", "gr-moments");
    for (const index of key.slice(0, 10)) {
      const move = moves[index];
      const row = summaryNode("button", "gr-moment");
      row.type = "button";
      row.style.setProperty("--c", REVIEW_COLORS[move.grade]);
      row.append(
        reviewBadge(move.grade, "gr-badge gr-badge-sm"),
        summaryNode("span", "gr-moment-move", moveLabel(index)),
        summaryNode("span", "gr-moment-grade", move.grade),
      );
      row.addEventListener("click", () => openGameReview(index + 1));
      list.append(row);
    }
    host.append(list);
  }
}

function jumpToMistake(direction) {
  const moves = state.game.history;
  let index = state.reviewPly - 1 + direction;
  while (index >= 0 && index < moves.length) {
    if (BAD_GRADES.has(moves[index].grade)) {
      openGameReview(index + 1);
      return;
    }
    index += direction;
  }
  showToast(direction > 0 ? "No more mistakes ahead." : "No earlier mistakes.");
}

function renderReviewEvalBar() {
  const bar = document.querySelector("#review-evalbar");
  const reviewing = state.reviewPly !== null;
  bar.classList.toggle("hidden", !reviewing);
  if (!reviewing) return;
  const entry = state.game.history[state.reviewPly - 1];
  const cp = Number.isFinite(entry?.evaluation) ? entry.evaluation : null;
  const whiteShare = cp === null ? 50 : 100 / (1 + Math.exp(-cp / 290));
  document.querySelector("#review-evalbar-white").style.width = `${whiteShare.toFixed(1)}%`;
  const label = cp === null ? "—" : Math.abs(cp) >= 9000 ? "M" : `${cp >= 0 ? "+" : "−"}${(Math.abs(cp) / 100).toFixed(1)}`;
  const score = document.querySelector("#review-evalbar-score");
  score.textContent = label;
  score.classList.toggle("on-black", cp !== null && cp < 0);
}

function renderGameReview() {
  const available = state.game.over && !state.isSpectator &&
    !state.isSkinPreview &&
    state.game.history.length > 0;
  const panel = document.querySelector("#game-review-panel");
  panel.classList.toggle("hidden", !available);
  document.querySelector("#open-game-review").classList.toggle("hidden", !available);
  const note = document.querySelector("#go-review-note");
  if (note) {
    const why = !state.game.over || state.isSpectator || state.isSkinPreview ? ""
      : !state.game.history.length ? "No moves were played, so there is nothing to review."
      : isVariantGame() ? "Review shows the moves; accuracy grading is only for standard chess." : "";
    note.textContent = why;
    note.classList.toggle("hidden", !why);
  }
  document.querySelector(".app-shell").classList.toggle(
    "review-mode",
    available && (state.reviewPly !== null || state.reviewOpen),
  );
  if (!available) {
    state.reviewOpen = false;
    return;
  }
  if (state.reviewPly !== null && state.reviewPly !== state.lastReviewSfx && state.reviewPly > 0) {
    const entry = state.game.history[state.reviewPly - 1];
    const san = entry?.san || "";
    playSfx(window.ChessSfx ? window.ChessSfx.forSan(san) : "move");
  }
  state.lastReviewSfx = state.reviewPly;
  renderReviewSummary();
  const reviewing = state.reviewPly !== null;
  panel.classList.toggle("reviewing", reviewing);
  renderReviewEvalBar();
  document.querySelector("#start-game-review").classList.toggle("hidden", reviewing);
  document.querySelector("#review-controls").classList.toggle("hidden", !reviewing);
  const dockTotal = state.game.history.length;
  const dockOn = reviewing || state.reviewOpen;
  document.querySelector("#review-dock").classList.toggle("hidden", !dockOn);
  document.body.classList.toggle("review-dock-on", dockOn);
  const at = state.reviewPly ?? 0;
  document.querySelector("#review-first").disabled = reviewing && at <= 1;
  document.querySelector("#review-previous").disabled = reviewing && at <= 1;
  document.querySelector("#review-last").disabled = reviewing && at === dockTotal;
  document.querySelector("#review-next").disabled = reviewing && at === dockTotal;
  document.querySelector("#review-play").disabled = dockTotal === 0;
  document.querySelector("#review-play").textContent = state.reviewPlaying ? "Pause" : "Play";
  if (!reviewing) {
    document.querySelector("#review-move-title").textContent = "Game review";
    document.querySelector("#review-position").textContent = `${dockTotal} moves · tap ▶ to start`;
    return;
  }
  const total = state.game.history.length;
  const move = state.game.history[state.reviewPly - 1];
  document.querySelector("#review-move-title").textContent =
    `Move ${Math.floor((state.reviewPly + 1) / 2)} · ${move.color === "w" ? "White" : "Black"}`;
  document.querySelector("#review-position").textContent =
    `Move ${state.reviewPly} of ${total}`;
  const card = document.querySelector("#review-move-card");
  const verdict = document.querySelector("#review-move-verdict");
  const badge = document.querySelector("#review-move-badge");
  card.style.setProperty("--c", REVIEW_COLORS[move.grade] || "#9aa0a8");
  badge.textContent = REVIEW_ICONS[move.grade] || "…";
  verdict.textContent = move.grade
    ? `${move.san} is ${REVIEW_VERDICTS[move.grade] || move.grade.toLowerCase()}`
    : `${move.san} · analysing…`;
  document.querySelector("#review-explanation").textContent =
    reviewExplanation(state.reviewPly);
  document.querySelector("#review-replay-mate").classList.toggle(
    "hidden",
    !(state.reviewPly === total && /checkmate/i.test(state.game.result || "") && mateEffectEnabled()),
  );
  renderReviewAlternatives();
}

function openGameReview(ply = 0) {
  if (!state.game?.over || state.isSpectator) return;
  stopReviewPlayback();
  state.reviewOpen = true;
  state.reviewPly = Math.max(
    state.game.history.length ? 1 : 0,
    Math.min(state.game.history.length, ply),
  );
  state.selected = null;
  render();
  if (state.reviewPly > 0) void loadReviewAlternatives(state.reviewPly);
}

function stopReviewPlayback() {
  if (state.reviewTimer !== null) window.clearInterval(state.reviewTimer);
  state.reviewTimer = null;
  state.reviewPlaying = false;
}

function startReviewPlayback() {
  if (!state.game?.history.length) return;
  if (state.reviewPly >= state.game.history.length) state.reviewPly = 1;
  state.reviewPlaying = true;
  state.reviewTimer = window.setInterval(() => {
    if (state.reviewPly >= state.game.history.length) {
      stopReviewPlayback();
      render();
      return;
    }
    state.reviewPly += 1;
    render();
    void loadReviewAlternatives(state.reviewPly);
  }, 1100);
  render();
  void loadReviewAlternatives(state.reviewPly);
}

function reviewPositionFen(ply) {
  return ply <= 1
    ? "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    : state.game.history[ply - 2].fen;
}

function candidateExplanation(candidate, index, evaluation) {
  const sideToMove = reviewPositionFen(state.reviewAnalysisPly).split(" ")[1];
  const whiteEvaluation = sideToMove === "w" ? evaluation : -evaluation;
  const evaluationText = whiteEvaluation === 10000 || whiteEvaluation === -10000
    ? `Stockfish sees a forced mate for ${whiteEvaluation > 0 ? "White" : "Black"}.`
    : `Stockfish evaluates the position at ${whiteEvaluation >= 0 ? "+" : ""}${(whiteEvaluation / 100).toFixed(1)} for White.`;
  const feature = candidate.captured
    ? `It captures the ${candidate.captured} on ${candidate.to}.`
    : candidate.piece === "knight" || candidate.piece === "bishop"
      ? `It develops the ${candidate.piece} to ${candidate.to}, helping control the center.`
      : candidate.piece === "pawn" && ["d4", "e4", "d5", "e5"].includes(candidate.to)
        ? `It advances a central pawn to ${candidate.to}, contesting the center.`
        : `It places the ${candidate.piece} on ${candidate.to}, improving its activity.`;
  const attack = candidate.attackedTarget
    ? ` From there, it attacks the ${candidate.attackedTarget.color} ${candidate.attackedTarget.piece} on ${candidate.attackedTarget.square}.`
    : "";
  return `Stockfish ranks this as its #${candidate.rank} line. ${feature}${attack} ${evaluationText}`;
}

function renderReviewAlternatives() {
  const list = document.querySelector("#review-alternatives");
  list.replaceChildren();
  const status = document.querySelector("#review-alternatives-status");
  if (state.reviewAnalysisStatus) {
    status.textContent = state.reviewAnalysisStatus;
    return;
  }
  status.textContent = state.reviewCandidates.length
    ? "Choose an alternative to see its line on the board."
    : "No additional Stockfish alternatives were returned for this position.";
  for (const [index, candidate] of state.reviewCandidates.entries()) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "review-alternative";
    option.classList.toggle(
      "selected",
      candidate.uci === (state.reviewSelectedCandidate || state.reviewCandidates[0].uci),
    );
    const top = document.createElement("div");
    top.className = "gr-alt-top";
    const heading = document.createElement("strong");
    heading.textContent = candidate.san;
    const sideToMove = reviewPositionFen(state.reviewAnalysisPly).split(" ")[1];
    const whiteValue = sideToMove === "w" ? candidate.value : -candidate.value;
    const pill = document.createElement("em");
    pill.className = `gr-eval ${whiteValue >= 0 ? "pos" : "neg"}`;
    pill.textContent = Math.abs(whiteValue) >= 10000
      ? (whiteValue > 0 ? "M+" : "M−")
      : `${whiteValue >= 0 ? "+" : "−"}${Math.abs(whiteValue / 100).toFixed(1)}`;
    const rank = document.createElement("small");
    rank.textContent = index === 0 ? "Engine's choice" : `Line ${index + 1}`;
    top.append(heading, rank, pill);
    const detail = document.createElement("span");
    detail.textContent = candidateExplanation(candidate, index, candidate.value);
    option.append(top, detail);
    option.addEventListener("click", () => {
      state.reviewSelectedCandidate = candidate.uci;
      render();
    });
    list.append(option);
  }
}

async function loadReviewAlternatives(ply) {
  if (!state.game?.over || ply < 1 || ply > state.game.history.length) return;
  state.reviewAnalysisPly = ply;
  state.reviewCandidates = [];
  state.reviewSelectedCandidate = null;
  state.reviewTopMoveSan = null;
  state.reviewAnalysisStatus = "Stockfish is analyzing alternative moves…";
  render();
  try {
    const lines = await stockfishCandidates(reviewPositionFen(ply));
    if (state.reviewPly !== ply) return;
    const actualMove = state.game.history[ply - 1];
    const uci = `${actualMove.from}${actualMove.to}${actualMove.promotion || ""}`;
    if (!lines.length) {
      state.reviewAnalysisStatus = "";
      render();
      return;
    }
    const result = await api(
      roomApiPath(`/review/${ply}/alternatives`),
      {
        method: "POST",
        body: JSON.stringify({ moves: lines.map((line) => line.uci) }),
      },
    );
    if (state.reviewPly !== ply) return;
    const reviewedLines = result.alternatives.map((alternative) => {
      const line = lines.find((candidate) => candidate.uci === alternative.uci);
      return {
        ...alternative,
        value: line.value,
        mate: line.mate,
        rank: line.rank,
      };
    });
    state.reviewTopMoveSan =
      reviewedLines.find((line) => line.rank === 1)?.san || null;
    state.reviewCandidates = reviewedLines
      .filter((line) => line.uci !== uci)
      .slice(0, 3);
    state.reviewAnalysisStatus = "";
    state.reviewSelectedCandidate = state.reviewCandidates[0]?.uci || null;
    render();
  } catch (error) {
    if (state.reviewPly !== ply) return;
    state.reviewAnalysisStatus = `Stockfish alternatives could not be loaded: ${error.message}`;
    render();
  }
}

function renderCaptured() {
  const captured = { w: [], b: [] };
  const totals = { w: 0, b: 0 };
  for (const move of state.game.history) {
    if (!move.captured) continue;
    const capturer = move.color;
    const capturedColor = capturer === "w" ? "b" : "w";
    captured[capturer].push(symbols[`${capturedColor}${move.captured}`]);
    totals[capturer] += (pieceValues[move.captured] || 0) -
      (move.promotion ? (pieceValues[move.promotion] || 0) - 1 : 0);
  }
  for (const color of ["w", "b"]) {
    const suffix = color === "w" ? "white" : "black";
    document.querySelector(`#captured-${suffix}`).textContent = captured[color].join("");
    const difference = totals[color] - totals[color === "w" ? "b" : "w"];
    document.querySelector(`#${suffix}-material`).textContent =
      difference > 0 ? `+${difference}` : "";
  }
}

function renderEvaluation() {
  const score = state.game.evaluation;
  const clamped = Math.max(-8, Math.min(8, score));
  const whiteShare = 1 / (1 + Math.exp(-clamped));
  const percent = whiteShare * 100;
  const whiteWinChance = Math.round(percent);
  document.querySelector("#eval-score").textContent = `${score >= 0 ? "+" : ""}${score.toFixed(1)}`;
  document.querySelector("#eval-white").style.width = `${percent}%`;
  document.querySelector("#eval-marker").style.left = `${percent}%`;
  document.querySelector("#white-win-chance").textContent = `${whiteWinChance}%`;
  document.querySelector("#black-win-chance").textContent = `${100 - whiteWinChance}%`;
}

function renderTurn() {
  const white = state.game.turn === "w";
  const boardColumn = document.querySelector(".board-column");
  const boardFrame = document.querySelector(".board-frame");
  const whiteStrip = document.querySelector("#white-name").closest(".player-strip");
  const blackStrip = document.querySelector("#black-name").closest(".player-strip");
  const currentStrip = state.game.playerSide === "w" ? whiteStrip : blackStrip;
  const opponentStrip = state.game.playerSide === "w" ? blackStrip : whiteStrip;
  boardColumn.insertBefore(opponentStrip, boardFrame);
  boardFrame.after(currentStrip);
  currentStrip.classList.add("current-strip");
  currentStrip.classList.remove("opponent-strip");
  opponentStrip.classList.add("opponent-strip");
  opponentStrip.classList.remove("current-strip");
  currentStrip.querySelector(".player-meta small").textContent =
    state.isSpectator ? "WHITE" : "YOU";
  opponentStrip.querySelector(".player-meta small").textContent =
    state.isSpectator ? "BLACK" : "OPPONENT";
  document.querySelector("#white-name").textContent = state.game.whiteName.toUpperCase();
  document.querySelector("#black-name").textContent = state.game.blackName.toUpperCase();
  renderBotIdentity();
  window.Flag?.attach(document.querySelector("#white-name"), state.game.whiteCountry);
  window.Flag?.attach(document.querySelector("#black-name"), state.game.blackCountry);
  document.querySelector("#white-rating").textContent = `${state.game.whiteRating} ELO`;
  document.querySelector("#black-rating").textContent = `${state.game.blackRating} ELO`;
  document.querySelector("#room-label").textContent =
    state.isSkinPreview
      ? "SKIN TRYOUT"
      : `${state.isSpectator ? "SPECTATING" : "ROOM"} ${state.game.roomCode}`;
  const variantBit = state.game.variant && state.game.variant !== "standard" ? ` · ${state.game.variantLabel}` : "";
  const checks = state.game.checksLeft ? ` · checks left W${state.game.checksLeft.w} B${state.game.checksLeft.b}` : "";
  document.querySelector("#time-control-label").textContent = `${state.game.timeControl}${variantBit}${checks}`;
  boardElement.classList.toggle("variant-hill", state.game.variant === "kingofthehill");
  renderClocks();
  document.querySelector("#turn-name").textContent =
    state.game.over ? "MATCH COMPLETE" : `${white ? "WHITE" : "BLACK"} TO MOVE`;
  document.querySelector("#turn-subtitle").textContent =
    state.game.result || (state.isSpectator
      ? "You are watching this live match."
      : state.game.status === "waiting"
      ? "Waiting for your opponent to join."
      : state.game.status === "active" && state.game.clockStartedAt === null
        ? state.game.history.length === 0
          ? "White's clock starts when White makes the first move."
          : "Clock paused until both players are in the game."
        : state.game.botElo !== null && state.game.botElo !== undefined &&
          state.game.turn === "b" && !state.game.ratedBot
          ? "Stockfish is thinking."
        : state.game.playerSide !== state.game.turn
          ? "Waiting for your opponent. Select a piece and destination to premove."
          : state.game.check ? "King is in check." : "Select a piece to move.");
  document.querySelector("#turn-piece").textContent = white ? "♙" : "♟";
  document.querySelector("#check-banner").classList.toggle("hidden", !state.game.check || state.game.over);
}

/* ---------- Bot & coach dialogue ---------- */
const botTalk = { queue: [], timer: null, showingUntil: 0, greetedRoom: null, endedRoom: null, reactedPly: 0, lastTipPly: -10 };

function botPersona() {
  const elo = state.game?.botElo;
  if (elo === null || elo === undefined || state.game?.ratedBot || state.isSpectator || state.isSkinPreview) return null;
  return window.BotPersonas?.get(elo) || null;
}

function botBubble() {
  return document.querySelector("#black-chat-bubble");
}

const playSfx = (kind) => { try { window.ChessSfx?.play(kind); } catch (_error) { /* sound is optional */ } };

/* Coach voices: each persona gets its own pitch and rate from the browser's speech engine. */
const VOICE_PROFILES = {
  ben: { pitch: 1.7, rate: 1.1, gender: "f" },
  rowan: { pitch: 0.9, rate: 0.95, gender: "m" },
  mia: { pitch: 1.35, rate: 1.05, gender: "f" },
  ava: { pitch: 1.1, rate: 1.0, gender: "f" },
  karti: { pitch: 0.8, rate: 1.05, gender: "m" },
  magnus: { pitch: 0.7, rate: 0.92, gender: "m" },
  levy: { pitch: 1.05, rate: 1.15, gender: "m" },
  hikaru: { pitch: 0.95, rate: 1.3, gender: "m" },
  carlsen: { pitch: 0.9, rate: 0.95, gender: "m" },
};
function voiceEnabled() { return state.boardSettings.voice !== false && "speechSynthesis" in window; }
function pickVoice(gender) {
  const voices = window.speechSynthesis.getVoices().filter((voice) => /^en/i.test(voice.lang));
  const female = /female|samantha|zira|susan|karen|fiona|victoria|google uk english female|aria|jenny/i;
  const male = /(^|\s)male|daniel|david|alex|fred|george|google uk english male|guy|ryan/i;
  const wanted = gender === "f" ? female : male;
  return voices.find((voice) => wanted.test(voice.name)) || voices[0] || null;
}
function speakBotLine(text) {
  const persona = botPersona();
  if (!persona || !text || !voiceEnabled()) return;
  const profile = VOICE_PROFILES[persona.key] || { pitch: 1, rate: 1, gender: "m" };
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.pitch = profile.pitch;
    utterance.rate = profile.rate;
    utterance.volume = 0.9;
    const voice = pickVoice(profile.gender);
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
  } catch (_error) { /* speech is optional */ }
}

function renderBotBubble(text, typing = false) {
  const persona = botPersona();
  const bubble = botBubble();
  if (!persona || !bubble) return;
  bubble.classList.add("bot-speech");
  bubble.classList.toggle("coach-speech", persona.role === "coach");
  bubble.classList.toggle("typing", typing);
  bubble.classList.remove("hidden", "bot-speech-pop");
  bubble.replaceChildren();
  const name = document.createElement("strong");
  name.className = "bot-speech-name";
  name.textContent = persona.name;
  bubble.append(name);
  if (typing) {
    const dots = document.createElement("span");
    dots.className = "typing-dots";
    dots.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 3; index += 1) dots.append(document.createElement("i"));
    bubble.append(dots);
    bubble.setAttribute("aria-label", `${persona.name} is thinking`);
  } else {
    const body = document.createElement("span");
    body.textContent = text;
    bubble.append(body);
    bubble.setAttribute("aria-label", `${persona.name}: ${text}`);
    speakBotLine(text);
    void bubble.offsetWidth;
    bubble.classList.add("bot-speech-pop");
  }
}

function botTyping() {
  if (botTalk.queue.length || Date.now() < botTalk.showingUntil) return;
  renderBotBubble("", true);
}

function botSay(text, { urgent = false } = {}) {
  if (!text || !botPersona()) return;
  if (urgent) botTalk.queue = [];
  botTalk.queue.push(text);
  if (urgent || Date.now() >= botTalk.showingUntil) showNextBotLine(true);
}

function showNextBotLine(force = false) {
  if (!force && Date.now() < botTalk.showingUntil) return;
  window.clearTimeout(botTalk.timer);
  const text = botTalk.queue.shift();
  if (!text) {
    return;
  }
  renderBotBubble(text);
  const minimum = 2600;
  const duration = Math.min(8000, Math.max(minimum, 1800 + text.length * 45));
  botTalk.showingUntil = Date.now() + minimum;
  botTalk.timer = window.setTimeout(() => {
    botTalk.showingUntil = 0;
    if (botTalk.queue.length) showNextBotLine(true);
  }, duration);
}

/* Queen-sac reaction cam: a little facecam of the bot losing it, like a streamer reacting to a queen sacrifice. */
let reactionCamTimer = null;
function playReactionCam(persona) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelector("#reaction-cam")?.remove();
  clearTimeout(reactionCamTimer);
  const cam = document.createElement("div");
  cam.id = "reaction-cam";
  cam.setAttribute("aria-hidden", "true");
  cam.innerHTML = `
    <div class="rc-room"><i class="rc-lamp"></i><i class="rc-shelf"></i><i class="rc-king"></i></div>
    <div class="rc-chair"></div>
    <div class="rc-person"><img src="${BotPersonas.avatarUrl(persona)}" alt=""><span class="rc-hand rc-hand-l"></span><span class="rc-hand rc-hand-r"></span></div>
    <span class="rc-live">REACTION</span>`;
  document.body.append(cam);
  try { window.speechSynthesis?.cancel(); } catch (_error) { /* optional */ }
  if (state.boardSettings.voice !== false) {
    const clip = new Audio("/audio/queen-sac.mp3");
    clip.volume = 0.9;
    clip.play().catch(() => stingerSound());
    cam.dataset.audio = "1";
  }
  reactionCamTimer = setTimeout(() => {
    cam.classList.add("rc-out");
    setTimeout(() => cam.remove(), 400);
  }, 10800);
}

// Short "dun-dun" dramatic hit, made with the Web Audio API so no sound file is needed.
function stingerSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const hit = (time, freq, length) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + time);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.5, ctx.currentTime + time + length);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + time);
      gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + time + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + time);
      osc.stop(ctx.currentTime + time + length + 0.05);
    };
    hit(0, 110, 0.45);
    hit(0.5, 82, 0.9);
    setTimeout(() => ctx.close(), 2500);
  } catch (_error) { /* sound is optional */ }
}

function botCommentOnOwnMove(next) {
  const persona = botPersona();
  const move = next.lastMove;
  if (!persona || !move || next.over) return;
  const { pick } = BotPersonas;
  const lastEntry = next.history[next.history.length - 1];
  const sacLines = lastEntry?.grade === "Brilliant" ? (lastEntry.piece === "q" ? persona.queenSac : lastEntry.piece === "r" ? persona.rookSac : null) : null;
  if (sacLines) {
    botSay(pick(sacLines), { urgent: true });
    if (persona.key === "levy" && lastEntry.piece === "q") playReactionCam(persona);
    return;
  }
  if (move.check || next.check) { botSay(pick(persona.check)); return; }
  if (move.captured) { botSay(pick(persona.capture)); return; }
  const ply = next.history.length;
  if (persona.role === "coach" && persona.tips && ply - botTalk.lastTipPly >= 8 && Math.random() < 0.45) {
    botTalk.lastTipPly = ply;
    botSay(`Tip: ${pick(persona.tips)}`);
    return;
  }
  if (Math.random() < (persona.role === "coach" ? 0.7 : 0.4)) botSay(pick(persona.move));
}

function botReactToUpdate(previousHistory, previousOver, next) {
  const persona = botPersona();
  if (!persona) return;
  const { pick } = BotPersonas;
  if (botTalk.greetedRoom !== next.roomCode) {
    botTalk.greetedRoom = next.roomCode;
    botTalk.reactedPly = next.history.length;
    if (!next.over && next.history.length <= 1) botSay(pick(persona.greeting));
  }
  // React to the player's newest graded move.
  for (let index = next.history.length - 1; index >= 0 && index >= botTalk.reactedPly - 2; index -= 1) {
    const move = next.history[index];
    if (move.color !== next.playerSide || !move.grade || previousHistory[index]?.grade) continue;
    if (index + 1 <= botTalk.reactedPly && previousHistory[index]?.grade) continue;
    botTalk.reactedPly = Math.max(botTalk.reactedPly, index + 1);
    const grade = move.grade;
    const bad = ["Blunder", "Missed win", "Mistake"].includes(grade);
    const great = ["Brilliant", "Great", "Best"].includes(grade);
    const sacLines = grade === "Brilliant" ? (move.piece === "q" ? persona.userQueenSac : move.piece === "r" ? persona.userRookSac : null) : null;
    if (sacLines) {
      botSay(pick(sacLines), { urgent: true });
      if (persona.key === "levy" && move.piece === "q") playReactionCam(persona);
    } else if (persona.role === "coach") {
      if (bad) {
        const better = move.bestMoveSan && move.bestMoveSan !== move.san ? ` ${move.bestMoveSan} was stronger.` : "";
        botSay(`${move.san} was a ${grade.toLowerCase()}.${better} ${grade === "Missed win" ? "There was a winning idea there — look for forcing moves." : "Check what your move left undefended."}`, { urgent: true });
      } else if (grade === "Inaccuracy") {
        botSay(`${move.san} is a little inaccurate${move.bestMoveSan ? ` — ${move.bestMoveSan} was more precise` : ""}.`);
      } else if (great) {
        botSay(`${move.san} — ${grade === "Brilliant" ? "brilliant!" : grade === "Great" ? "great find!" : "that's the best move."} Exactly what I'd have played.`);
      }
    } else if (bad && Math.random() < 0.7) {
      botSay(pick(persona.userBlunder));
    } else if (great && Math.random() < 0.55) {
      botSay(pick(persona.userGood));
    } else if (move.captured && Math.random() < 0.4) {
      botSay(pick(persona.userCapture));
    }
    break;
  }
  if (next.over && !previousOver && botTalk.endedRoom !== next.roomCode) {
    botTalk.endedRoom = next.roomCode;
    const result = String(next.result || "");
    const playerWon = result.startsWith(next.playerSide === "w" ? "White" : "Black");
    const line = result.startsWith("Draw") ? pick(persona.draw)
      : playerWon ? pick(persona.loss) : pick(persona.win);
    botSay(line, { urgent: true });
  }
}

function renderBotIdentity() {
  const persona = botPersona();
  const strip = document.querySelector("#black-name").closest(".player-strip");
  const avatar = strip.querySelector(".player-avatar");
  if (!persona) {
    if (avatar.classList.contains("bot-avatar-img")) {
      avatar.classList.remove("bot-avatar-img");
      avatar.textContent = "♚";
    }
    return;
  }
  document.querySelector("#black-name").textContent = persona.name.toUpperCase();
  if (!avatar.classList.contains("bot-avatar-img")) {
    avatar.classList.add("bot-avatar-img");
    const img = document.createElement("img");
    img.src = BotPersonas.avatarUrl(persona);
    img.alt = persona.name;
    avatar.replaceChildren(img);
  }
  strip.querySelector(".player-meta small").textContent =
    persona.role === "coach" ? `COACH · ${persona.level.toUpperCase()}` : `BOT · ${persona.level.toUpperCase()}`;
}

function renderChatBubbles() {
  for (const side of ["w", "b"]) {
    if (side === "b" && botPersona()) continue;
    const bubble = document.querySelector(`#${side === "w" ? "white" : "black"}-chat-bubble`);
    const typing = Boolean(state.chatTyping[side]);
    const latest = [...state.chatMessages].reverse().find((entry) => entry.side === side);
    const key = typing ? `typing:${side}` : latest ? `message:${latest.id}` : "";
    if (state.chatBubbleKey[side] === key) continue;
    state.chatBubbleKey[side] = key;
    bubble.classList.remove("typing");
    bubble.replaceChildren();
    if (typing) {
      bubble.classList.add("typing");
      bubble.setAttribute("aria-label", `${side === (state.chatPlayerSide || state.game.playerSide) ? "You are" : "Your opponent is"} typing`);
      const label = document.createElement("span");
      label.textContent = "Typing";
      const dots = document.createElement("span");
      dots.className = "typing-dots";
      dots.setAttribute("aria-hidden", "true");
      for (let index = 0; index < 3; index += 1) dots.append(document.createElement("i"));
      bubble.append(label, dots);
      bubble.classList.remove("hidden");
    } else if (latest) {
      bubble.textContent = latest.message;
      bubble.title = latest.authorName;
      bubble.setAttribute("aria-label", `${latest.authorName} said: ${latest.message}`);
      bubble.classList.remove("hidden");
    } else {
      bubble.classList.add("hidden");
    }
  }
}

function renderChatLog() {
  const key = state.chatMessages.map((entry) => entry.id).join(",");
  if (state.chatMessageKey === key) return;
  state.chatMessageKey = key;
  const container = document.querySelector("#chat-messages");
  const wasNearBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 48;
  container.replaceChildren();
  if (!state.chatMessages.length) {
    const empty = document.createElement("p");
    empty.className = "empty-history";
    empty.textContent = "Say hello to your opponent.";
    container.append(empty);
    return;
  }
  for (const entry of state.chatMessages) {
    const message = document.createElement("article");
    const isOwnMessage = entry.side === (state.chatPlayerSide || state.game.playerSide);
    message.className = `chat-entry${isOwnMessage ? " own" : ""}`;
    const author = document.createElement("strong");
    author.textContent = isOwnMessage ? "You" : entry.authorName;
    const body = document.createElement("p");
    body.textContent = entry.message;
    const sentAt = document.createElement("time");
    sentAt.dateTime = new Date(entry.createdAt).toISOString();
    sentAt.textContent = new Date(entry.createdAt).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    message.append(author, body, sentAt);
    container.append(message);
  }
  if (wasNearBottom) container.scrollTop = container.scrollHeight;
}

async function pollRoomChat() {
  if (!state.roomCode || state.isSpectator) return;
  try {
    const result = await api(roomApiPath("/chat"));
    state.chatMessages = result.messages;
    state.chatTyping = result.typing;
    state.chatPlayerSide = result.playerSide;
    renderChatLog();
    renderChatBubbles();
  } catch (error) {
    showToast(error.message);
  } finally {
    if (state.chatPollTimer) window.clearTimeout(state.chatPollTimer);
    if (!state.isSpectator && state.roomCode) {
      state.chatPollTimer = window.setTimeout(pollRoomChat, 1000);
    }
  }
}

async function setRoomTyping(isTyping) {
  try {
    await api(roomApiPath("/chat/typing"), {
      method: "POST",
      body: JSON.stringify({ isTyping }),
    });
  } catch (error) {
    showToast(error.message);
  }
}

function render() {
  if (!state.game) return;
  document.querySelector("#admin-input-blocked")?.classList.toggle("hidden", state.isSpectator || !state.game.adminBlocked);
  const isSkinPreview = state.isSkinPreview && !state.isSpectator;
  document.title = isSkinPreview ? "Skin tryout | Chess" : "Chess";
  document.querySelector(".app-shell").classList.toggle(
    "skin-preview-mode",
    isSkinPreview,
  );
  document.querySelector(".app-shell").classList.toggle(
    "review-mode",
    state.reviewPly !== null && state.game.over && !state.isSpectator,
  );
  document.querySelector("#spectator-banner").classList.toggle("hidden", !state.isSpectator);
  if (state.isSpectator) renderSpectatorBanner();
  document.querySelector("#chat-panel").classList.toggle("hidden", state.isSpectator);
  const quickChatButton = document.querySelector("#open-quick-chat");
  quickChatButton.classList.toggle("hidden", state.isSpectator);
  if (state.isSpectator) {
    document.querySelector("#chat-panel").classList.remove("mobile-chat-open");
    quickChatButton.setAttribute("aria-expanded", "false");
    quickChatButton.innerHTML = '<span aria-hidden="true">▰</span> Chat';
  }
  document.querySelector(".action-row").classList.toggle("hidden", state.isSpectator);
  for (const selector of [
    "#new-game", "#forfeit-game", "#share-room", "#close-room",
  ]) {
    document.querySelector(selector).classList.toggle("hidden", isSkinPreview);
  }
  document.querySelector("#exit-tryout").classList.toggle("hidden", !isSkinPreview);
  renderBoard();
  renderTurn();
  renderChatBubbles();
  renderHistory();
  renderCaptured();
  renderEvaluation();
  document.querySelector("#forfeit-game").disabled =
    state.game.over || state.game.status !== "active" || state.busy;
  const closeRoomButton = document.querySelector("#close-room");
  closeRoomButton.disabled = state.game.over || state.busy ||
    (state.game.status === "waiting" && !state.game.canCloseWaitingRoom);
  document.querySelector("#new-game").disabled = !state.game.over || state.busy;
  const roomNotice = document.querySelector("#room-notice");
  const invitedPlayerWaiting = state.game.status === "waiting" &&
    state.requiresAcceptance;
  const creatorWaiting = state.game.status === "waiting" &&
    state.game.canCloseWaitingRoom;
  const showRoomNotice = !state.isSpectator &&
    (invitedPlayerWaiting || creatorWaiting);
  roomNotice.classList.toggle("hidden", !showRoomNotice);
  roomNotice.classList.toggle(
    "opponent-present",
    showRoomNotice && state.game.opponentPresent,
  );
  const noticeText = document.querySelector("#room-notice-text");
  const noticeAction = document.querySelector("#room-notice-action");
  if (invitedPlayerWaiting) {
    const inviterName = state.game.playerSide === "w"
      ? state.game.blackName : state.game.whiteName;
    noticeText.textContent = state.game.opponentPresent
      ? `${inviterName} is here. Join their game when you’re ready.`
      : `${inviterName} invited you to play. Join when you’re ready.`;
    noticeAction.textContent = "Join game";
  } else if (creatorWaiting) {
    noticeText.textContent = state.game.opponentPresent
      ? "Your opponent is here and ready to join."
      : `Waiting for your opponent to join room ${state.game.roomCode}.`;
    noticeAction.textContent = "Back to lobby";
  }
  const rematchModal = document.querySelector("#rematch-modal");
  const rematchRequestedBy = state.game.rematchRequestedBy;
  const isRematchRequester = rematchRequestedBy === state.game.playerSide;
  rematchModal.classList.toggle("hidden", state.isSpectator || !rematchRequestedBy);
  document.querySelector("#rematch-title").textContent = isRematchRequester
    ? "Rematch requested"
    : "Your opponent wants a rematch";
  document.querySelector("#rematch-subtitle").textContent = isRematchRequester
    ? "Waiting for your opponent to accept. The clocks will stay paused."
    : "Accept to start a new game with the same time control.";
  document.querySelector("#accept-rematch").classList.toggle("hidden", isRematchRequester);
  document.querySelector("#decline-rematch").textContent =
    isRematchRequester ? "Cancel request" : "Decline";
  if (!state.isSpectator && !state.isSkinPreview &&
      state.game.over && !state.modalShown && !state.mateFxActive) {
    state.modalShown = true;
    openEloModal(state.game.result);
  }
}

function animateCapture() {
  const last = state.game.lastMove;
  if (!last?.capturedAt) return;
  const target = squares.get(last.capturedAt);
  if (!target) return;
  target.classList.remove("capture-impact");
  void target.offsetWidth;
  target.classList.add("capture-impact");
  const effects = document.querySelector("#capture-effects");
  const boardRect = boardElement.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const burst = document.createElement("div");
  burst.className = "capture-burst";
  burst.style.left = `${targetRect.left - boardRect.left + targetRect.width / 2}px`;
  burst.style.top = `${targetRect.top - boardRect.top + targetRect.height / 2}px`;
  burst.innerHTML = '<i class="burst-ring"></i><i class="burst-ring second"></i>';
  for (let index = 0; index < 12; index += 1) {
    const spark = document.createElement("i");
    spark.className = "burst-spark";
    spark.style.setProperty("--angle", `${index * 30}deg`);
    spark.style.animationDelay = `${(index % 3) * 12}ms`;
    burst.append(spark);
  }
  effects.append(burst);
  window.setTimeout(() => burst.remove(), 650);
  window.setTimeout(() => target.classList.remove("capture-impact"), 500);
}

async function updateGame(next, animate = false) {
  const oldLastMove = state.game?.lastMove;
  const previousGameOver = state.game?.over || false;
  const previousHistory = state.game?.history || [];
  const previousPly = state.game?.history.length || 0;
  const previousFen = state.game?.fen;
  if (next.over || next.status !== "active" ||
      next.history.length < previousHistory.length) {
    state.premoves = [];
    state.selected = null;
  }
  const highlightedGrade = state.game
    ? newlyHighlightedGrade(previousHistory, next.history)
    : null;
  state.isSkinPreview = Boolean(next.isSkinPreview) && !state.isSpectator;
  if (!state.isSkinPreview) state.trySkin = null;
  const playMate = Boolean(state.game) && !previousGameOver && next.over &&
    next.history.length > previousPly && !state.isSkinPreview &&
    /checkmate/i.test(next.result || "") && mateEffectEnabled();
  if (playMate) state.mateFxActive = true;
  if (state.game && next.history.length > previousPly && next.history.length !== state.sfxPly &&
      state.reviewPly === null && !next.isSkinPreview) {
    const last = next.history[next.history.length - 1];
    const san = last?.san || last?.move || (typeof last === "string" ? last : "");
    if (!next.over || !/checkmate/i.test(next.result || "") || !mateEffectEnabled()) {
      playSfx(window.ChessSfx ? window.ChessSfx.forSan(san) : "move");
    }
  }
  if (next.history.length) state.sfxPly = next.history.length;
  state.game = next;
  state.requiresAcceptance = Boolean(next.requiresAcceptance);
  state.clockSyncAt = Date.now();
  if (animate && next.history.length > previousPly) {
    state.animatedPly = next.history.length;
  }
  if (!state.orientationInitialized) {
    state.flipped = state.boardSettings.autoflip && next.playerSide === "b";
    state.orientationInitialized = true;
  }
  if (previousGameOver && !next.over) state.modalShown = false;
  if (previousGameOver && !next.over) {
    stopReviewPlayback();
    state.reviewPly = null;
  }
  render();
  if (next.status === "active" && !next.over && next.brilliantCandidates?.length &&
      next.fen !== previousFen) void verifyBrilliantCandidates(next);
  if (animate && next.history.length === previousPly + 1 && next.lastMove &&
      next.lastMove.color !== next.playerSide && state.reviewPly === null) {
    slidePiece(next.lastMove.from, next.lastMove.to);
  }
  if (playMate) {
    // Let the board settle for a beat, then play the finisher before the result modal.
    window.setTimeout(() => {
      void playCheckmateEffect().finally(() => {
        state.mateFxActive = false;
        render();
      });
    }, 350);
  }
  botReactToUpdate(previousHistory, previousGameOver, next);
  if (!previousGameOver && next.over && next.coinsEarned > 0) {
    showToast(`You earned ${next.coinsEarned} coins!`);
  }
  if (highlightedGrade) showGradePopup(highlightedGrade);
  if (!playMate) maybePlayBrilliantSlash(previousHistory, next.history);
  if (animate && next.lastMove?.captured && next.lastMove !== oldLastMove) animateCapture();
  if (state.premoves.length && next.status === "active" && !next.over &&
      next.playerSide === next.turn) {
    const premove = state.premoves.shift();
    state.selected = null;
    renderBoard();
    void sendMove(premove.from, premove.to, premove.promotion, true);
  }
  void playBotMove();
}

function mateEffectEnabled() {
  return Boolean(window.ChessMate) && state.boardSettings.mateEffect !== "off" &&
    state.boardSettings.animations;
}

function playCheckmateEffect() {
  const result = state.game?.result || "";
  const winnerWhite = /^white/i.test(result);
  const kingCode = `${winnerWhite ? "b" : "w"}k`;
  let kingName = null;
  for (let row = 0; row < 8 && !kingName; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      if (state.game.board[row][col] === kingCode) {
        kingName = squareName(row, col);
        break;
      }
    }
  }
  const kingSquareEl = kingName && squares.get(kingName);
  if (!kingSquareEl) return Promise.resolve();
  // The finisher is the one the player who delivered mate has equipped. Bots and
  // stand-in opponents have none, so they get a steady pick based on their name.
  const winnerName = winnerWhite ? state.game.whiteName : state.game.blackName;
  const equipped = winnerWhite ? state.game.whiteMateEffect : state.game.blackMateEffect;
  const pool = ["edit", "shatter", "fall", "glitch", "malevolent", "hollow", "titan", "slayer", "revenant"];
  let hash = 0;
  for (const ch of String(winnerName || "")) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const style = equipped && equipped !== "off" ? equipped : pool[hash % pool.length];
  return window.ChessMate.play({
    style,
    sound: state.boardSettings.sound,
    customSound: state.boardSettings.mateSound === "custom",
    winner: winnerWhite ? "White" : "Black",
    kingSquareEl,
    moverSquareEl: squares.get(state.game.lastMove?.to) || null,
    kingCol: "abcdefgh".indexOf(kingName[0]),
    boardFrame: document.querySelector(".board-frame"),
  }).catch(() => {});
}

function slidePiece(from, to) {
  if (document.body.classList.contains("animations-disabled")) return;
  const fromSquare = squares.get(from);
  const toSquare = squares.get(to);
  const piece = toSquare && squareParts.get(toSquare)?.piece;
  if (!fromSquare || !piece || typeof piece.animate !== "function") return;
  const a = fromSquare.getBoundingClientRect();
  const b = toSquare.getBoundingClientRect();
  const squaresAway = Math.hypot(a.left - b.left, a.top - b.top) / Math.max(1, b.width);
  const duration = Math.round(Math.min(280, 120 + squaresAway * 24));
  const start = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(1.06)`;
  // slide, then a tiny settle as it lands, the way a real piece clicks down
  piece.animate(
    [{ transform: start, zIndex: 5 },
     { transform: "translate(0, 0) scale(1.03)", zIndex: 5, offset: 0.82 },
     { transform: "translate(0, 0) scale(1)", zIndex: 5 }],
    { duration, easing: "cubic-bezier(.22,.85,.3,1)" },
  );
  landFlash(to, duration * 0.7);
}
// A dragged piece is already where it was dropped, so it just snaps down.
function settlePiece(to) {
  if (document.body.classList.contains("animations-disabled")) return;
  const toSquare = squares.get(to);
  const piece = toSquare && squareParts.get(toSquare)?.piece;
  if (!piece || typeof piece.animate !== "function") return;
  piece.animate(
    [{ transform: "scale(1.14)", zIndex: 5 }, { transform: "scale(.97)", zIndex: 5, offset: 0.6 }, { transform: "scale(1)", zIndex: 5 }],
    { duration: 150, easing: "ease-out" },
  );
  landFlash(to, 0);
}
function landFlash(to, delay) {
  const square = squares.get(to);
  if (!square || typeof square.animate !== "function") return;
  square.animate(
    [{ boxShadow: "inset 0 0 0 60px rgba(255, 238, 120, .6)" }, { boxShadow: "inset 0 0 0 60px rgba(255, 238, 120, 0)" }],
    { duration: 520, delay, easing: "ease-out", fill: "backwards" },
  );
}

// Apply a move to a copy of the board so it shows before the server replies.
function optimisticBoard(board, from, to, promotion) {
  const next = board.map((row) => [...row]);
  const f = squareCoords(from);
  const t = squareCoords(to);
  const piece = next[f.row][f.col];
  if (!piece) return null;
  if (piece[1] === "k" && Math.abs(t.col - f.col) === 2) {
    const rookFrom = t.col > f.col ? 7 : 0;
    const rookTo = t.col > f.col ? 5 : 3;
    next[f.row][rookTo] = next[f.row][rookFrom];
    next[f.row][rookFrom] = null;
  }
  if (piece[1] === "p" && f.col !== t.col && !next[t.row][t.col]) {
    next[f.row][t.col] = null;
  }
  next[t.row][t.col] = piece[1] === "p" && (t.row === 0 || t.row === 7)
    ? `${piece[0]}${promotion || "q"}` : piece;
  next[f.row][f.col] = null;
  return next;
}

async function sendMove(from, to, promotion, isPremove = false) {
  if (state.busy) return;
  state.busy = true;
  state.selected = null;
  const beforeFen = state.game.fen;
  const previousBoard = state.game.board;
  const previousLastMove = state.game.lastMove;
  const guess = (state.game.variant || "standard") === "chess960" ? null : optimisticBoard(previousBoard, from, to, promotion);
  if (guess) {
    state.game.board = guess;
    state.game.lastMove = { ...(previousLastMove || {}), from, to };
    const targetBefore = previousBoard[squareCoords(to).row][squareCoords(to).col];
    state.sfxPly = (state.game.history?.length || 0) + 1;
    playSfx(targetBefore ? "capture" : "move");
    renderBoard();
    if (state.dropped) settlePiece(to); else slidePiece(from, to);
    const confirmed = state.confirmedBrilliant;
    if (confirmed && confirmed.fen === beforeFen && confirmed.moves[`${from}${to}${promotion || ""}`]) {
      state.earlyBrilliant = { from, to };
      state.confirmedBrilliant = null;
      state.mateFxActive = true;
      const targets = confirmed.moves[`${from}${to}${promotion || ""}`];
      window.setTimeout(() => {
        const squareEl = squares.get(to);
        if (!squareEl?.querySelector(".piece")) { state.mateFxActive = false; return; }
        void window.ChessMate.brilliant({
          sound: state.boardSettings.sound,
          squareEl,
          fromEl: squares.get(from),
          targetEls: targets.map((name) => squares.get(name)).filter(Boolean),
          boardFrame: document.querySelector(".board-frame"),
        }).catch(() => {}).finally(() => { state.mateFxActive = false; });
      }, 220);
    }
  }
  state.dropped = false;
  try {
    const next = await api(roomApiPath("/move"), {
      method: "POST",
      body: JSON.stringify({ from, to, ...(promotion ? { promotion } : {}) }),
    });
    await updateGame(next, true);
    if ((next.variant || "standard") === "standard") void analyzeLastMove(beforeFen, next, next.history.length).catch((error) => {
      if (error.status !== 409) showToast(error.message);
    });
    if (next.check && !next.over) showToast("Check! Protect your king.");
  } catch (error) {
    if (guess && state.game.board === guess) {
      state.game.board = previousBoard;
      state.game.lastMove = previousLastMove;
    }
    if (isPremove) { state.premoves = []; showToast("Premove cancelled."); renderBoard(); }
    else showToast(error.message);
  } finally {
    state.busy = false;
    renderBoard();
    document.querySelector("#forfeit-game").disabled = state.game.over;
    void playBotMove();
  }
}

function queuePremove(from, to) {
  if (state.game.botElo !== null && state.game.botElo !== undefined) return false;
  if (state.boardSettings.premoves === "disabled") {
    showToast("Premoves are disabled in settings.");
    return false;
  }
  if (from === to) return false;
  const board = inputBoard();
  if (!premoveReach(board, from, to, state.game.playerSide)) return false;
  const fromCoords = squareCoords(from);
  const piece = board[fromCoords.row][fromCoords.col];
  if (state.boardSettings.premoves === "once") state.premoves = [];
  const promotionRank = state.game.playerSide === "w" ? "8" : "1";
  const promotion = piece[1] === "p" && to[1] === promotionRank ? "q" : undefined;
  state.premoves.push({ from, to, promotion });
  state.selected = null;
  playSfx("select");
  renderBoard();
  return true;
}

async function onSquareClick(name) {
  if (state.isSpectator || state.reviewPly !== null || !name || !state.game || state.game.over || state.busy) return;
  if (state.game.status !== "active") return;
  const isOurTurn = state.game.playerSide === state.game.turn;
  if (!isOurTurn) {
    if (state.boardSettings.premoves === "disabled") return;
    const board = inputBoard();
    const piece = board[squareCoords(name).row][squareCoords(name).col];
    if (state.selected === name) { state.selected = null; renderBoard(); return; }
    if (state.selected && queuePremove(state.selected, name)) return;
    if (piece?.[0] === state.game.playerSide) {
      state.selected = name;
      playSfx("select");
      renderBoard();
      return;
    }
    state.selected = null;
    renderBoard();
    return;
  }
  const piece = state.game.board[squareCoords(name).row][squareCoords(name).col];
  if (!state.selected) {
    if (piece?.[0] === state.game.turn) {
      state.selected = name;
      playSfx("select");
      renderBoard();
    }
    return;
  }
  const castleDestination = castleDestinationForRook(state.selected, name);
  if (castleDestination) {
    await sendMove(state.selected, castleDestination);
    return;
  }
  if (piece?.[0] === state.game.turn) {
    state.selected = name;
    playSfx("select");
    renderBoard();
    return;
  }
  const moves = state.game.legalMoves.filter((move) => move.from === state.selected && move.to === name);
  if (!moves.length) {
    state.selected = null;
    renderBoard();
    return;
  }
  let promotion;
  if (moves.some((move) => move.promotion)) promotion = await choosePromotion(state.game.turn);
  if (!promotion && moves.some((move) => move.promotion)) return;
  await sendMove(state.selected, name, promotion);
}

function choosePromotion(color) {
  const modal = document.querySelector("#promotion-modal");
  const options = modal.querySelectorAll("[data-promotion]");
  for (const button of options) {
    button.textContent = symbols[`${color}${button.dataset.promotion}`];
  }
  modal.classList.remove("hidden");
  return new Promise((resolve) => {
    const finish = (choice) => {
      modal.classList.add("hidden");
      for (const button of options) button.removeEventListener("click", onChoice);
      resolve(choice);
    };
    const onChoice = (event) => finish(event.currentTarget.dataset.promotion);
    for (const button of options) button.addEventListener("click", onChoice, { once: true });
  });
}

function openEloModal(result) {
  const modal = document.querySelector("#elo-modal");
  const text = String(result || "Game over");
  const side = /^white/i.test(text) ? "w" : /^black/i.test(text) ? "b" : null;
  const mine = state.game.playerSide;
  let title;
  if (side === null) title = "Draw";
  else if (!mine) title = `${side === "w" ? "White" : "Black"} won`;
  else title = side === mine ? "You won!" : "You lost";
  const reason = text.replace(/^(white|black)\s+(wins|won)\s*/i, "").replace(/^draw\s*/i, "").trim();
  const homeLink = document.querySelector("#go-home");
  if (homeLink) {
    const searchable = !state.isSpectator && !state.game.isSkinPreview &&
      (state.game.ratedBot || (state.game.botElo == null && state.game.playerSide));
    homeLink.href = searchable ? `/?quickmatch=${encodeURIComponent(state.game.timeControlKey)}` : "/";
  }
  document.querySelector("#result-title").textContent = title;
  document.querySelector("#go-reason").textContent = reason || text;
  const head = document.querySelector("#go-head");
  head.classList.toggle("win", side !== null && side === mine);
  head.classList.toggle("loss", side !== null && Boolean(mine) && side !== mine);
  head.classList.toggle("draw", side === null);
  const changes = state.game.ratingChanges;
  const rows = document.querySelector("#elo-result");
  rows.replaceChildren();
  for (const [color, name] of [["white", state.game.whiteName], ["black", state.game.blackName]]) {
    const row = document.createElement("div");
    row.className = `go-player${color[0] === side ? " winner" : ""}`;
    const avatar = document.createElement("span");
    avatar.className = `go-avatar ${color}`;
    avatar.textContent = color === "white" ? "♔" : "♚";
    const label = document.createElement("span");
    label.className = "go-name";
    label.textContent = name || (color === "white" ? "White" : "Black");
    row.append(avatar, label);
    const change = changes?.[color];
    if (change) {
      const rating = document.createElement("span");
      rating.className = "go-rating";
      rating.textContent = String(change.after);
      const delta = document.createElement("span");
      delta.className = `go-delta ${change.change >= 0 ? "up" : "down"}`;
      delta.textContent = `${change.change >= 0 ? "+" : "−"}${Math.abs(change.change)}`;
      row.append(rating, delta);
    }
    rows.append(row);
  }
  modal.classList.remove("hidden");
}

async function newGame() {
  if (!state.game?.over) return;
  try {
    if (state.game.ratedBot) {
      window.location.href = `/?quickmatch=${encodeURIComponent(state.game.timeControlKey)}`;
      return;
    }
    if (state.game.botElo !== null && state.game.botElo !== undefined) {
      const next = await api("/api/bot-games", {
        method: "POST",
        body: JSON.stringify({
          botElo: state.game.botElo,
          timeControl: state.game.timeControlKey,
        }),
      });
      window.location.href = `/play?room=${encodeURIComponent(next.roomCode)}`;
      return;
    }
    const next = await api(roomApiPath("/new-game"), { method: "POST", body: "{}" });
    document.querySelector("#elo-modal").classList.add("hidden");
    await updateGame(next);
    showToast("Rematch request sent.");
  } catch (error) {
    showToast(error.message);
  }
}

async function respondToRematch(accept) {
  try {
    const next = await api(roomApiPath("/new-game/respond"), {
      method: "POST",
      body: JSON.stringify({ accept }),
    });
    if (accept) {
      state.selected = null;
      state.startedAt = Date.now();
      state.animatedPly = 0;
      state.gradeAnimationPlayedPly = 0;
      document.querySelector("#elo-modal").classList.add("hidden");
      showToast("Rematch accepted. The game is ready.");
    } else {
      showToast(next.rematchRequestedBy
        ? "Rematch request cancelled."
        : "Rematch declined.");
    }
    await updateGame(next);
  } catch (error) {
    showToast(error.message);
  }
}

async function forfeitGame() {
  if (state.game?.over || state.busy ||
      !window.confirm("Forfeit this game? The other player will win.")) return;
  state.busy = true;
  state.selected = null;
  try {
    const next = await api(roomApiPath("/forfeit"), { method: "POST", body: "{}" });
    await updateGame(next);
  } catch (error) {
    showToast(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

async function closeRoom() {
  if (!state.game || state.game.over || state.busy) return;
  const confirmation = state.game.status === "active"
    ? "Close this active game? This will forfeit the match and may change both players’ ratings."
    : "Close this waiting room? Your opponent will no longer be able to join.";
  if (!window.confirm(confirmation)) return;
  state.busy = true;
  document.querySelector("#close-room").disabled = true;
  try {
    await api(roomApiPath("/close"), { method: "POST", body: "{}" });
    window.location.replace("/");
  } catch (error) {
    showToast(error.message);
    state.busy = false;
    render();
  }
}

async function exitSkinPreview() {
  if (!state.isSkinPreview || state.isSpectator || state.busy) return;
  state.busy = true;
  const exitButton = document.querySelector("#exit-tryout");
  exitButton.disabled = true;
  try {
    if (!state.game.over && state.game.status === "active") {
      await api(roomApiPath("/close"), { method: "POST", body: "{}" });
    }
    window.location.replace("/?view=shop");
  } catch (error) {
    showToast(error.message);
    state.busy = false;
    exitButton.disabled = false;
  }
}

function updateClock() {
  renderClocks();
}

function formatClock(milliseconds) {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function renderClocks() {
  if (!state.game) return;
  const elapsed = state.game.status === "active" && !state.game.over &&
    state.game.clockStartedAt !== null
    ? Date.now() - state.clockSyncAt : 0;
  for (const [color, side] of [["w", "white"], ["b", "black"]]) {
    const isRunning = state.game.turn === color && state.game.status === "active" &&
      state.game.clockStartedAt !== null;
    const remaining = state.game[`${side}TimeMs`] - (isRunning ? elapsed : 0);
    const clock = document.querySelector(`#${side}-clock`);
    clock.textContent = formatClock(remaining);
    clock.classList.toggle("active", isRunning && !state.game.over);
    clock.classList.toggle("low", remaining <= 20000);
  }
  const playerClock = state.game.playerSide === "w"
    ? state.game.whiteTimeMs - (state.game.turn === "w" ? elapsed : 0)
    : state.game.blackTimeMs - (state.game.turn === "b" ? elapsed : 0);
  const oneMinuteWarning = !state.isSpectator &&
    state.game.status === "active" && state.game.clockStartedAt !== null &&
    !state.game.over &&
    playerClock <= 60000 && playerClock > 20000;
  const minuteWarning = document.querySelector("#time-warning");
  minuteWarning.classList.toggle("hidden", !oneMinuteWarning);
  minuteWarning.setAttribute("aria-hidden", String(!oneMinuteWarning));
  const warningActive = !state.isSpectator &&
    state.game.status === "active" && state.game.clockStartedAt !== null &&
    !state.game.over &&
    playerClock <= 20000;
  const warning = document.querySelector("#low-time-warning");
  warning.classList.toggle("hidden", !warningActive);
  warning.setAttribute("aria-hidden", String(!warningActive));
  document.querySelector("#low-time-countdown").textContent = formatClock(playerClock);
  if (warningActive !== state.lowTimeWarningActive) {
    document.querySelector("#low-time-announcement").textContent = warningActive
      ? "Low time. You have 20 seconds or less remaining."
      : "";
    state.lowTimeWarningActive = warningActive;
  }
}

document.querySelector("#new-game").addEventListener("click", newGame);
document.querySelector("#open-game-review").addEventListener("click", () => {
  document.querySelector("#elo-modal").classList.add("hidden");
  // Straight into the review (move 1); no extra "Start review" tap.
  openGameReview(1);
  window.scrollTo({ top: 0 });
});
document.querySelector("#start-game-review").addEventListener("click", () => {
  openGameReview();
  window.scrollTo({ top: 0 });
});
document.querySelector("#go-rematch").addEventListener("click", () => {
  void newGame();
});
// "Play again" = a fresh opponent in the same time control (a new bot of the same level in bot games)
document.querySelector("#go-playagain").addEventListener("click", () => {
  if (!state.game) return;
  if (state.game.tournamentId) { window.location.href = "/tournaments?auto=1"; return; }
  if (state.game.botElo !== null && state.game.botElo !== undefined && !state.game.ratedBot) { void newGame(); return; }
  window.location.href = `/?quickmatch=${encodeURIComponent(state.game.timeControlKey)}`;
});
document.querySelector("#review-first").addEventListener("click", () => openGameReview(1));
document.querySelector("#review-last").addEventListener("click", () => openGameReview(state.game.history.length));
document.querySelector("#review-previous").addEventListener("click", () => {
  if (state.reviewPly === null) openGameReview(1);
  else if (state.reviewPly > 1) openGameReview(state.reviewPly - 1);
});
document.querySelector("#review-next").addEventListener("click", () => {
  if (state.reviewPly === null) openGameReview(1);
  else if (state.reviewPly < state.game.history.length) openGameReview(state.reviewPly + 1);
});
document.querySelector("#review-prev-mistake").addEventListener("click", () => jumpToMistake(-1));
document.querySelector("#review-next-mistake").addEventListener("click", () => jumpToMistake(1));
document.querySelector("#review-replay-mate").addEventListener("click", () => {
  void playCheckmateEffect();
});
document.addEventListener("keydown", (event) => {
  if (state.reviewPly === null || event.target.closest?.("input, textarea, select")) return;
  if (event.key === "ArrowLeft" && state.reviewPly > 1) openGameReview(state.reviewPly - 1);
  else if (event.key === "ArrowRight" && state.reviewPly < state.game.history.length) {
    openGameReview(state.reviewPly + 1);
  } else return;
  event.preventDefault();
});
document.querySelector("#review-play").addEventListener("click", () => {
  if (state.reviewPlaying) {
    stopReviewPlayback();
    render();
  } else {
    if (state.reviewPly === null) { state.reviewOpen = true; state.reviewPly = 1; }
    startReviewPlayback();
  }
});
function closeReview() {
  stopReviewPlayback();
  state.reviewOpen = false;
  state.reviewPly = null;
  state.reviewCandidates = [];
  state.reviewSelectedCandidate = null;
  render();
}
document.querySelector("#review-close").addEventListener("click", closeReview);
document.querySelector("#review-exit").addEventListener("click", () => {
  stopReviewPlayback();
  state.reviewPly = null;
  state.reviewCandidates = [];
  state.reviewSelectedCandidate = null;
  render();
});
document.querySelector("#accept-rematch").addEventListener("click", () => {
  void respondToRematch(true);
});
document.querySelector("#decline-rematch").addEventListener("click", () => {
  void respondToRematch(false);
});
document.querySelector("#forfeit-game").addEventListener("click", forfeitGame);
document.querySelector("#close-room").addEventListener("click", closeRoom);
document.querySelector("#exit-tryout").addEventListener("click", exitSkinPreview);
document.querySelector("#room-notice-action").addEventListener("click", async () => {
  const action = document.querySelector("#room-notice-action");
  if (!state.game) return;
  if (!state.requiresAcceptance) {
    window.location.href = "/";
    return;
  }
  action.disabled = true;
  try {
    const joined = await api(roomApiPath("/join"), {
      method: "POST",
      body: "{}",
    });
    await updateGame(joined);
  } catch (error) {
    showToast(error.message);
    action.disabled = false;
  }
});
document.querySelector("#flip-board").addEventListener("click", () => {
  state.flipped = !state.flipped;
  renderBoard();
});
function applyBoardSettings() {
  if (window.ChessTheme) window.ChessTheme.apply(state.boardSettings.theme);
  document.body.classList.toggle("coordinates-hidden", !state.boardSettings.coordinates);
  document.body.classList.toggle("highlights-hidden", !state.boardSettings.highlights);
  document.body.classList.toggle("animations-disabled", !state.boardSettings.animations);
  if (state.game) {
    if (state.boardSettings.autoflip) state.flipped = state.game.playerSide === "b";
    renderBoard();
  }
}
function openBoardSettings() {
  document.querySelector("#setting-theme").value = window.ChessTheme ? window.ChessTheme.current() : "light";
  document.querySelector("#setting-coordinates").checked = state.boardSettings.coordinates;
  document.querySelector("#setting-highlights").checked = state.boardSettings.highlights;
  document.querySelector("#setting-autoflip").checked = state.boardSettings.autoflip;
  document.querySelector("#setting-sound").checked = state.boardSettings.sound;
  const voiceBox = document.querySelector("#setting-voice");
  if (voiceBox) voiceBox.checked = state.boardSettings.voice !== false;
  document.querySelector("#setting-animations").checked = state.boardSettings.animations;
  const premove = document.querySelector(
    `input[name="premove-mode"][value="${state.boardSettings.premoves}"]`,
  );
  if (premove) premove.checked = true;
  document.querySelector("#settings-modal").classList.remove("hidden");
}
document.querySelector("#open-settings").addEventListener("click", openBoardSettings);
document.querySelector("#close-settings").addEventListener("click", () => {
  document.querySelector("#settings-modal").classList.add("hidden");
});
document.querySelector("#settings-modal").addEventListener("click", (event) => {
  if (event.target.id === "settings-modal") {
    document.querySelector("#settings-modal").classList.add("hidden");
  }
});
document.querySelector("#save-settings").addEventListener("click", () => {
  const premove = document.querySelector('input[name="premove-mode"]:checked');
  state.boardSettings = {
    theme: document.querySelector("#setting-theme").value,
    premoves: premove?.value || "multiple",
    coordinates: document.querySelector("#setting-coordinates").checked,
    highlights: document.querySelector("#setting-highlights").checked,
    autoflip: document.querySelector("#setting-autoflip").checked,
    sound: document.querySelector("#setting-sound").checked,
    voice: document.querySelector("#setting-voice")?.checked ?? true,
    animations: document.querySelector("#setting-animations").checked,
    mateEffect: state.boardSettings.mateEffect,
    mateSound: state.boardSettings.mateSound,
  };
  localStorage.setItem("chessBoardSettings", JSON.stringify(state.boardSettings));
  applyBoardSettings();
  document.querySelector("#settings-modal").classList.add("hidden");
  showToast("Settings saved.");
});
document.querySelector("#share-room").addEventListener("click", async () => {
  const inviteUrl = new URL(`/play?room=${encodeURIComponent(state.roomCode)}`, window.location.origin).href;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    showToast("Invite link copied.");
  } catch {
    window.prompt("Copy this invite link to share with your opponent:", inviteUrl);
  }
});
document.querySelector("#close-modal").addEventListener("click", () => {
  document.querySelector("#elo-modal").classList.add("hidden");
});

async function loadInitialGame() {
  let initial;
  if (state.isSpectator) {
    initial = await api(roomApiPath("/spectate"));
    state.startedAt = Date.now();
    await updateGame(initial);
    return;
  }
  try {
    initial = await api(roomApiPath());
  } catch (error) {
    if (error.status !== 403) throw error;
    initial = await api(roomApiPath("/join"), { method: "POST", body: "{}" });
  }
  state.startedAt = Date.now();
  await updateGame(initial);
  if (!state.isSpectator) void pollRoomChat();
}

document.querySelector("#elo-modal").addEventListener("click", (event) => {
  if (event.target.id === "elo-modal") event.currentTarget.classList.add("hidden");
});
document.querySelector("#chat-input").addEventListener("input", (event) => {
  const input = event.currentTarget;
  if (!input.value.trim()) return;
  const now = Date.now();
  if (now - state.lastTypingSentAt < 1000) return;
  state.lastTypingSentAt = now;
  void setRoomTyping(true);
});
document.querySelector("#chat-input").addEventListener("blur", () => {
  void setRoomTyping(false);
  state.lastTypingSentAt = 0;
});
async function sendRoomChatMessage(message) {
  const input = document.querySelector("#chat-input");
  const sendButton = document.querySelector("#chat-send");
  const trimmedMessage = message.trim();
  if (!trimmedMessage) return;
  sendButton.disabled = true;
  try {
    await api(roomApiPath("/chat"), {
      method: "POST",
      body: JSON.stringify({ message: trimmedMessage }),
    });
    if (input.value.trim() === trimmedMessage) input.value = "";
    state.lastTypingSentAt = 0;
    void setRoomTyping(false);
    await pollRoomChat();
  } catch (error) {
    showToast(error.message);
  } finally {
    sendButton.disabled = false;
  }
}
document.querySelector("#chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await sendRoomChatMessage(document.querySelector("#chat-input").value);
});
document.querySelector("#open-quick-chat").addEventListener("click", (event) => {
  const panel = document.querySelector("#chat-panel");
  const isOpening = panel.classList.toggle("mobile-chat-open");
  event.currentTarget.setAttribute("aria-expanded", String(isOpening));
  event.currentTarget.innerHTML = isOpening
    ? '<span aria-hidden="true">×</span> Close'
    : '<span aria-hidden="true">▰</span> Chat';
  if (isOpening) document.querySelector("#chat-input").focus();
});
document.querySelector("#close-quick-chat").addEventListener("click", () => {
  document.querySelector("#chat-panel").classList.remove("mobile-chat-open");
  const button = document.querySelector("#open-quick-chat");
  button.setAttribute("aria-expanded", "false");
  button.innerHTML = '<span aria-hidden="true">▰</span> Chat';
});
for (const quickMessage of document.querySelectorAll(".quick-message-button")) {
  quickMessage.addEventListener("click", () => {
    void sendRoomChatMessage(quickMessage.dataset.message || "");
  });
}
applyBoardSettings();
window.addEventListener("pagehide", () => {
  if (state.isSpectator || !state.roomCode || !state.game || state.game.status === "completed") return;
  const body = new Blob(["{}"], { type: "application/json" });
  navigator.sendBeacon(
    roomApiPath(state.isSkinPreview ? "/close" : "/leave"),
    body,
  );
});
makeBoard();
if (!state.roomCode) {
  window.location.replace("/");
} else {
  loadInitialGame()
    .catch((error) => {
      showToast(error.message);
      window.setTimeout(() => window.location.replace("/"), 1800);
    });
}
async function pollGameState() {
  if (!state.roomCode) return;
  try {
    if (state.game && !state.busy) {
      const next = await api(roomApiPath(state.isSpectator ? "/spectate" : ""));
      if (next.history.length !== state.game.history.length ||
          next.status !== state.game.status || next.result !== state.game.result ||
          next.opponentPresent !== state.game.opponentPresent ||
          Boolean(next.adminBlocked) !== Boolean(state.game.adminBlocked) ||
          Boolean(next.requiresAcceptance) !== state.requiresAcceptance ||
          next.clockStartedAt !== state.game.clockStartedAt ||
          next.rematchRequestedBy !== state.game.rematchRequestedBy ||
          JSON.stringify(next.ratingChanges) !== JSON.stringify(state.game.ratingChanges) ||
          next.history.some((move, index) =>
            move.grade !== state.game.history[index]?.grade ||
            move.bestMoveSan !== state.game.history[index]?.bestMoveSan)) {
        updateGame(next, next.history.length > state.game.history.length);
      } else {
        state.game.whiteTimeMs = next.whiteTimeMs;
        state.game.blackTimeMs = next.blackTimeMs;
        state.game.clockStartedAt = next.clockStartedAt;
        state.clockSyncAt = Date.now();
        renderClocks();
      }
    }
  } catch (error) {
    showToast(error.message);
  } finally {
    const waitingOnOpponent = state.game && state.game.status === "active" &&
      !state.game.over && state.game.botElo == null &&
      state.game.playerSide !== state.game.turn;
    const pollDelay = state.premoves.length || waitingOnOpponent ? 400 : 1000;
    window.setTimeout(pollGameState, pollDelay);
  }
}
window.setTimeout(pollGameState, 1000);
window.setInterval(updateClock, 100);
