"use strict";

const message = document.querySelector("#message");
const accountPanel = document.querySelector("#account-panel");
const friendsPanel = document.querySelector("#friends-panel");
const accountForm = document.querySelector("#account-form");
let isRegistering = false;
let signedInUser = null;
let friendIds = new Set();
let sentRequestIds = new Set();
let receivedRequestMap = new Map();
let dashboardTimer = null;
let globalChatTimer = null;
let globalChatKey = "";
let globalChatLastMessageId = null;
let globalChatInitialized = false;
let inviteUrl = "";
let inviteTimeResolver = null;
const notifiedInvitationCodes = new Set();
const pendingInvitationPrompts = [];
let activeInvitationPrompt = null;
let activeView = "home";
let shopState = null;
let puzzlePieceSkin = "neo";
const ownerSkinPreview = [{
  id: "golden",
  name: "Golden Sovereign",
  price: 0,
  owned: false,
  equipped: false,
  ownerOnly: true,
}];

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request failed.");
  return result;
}

function tell(text) {
  message.textContent = text;
}

function button(text, action, primary = false) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = `button${primary ? " primary" : ""}`;
  element.textContent = text;
  element.addEventListener("click", action);
  return element;
}

function item(container, label, actionLabel, action, primary = false) {
  const row = document.createElement("div");
  row.className = "list-item";
  const name = document.createElement("span");
  name.textContent = label;
  row.append(name, button(actionLabel, action, primary));
  container.append(row);
}

function closeInviteTimePicker(timeControl = null) {
  document.querySelector("#invite-time-modal").classList.add("hidden");
  if (inviteTimeResolver) {
    inviteTimeResolver(timeControl);
    inviteTimeResolver = null;
  }
}

function openInviteTimePicker(username) {
  const modal = document.querySelector("#invite-time-modal");
  const options = document.querySelector("#invite-time-options");
  const selectedValue = document.querySelector("#time-control").value;
  options.replaceChildren();
  for (const group of document.querySelector("#time-control").querySelectorAll("optgroup")) {
    const section = document.createElement("fieldset");
    section.className = "invite-time-group";
    const legend = document.createElement("legend");
    legend.textContent = group.label;
    section.append(legend);
    for (const option of group.querySelectorAll("option")) {
      const label = document.createElement("label");
      label.className = "invite-time-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "invite-time-control";
      radio.value = option.value;
      radio.checked = option.value === selectedValue;
      const description = document.createElement("span");
      description.textContent = option.textContent;
      label.append(radio, description);
      section.append(label);
    }
    options.append(section);
  }
  document.querySelector("#invite-time-opponent").textContent =
    `Choose a clock for your game with ${username}.`;
  modal.classList.remove("hidden");
  modal.querySelector('input[type="radio"]:checked')?.focus();
  return new Promise((resolve) => {
    inviteTimeResolver = resolve;
  });
}

function showNextInvitationPrompt() {
  if (activeInvitationPrompt || !pendingInvitationPrompts.length) return;
  activeInvitationPrompt = pendingInvitationPrompts.shift();
  document.querySelector("#join-prompt-message").textContent =
    `${activeInvitationPrompt.inviter} is waiting for you. Join their game when you’re ready.`;
  document.querySelector("#join-prompt-modal").classList.remove("hidden");
}

function queueInvitationPrompts(invitations) {
  for (const invite of invitations) {
    if (notifiedInvitationCodes.has(invite.room_code)) continue;
    notifiedInvitationCodes.add(invite.room_code);
    pendingInvitationPrompts.push(invite);
  }
  showNextInvitationPrompt();
}

async function joinInvitation(invite) {
  await api(`/api/rooms/${encodeURIComponent(invite.room_code)}/join`, {
    method: "POST", body: "{}",
  });
  window.location.href = `/play?room=${encodeURIComponent(invite.room_code)}`;
}

function leaderboardEntry(container, leader) {
  const leaderId = Number(leader.id);
  const row = document.createElement("div");
  row.className = "leaderboard-entry";
  const summary = document.createElement("button");
  summary.type = "button";
  summary.className = "leaderboard-summary";
  const rank = document.createElement("span");
  rank.className = "leaderboard-rank";
  rank.textContent = String(leader.rank).padStart(2, "0");
  const identity = document.createElement("span");
  identity.className = "leaderboard-identity";
  const name = document.createElement("strong");
  name.textContent = leader.username;
  const hint = document.createElement("small");
  hint.textContent = "View player options";
  identity.append(name, hint);
  const rating = document.createElement("strong");
  rating.className = "leaderboard-rating";
  rating.textContent = `${leader.rating} ELO`;
  summary.append(rank, identity, rating);

  const actions = document.createElement("div");
  actions.className = "leaderboard-actions hidden";
  const profileButton = button("View profile", () => {
    openPlayerProfile(leader.id).catch((error) => tell(error.message));
  });

  let friendButton;
  if (signedInUser?.id === leaderId) {
    friendButton = button("Your account", () => {}, false);
    friendButton.disabled = true;
    friendButton.title = "This is your account.";
  } else if (friendIds.has(leaderId)) {
    friendButton = button("Friends", () => {}, false);
    friendButton.disabled = true;
    friendButton.title = "You are already friends.";
  } else if (sentRequestIds.has(leaderId)) {
    friendButton = button("Request sent", () => {}, false);
    friendButton.disabled = true;
    friendButton.title = "Friend request sent.";
  } else if (receivedRequestMap.has(leaderId)) {
    const requestId = receivedRequestMap.get(leaderId);
    friendButton = button("Accept request", async () => {
      try {
        await api(`/api/friends/requests/${requestId}`, {
          method: "POST",
          body: JSON.stringify({ accept: true }),
        });
        tell(`You and ${leader.username} are now friends.`);
        await loadDashboard();
      } catch (error) {
        tell(error.message);
      }
    }, true);
  } else {
    friendButton = button("Send friend request", async () => {
      try {
        const result = await api("/api/friends/requests", {
          method: "POST",
          body: JSON.stringify({ userId: leaderId, username: leader.username }),
        });
        if (result.status === "friends") {
          tell(`You and ${leader.username} are now friends.`);
        } else {
          tell(`Friend request sent to ${leader.username}.`);
          sentRequestIds.add(leaderId);
          friendButton.textContent = "Request sent";
          friendButton.disabled = true;
        }
        await loadDashboard();
      } catch (error) {
        tell(error.message);
      }
    }, true);
  }
  actions.append(profileButton, friendButton);
  summary.addEventListener("click", () => {
    const isOpen = !actions.classList.contains("hidden");
    for (const menu of container.querySelectorAll(".leaderboard-actions")) {
      menu.classList.add("hidden");
    }
    actions.classList.toggle("hidden", isOpen);
    summary.setAttribute("aria-expanded", String(!isOpen));
  });
  summary.setAttribute("aria-expanded", "false");
  row.append(summary, actions);
  container.append(row);
}

async function loadLeaderboard() {
  const container = document.querySelector("#leaderboard-list");
  try {
    const data = await api("/api/leaderboard");
    container.replaceChildren();
    if (!data.leaders.length) {
      container.innerHTML = '<p class="muted">No accounts yet. Create an account to claim the first spot.</p>';
      return;
    }
    data.leaders.forEach((leader, index) => {
      leaderboardEntry(container, { ...leader, rank: index + 1 });
    });
  } catch (error) {
    container.replaceChildren();
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = error.message;
    container.append(status);
  }
}

async function loadLiveMatches() {
  const container = document.querySelector("#live-matches-list");
  try {
    const { matches } = await api("/api/live-matches");
    container.replaceChildren();
    if (!matches.length) {
      container.innerHTML = '<p class="muted">No live matches right now. Check back soon.</p>';
      return;
    }
    for (const match of matches) {
      const row = document.createElement("div");
      row.className = "live-match-item";
      const detail = document.createElement("div");
      detail.className = "live-match-detail";
      const players = document.createElement("strong");
      players.textContent = `${match.whiteName} vs ${match.blackName}`;
      const meta = document.createElement("span");
      const moves = match.movesPlayed === 1 ? "1 move" : `${match.movesPlayed} moves`;
      meta.textContent = `${match.timeControl} · ${moves}`;
      detail.append(players, meta);
      row.append(detail, button("Spectate", () => {
        window.location.href =
          `/play?room=${encodeURIComponent(match.roomCode)}&spectate=1`;
      }, true));
      container.append(row);
    }
  } catch (error) {
    container.replaceChildren();
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = error.message;
    container.append(status);
  }
}

function formatProfileDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

async function openPlayerProfile(userId) {
  const { profile } = await api(`/api/users/${encodeURIComponent(userId)}/profile`);
  document.querySelector("#profile-name").textContent = profile.username;
  document.querySelector("#profile-member").textContent =
    `Member since ${formatProfileDate(profile.memberSince)}`;
  document.querySelector("#profile-rating").textContent = profile.rating;
  document.querySelector("#profile-wins").textContent = profile.record.wins;
  document.querySelector("#profile-draws").textContent = profile.record.draws;
  document.querySelector("#profile-losses").textContent = profile.record.losses;

  const games = document.querySelector("#profile-games");
  games.replaceChildren();
  if (!profile.recentGames.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No completed matches yet.";
    games.append(empty);
  }
  for (const game of profile.recentGames) {
    const row = document.createElement("div");
    row.className = `profile-game ${game.outcome}`;
    const outcome = document.createElement("strong");
    outcome.className = "profile-outcome";
    outcome.textContent = game.outcome.toUpperCase();
    const detail = document.createElement("span");
    detail.className = "profile-game-detail";
    const opponent = document.createElement("strong");
    opponent.textContent = `vs ${game.opponent}`;
    const result = document.createElement("small");
    result.textContent = `${game.result} · ${formatProfileDate(game.playedAt)}`;
    detail.append(opponent, result);
    const change = document.createElement("span");
    change.className = "profile-rating-change";
    if (game.ratingChange === null) {
      change.textContent = "—";
    } else {
      change.textContent = `${game.ratingChange >= 0 ? "+" : ""}${game.ratingChange}`;
      change.classList.add(game.ratingChange >= 0 ? "positive" : "negative");
    }
    row.append(outcome, detail, change);
    games.append(row);
  }
  document.querySelector("#profile-modal").classList.remove("hidden");
}

function globalChatStatus(text) {
  document.querySelector("#global-chat-status").textContent = text;
}

function updateGlobalChatCharacterCount() {
  const input = document.querySelector("#global-chat-input");
  const counter = document.querySelector("#global-chat-character-count");
  counter.textContent = `${input.value.length} / 280`;
  counter.classList.toggle("near-limit", input.value.length >= 250);
}

function globalChatAction(text, action, disabled = false, primary = false) {
  const control = button(text, action, primary);
  control.disabled = disabled;
  return control;
}

function renderGlobalChat(messages) {
  const container = document.querySelector("#global-chat-messages");
  const key = JSON.stringify(messages);
  if (globalChatKey === key) return;
  globalChatKey = key;
  const wasNearBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 64;
  const latestMessageId = messages.at(-1)?.id ?? null;
  const hasNewMessages = globalChatInitialized && latestMessageId !== globalChatLastMessageId;
  globalChatLastMessageId = latestMessageId;
  globalChatInitialized = true;
  document.querySelector("#global-chat-count").textContent =
    `${messages.length} ${messages.length === 1 ? "message" : "messages"}`;
  container.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No messages yet. Start the conversation.";
    container.append(empty);
    document.querySelector("#global-chat-latest").classList.add("hidden");
    return;
  }
  for (const chatMessage of messages) {
    const entry = document.createElement("article");
    entry.className = `global-chat-entry${chatMessage.own ? " own" : ""}`;

    const avatar = document.createElement("div");
    avatar.className = "global-chat-avatar";
    const initial = (chatMessage.username || "?").charAt(0).toUpperCase();
    avatar.textContent = initial;

    const bodyContainer = document.createElement("div");
    bodyContainer.className = "global-chat-body";

    const header = document.createElement("div");
    header.className = "global-chat-header";
    const author = document.createElement("strong");
    author.className = "global-chat-author";
    author.textContent = chatMessage.own ? "You" : chatMessage.username;
    const sentAt = document.createElement("time");
    sentAt.className = "global-chat-time";
    sentAt.dateTime = new Date(chatMessage.createdAt).toISOString();
    sentAt.textContent = new Date(chatMessage.createdAt).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    header.append(author, sentAt);

    const bubble = document.createElement("div");
    bubble.className = "global-chat-bubble";
    const text = document.createElement("p");
    text.textContent = chatMessage.message;
    bubble.append(text);

    bodyContainer.append(header, bubble);

    if (!chatMessage.own && signedInUser) {
      const actions = document.createElement("div");
      actions.className = "global-chat-actions";
      if (chatMessage.isFriend) {
        actions.append(globalChatAction("Invite to game", async () => {
          try {
            const timeControl = await openInviteTimePicker(chatMessage.username);
            if (!timeControl) return;
            await api("/api/invitations", {
              method: "POST",
              body: JSON.stringify({ friendId: chatMessage.userId, timeControl }),
            });
            globalChatStatus(`Game invitation sent to ${chatMessage.username}.`);
          } catch (error) {
            globalChatStatus(error.message);
          }
        }, false, true));
      } else if (chatMessage.receivedRequestId) {
        actions.append(globalChatAction("Accept request", async () => {
          try {
            await api(`/api/friends/requests/${chatMessage.receivedRequestId}`, {
              method: "POST",
              body: JSON.stringify({ accept: true }),
            });
            globalChatStatus(`You and ${chatMessage.username} are now friends.`);
            await Promise.all([loadDashboard(), loadGlobalChat()]);
          } catch (error) {
            globalChatStatus(error.message);
          }
        }, false, true));
      } else if (chatMessage.sentRequestId) {
        actions.append(globalChatAction("Request sent", () => {}, true));
      } else {
        actions.append(globalChatAction("Add friend", async () => {
          try {
            const result = await api("/api/friends/requests", {
              method: "POST",
              body: JSON.stringify({ username: chatMessage.username }),
            });
            globalChatStatus(result.status === "friends"
              ? `You and ${chatMessage.username} are now friends.`
              : `Friend request sent to ${chatMessage.username}.`);
            await Promise.all([loadDashboard(), loadGlobalChat()]);
          } catch (error) {
            globalChatStatus(error.message);
          }
        }));
      }
      bodyContainer.append(actions);
    }
    entry.append(avatar, bodyContainer);
    container.append(entry);
  }
  const jumpButton = document.querySelector("#global-chat-latest");
  if (wasNearBottom) {
    container.scrollTop = container.scrollHeight;
    jumpButton.classList.add("hidden");
  } else if (hasNewMessages) {
    jumpButton.classList.remove("hidden");
  }
}

async function loadGlobalChat() {
  try {
    const { messages } = await api("/api/global-chat");
    renderGlobalChat(messages);
  } catch (error) {
    const container = document.querySelector("#global-chat-messages");
    globalChatKey = "";
    container.replaceChildren();
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = error.message;
    container.append(status);
  }
}

function setAccountView(user) {
  signedInUser = user;
  puzzlePieceSkin = user?.pieceSkin || "neo";
  friendIds = new Set();
  sentRequestIds = new Set();
  receivedRequestMap = new Map();
  shopState = null;

  const signedIn = Boolean(user);

  accountPanel.classList.toggle("hidden", signedIn);
  friendsPanel.classList.toggle("hidden", !signedIn);

  document.querySelector("#logout-button").classList.toggle("hidden", !signedIn);
  document.querySelector("#global-chat-form").classList.toggle("hidden", !signedIn);
  document.querySelector("#global-chat-login").classList.toggle("hidden", signedIn);
  document.querySelector(".global-chat-prompts").classList.toggle("hidden", !signedIn);

  void loadGlobalChat();

  if (activeView === "shop") void loadShop();

  if (signedIn) {
    document.querySelector("#welcome-name").textContent = `Hello, ${user.username}`;
    loadDashboard();

    if (dashboardTimer) clearInterval(dashboardTimer);
    dashboardTimer = setInterval(loadDashboard, 5000);
  } else if (dashboardTimer) {
    clearInterval(dashboardTimer);
    dashboardTimer = null;
  }

  if (!signedIn) void loadLeaderboard();
}

let activePuzzle = null;
let puzzleSelectedSquare = null;
let activePuzzleProgress = [];
let puzzleProfile = null;
let puzzlePath = null;
let puzzleDaily = null;
let puzzleLibrary = [];
let activePuzzleFen = null;
let puzzleLegalMoves = [];
let puzzleRushTimer = null;
let puzzleRushSeconds = 300;
let puzzleRushStrikes = 0;
let puzzleRushSolved = 0;
let puzzleRushActive = false;
const puzzleSymbols = {
  P: "♙", N: "♘", B: "♗", R: "♖", Q: "♕", K: "♔",
  p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚",
};

function renderPuzzleBoard(fen) {
  activePuzzleFen = fen;
  puzzleSelectedSquare = null;
  const board = document.querySelector("#puzzle-board");
  board.dataset.pieceSkin = ["classic", "ivory", "onyx", "jade", "sapphire", "rose", ""].includes(puzzlePieceSkin)
    ? "text" : puzzlePieceSkin === "neo" ? "neo" : puzzlePieceSkin;
  board.replaceChildren();
  const rows = fen.split(" ")[0].split("/");
  const pieces = [];
  for (const row of rows) {
    let expanded = "";
    for (const character of row) {
      expanded += /\d/.test(character) ? ".".repeat(Number(character)) : character;
    }
    pieces.push(expanded);
  }
  const turn = fen.split(" ")[1];
  const rowOrder = turn === "b" ? [0,1,2,3,4,5,6,7] : [7,6,5,4,3,2,1,0];
  for (const rowIndex of rowOrder) {
    for (let colIndex = 0; colIndex < 8; colIndex += 1) {
      const displayCol = turn === "b" ? 7 - colIndex : colIndex;
      const square = document.createElement("span");
      square.className = `puzzle-square ${(rowIndex + displayCol) % 2 ? "dark" : "light"}`;
      const piece = pieces[rowIndex][displayCol];
      const visualSkin = ["neo", "spatial", "chessnut", "golden"].includes(puzzlePieceSkin)
        ? puzzlePieceSkin : "text";
      square.textContent = piece === "." || visualSkin !== "text" ? "" : puzzleSymbols[piece];
      const squareName = `${"abcdefgh"[displayCol]}${8 - rowIndex}`;
      square.dataset.square = squareName;
      if (piece !== ".") {
        square.dataset.piece = `${piece === piece.toUpperCase() ? "w" : "b"}${piece.toLowerCase()}`;
      }
      square.setAttribute("role", "button");
      square.setAttribute("tabindex", "0");
      square.addEventListener("click", () => onPuzzleSquareClick(squareName, piece, turn));
      square.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") onPuzzleSquareClick(squareName, piece, turn);
      });
      square.addEventListener("pointerdown", (event) => {
        const ownsPiece = turn === "w"
          ? piece !== "." && piece === piece.toUpperCase()
          : piece !== "." && piece === piece.toLowerCase();
        if (!ownsPiece) return;
        event.preventDefault();
        puzzleSelectedSquare = squareName;
        showPuzzleLegalMoves(squareName, false);
        const ghost = document.createElement("div");
        ghost.className = "puzzle-drag-ghost";
        ghost.style.backgroundImage = getComputedStyle(square).backgroundImage;
        const sourceSize = square.getBoundingClientRect().width;
        ghost.style.width = `${sourceSize * 1.22}px`;
        ghost.style.height = `${sourceSize * 1.22}px`;
        ghost.style.left = `${event.clientX}px`;
        ghost.style.top = `${event.clientY}px`;
        document.body.append(ghost);
        square.classList.add("drag-origin");
        const move = (pointerEvent) => {
          ghost.style.left = `${pointerEvent.clientX}px`;
          ghost.style.top = `${pointerEvent.clientY}px`;
        };
        const end = (pointerEvent) => {
          ghost.remove();
          square.classList.remove("drag-origin");
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", end);
          const target = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY)?.closest(".puzzle-square");
          if (target?.dataset.square && target.dataset.square !== squareName) {
            document.querySelector("#puzzle-move").value = `${squareName}${target.dataset.square}`;
            puzzleSelectedSquare = null;
            void submitPuzzleMove();
          }
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", end, { once: true });
      });
      board.append(square);
    }
  }
}

async function loadPuzzles() {
  try {
    const data = await api("/api/puzzles");
    puzzleProfile = data.profile;
    puzzlePath = data.path;
    puzzleLibrary = data.puzzles;
    puzzleDaily = data.daily;
    renderPuzzleProfile();
    renderPuzzlePath();
    document.querySelector("#rated-puzzle-count").textContent =
      `${puzzleLibrary.length}+`;
    document.querySelector("#puzzle-mode-grid").classList.remove("hidden");
    document.querySelector("#puzzle-layout").classList.add("hidden");
    document.querySelector("#puzzle-workspace").classList.add("hidden");
    document.querySelector("#puzzle-path").classList.add("hidden");
    document.querySelector("#puzzle-rush-banner").classList.add("hidden");
  } catch (error) {
    document.querySelector("#puzzle-status").textContent = error.message;
  }
}

function highlightPuzzleMoves(squareName) {
  showPuzzleLegalMoves(squareName, true);
}

function showPuzzleLegalMoves(squareName, emphasizeSource) {
  document.querySelectorAll(".puzzle-square").forEach((square) => {
    square.classList.remove("selected", "legal-from", "legal-target", "capture-target");
    square.querySelector(".puzzle-legal-dot")?.remove();
  });
  if (emphasizeSource) {
    const fromSquare = document.querySelector(`.puzzle-square[data-square="${squareName}"]`);
    fromSquare?.classList.add("selected", "legal-from");
  }
  for (const uci of puzzleLegalMoves) {
    if (uci.slice(0, 2) !== squareName) continue;
    const targetName = uci.slice(2, 4);
    const target = document.querySelector(`.puzzle-square[data-square="${targetName}"]`);
    if (!target) continue;
    if (target.dataset.piece) {
      target.classList.add("capture-target");
    } else {
      target.classList.add("legal-target");
      const dot = document.createElement("span");
      dot.className = "puzzle-legal-dot";
      dot.setAttribute("aria-hidden", "true");
      target.append(dot);
    }
  }
}

function applyPuzzleVisualMove(fromName, toName, wrong = false) {
  const from = document.querySelector(`.puzzle-square[data-square="${fromName}"]`);
  const to = document.querySelector(`.puzzle-square[data-square="${toName}"]`);
  if (!from || !to) return;
  const pieceCode = from.dataset.piece;
  if (!pieceCode) return;
  from.classList.remove("selected", "legal-from", "legal-target", "capture-target", "drag-origin");
  delete from.dataset.piece;
  to.dataset.piece = pieceCode;
  document.querySelectorAll(".puzzle-square").forEach((square) => {
    square.classList.remove("selected", "legal-from", "legal-target", "capture-target");
  });
  if (wrong) {
    to.classList.remove("puzzle-wrong");
    void to.offsetWidth;
    to.classList.add("puzzle-wrong");
  }
}

function onPuzzleSquareClick(squareName, piece, turn) {
  const ownsPiece = turn === "w" ? piece !== "." && piece === piece.toUpperCase()
    : piece !== "." && piece === piece.toLowerCase();
  document.querySelectorAll(".puzzle-square").forEach((square) => {
    square.classList.remove("legal-from", "legal-target", "capture-target");
  });
  if (!puzzleSelectedSquare) {
    if (ownsPiece) {
      puzzleSelectedSquare = squareName;
      highlightPuzzleMoves(squareName, piece);
    }
    return;
  }
  if (ownsPiece) {
    puzzleSelectedSquare = squareName;
    highlightPuzzleMoves(squareName, piece);
    return;
  }
  document.querySelector("#puzzle-move").value = `${puzzleSelectedSquare}${squareName}`;
  puzzleSelectedSquare = null;
  document.querySelectorAll(".puzzle-square").forEach((square) => square.classList.remove("selected"));
  void submitPuzzleMove();
}

function startPuzzle(puzzle) {
  activePuzzle = puzzle;
  activePuzzleProgress = [];
  activePuzzleFen = puzzle.fen;
  puzzleLegalMoves = puzzle.legalMoves || [];
  document.querySelector("#puzzle-mode-grid").classList.add("hidden");
  document.querySelector("#puzzle-layout").classList.remove("hidden");
  document.querySelector("#puzzle-workspace").classList.remove("hidden");
  document.querySelector("#puzzle-theme").textContent = puzzle.theme;
  document.querySelector("#puzzle-name").textContent = puzzle.title || "Tactical Challenge";
  const puzzleTurn = String(puzzle.fen).split(" ")[1] === "b" ? "Black" : "White";
  document.querySelector("#puzzle-side").textContent = `YOU PLAY ${puzzleTurn.toUpperCase()}`;
  const setLabel = ["neo", "classic", ""].includes(puzzlePieceSkin) ? "Chess.com Neo pieces" : `${puzzlePieceSkin} pieces`;
  document.querySelector("#puzzle-piece-set").textContent = setLabel;
  document.querySelector("#puzzle-rating").textContent = `${puzzle.rating} RATING`;
  document.querySelector("#puzzle-status").textContent = "Find the best move.";
  document.querySelector("#puzzle-move").value = "";
  document.querySelector("#puzzle-next").disabled = true;
  renderPuzzleBoard(puzzle.fen);
}

async function submitPuzzleMove() {
  if (!activePuzzle) return;
  const input = document.querySelector("#puzzle-move");
  const status = document.querySelector("#puzzle-status");
  const moveText = input.value.trim().toLowerCase();
  const visualMove = /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(moveText)
    ? moveText.slice(0, 2) : null;
  const visualTarget = visualMove ? moveText.slice(2, 4) : null;
  if (visualMove && visualTarget) applyPuzzleVisualMove(visualMove, visualTarget, false);
  try {
    const result = await api(`/api/puzzles/${encodeURIComponent(activePuzzle.id)}/solve`, {
      method: "POST",
      body: JSON.stringify({
        move: input.value.trim().toLowerCase(),
        progressMoves: activePuzzleProgress,
      }),
    });
    if (result.correct) {
      status.textContent = `Correct — ${result.san}${result.checkmate ? " checkmate!" : "."}`;
      status.className = "puzzle-status success";
      activePuzzleProgress.push(input.value.trim().toLowerCase());
      if (result.replyMove) {
        activePuzzleProgress.push(result.replyMove);
        if (result.fen) {
          activePuzzleFen = result.fen;
          renderPuzzleBoard(result.fen);
        }
        puzzleLegalMoves = result.legalMoves || [];
        status.textContent = `Good — ${result.san}. Opponent replies ${result.replySan}. Continue.`;
      } else if (result.completed) {
        activePuzzleProgress = [];
        document.querySelector("#puzzle-next").disabled = false;
      }
      if (result.profile) {
        puzzleProfile = result.profile;
        renderPuzzleProfile();
      }
      if (puzzleRushActive) {
        puzzleRushSolved += 1;
        updateRushHud();
        window.setTimeout(() => {
          if (puzzleLibrary.length) {
            startPuzzle(puzzleLibrary[puzzleRushSolved % puzzleLibrary.length]);
          }
        }, 500);
      }
    } else {
      status.textContent = result.error || "Not quite. Try another move.";
      status.className = "puzzle-status failure";
      if (visualMove && visualTarget) {
        const target = document.querySelector(`.puzzle-square[data-square="${visualTarget}"]`);
        target?.classList.remove("puzzle-wrong");
        void target?.offsetWidth;
        target?.classList.add("puzzle-wrong");
      }
      if (result.profile) {
        puzzleProfile = result.profile;
        renderPuzzleProfile();
      }
      if (puzzleRushActive) {
        puzzleRushStrikes += 1;
        updateRushHud();
      }
    }
  } catch (error) {
    status.textContent = error.message;
    status.className = "puzzle-status failure";
  }
}

function renderPuzzleProfile() {
  if (!puzzleProfile) return;
  document.querySelector("#puzzle-profile").classList.remove("hidden");
  document.querySelector("#puzzle-profile-rating").textContent = puzzleProfile.rating;
  document.querySelector("#puzzle-profile-solved").textContent = puzzleProfile.solved;
  document.querySelector("#puzzle-profile-streak").textContent = puzzleProfile.streak;
}

function renderPuzzlePath() {
  const container = document.querySelector("#puzzle-path");
  container.replaceChildren();
  if (!puzzlePath) return;
  for (const [stageIndex, stage] of puzzlePath.entries()) {
    const card = document.createElement("article");
    card.className = "puzzle-path-stage";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.innerHTML = `<span class="puzzle-path-step">STAGE</span>
      <strong>${stage.title}</strong>
      <span>${stage.theme}</span>
      <div class="puzzle-path-progress"><i></i></div>
      <small>${stage.puzzles} puzzles</small>`;
    const activate = () => {
      document.querySelector("#puzzle-path").classList.add("hidden");
      document.querySelector("#puzzle-layout").classList.remove("hidden");
      const index = stageIndex * stage.puzzles;
      if (puzzleLibrary[index]) startPuzzle(puzzleLibrary[index]);
    };
    card.addEventListener("click", activate);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") activate();
    });
    container.append(card);
  }
}

function setPuzzleMode(mode) {
  document.querySelector("#puzzle-rush-banner").classList.toggle("hidden", mode !== "rush");
  document.querySelector("#puzzle-profile").classList.toggle("hidden", mode === "path");
  document.querySelector("#puzzle-path").classList.toggle("hidden", mode !== "path");
  document.querySelector("#puzzle-layout").classList.toggle("hidden", mode === "path");
  if (mode === "daily" && puzzleDaily) {
    document.querySelector("#puzzle-mode-grid").classList.add("hidden");
    document.querySelector("#puzzle-layout").classList.remove("hidden");
    startPuzzle(puzzleDaily);
  } else if (mode === "rated" && puzzleLibrary.length) {
    document.querySelector("#puzzle-mode-grid").classList.add("hidden");
    document.querySelector("#puzzle-layout").classList.remove("hidden");
    startPuzzle(puzzleLibrary[0]);
  } else if (mode === "rush") {
    document.querySelector("#puzzle-mode-grid").classList.add("hidden");
    document.querySelector("#puzzle-layout").classList.remove("hidden");
    document.querySelector("#puzzle-rush-banner").classList.remove("hidden");
  } else if (mode === "path") {
    document.querySelector("#puzzle-mode-grid").classList.add("hidden");
    document.querySelector("#puzzle-path").classList.remove("hidden");
  }
}

function updateRushHud() {
  const minutes = Math.floor(puzzleRushSeconds / 60);
  const seconds = String(puzzleRushSeconds % 60).padStart(2, "0");
  document.querySelector("#puzzle-rush-time").textContent = `${minutes}:${seconds}`;
  document.querySelector("#puzzle-rush-score").textContent = `${puzzleRushSolved} solved`;
  document.querySelector("#puzzle-rush-strikes").textContent =
    `${"● ".repeat(puzzleRushStrikes)}${"○ ".repeat(3 - puzzleRushStrikes)}`.trim();
}

function startPuzzleRush() {
  if (!puzzleProfile) return;
  puzzleRushSeconds = 300;
  puzzleRushStrikes = 0;
  puzzleRushSolved = 0;
  puzzleRushActive = true;
  if (puzzleLibrary.length) startPuzzle(puzzleLibrary[0]);
  updateRushHud();
  clearInterval(puzzleRushTimer);
  puzzleRushTimer = setInterval(() => {
    puzzleRushSeconds -= 1;
    updateRushHud();
    if (puzzleRushSeconds <= 0 || puzzleRushStrikes >= 3) {
      clearInterval(puzzleRushTimer);
      puzzleRushActive = false;
      document.querySelector("#puzzle-status").textContent =
        `Rush complete — ${puzzleRushSolved} puzzles solved.`;
      document.querySelector("#puzzle-rush-start").textContent = "Play again";
    }
  }, 1000);
}

function setLobbyView(view) {
  activeView = view;
  document.querySelector("#home-content").classList.toggle("hidden", view !== "home");
  document.querySelector("#global-chat-panel").classList.toggle("hidden", view !== "chat");
  document.querySelector("#shop-panel").classList.toggle("hidden", view !== "shop");
  document.querySelector("#puzzles-panel").classList.toggle("hidden", view !== "puzzles");
  document.querySelector("#lessons-panel").classList.toggle("hidden", view !== "lessons");
  document.querySelector("#bots-panel").classList.toggle("hidden", view !== "bots");
  const chatToggle = document.querySelector("#global-chat-toggle");
  chatToggle.setAttribute("aria-pressed", String(view === "chat"));
  const shopToggle = document.querySelector("#shop-toggle");
  shopToggle.setAttribute("aria-pressed", String(view === "shop"));
  const puzzleToggle = document.querySelector("#puzzles-toggle");
  puzzleToggle.setAttribute("aria-pressed", String(view === "puzzles"));
  if (globalChatTimer) {
    clearInterval(globalChatTimer);
    globalChatTimer = null;
  }
  if (view === "chat") {
    void loadGlobalChat();
    globalChatTimer = window.setInterval(loadGlobalChat, 3000);
    document.querySelector("#global-chat-input").focus();
  } else if (view === "shop") {
    void loadShop();
  } else if (view === "puzzles") {
    void loadPuzzles();
  }
}

function renderSkinCards(type, container, skins = shopState.skins[type]) {
  container.replaceChildren();
  for (const skin of skins) {
    const card = document.createElement("article");
    card.className = `skin-card${skin.equipped ? " equipped" : ""}`;
    const preview = document.createElement("div");
    if (type === "board") {
      preview.className = `skin-preview board-preview board-preview-${skin.id}`;
      preview.setAttribute("aria-hidden", "true");
    } else {
      preview.className = `skin-preview piece-preview piece-preview-${skin.id}`;
      preview.setAttribute("aria-hidden", "true");
      for (const [className, symbol, pieceCode] of [
        ["demo-white", "♔", "wk"], ["demo-black", "♚", "bk"],
        ["demo-white", "♘", "wn"], ["demo-black", "♞", "bn"],
      ]) {
        const piece = document.createElement("span");
        piece.className = `${className} demo-${skin.id}`;
        piece.dataset.piece = pieceCode;
        piece.textContent = symbol;
        preview.append(piece);
      }
    }
    const copy = document.createElement("div");
    copy.className = "skin-card-copy";
    const name = document.createElement("strong");
    name.textContent = skin.name;
    const price = document.createElement("span");
    price.textContent = skin.ownerOnly
      ? skin.owned ? "Owner exclusive" : ""
      : skin.price ? `${skin.price} coins` : "Included";
    price.hidden = Boolean(skin.ownerOnly && !skin.owned);
    copy.append(name, price);
    if (type === "board" && skin.id === "nebula") {
      const note = document.createElement("span");
      note.className = "skin-card-note";
      note.setAttribute("role", "note");
      note.textContent = "A unique constellation is drawn across your half each game.";
      copy.append(note);
    }
    const locked = Boolean(skin.ownerOnly && !skin.owned);
    const actionLabel = skin.equipped
      ? "Equipped"
      : locked ? "Owner only"
        : skin.owned ? "Equip" : `Buy · ${skin.price} coins`;
    const action = button(
      actionLabel,
      async () => {
        action.disabled = true;
        try {
          const endpoint = skin.ownerOnly || skin.owned ? "equip" : "purchase";
          shopState = await api(`/api/shop/${endpoint}`, {
            method: "POST",
            body: JSON.stringify({ type, skinId: skin.id }),
          });
          if (type === "piece") puzzlePieceSkin = skin.id;
          renderShop();
          shopStatus(`${skin.owned ? "Equipped" : "Purchased"} ${skin.name}.`);
        } catch (error) {
          action.disabled = false;
          shopStatus(error.message);
        }
      },
      skin.equipped,
    );
    action.classList.add("skin-card-action");
    action.disabled = skin.equipped || locked;
    const actions = document.createElement("div");
    actions.className = `skin-card-actions${skin.ownerOnly ? " single" : ""}`;
    actions.append(action);
    if (!skin.ownerOnly) {
      const tryButton = button("Try out", async () => {
        tryButton.disabled = true;
        try {
          const game = await api("/api/bot-games", {
            method: "POST",
            body: JSON.stringify({ botElo: 200, skinPreview: true }),
          });
          window.location.href = `${game.url}&try=${encodeURIComponent(`${type}:${skin.id}`)}`;
        } catch (error) {
          tryButton.disabled = false;
          shopStatus(error.message);
        }
      });
      tryButton.classList.add("skin-card-action", "try-skin-button");
      actions.append(tryButton);
    }
    card.append(preview, copy, actions);
    container.append(card);
  }
}

function shopStatus(text) {
  document.querySelector("#shop-status").textContent = text;
}

function renderShop() {
  const signedIn = Boolean(signedInUser && shopState);
  document.querySelector("#shop-login").classList.toggle("hidden", Boolean(signedInUser));
  document.querySelector("#shop-account").classList.toggle("hidden", !signedIn);
  renderSkinCards(
    "piece",
    document.querySelector("#owner-skin-list"),
    shopState?.specialSkins || ownerSkinPreview,
  );
  if (!signedIn) return;
  document.querySelector("#shop-coins").textContent = String(shopState.coins);
  const claimButton = document.querySelector("#claim-daily-coins");
  claimButton.disabled = !shopState.canClaimDaily;
  claimButton.textContent = shopState.canClaimDaily
    ? `Collect ${shopState.dailyReward} daily coins`
    : "Daily coins collected";
  renderSkinCards("board", document.querySelector("#board-skin-list"));
  renderSkinCards("piece", document.querySelector("#piece-skin-list"));
}

async function loadShop() {
  const login = document.querySelector("#shop-login");
  const account = document.querySelector("#shop-account");
  if (!signedInUser) {
    login.classList.remove("hidden");
    account.classList.add("hidden");
    renderShop();
    return;
  }
  try {
    shopState = await api("/api/shop");
    puzzlePieceSkin = shopState.pieceSkin || puzzlePieceSkin;
    renderShop();
  } catch (error) {
    shopStatus(error.message);
  }
}

function openAcceptedInvitation(games) {
  if (window.location.pathname !== "/") return false;
  const acceptedInvite = games.find((game) =>
    game.is_creator && game.invited_user_id !== null && game.status === "active");
  if (!acceptedInvite) return false;
  const key = `auto-open-invitation:${acceptedInvite.room_code}`;
  if (sessionStorage.getItem(key) === "1") return false;
  sessionStorage.setItem(key, "1");
  window.location.assign(`/play?room=${encodeURIComponent(acceptedInvite.room_code)}`);
  return true;
}

async function loadDashboard() {
  if (!signedInUser) return;
  try {
    const data = await api("/api/dashboard");
    friendIds = new Set(data.friends.map((friend) => Number(friend.id)));
    sentRequestIds = new Set((data.sentRequests || []).map((req) => Number(req.userId || req.user_id)));
    receivedRequestMap = new Map((data.requests || []).map((req) => [Number(req.user_id || req.userId), req.id]));
    void loadLeaderboard();
    const friends = document.querySelector("#friend-list");
    friends.replaceChildren();
    if (!data.friends.length) friends.innerHTML = '<p class="muted">No friends yet.</p>';
    for (const friend of data.friends) {
      item(friends, `${friend.username} · ${friend.rating} ELO`, "Invite", async () => {
        try {
          const timeControl = await openInviteTimePicker(friend.username);
          if (!timeControl) return;
          const invite = await api("/api/invitations", {
            method: "POST",
            body: JSON.stringify({
              friendId: friend.id,
              timeControl,
            }),
          });
          tell(`Invitation sent to ${friend.username}.`);
          await copyInvite(invite.roomCode);
          await loadDashboard();
        } catch (error) { tell(error.message); }
      }, true);
    }

    const requests = document.querySelector("#request-list");
    requests.replaceChildren();
    if (!data.requests.length) requests.innerHTML = '<p class="muted">No new requests.</p>';
    for (const request of data.requests) {
      item(requests, request.username, "Accept", async () => {
        try {
          await api(`/api/friends/requests/${request.id}`, {
            method: "POST", body: JSON.stringify({ accept: true }),
          });
          tell(`You and ${request.username} are now friends.`);
          await loadDashboard();
        } catch (error) { tell(error.message); }
      }, true);
      const row = requests.lastElementChild;
      row.append(button("Decline", async () => {
        try {
          await api(`/api/friends/requests/${request.id}`, {
            method: "POST", body: JSON.stringify({ accept: false }),
          });
          await loadDashboard();
        } catch (error) { tell(error.message); }
      }));
    }

    const invitations = document.querySelector("#invitation-list");
    invitations.replaceChildren();
    if (!data.invitations.length) invitations.innerHTML = '<p class="muted">No invitations waiting.</p>';
    queueInvitationPrompts(data.invitations);
    for (const invite of data.invitations) {
      item(invitations, `${invite.inviter} is ready to play`, "Join game", async () => {
        try {
          await joinInvitation(invite);
        } catch (error) { tell(error.message); }
      }, true);
    }

    const games = document.querySelector("#game-list");
    games.replaceChildren();
    if (!data.games.length) games.innerHTML = '<p class="muted">No active games.</p>';
    const presentInvite = data.games.find(
      (game) => game.is_creator && game.status === "waiting" &&
        game.invited_user_id !== null && game.opponent_present,
    );
    const opponentNotification = document.querySelector("#opponent-notification");
    opponentNotification.classList.toggle("hidden", !presentInvite);
    if (presentInvite) {
      document.querySelector("#opponent-notification-text").textContent =
        "Your opponent is here and ready to join.";
      document.querySelector("#opponent-notification-join").href =
        `/play?room=${encodeURIComponent(presentInvite.room_code)}`;
    }
    for (const game of data.games) {
      const white = game.white_name || "Guest";
      const black = game.black_name ||
        (game.status === "waiting" ? "Waiting for player" : "Guest");
      const row = document.createElement("div");
      row.className = "game-list-item";
      const details = document.createElement("div");
      details.className = "game-list-details";
      const players = document.createElement("strong");
      players.textContent = `${white} vs ${black}`;
      const status = document.createElement("span");
      status.textContent = game.status === "waiting"
        ? game.opponent_present
          ? "Your opponent is here. Join the room when you’re ready."
          : "Your room is ready when your opponent joins."
        : "Your match is in progress. Pick up where you left off.";
      details.append(players, status);
      const continueButton = button(
        game.status === "waiting" ? "View room" : "Rejoin game",
        () => {
          window.location.href = `/play?room=${encodeURIComponent(game.room_code)}`;
        },
        true,
      );
      const closeButton = button("Close room", async () => {
        const confirmation = game.status === "active"
          ? "Close this active game? This will forfeit the match and may change both players’ ratings."
          : "Close this waiting room? Your opponent will no longer be able to join.";
        if (!window.confirm(confirmation)) return;
        closeButton.disabled = true;
        try {
          await api(`/api/rooms/${encodeURIComponent(game.room_code)}/close`, {
            method: "POST",
            body: "{}",
          });
          tell(game.status === "active"
            ? "Game closed and recorded as a forfeit."
            : "Waiting room closed.");
          await loadDashboard();
        } catch (error) {
          tell(error.message);
          closeButton.disabled = false;
        }
      });
      closeButton.classList.add("danger");
      row.append(details, continueButton, closeButton);
      games.append(row);
    }
  } catch (error) {
    tell(error.message);
  }
}

async function copyInvite(roomCode) {
  inviteUrl = new URL(`/play?room=${encodeURIComponent(roomCode)}`, window.location.origin).href;
  const invitePanel = document.querySelector("#invite-share");
  const inviteInput = document.querySelector("#invite-url");
  inviteInput.value = inviteUrl;
  invitePanel.classList.remove("hidden");
  try {
    await navigator.clipboard.writeText(inviteUrl);
    tell("Invite link copied. Paste it anywhere to invite your opponent.");
  } catch {
    tell("Select the invite link below and copy it to share with your opponent.");
    inviteInput.focus();
    inviteInput.select();
  }
}

document.querySelector("#copy-invite").addEventListener("click", async () => {
  if (!inviteUrl) return;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    tell("Invite link copied.");
  } catch {
    const input = document.querySelector("#invite-url");
    input.focus();
    input.select();
    tell("The link is selected. Copy it to share with your opponent.");
  }
});

document.querySelector("#account-switch").addEventListener("click", () => {
  isRegistering = !isRegistering;
  document.querySelector("#account-heading").textContent = isRegistering ? "Create your account" : "Welcome back";
  document.querySelector("#account-submit").textContent = isRegistering ? "Create account" : "Sign in";
  document.querySelector("#account-switch").textContent = isRegistering ? "Already have an account? Sign in" : "Create an account";
  document.querySelector("#password-input").autocomplete = isRegistering ? "new-password" : "current-password";
});

accountForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const buttonElement = document.querySelector("#account-submit");
  buttonElement.disabled = true;
  try {
    const path = isRegistering ? "/api/register" : "/api/login";
    const result = await api(path, {
      method: "POST",
      body: JSON.stringify({
        username: document.querySelector("#username-input").value.trim(),
        password: document.querySelector("#password-input").value,
      }),
    });
    document.querySelector("#password-input").value = "";
    setAccountView(result.user);
    tell(`Signed in as ${result.user.username}.`);
  } catch (error) {
    tell(error.message);
  } finally {
    buttonElement.disabled = false;
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
    setAccountView(null);
    tell("You have signed out.");
  } catch (error) { tell(error.message); }
});

const opponentSelection = [...document.querySelectorAll('input[name="bot-opponent"]')];
function updateOpponentButton() {
  const selected = document.querySelector('input[name="bot-opponent"]:checked');
  const playButton = document.querySelector("#play-bot");
  if (!selected || !playButton) return;
  const coach = Boolean(selected.closest(".coach-option"));
  const card = selected.closest(".bot-option-card");
  const name = card?.querySelector(".bot-option-name")?.textContent || "opponent";
  playButton.textContent = coach ? `Play ${name}` : `Play ${name}`;
  playButton.setAttribute("aria-label", coach ? `Start a coaching game with ${name}` : `Start a game against ${name}`);
}
for (const radio of opponentSelection) radio.addEventListener("change", updateOpponentButton);
updateOpponentButton();

document.querySelector("#play-bot").addEventListener("click", async (event) => {
  const playButton = event.currentTarget;
  playButton.disabled = true;
  try {
    const game = await api("/api/bot-games", {
      method: "POST",
      body: JSON.stringify({
        botElo: Number(document.querySelector('input[name="bot-opponent"]:checked').value),
        timeControl: document.querySelector("#time-control").value,
      }),
    });
    window.location.href = `/play?room=${encodeURIComponent(game.roomCode)}`;
  } catch (error) {
    tell(error.message);
    playButton.disabled = false;
  }
});

function closeProfile() {
  document.querySelector("#profile-modal").classList.add("hidden");
}

document.querySelector("#close-profile").addEventListener("click", closeProfile);
document.querySelector("#profile-modal").addEventListener("click", (event) => {
  if (event.target.id === "profile-modal") closeProfile();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeProfile();
});

let matchmakingTimer = null;

async function pollMatchmaking() {
  try {
    const result = await api("/api/matchmaking/status");
    if (result.status === "matched") {
      clearInterval(matchmakingTimer);
      matchmakingTimer = null;
      tell(result.matchedBy === "bot"
        ? `Matched with ${result.opponentName}.`
        : `Matched with ${result.opponentName}.`);
      window.location.href = `/play?room=${encodeURIComponent(result.roomCode)}`;
      return;
    }
    if (result.status === "idle") {
      clearInterval(matchmakingTimer);
      matchmakingTimer = null;
      const button = document.querySelector("#quick-match");
      button.textContent = "Quick match";
      button.disabled = false;
    } else {
      const button = document.querySelector("#quick-match");
      button.textContent = `Searching · ±${result.rangeWidth}`;
    }
  } catch (error) {
    tell(error.message);
  }
}

document.querySelector("#quick-match").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (matchmakingTimer) {
    clearInterval(matchmakingTimer);
    matchmakingTimer = null;
    await api("/api/matchmaking/cancel", { method: "POST", body: "{}" });
    button.textContent = "Quick match";
    button.disabled = false;
    tell("Matchmaking cancelled.");
    return;
  }
  button.disabled = true;
  try {
    const result = await api("/api/matchmaking/join", {
      method: "POST",
      body: JSON.stringify({
        timeControl: document.querySelector("#time-control").value,
        rangeWidth: Number(document.querySelector("#match-range").value),
      }),
    });
    if (result.status === "matched") {
      window.location.href = `/play?room=${encodeURIComponent(result.roomCode)}`;
      return;
    }
    button.disabled = false;
    button.textContent = `Searching · ±${document.querySelector("#match-range").value}`;
    matchmakingTimer = window.setInterval(pollMatchmaking, 1500);
  } catch (error) {
    tell(error.message);
    button.disabled = false;
  }
});

document.querySelector("#create-room").addEventListener("click", async () => {
  try {
    const room = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify({ timeControl: document.querySelector("#time-control").value }),
    });
    await copyInvite(room.roomCode);
    window.location.href = room.url;
  } catch (error) { tell(error.message); }
});

document.querySelector("#join-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = document.querySelector("#room-code").value.trim().toUpperCase();
  try {
    await api(`/api/rooms/${encodeURIComponent(code)}/join`, { method: "POST", body: "{}" });
    window.location.href = `/play?room=${encodeURIComponent(code)}`;
  } catch (error) { tell(error.message); }
});

document.querySelector("#friend-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/friends/requests", {
      method: "POST",
      body: JSON.stringify({ username: document.querySelector("#friend-username").value.trim() }),
    });
    document.querySelector("#friend-username").value = "";
    tell(result.status === "friends" ? "Friend request accepted." : "Friend request sent.");
    await loadDashboard();
  } catch (error) { tell(error.message); }
});

document.querySelector("#invite-time-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const selected = document.querySelector('input[name="invite-time-control"]:checked');
  if (!selected) {
    tell("Choose a time control before sending the invitation.");
    return;
  }
  closeInviteTimePicker(selected.value);
});
document.querySelector("#cancel-invite-time").addEventListener("click", () => {
  closeInviteTimePicker();
});
document.querySelector("#close-invite-time").addEventListener("click", () => {
  closeInviteTimePicker();
});
document.querySelector("#invite-time-modal").addEventListener("click", (event) => {
  if (event.target.id === "invite-time-modal") closeInviteTimePicker();
});
document.querySelector("#global-chat-toggle").addEventListener("click", () => {
  setLobbyView(activeView === "chat" ? "home" : "chat");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#shop-toggle").addEventListener("click", () => {
  setLobbyView(activeView === "shop" ? "home" : "shop");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#puzzles-toggle").addEventListener("click", () => {
  setLobbyView(activeView === "puzzles" ? "home" : "puzzles");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#lessons-toggle").addEventListener("click", () => {
  setLobbyView("lessons");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#bots-toggle").addEventListener("click", () => {
  setLobbyView("bots");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#home-toggle").addEventListener("click", () => {
  setLobbyView("home");
  document.querySelector("#feature-menu").open = false;
});
document.querySelector("#puzzle-hint").addEventListener("click", () => {
  if (!activePuzzle) return;
  document.querySelector("#puzzle-status").textContent = activePuzzle.hint;
  document.querySelector("#puzzle-status").className = "puzzle-status";
});
document.querySelector("#puzzle-retry").addEventListener("click", () => {
  if (!activePuzzle) return;
  document.querySelectorAll(".puzzle-square").forEach((square) => {
    square.classList.remove("puzzle-wrong", "selected", "legal-from", "legal-target", "capture-target");
  });
  puzzleSelectedSquare = null;
  renderPuzzleBoard(activePuzzleFen || activePuzzle.fen);
  const status = document.querySelector("#puzzle-status");
  status.textContent = "Find the best move.";
  status.className = "puzzle-status";
});
for (const card of document.querySelectorAll(".puzzle-mode-card")) {
  card.addEventListener("click", () => setPuzzleMode(card.dataset.puzzleMode));
}
document.querySelector("#puzzle-back").addEventListener("click", () => {
  document.querySelector("#puzzle-layout").classList.add("hidden");
  document.querySelector("#puzzle-mode-grid").classList.remove("hidden");
  document.querySelector("#puzzle-rush-banner").classList.add("hidden");
});
document.querySelector("#puzzle-next").addEventListener("click", () => {
  if (!puzzleLibrary.length) return;
  const currentIndex = puzzleLibrary.findIndex((puzzle) => puzzle.id === activePuzzle?.id);
  startPuzzle(puzzleLibrary[(Math.max(0, currentIndex) + 1) % puzzleLibrary.length]);
  document.querySelector("#puzzle-next").disabled = true;
});
document.querySelector("#puzzle-rush-start").addEventListener("click", startPuzzleRush);
for (const lesson of document.querySelectorAll(".lesson-course-card")) {
  lesson.addEventListener("click", () => {
    const titles = {
      openings: "Opening Principles",
      tactics: "Pattern Tactics",
      strategy: "Positional Play",
      endgames: "Winning Endgames",
    };
    document.querySelector("#lesson-workspace").classList.remove("hidden");
    document.querySelector("#lesson-course-label").textContent =
      lesson.dataset.course.toUpperCase();
    document.querySelector("#lesson-course-title").textContent =
      titles[lesson.dataset.course];
    const steps = document.querySelector("#lesson-steps");
    steps.replaceChildren();
    for (let index = 1; index <= 5; index += 1) {
      const step = document.createElement("button");
      step.type = "button";
      step.className = "lesson-step";
      step.innerHTML = `<span>${index}</span><b>Lesson ${index}</b><small>${index < 3 ? "Ready" : "Locked"}</small>`;
      step.disabled = index > 3;
      steps.append(step);
    }
  });
}
if (new URLSearchParams(window.location.search).get("view") === "shop") {
  setLobbyView("shop");
}
document.querySelector("#shop-sign-in").addEventListener("click", () => {
  setLobbyView("home");
  document.querySelector("#username-input").focus();
});
document.querySelector("#claim-daily-coins").addEventListener("click", async (event) => {
  const claimButton = event.currentTarget;
  claimButton.disabled = true;
  try {
    shopState = await api("/api/shop/daily", { method: "POST", body: "{}" });
    renderShop();
    shopStatus(`${shopState.dailyReward} coins added to your balance.`);
  } catch (error) {
    shopStatus(error.message);
    claimButton.disabled = false;
  }
});
document.querySelector("#global-chat-sign-in").addEventListener("click", () => {
  document.querySelector("#global-chat-toggle").click();
  document.querySelector("#username-input").focus();
});
document.querySelector("#global-chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const sendButton = document.querySelector("#global-chat-send");
  const input = document.querySelector("#global-chat-input");
  sendButton.disabled = true;
  try {
    await api("/api/global-chat", {
      method: "POST",
      body: JSON.stringify({ message: input.value }),
    });
    input.value = "";
    updateGlobalChatCharacterCount();
    globalChatStatus("Message sent.");
    await loadGlobalChat();
  } catch (error) {
    globalChatStatus(error.message);
  } finally {
    sendButton.disabled = false;
  }
});
const globalChatMessages = document.querySelector("#global-chat-messages");
globalChatMessages.addEventListener("scroll", () => {
  if (globalChatMessages.scrollHeight - globalChatMessages.scrollTop -
      globalChatMessages.clientHeight < 64) {
    document.querySelector("#global-chat-latest").classList.add("hidden");
  }
});
document.querySelector("#global-chat-latest").addEventListener("click", () => {
  globalChatMessages.scrollTo({ top: globalChatMessages.scrollHeight, behavior: "smooth" });
});
document.querySelector("#global-chat-refresh").addEventListener("click", () => {
  void loadGlobalChat();
});
document.querySelector("#global-chat-input").addEventListener(
  "input",
  updateGlobalChatCharacterCount,
);
for (const prompt of document.querySelectorAll(".global-chat-prompt")) {
  prompt.addEventListener("click", () => {
    const input = document.querySelector("#global-chat-input");
    input.value = prompt.dataset.chatPrompt || "";
    updateGlobalChatCharacterCount();
    input.focus();
  });
}
for (const [tabId, panelId, otherTabId, otherPanelId] of [
  ["leaderboard-tab", "leaderboard-panel", "live-matches-tab", "live-matches-panel"],
  ["live-matches-tab", "live-matches-panel", "leaderboard-tab", "leaderboard-panel"],
]) {
  document.querySelector(`#${tabId}`).addEventListener("click", () => {
    document.querySelector(`#${tabId}`).classList.add("selected");
    document.querySelector(`#${tabId}`).setAttribute("aria-selected", "true");
    document.querySelector(`#${otherTabId}`).classList.remove("selected");
    document.querySelector(`#${otherTabId}`).setAttribute("aria-selected", "false");
    document.querySelector(`#${panelId}`).classList.remove("hidden");
    document.querySelector(`#${otherPanelId}`).classList.add("hidden");
    if (tabId === "live-matches-tab") void loadLiveMatches();
  });
}
document.querySelector("#join-prompt-join").addEventListener("click", async () => {
  if (!activeInvitationPrompt) return;
  const invite = activeInvitationPrompt;
  try {
    await joinInvitation(invite);
  } catch (error) {
    tell(error.message);
    document.querySelector("#join-prompt-modal").classList.add("hidden");
    activeInvitationPrompt = null;
    showNextInvitationPrompt();
  }
});
document.querySelector("#join-prompt-later").addEventListener("click", () => {
  document.querySelector("#join-prompt-modal").classList.add("hidden");
  activeInvitationPrompt = null;
  showNextInvitationPrompt();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" &&
      !document.querySelector("#invite-time-modal").classList.contains("hidden")) {
    closeInviteTimePicker();
  }
  if (event.key === "Escape" &&
      !document.querySelector("#join-prompt-modal").classList.contains("hidden")) {
    document.querySelector("#join-prompt-later").click();
  }
});

api("/api/session")
  .then(({ user }) => setAccountView(user))
  .catch((error) => tell(error.message));
void loadLiveMatches();
window.setInterval(loadLiveMatches, 5000);
