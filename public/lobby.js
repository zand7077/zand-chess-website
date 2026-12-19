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

function item(container, label, actionLabel, action, primary = false, person = null) {
  const row = document.createElement("div");
  row.className = "list-item";
  const name = document.createElement("span");
  name.textContent = label;
  if (person) {
    name.className = "friend-name";
    const face = document.createElement("span");
    face.className = "friend-face";
    if (person.avatarUrl) face.style.backgroundImage = `url("${person.avatarUrl}")`;
    else face.textContent = (person.username[0] || "?").toUpperCase();
    const dot = document.createElement("i");
    dot.className = `presence-dot${person.online ? " on" : ""}`;
    dot.title = person.online ? "Online" : "Offline";
    face.append(dot);
    name.prepend(face);
    if (person.country) { const f = window.Flag?.img(person.country); if (f) name.append(f); }
  }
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
  if (leader.country) { const f = window.Flag?.img(leader.country); if (f) name.append(f); }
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
    window.location.href = `/member/${encodeURIComponent(leader.username)}`;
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

document.querySelectorAll("#leaderboard-pool .pool-btn").forEach((btn) => btn.addEventListener("click", () => {
  const box = document.querySelector("#leaderboard-pool");
  box.dataset.value = btn.dataset.pool;
  box.querySelectorAll(".pool-btn").forEach((b) => b.classList.toggle("selected", b === btn));
  void loadLeaderboard();
}));
async function loadLeaderboard() {
  const container = document.querySelector("#leaderboard-list");
  try {
    const pool = document.querySelector("#leaderboard-pool")?.dataset.value || "rapid";
    const data = await api(`/api/leaderboard?pool=${encodeURIComponent(pool)}`);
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

let liveKind = "players";
async function loadLiveMatches() {
  const container = document.querySelector("#live-matches-list");
  document.querySelectorAll("#live-kind button").forEach((b) => b.classList.toggle("selected", b.dataset.kind === liveKind));
  try {
    const { matches } = await api(`/api/live-matches?kind=${liveKind}`);
    container.replaceChildren();
    if (!matches.length) {
      container.innerHTML = `<p class="muted">${liveKind === "bots" ? "Nobody is playing a bot or coach right now." : "No live matches right now. Check back soon."}</p>`;
      return;
    }
    matches.forEach((match, index) => {
      const row = document.createElement("div");
      row.className = `live-match-item${index === 0 && liveKind === "players" ? " featured" : ""}`;
      const detail = document.createElement("div");
      detail.className = "live-match-detail";
      const players = document.createElement("strong");
      const rated = (name, rating) => (rating ? `${name} (${rating})` : name);
      const side = (n, r, c) => { const f = c ? window.Flag?.img(c) : null; const s = document.createElement("span"); s.append(rated(n, r)); if (f) s.append(f); return s; };
      players.append(side(match.whiteName, match.whiteRating, match.whiteCountry), " vs ", side(match.blackName, match.blackRating, match.blackCountry));
      const meta = document.createElement("span");
      const moves = match.movesPlayed === 1 ? "1 move" : `${match.movesPlayed} moves`;
      meta.textContent = `${index === 0 && liveKind === "players" ? "★ Top game · " : ""}${match.timeControl} · ${moves}${match.viewers ? ` · 👁 ${match.viewers}` : ""}`;
      detail.append(players, meta);
      row.append(detail, button("Spectate", () => {
        window.location.href =
          `/play?room=${encodeURIComponent(match.roomCode)}&spectate=1`;
      }, true));
      container.append(row);
    });
  } catch (error) {
    container.replaceChildren();
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = error.message;
    container.append(status);
  }
}
document.querySelectorAll("#live-kind button").forEach((b) => b.addEventListener("click", () => {
  liveKind = b.dataset.kind;
  void loadLiveMatches();
}));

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
  // Image sets render as themselves; everything else falls back to Neo.
  puzzlePieceSkin = ["spatial", "chessnut", "golden"].includes(user?.pieceSkin) ? user.pieceSkin : "neo";
  puzzleBoard?.setSkin(puzzlePieceSkin);
  friendIds = new Set();
  sentRequestIds = new Set();
  receivedRequestMap = new Map();
  shopState = null;

  const signedIn = Boolean(user);

  accountPanel.classList.toggle("hidden", signedIn);
  friendsPanel.classList.toggle("hidden", !signedIn);

  document.querySelector("#logout-button").classList.toggle("hidden", !signedIn);
  const profileMenu = document.querySelector("#profile-menu");
  profileMenu.classList.toggle("hidden", !signedIn);
  if (signedIn) profileMenu.href = `/member/${encodeURIComponent(user.username)}`;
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

/* ---------- Puzzles ---------- */
let puzzleBoard = null;
let puzzleProfile = null;
let puzzleDaily = null;
let puzzleLibrary = [];
const puzzleSeen = new Set();
const pz = {
  puzzle: null,
  mode: "rated",
  step: 0,
  played: [],
  failed: false,
  reported: false,
  solved: false,
  busy: false,
  hintLevel: 0,
};
const rush = { active: false, timer: null, seconds: 300, strikes: 0, solved: 0, seen: new Set() };

function ensurePuzzleBoard() {
  if (puzzleBoard) return puzzleBoard;
  puzzleBoard = new MiniBoard(document.querySelector("#puzzle-board"), {
    pieceSkin: puzzlePieceSkin,
    onMove: onPuzzleMove,
  });
  return puzzleBoard;
}

function sideName(color) {
  return color === "b" ? "Black" : "White";
}

function setPuzzleFeedback(state, title, text) {
  const feedback = document.querySelector("#puzzle-feedback");
  feedback.dataset.state = state;
  const icons = { turn: "", correct: "✓", wrong: "✕", solved: "★", info: "💡" };
  document.querySelector("#puzzle-feedback-icon").textContent = icons[state] ?? "";
  document.querySelector("#puzzle-side").textContent = title;
  document.querySelector("#puzzle-status").textContent = text;
}

function renderPuzzleProfile() {
  if (!puzzleProfile) return;
  document.querySelector("#puzzle-profile-rating").textContent = puzzleProfile.rating;
  document.querySelector("#puzzle-profile-solved").textContent = puzzleProfile.solved;
  const streak = puzzleProfile.dailyStreak ?? 0;
  document.querySelector("#puzzle-profile-streak").textContent = streak;
  const badge = document.querySelector("#daily-mode-badge");
  if (badge) {
    badge.textContent = puzzleProfile.dailyDone ? `Done · 🔥 ${streak}` : streak ? `🔥 ${streak} day${streak === 1 ? "" : "s"} · solve to keep it` : "Start a streak";
    badge.classList.toggle("done", Boolean(puzzleProfile.dailyDone));
  }
}

let puzzlesOffline = false;
function isOfflineError(error) {
  return navigator.onLine === false || error instanceof TypeError || /failed to fetch|network|load failed/i.test(String(error?.message));
}
// Offline: use the copy saved from the last visit, or the built-in library the service worker keeps.
async function loadOfflinePuzzles() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem("chessPuzzleCache") || "null"); } catch (_error) { /* ignore */ }
  if (!data?.puzzles?.length) {
    const bundle = await (await fetch("/puzzles.json")).json();
    data = { puzzles: bundle.puzzles, profile: null, daily: null };
  }
  if (!data.daily) {
    const day = new Date().toISOString().slice(0, 10);
    const hash = [...day].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
    data.daily = data.puzzles[hash % data.puzzles.length];
  }
  return data;
}

async function loadPuzzles() {
  try {
    const data = await api("/api/puzzles");
    puzzlesOffline = false;
    puzzleProfile = data.profile;
    puzzleLibrary = data.puzzles;
    puzzleDaily = data.daily;
    try { localStorage.setItem("chessPuzzleCache", JSON.stringify({ puzzles: data.puzzles, daily: data.daily, profile: data.profile })); } catch (_error) { /* storage full */ }
  } catch (error) {
    if (!isOfflineError(error)) { tell(error.message); return; }
    try {
      const data = await loadOfflinePuzzles();
      puzzlesOffline = true;
      puzzleProfile = data.profile || { rating: 800, solved: 0, streak: 0, dailyStreak: 0, dailyDone: false };
      puzzleLibrary = data.puzzles;
      puzzleDaily = data.daily;
    } catch (_offlineError) {
      tell("You're offline and no puzzles are saved yet. Open Puzzles once while online.");
      return;
    }
  }
  const note = document.querySelector("#puzzle-offline-note");
  if (note) note.classList.toggle("hidden", !puzzlesOffline);
  renderPuzzleProfile();
  showPuzzleModes();
}

function showPuzzleModes() {
  stopRush();
  document.querySelector("#puzzle-mode-grid").classList.remove("hidden");
  document.querySelector("#puzzle-layout").classList.add("hidden");
}

function pickRatedPuzzle() {
  const target = puzzleProfile?.rating ?? 800;
  const fresh = puzzleLibrary.filter((puzzle) => !puzzleSeen.has(puzzle.id));
  const pool = fresh.length ? fresh : puzzleLibrary;
  if (!fresh.length) puzzleSeen.clear();
  const ranked = [...pool].sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target));
  const near = ranked.slice(0, Math.min(8, ranked.length));
  return near[Math.floor(Math.random() * near.length)];
}

function startPuzzle(puzzle, mode = pz.mode) {
  if (!puzzle) return;
  const board = ensurePuzzleBoard();
  board.setSkin(puzzlePieceSkin);
  puzzleSeen.add(puzzle.id);
  Object.assign(pz, {
    puzzle, mode, step: 0, played: [], failed: false, reported: false,
    solved: false, busy: false, hintLevel: 0,
  });
  document.querySelector("#puzzle-mode-grid").classList.add("hidden");
  document.querySelector("#puzzle-layout").classList.remove("hidden");
  const labels = { rated: "RATED PUZZLE", daily: "DAILY PUZZLE", rush: "PUZZLE RUSH" };
  document.querySelector("#puzzle-mode-label").textContent = labels[mode] || "PUZZLE";
  document.querySelector("#puzzle-rating").textContent = mode === "rush" ? "" : `Rating ${puzzle.rating}`;
  document.querySelector("#puzzle-result").classList.add("hidden");
  document.querySelector("#puzzle-next").classList.toggle("hidden", mode === "rush");
  document.querySelector("#puzzle-next").textContent = "Skip puzzle";
  document.querySelector("#puzzle-rush-start").classList.add("hidden");
  for (const id of ["#puzzle-hint", "#puzzle-retry", "#puzzle-solution"]) {
    document.querySelector(id).disabled = false;
  }
  document.querySelector("#puzzle-retry").disabled = true;
  if (mode === "rush") {
    for (const id of ["#puzzle-hint", "#puzzle-solution"]) document.querySelector(id).disabled = true;
  }

  const playerColor = String(puzzle.fen).split(" ")[1] === "b" ? "b" : "w";
  setPuzzleFeedback("turn", `${sideName(playerColor)} to move`, `Find the best move for ${sideName(playerColor)}.`);
  if (puzzle.setupFen && puzzle.setupMove) {
    // Like chess.com: show the opponent's last move, then hand over the board.
    board.setPosition(puzzle.setupFen, { orientation: playerColor });
    board.setInteractive(false);
    pz.busy = true;
    window.setTimeout(() => {
      if (pz.puzzle !== puzzle) return;
      board.play(puzzle.setupMove);
      board.setInteractive(true);
      pz.busy = false;
    }, 550);
  } else {
    board.setPosition(puzzle.fen, { orientation: playerColor, lastMove: puzzle.lastMove || null });
    board.setInteractive(true);
  }
}

function expectedMove() {
  return pz.puzzle?.solutionMoves?.[pz.step] || null;
}

async function reportPuzzle(move, progress, { practice = false } = {}) {
  if (!pz.puzzle) return null;
  if (puzzlesOffline) return null; // offline practice: moves are checked on this device, rating is not changed
  try {
    return await api(`/api/puzzles/${encodeURIComponent(pz.puzzle.id)}/solve`, {
      method: "POST",
      body: JSON.stringify({ move, progressMoves: progress, practice }),
    });
  } catch (error) {
    if (!isOfflineError(error)) tell(error.message);
    return null;
  }
}

function showRatingDelta(before, result) {
  const deltaEl = document.querySelector("#puzzle-rating-delta");
  if (result?.daily && puzzleProfile) {
    puzzleProfile = { ...puzzleProfile, ...result.daily };
    renderPuzzleProfile();
    if (pz.mode === "daily") tell(`🔥 Daily streak: ${result.daily.dailyStreak} day${result.daily.dailyStreak === 1 ? "" : "s"}!`);
  }
  if (result?.profile && before !== null && pz.mode === "rated") {
    const delta = result.profile.rating - before;
    deltaEl.textContent = `${delta >= 0 ? "+" : ""}${delta}`;
    deltaEl.dataset.sign = delta >= 0 ? "up" : "down";
    puzzleProfile = result.profile;
    renderPuzzleProfile();
  } else {
    deltaEl.textContent = "";
  }
  document.querySelector("#puzzle-theme").textContent = pz.puzzle.theme || "";
  document.querySelector("#puzzle-result").classList.remove("hidden");
}

async function onPuzzleMove(from, to, promotion) {
  if (pz.busy || pz.solved || !pz.puzzle) return;
  const board = puzzleBoard;
  const expected = expectedMove();
  let uci = `${from}${to}`;
  if (promotion) uci += expected && expected.startsWith(uci) && expected.length === 5 ? expected[4] : promotion;
  const move = board.play(uci);
  if (!move) return;
  const isLastStep = pz.step >= pz.puzzle.solutionMoves.length - 1;
  const correct = uci === expected || (board.chess.in_checkmate() && isLastStep) ||
    (board.chess.in_checkmate() && expected);
  if (correct) {
    pz.played.push(uci);
    board.mark(to, "correct");
    if (board.chess.in_checkmate() || isLastStep) {
      await finishPuzzle(uci);
      return;
    }
    pz.step += 1;
    pz.hintLevel = 0;
    setPuzzleFeedback("correct", "Correct", "Keep going — find the next move.");
    const reply = expectedMove();
    if (reply) {
      pz.busy = true;
      board.setInteractive(false);
      window.setTimeout(() => {
        if (pz.puzzle?.solutionMoves[pz.step] !== reply) return;
        board.play(reply);
        pz.played.push(reply);
        pz.step += 1;
        pz.busy = false;
        board.setInteractive(true);
        setPuzzleFeedback("turn", `${sideName(board.turn)} to move`, "Your move. What's next?");
      }, 450);
    }
    return;
  }
  // Wrong move: show it briefly, then take it back.
  pz.busy = true;
  board.setInteractive(false);
  board.mark(to, "wrong");
  board.flashWrong(to);
  setPuzzleFeedback("wrong", "Incorrect", rush.active ? "Strike! On to the next one." : "That's not it. Try again, or use a hint.");
  if (!pz.reported && !rush.active) {
    pz.reported = true;
    pz.failed = true;
    const before = puzzleProfile?.rating ?? null;
    const result = await reportPuzzle(uci, [...pz.played], { practice: pz.mode !== "rated" });
    if (result?.profile && pz.mode === "rated") {
      const deltaEl = document.querySelector("#puzzle-rating-delta");
      const delta = result.profile.rating - before;
      deltaEl.textContent = `${delta}`;
      deltaEl.dataset.sign = "down";
      document.querySelector("#puzzle-theme").textContent = "";
      document.querySelector("#puzzle-result").classList.remove("hidden");
      puzzleProfile = result.profile;
      renderPuzzleProfile();
    }
  }
  pz.failed = true;
  document.querySelector("#puzzle-retry").disabled = false;
  if (rush.active) {
    rush.strikes += 1;
    updateRushHud();
    window.setTimeout(() => (rush.strikes >= 3 ? endRush() : nextRushPuzzle()), 800);
    return;
  }
  window.setTimeout(() => {
    board.undo();
    board.clearMarks();
    board.setInteractive(true);
    pz.busy = false;
  }, 650);
}

async function finishPuzzle(finalMove) {
  pz.solved = true;
  pz.busy = false;
  puzzleBoard.setInteractive(false);
  document.querySelector("#puzzle-hint").disabled = true;
  document.querySelector("#puzzle-solution").disabled = true;
  document.querySelector("#puzzle-retry").disabled = false;
  document.querySelector("#puzzle-next").classList.toggle("hidden", rush.active);
  document.querySelector("#puzzle-next").textContent = pz.mode === "daily" ? "Back to puzzle menu" : "Next puzzle";
  if (rush.active) {
    rush.solved += 1;
    updateRushHud();
    setPuzzleFeedback("solved", "Solved", "Nice! Next puzzle coming up.");
    window.setTimeout(nextRushPuzzle, 600);
    return;
  }
  const clean = !pz.failed && pz.hintLevel === 0;
  setPuzzleFeedback("solved", clean ? "Solved!" : "Solved", clean
    ? "Great job — you found the whole line."
    : "You got there. Hints and mistakes don't earn rating points.");
  const before = puzzleProfile?.rating ?? null;
  const progress = pz.played.slice(0, -1);
  const result = await reportPuzzle(finalMove, progress, { practice: !clean || pz.mode !== "rated" });
  showRatingDelta(clean ? before : null, result);
}

function puzzleHint() {
  const expected = expectedMove();
  if (!expected || pz.solved || pz.busy) return;
  pz.hintLevel += 1;
  puzzleBoard.mark(expected.slice(0, 2), "hint");
  if (pz.hintLevel >= 2) {
    puzzleBoard.mark(expected.slice(2, 4), "hint");
    setPuzzleFeedback("info", "Hint", "Move the highlighted piece to the highlighted square.");
  } else {
    setPuzzleFeedback("info", "Hint", pz.puzzle.hint || "Look at the highlighted piece.");
  }
}

function puzzleRetry() {
  if (!pz.puzzle) return;
  const puzzle = pz.puzzle;
  const failed = pz.failed || pz.solved;
  startPuzzle(puzzle, pz.mode);
  pz.failed = failed;
  pz.reported = pz.reported || failed;
  if (failed) setPuzzleFeedback("turn", `${sideName(String(puzzle.fen).split(" ")[1])} to move`, "Practice attempt — rating won't change.");
}

async function puzzleSolution() {
  if (!pz.puzzle || pz.solved) return;
  pz.failed = true;
  pz.busy = true;
  puzzleBoard.setInteractive(false);
  puzzleBoard.clearMarks();
  setPuzzleFeedback("info", "Solution", "Watch the winning line.");
  if (!pz.reported && pz.mode === "rated") {
    pz.reported = true;
    const wrong = puzzleBoard.chess.moves({ verbose: true })
      .map((move) => `${move.from}${move.to}${move.promotion || ""}`)
      .find((uci) => uci !== expectedMove());
    if (wrong) {
      const result = await reportPuzzle(wrong, [...pz.played]);
      if (result?.profile) { puzzleProfile = result.profile; renderPuzzleProfile(); }
    }
  }
  const remaining = pz.puzzle.solutionMoves.slice(pz.step);
  for (const uci of remaining) {
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    if (!pz.puzzle) return;
    puzzleBoard.play(uci);
    pz.step += 1;
  }
  pz.solved = true;
  pz.busy = false;
  document.querySelector("#puzzle-hint").disabled = true;
  document.querySelector("#puzzle-solution").disabled = true;
  document.querySelector("#puzzle-retry").disabled = false;
  document.querySelector("#puzzle-next").textContent = "Next puzzle";
  setPuzzleFeedback("info", "Solution shown", "Try it yourself with Retry, or move on.");
  document.querySelector("#puzzle-theme").textContent = pz.puzzle.theme || "";
  document.querySelector("#puzzle-rating-delta").textContent = "";
  document.querySelector("#puzzle-result").classList.remove("hidden");
}

function nextPuzzle() {
  if (pz.mode === "daily") { showPuzzleModes(); return; }
  startPuzzle(pickRatedPuzzle(), "rated");
}

function setPuzzleMode(mode) {
  stopRush();
  if (mode === "daily" && puzzleDaily) startPuzzle(puzzleDaily, "daily");
  else if (mode === "rated" && puzzleLibrary.length) startPuzzle(pickRatedPuzzle(), "rated");
  else if (mode === "rush") prepareRush();
}

/* Puzzle Rush */
function updateRushHud() {
  const minutes = Math.floor(rush.seconds / 60);
  const seconds = String(rush.seconds % 60).padStart(2, "0");
  document.querySelector("#puzzle-rush-time").textContent = `${minutes}:${seconds}`;
  document.querySelector("#puzzle-rush-score").textContent = String(rush.solved);
  document.querySelector("#puzzle-rush-strikes").textContent =
    `${"✕ ".repeat(rush.strikes)}${"○ ".repeat(Math.max(0, 3 - rush.strikes))}`.trim();
}

function rushBest() {
  try { return Number(localStorage.getItem("chessRushBest")) || 0; } catch (_error) { return 0; }
}

function prepareRush() {
  rush.seconds = 300; rush.strikes = 0; rush.solved = 0;
  updateRushHud();
  document.querySelector("#puzzle-rush-banner").classList.remove("hidden");
  const sorted = [...puzzleLibrary].sort((a, b) => a.rating - b.rating);
  startPuzzle(sorted[0], "rush");
  puzzleBoard.setInteractive(false);
  document.querySelector("#puzzle-rush-start").classList.remove("hidden");
  document.querySelector("#puzzle-rush-start").textContent = "Start rush";
  document.querySelector("#puzzle-next").classList.add("hidden");
  const best = rushBest();
  setPuzzleFeedback("turn", "Puzzle Rush", `Solve as many as you can in 5 minutes. Puzzles get harder as you go. Three wrong moves and it's over.${best ? ` Your best: ${best}.` : ""}`);
}

// Difficulty climbs with every solve: ~1000 at the start, up to ~2200, with mate-in-1s dropped quickly.
function rushTarget() {
  const base = Math.max(1000, Math.min(1400, (puzzleProfile?.rating ?? 800) - 100));
  return Math.min(2200, base + rush.solved * 55);
}

function pickRushPuzzle() {
  const target = rushTarget();
  let pool = puzzleLibrary.filter((p) => !rush.seen.has(p.id));
  if (!pool.length) { rush.seen.clear(); pool = [...puzzleLibrary]; }
  {
    const harder = pool.filter((p) => !/^Mate in 1$/.test(p.theme));
    if (harder.length > 20) pool = harder;
  }
  const near = pool.sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target)).slice(0, 10);
  const puzzle = near[Math.floor(Math.random() * near.length)];
  rush.seen.add(puzzle.id);
  return puzzle;
}

function startRush() {
  rush.active = true;
  rush.seconds = 300; rush.strikes = 0; rush.solved = 0;
  rush.seen = new Set();
  document.querySelector("#puzzle-rush-start").classList.add("hidden");
  updateRushHud();
  clearInterval(rush.timer);
  rush.timer = setInterval(() => {
    rush.seconds -= 1;
    updateRushHud();
    if (rush.seconds <= 0) endRush();
  }, 1000);
  nextRushPuzzle();
}

function nextRushPuzzle() {
  if (!rush.active) return;
  const puzzle = pickRushPuzzle();
  if (!puzzle) { endRush(); return; }
  startPuzzle(puzzle, "rush");
  document.querySelector("#puzzle-rush-banner").classList.remove("hidden");
}

function endRush() {
  if (!rush.active) return;
  rush.active = false;
  clearInterval(rush.timer);
  puzzleBoard.setInteractive(false);
  pz.busy = true;
  const previousBest = rushBest();
  const record = rush.solved > previousBest;
  if (record) { try { localStorage.setItem("chessRushBest", String(rush.solved)); } catch (_error) { /* ignore */ } }
  setPuzzleFeedback("solved", `Rush over — ${rush.solved} solved`,
    `${record ? "New personal best! " : previousBest ? `Best: ${previousBest}. ` : ""}${rush.strikes >= 3 ? "Three strikes." : "Time's up!"} Ready for another run?`);
  const start = document.querySelector("#puzzle-rush-start");
  start.textContent = "Play again";
  start.classList.remove("hidden");
  for (const id of ["#puzzle-hint", "#puzzle-retry", "#puzzle-solution"]) document.querySelector(id).disabled = true;
}

function stopRush() {
  rush.active = false;
  clearInterval(rush.timer);
  document.querySelector("#puzzle-rush-banner")?.classList.add("hidden");
}

function setLobbyView(view) {
  if (view !== "puzzles") stopRush();
  activeView = view;
  document.querySelector("#home-content").classList.toggle("hidden", view !== "home");
  document.querySelector("#global-chat-panel").classList.toggle("hidden", view !== "chat");
  document.querySelector("#shop-panel").classList.toggle("hidden", view !== "shop");
  document.querySelector("#puzzles-panel").classList.toggle("hidden", view !== "puzzles");
  document.querySelector("#lessons-panel").classList.toggle("hidden", view !== "lessons");
  document.querySelector("#bots-panel").classList.toggle("hidden", view !== "bots");
  document.querySelector("#mates-panel").classList.toggle("hidden", view !== "mates");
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
  } else if (view === "lessons") {
    void loadLessons();
  } else if (view === "mates") {
    renderMates();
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
      note.textContent = "A unique constellation is drawn across your board each game.";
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
      }, true, friend);
      const row = friends.lastElementChild;
      const profile = document.createElement("a");
      profile.className = "button";
      profile.href = `/member/${encodeURIComponent(friend.username)}`;
      profile.textContent = "Profile";
      row.insertBefore(profile, row.lastElementChild);
      if (friend.liveRoom) {
        const watch = document.createElement("a");
        watch.className = "button";
        watch.href = `/play?room=${encodeURIComponent(friend.liveRoom)}&spectate=1`;
        watch.textContent = "Watch";
        row.insertBefore(watch, row.lastElementChild);
      }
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

document.querySelector("#share-invite").addEventListener("click", async () => {
  if (!inviteUrl) return;
  if (navigator.share) {
    try { await navigator.share({ title: "Play me at chess", text: "I challenge you to a game of chess:", url: inviteUrl }); } catch { /* cancelled */ }
    return;
  }
  const text = encodeURIComponent(`I challenge you to a game of chess: ${inviteUrl}`);
  window.open(`https://wa.me/?text=${text}`, "_blank", "noopener");
});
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

// Inside the Android app: remember sign-ins by default and hide the download card.
if (/ChessLarpApp/.test(navigator.userAgent)) {
  document.querySelector("#remember-input").checked = true;
  document.querySelector("#app-download").hidden = true;
}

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
        remember: document.querySelector("#remember-input").checked,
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

/* ---------- Bots & coaches ---------- */
let selectedBotElo = 200;

function renderBotRosters() {
  const { personas, avatarUrl } = window.BotPersonas;
  for (const [containerId, role] of [["#bot-roster", "bot"], ["#coach-roster", "coach"]]) {
    const container = document.querySelector(containerId);
    container.replaceChildren();
    for (const [elo, persona] of Object.entries(personas)) {
      if (persona.role !== role) continue;
      const label = document.createElement("label");
      label.className = `bt-option${role === "coach" ? " coach" : ""}`;
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "bot-opponent";
      input.value = elo;
      input.checked = Number(elo) === selectedBotElo;
      input.addEventListener("change", () => selectBot(Number(elo)));
      const card = document.createElement("span");
      card.className = "bt-card";
      const img = document.createElement("img");
      img.src = avatarUrl(persona);
      img.alt = "";
      img.width = 56;
      img.height = 56;
      const text = document.createElement("span");
      const name = document.createElement("b");
      name.textContent = persona.name;
      const meta = document.createElement("small");
      meta.textContent = `${elo} · ${persona.level}`;
      text.append(name, meta);
      card.append(img, text);
      label.append(input, card);
      container.append(label);
    }
  }
}

function selectBot(elo) {
  const persona = window.BotPersonas.get(elo);
  if (!persona) return;
  selectedBotElo = elo;
  const avatar = document.querySelector("#bot-detail-avatar");
  avatar.src = window.BotPersonas.avatarUrl(persona);
  avatar.alt = persona.name;
  document.querySelector("#bot-detail-name").textContent = persona.name;
  document.querySelector("#bot-detail-rating").textContent = String(elo);
  document.querySelector("#bot-detail-role").textContent = persona.role === "coach" ? "Coach" : "Bot";
  document.querySelector("#bot-detail-role").dataset.role = persona.role;
  document.querySelector("#bot-detail-style").textContent = persona.style;
  document.querySelector("#bot-detail-bio").textContent = persona.bio;
  const bubble = document.querySelector("#bot-detail-greeting");
  bubble.textContent = window.BotPersonas.pick(persona.greeting);
  bubble.parentElement.classList.remove("bt-bubble-pop");
  void bubble.parentElement.offsetWidth;
  bubble.parentElement.classList.add("bt-bubble-pop");
  const playButton = document.querySelector("#play-bot");
  playButton.textContent = `Play ${persona.name}`;
  playButton.setAttribute("aria-label", persona.role === "coach" ? `Start a coaching game with ${persona.name}` : `Start a game against ${persona.name}`);
}

renderBotRosters();
selectBot(selectedBotElo);

document.querySelector("#play-bot").addEventListener("click", async (event) => {
  const playButton = event.currentTarget;
  playButton.disabled = true;
  try {
    const game = await api("/api/bot-games", {
      method: "POST",
      body: JSON.stringify({
        botElo: selectedBotElo,
        timeControl: document.querySelector("#bot-time-control").value,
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

function stopMatchmakingTimer() {
  if (matchmakingTimer) clearInterval(matchmakingTimer);
  matchmakingTimer = null;
}

function goToMatch(result) {
  stopMatchmakingTimer();
  tell(`Matched with ${result.opponentName}.`);
  window.location.href = `/play?room=${encodeURIComponent(result.roomCode)}`;
}

function searchingLabel(result) {
  const parts = [`Searching · ±${result.rangeWidth}`];
  if (result.othersSearching) parts.push(`${result.othersSearching} in queue`);
  return parts.join(" · ");
}

let matchmakingPolling = false;
async function pollMatchmaking() {
  if (matchmakingPolling) return;
  matchmakingPolling = true;
  try {
    const result = await api("/api/matchmaking/status");
    if (!matchmakingTimer) return;
    const button = document.querySelector("#quick-match");
    if (result.status === "matched") {
      goToMatch(result);
    } else if (result.status === "idle") {
      stopMatchmakingTimer();
      button.textContent = "Quick match";
      button.disabled = false;
    } else {
      button.textContent = searchingLabel(result);
    }
  } catch (error) {
    tell(error.message);
  } finally {
    matchmakingPolling = false;
  }
}

document.querySelector("#quick-match").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (matchmakingTimer) {
    stopMatchmakingTimer();
    const cancelled = await api("/api/matchmaking/cancel", { method: "POST", body: "{}" });
    if (cancelled.status === "matched") {
      goToMatch(cancelled);
      return;
    }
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
    button.textContent = searchingLabel(result);
    matchmakingTimer = window.setInterval(pollMatchmaking, 1000);
  } catch (error) {
    tell(error.message);
    button.disabled = false;
  }
});

document.querySelector("#create-room").addEventListener("click", async () => {
  try {
    const room = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify({ timeControl: document.querySelector("#time-control").value, variant: document.querySelector("#variant").value }),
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
document.querySelector("#mates-toggle").addEventListener("click", () => {
  setLobbyView("mates");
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
document.querySelector("#puzzle-hint").addEventListener("click", puzzleHint);
document.querySelector("#puzzle-retry").addEventListener("click", puzzleRetry);
document.querySelector("#puzzle-solution").addEventListener("click", () => { void puzzleSolution(); });
for (const card of document.querySelectorAll(".puzzle-mode-card")) {
  card.addEventListener("click", () => setPuzzleMode(card.dataset.puzzleMode));
}
document.querySelector("#puzzle-back").addEventListener("click", showPuzzleModes);
document.querySelector("#puzzle-next").addEventListener("click", nextPuzzle);
document.querySelector("#puzzle-rush-start").addEventListener("click", startRush);

/* ---------- Checkmates ---------- */
const MATE_CATALOG = [
  { id: "edit", name: "Edit", tag: "Beat drop", icon: "♬", desc: "Three punchy beats, a freeze and zoom punches, then the drop." },
  { id: "shatter", name: "Shatter", tag: "Classic", icon: "✧", desc: "The king breaks into shards." },
  { id: "fall", name: "Topple", tag: "Classic", icon: "↯", desc: "The king tips over and crashes down." },
  { id: "glitch", name: "Glitch", tag: "Classic", icon: "▚", desc: "RGB-split glitch-out with scanlines." },
  { id: "malevolent", name: "Malevolent Mate", tag: "Jujutsu Kaisen", icon: "⛩", desc: "Domain expansion: a blood-red shrine and a rain of cuts." },
  { id: "hollow", name: "Hollow Mate (Honored One)", tag: "Jujutsu Kaisen", icon: "◉", desc: "Blue and red orbs merge into a purple sphere that erases the king." },
  { id: "hollow-fired", name: "Hollow Mate (Fired)", tag: "Jujutsu Kaisen", icon: "✺", desc: "Skips the chant and fires the purple straight away." },
  { id: "titan", name: "Titan Mate", tag: "Attack on Titan", icon: "⚡", desc: "Heartbeats, transformation lightning, steam and thunder spears." },
  { id: "slayer", name: "Slayer Mate", tag: "Demon Slayer", usesPiece: true, icon: "♨", desc: "Taiko drums, water and flame ribbons spiralling together, twin slashes and Total Concentration." },
  { id: "revenant", name: "Revenant Mate", tag: "Original", icon: "✋", desc: "A whispered incantation, a glowing summoning ring, two shades answer, then a colossal stone hand rises and crushes the king." },
  { id: "off", name: "No animation", tag: "Off", icon: "∅", desc: "Skip the finisher and go straight to the result." },
];
let mateDemoBuilt = false;
let matePreviewing = false;
function buildMateDemo() {
  if (mateDemoBuilt) return;
  const frame = document.querySelector("#mate-demo");
  // a back-rank mate on a full 8x8 board, drawn with the Neo pieces like the real game
  const layout = Array(64).fill("");
  const put = (sq, code) => { layout[(8 - Number(sq[1])) * 8 + "abcdefgh".indexOf(sq[0])] = code; };
  put("a1", "wr"); put("g8", "bk"); put("f7", "bp"); put("g7", "bp"); put("h7", "bp");
  put("g1", "wk"); put("e2", "wp"); put("f2", "wp"); put("d5", "bq"); put("b6", "bp"); put("c3", "wn");
  layout.forEach((code, index) => {
    const sq = document.createElement("div");
    if (index === 0) sq.id = "mate-demo-mover";
    sq.className = `mate-demo-sq ${(Math.floor(index / 8) + index) % 2 ? "dark" : "light"}`;
    if (code) {
      const piece = document.createElement("span");
      piece.className = `piece ${code[0] === "w" ? "white" : "black"} skin-${code[0] === "w" ? "white" : "black"}-neo`;
      piece.dataset.piece = code;
      sq.append(piece);
      if (code === "bk") sq.id = "mate-demo-king";
    }
    frame.append(sq);
  });
  mateDemoBuilt = true;
}
// The finisher that plays is the winner's, so the server needs to know each player's pick.
function syncMateEffect(serverValue) {
  const local = readBoardPrefs().mateEffect;
  if (local && local !== serverValue) {
    void api("/api/mate-effect", { method: "POST", body: JSON.stringify({ effect: local }) }).catch(() => {});
  } else if (!local && serverValue) {
    try { localStorage.setItem("chessBoardSettings", JSON.stringify({ ...readBoardPrefs(), mateEffect: serverValue })); } catch (_error) { /* ignore */ }
  }
}
function setMateStyle(id) {
  void api("/api/mate-effect", { method: "POST", body: JSON.stringify({ effect: id }) }).catch(() => {});
  const prefs = readBoardPrefs();
  try { localStorage.setItem("chessBoardSettings", JSON.stringify({ ...prefs, mateEffect: id })); } catch (_error) { /* ignore */ }
  renderMates();
}
async function previewMate(id) {
  if (matePreviewing || !window.ChessMate || id === "off") return;
  const king = document.querySelector("#mate-demo-king");
  if (!king) return;
  matePreviewing = true;
  document.querySelectorAll(".mate-card button").forEach((b) => { b.disabled = true; });
  const prefs = { sound: true, ...readBoardPrefs() };
  // play the mating move first: Ra1-a8#
  const demo = document.querySelector("#mate-demo");
  const fromSq = demo.children[56], toSq = document.querySelector("#mate-demo-mover");
  const rook = fromSq.querySelector(".piece");
  if (rook && toSq) {
    const dx = toSq.getBoundingClientRect().left - fromSq.getBoundingClientRect().left;
    const dy = toSq.getBoundingClientRect().top - fromSq.getBoundingClientRect().top;
    rook.style.position = "relative"; rook.style.zIndex = "3";
    await rook.animate([{ transform: "none" }, { transform: `translate(${dx}px, ${dy}px)` }], { duration: 450, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
    toSq.append(rook); rook.getAnimations().forEach((a) => a.cancel()); rook.style.position = ""; rook.style.zIndex = "";
  }
  try {
    await window.ChessMate.play({
      style: id, sound: prefs.sound !== false, customSound: prefs.mateSound === "custom", winner: "You",
      kingSquareEl: king, moverSquareEl: document.querySelector("#mate-demo-mover"), kingCol: 6, boardFrame: document.querySelector("#mate-demo"),
    });
  } catch (_error) { /* ignore */ }
  if (rook && fromSq && !fromSq.contains(rook)) fromSq.append(rook);
  matePreviewing = false;
  document.querySelectorAll(".mate-card button").forEach((b) => { b.disabled = false; });
}
function renderMates() {
  buildMateDemo();
  const prefs = { mateEffect: "edit", ...readBoardPrefs() };
  const grid = document.querySelector("#mates-grid");
  grid.replaceChildren();
  for (const mate of MATE_CATALOG) {
    const card = document.createElement("article");
    card.className = `mate-card mate-card-${mate.id}${prefs.mateEffect === mate.id ? " equipped" : ""}`;
    const art = document.createElement("div");
    art.className = "mate-card-art";
    art.textContent = mate.icon;
    const copy = document.createElement("div");
    copy.className = "mate-card-copy";
    const title = document.createElement("strong");
    title.textContent = mate.name;
    const tag = document.createElement("span");
    tag.className = "mate-card-tag";
    tag.textContent = mate.tag;
    const desc = document.createElement("p");
    desc.textContent = mate.desc;
    copy.append(title, tag, desc);
    if (mate.usesPiece) {
      const chip = document.createElement("span");
      chip.className = "mate-card-piece";
      chip.textContent = "Uses the mating piece";
      copy.insertBefore(chip, desc);
    }
    const actions = document.createElement("div");
    actions.className = "mate-card-actions";
    if (mate.id !== "off") {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "button";
      preview.textContent = "Preview";
      preview.addEventListener("click", () => {
        document.querySelector("#mate-demo").scrollIntoView({ block: "center", behavior: "smooth" });
        window.setTimeout(() => { void previewMate(mate.id); }, 350);
      });
      actions.append(preview);
    }
    const use = document.createElement("button");
    use.type = "button";
    use.className = "button primary";
    use.textContent = prefs.mateEffect === mate.id ? "Equipped" : "Use";
    use.disabled = prefs.mateEffect === mate.id;
    use.addEventListener("click", () => setMateStyle(mate.id));
    actions.append(use);
    card.append(art, copy, actions);
    grid.append(card);
  }
  document.querySelector("#mates-custom-sound").checked = prefs.mateSound === "custom";
}
document.querySelector("#mates-custom-sound").addEventListener("change", (event) => {
  const prefs = readBoardPrefs();
  try { localStorage.setItem("chessBoardSettings", JSON.stringify({ ...prefs, mateSound: event.target.checked ? "custom" : "built-in" })); } catch (_error) { /* ignore */ }
});
/* ---------- Lessons ---------- */
let lessonData = null;
let lessonBoard = null;
const ls = { course: null, lesson: null, stepIndex: 0, done: false, busy: false, hints: 0 };

function lessonStorageKey() {
  return `chess-lessons:${signedInUser?.username || "guest"}`;
}

function lessonProgress() {
  try {
    return JSON.parse(window.localStorage.getItem(lessonStorageKey()) || "{}") || {};
  } catch {
    return {};
  }
}

function markLessonComplete(courseId, lessonId) {
  const progress = lessonProgress();
  progress[`${courseId}/${lessonId}`] = true;
  try {
    window.localStorage.setItem(lessonStorageKey(), JSON.stringify(progress));
  } catch {
    // Progress just won't persist in this browser.
  }
}

function courseCompletion(course) {
  const progress = lessonProgress();
  const done = course.lessons.filter((lesson) => progress[`${course.id}/${lesson.id}`]).length;
  return { done, total: course.lessons.length };
}

async function loadLessons() {
  if (!lessonData) {
    try {
      const response = await fetch("/lessons.json?v=1");
      lessonData = await response.json();
    } catch {
      tell("Lessons could not be loaded. Please try again.");
      return;
    }
  }
  showLessonCourses();
}

function showLessonCourses() {
  document.querySelector("#lesson-course").classList.add("hidden");
  document.querySelector("#lesson-player").classList.add("hidden");
  const grid = document.querySelector("#lesson-course-grid");
  grid.classList.remove("hidden");
  grid.replaceChildren();
  for (const course of lessonData.courses) {
    const { done, total } = courseCompletion(course);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "lesson-course-card";
    const icon = document.createElement("span");
    icon.className = "lesson-course-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = course.icon;
    const body = document.createElement("span");
    const title = document.createElement("b");
    title.textContent = course.title;
    const meta = document.createElement("small");
    meta.textContent = `${total} lessons · ${course.level}`;
    const bar = document.createElement("span");
    bar.className = "ls-progress-bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.round((done / total) * 100)}%`;
    bar.append(fill);
    const count = document.createElement("small");
    count.className = "ls-card-count";
    count.textContent = done === total ? "Completed ✓" : done ? `${done} of ${total} done` : course.summary;
    body.append(title, meta, bar, count);
    card.append(icon, body);
    card.addEventListener("click", () => openLessonCourse(course));
    grid.append(card);
  }
}

function openLessonCourse(course) {
  ls.course = course;
  document.querySelector("#lesson-course-grid").classList.add("hidden");
  document.querySelector("#lesson-player").classList.add("hidden");
  document.querySelector("#lesson-course").classList.remove("hidden");
  document.querySelector("#lesson-course-icon").textContent = course.icon;
  document.querySelector("#lesson-course-label").textContent = course.level.toUpperCase();
  document.querySelector("#lesson-course-title").textContent = course.title;
  document.querySelector("#lesson-course-summary").textContent = course.summary;
  const { done, total } = courseCompletion(course);
  document.querySelector("#lesson-course-bar").style.width = `${Math.round((done / total) * 100)}%`;
  document.querySelector("#lesson-course-count").textContent = `${done} / ${total} complete`;
  const progress = lessonProgress();
  const list = document.querySelector("#lesson-list");
  list.replaceChildren();
  const nextIndex = course.lessons.findIndex((lesson) => !progress[`${course.id}/${lesson.id}`]);
  course.lessons.forEach((lesson, index) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const complete = Boolean(progress[`${course.id}/${lesson.id}`]);
    button.className = `ls-item${complete ? " complete" : ""}${index === nextIndex ? " up-next" : ""}`;
    const number = document.createElement("span");
    number.className = "ls-item-number";
    number.textContent = complete ? "✓" : String(index + 1);
    const text = document.createElement("span");
    const title = document.createElement("b");
    title.textContent = lesson.title;
    const meta = document.createElement("small");
    const tasks = lesson.steps.filter((step) => step.task).length;
    meta.textContent = `${tasks} ${tasks === 1 ? "exercise" : "exercises"}${index === nextIndex ? " · Up next" : ""}`;
    text.append(title, meta);
    const action = document.createElement("span");
    action.className = "ls-item-action";
    action.textContent = complete ? "Replay" : "Start";
    button.append(number, text, action);
    button.addEventListener("click", () => startLesson(course, lesson));
    item.append(button);
    list.append(item);
  });
}

function ensureLessonBoard() {
  if (lessonBoard) return lessonBoard;
  lessonBoard = new MiniBoard(document.querySelector("#lesson-board"), {
    pieceSkin: puzzlePieceSkin,
    onMove: onLessonMove,
  });
  return lessonBoard;
}

function startLesson(course, lesson) {
  ls.course = course;
  ls.lesson = lesson;
  ls.stepIndex = 0;
  ensureLessonBoard().setSkin(puzzlePieceSkin);
  document.querySelector("#lesson-course").classList.add("hidden");
  document.querySelector("#lesson-player").classList.remove("hidden");
  document.querySelector("#lesson-player-course").textContent = course.title.toUpperCase();
  document.querySelector("#lesson-player-title").textContent = lesson.title;
  showLessonStep({ fresh: true });
}

function lessonStep() {
  return ls.lesson.steps[ls.stepIndex];
}

function setLessonFeedback(state, title, text) {
  const feedback = document.querySelector("#lesson-feedback");
  feedback.classList.toggle("hidden", !state);
  if (!state) return;
  feedback.dataset.state = state;
  const icons = { correct: "✓", wrong: "✕", solved: "★", info: "💡" };
  document.querySelector("#lesson-feedback-icon").textContent = icons[state] || "";
  document.querySelector("#lesson-feedback-title").textContent = title;
  document.querySelector("#lesson-feedback-text").textContent = text;
}

function showLessonStep({ fresh = false } = {}) {
  const step = lessonStep();
  const board = lessonBoard;
  ls.done = !step.task;
  ls.busy = false;
  ls.hints = 0;
  if (step.fen !== "auto") {
    board.setPosition(step.fen, { orientation: step.orientation || "w" });
  } else if (fresh) {
    // Restarting mid-lesson: rewind to the last fixed position.
    let index = ls.stepIndex;
    while (index > 0 && ls.lesson.steps[index].fen === "auto") index -= 1;
    ls.stepIndex = index;
    showLessonStep();
    return;
  } else {
    board.clearMarks();
    if (step.orientation) board.orientation = step.orientation;
  }
  board.setInteractive(Boolean(step.task));
  const total = ls.lesson.steps.length;
  document.querySelector("#lesson-step-count").textContent = `Step ${ls.stepIndex + 1} of ${total}`;
  const dots = document.querySelector("#lesson-step-dots");
  dots.replaceChildren(...ls.lesson.steps.map((_, index) => {
    const dot = document.createElement("i");
    if (index < ls.stepIndex) dot.className = "done";
    if (index === ls.stepIndex) dot.className = "current";
    return dot;
  }));
  document.querySelector("#lesson-text").textContent = step.text;
  setLessonFeedback(null);
  document.querySelector("#lesson-hint").disabled = !step.task;
  document.querySelector("#lesson-reset").disabled = !step.task;
  updateLessonNextButton();
}

function updateLessonNextButton() {
  const next = document.querySelector("#lesson-next");
  const last = ls.stepIndex >= ls.lesson.steps.length - 1;
  next.disabled = !ls.done || ls.busy;
  next.textContent = !ls.done ? "Make your move" : last ? "Finish lesson" : "Continue";
}

function lessonMoveAccepted(task, move, board) {
  if (task.moves?.includes(move.uci)) return true;
  if (task.mate) return board.chess.in_checkmate();
  if (task.approach) {
    const distance = (square) => Math.max(
      Math.abs("abcdefgh".indexOf(square[0]) - "abcdefgh".indexOf(task.approach[0])),
      Math.abs(Number(square[1]) - Number(task.approach[1])),
    );
    return move.piece === "k" && distance(move.to) < distance(move.from);
  }
  return false;
}

async function onLessonMove(from, to, promotion) {
  const step = lessonStep();
  if (!step.task || ls.done || ls.busy) return;
  const board = lessonBoard;
  const played = board.play(`${from}${to}${promotion || ""}`);
  if (!played) return;
  const uci = `${played.from}${played.to}${played.promotion || ""}`;
  if (!lessonMoveAccepted(step.task, { uci, piece: played.piece, from: played.from, to: played.to }, board)) {
    ls.busy = true;
    board.setInteractive(false);
    board.mark(to, "wrong");
    board.flashWrong(to);
    setLessonFeedback("wrong", "Not quite", "That move doesn't do the job. Read the tip again, or try a hint.");
    window.setTimeout(() => {
      board.undo();
      board.clearMarks();
      board.setInteractive(true);
      ls.busy = false;
    }, 700);
    return;
  }
  board.mark(to, "correct");
  board.setInteractive(false);
  ls.done = true;
  setLessonFeedback("correct", board.chess.in_checkmate() ? "Checkmate!" : "Well done", step.success || "Correct.");
  if (step.reply) {
    ls.busy = true;
    updateLessonNextButton();
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    const reply = step.reply === "auto"
      ? (() => {
        const moves = board.chess.moves({ verbose: true });
        const move = moves[Math.floor(Math.random() * moves.length)];
        return move ? `${move.from}${move.to}${move.promotion || ""}` : null;
      })()
      : step.reply;
    if (reply) board.play(reply);
    ls.busy = false;
  }
  updateLessonNextButton();
}

function nextLessonStep() {
  if (!ls.done) return;
  if (ls.stepIndex < ls.lesson.steps.length - 1) {
    ls.stepIndex += 1;
    showLessonStep();
    return;
  }
  markLessonComplete(ls.course.id, ls.lesson.id);
  const index = ls.course.lessons.indexOf(ls.lesson);
  const following = ls.course.lessons[index + 1];
  if (following) {
    tell(`Lesson complete: ${ls.lesson.title}.`);
    startLesson(ls.course, following);
  } else {
    tell(`Course complete: ${ls.course.title}!`);
    openLessonCourse(ls.course);
  }
}

function lessonHint() {
  const step = lessonStep();
  if (!step.task || ls.done) return;
  ls.hints += 1;
  const squares = step.task.hint || [];
  const shown = ls.hints === 1 ? squares.slice(0, 1) : squares;
  for (const square of shown) lessonBoard.mark(square, "hint");
  setLessonFeedback("info", "Hint", step.task.mate
    ? "Look for a check that leaves the king no square to run to."
    : shown.length > 1 ? "Move from the first highlighted square to the second." : "Start with the highlighted square.");
}

function lessonReset() {
  if (!ls.lesson) return;
  showLessonStep({ fresh: true });
}

document.querySelector("#lesson-course-back").addEventListener("click", showLessonCourses);
document.querySelector("#lesson-exit").addEventListener("click", () => openLessonCourse(ls.course));
document.querySelector("#lesson-next").addEventListener("click", nextLessonStep);
document.querySelector("#lesson-hint").addEventListener("click", lessonHint);
document.querySelector("#lesson-reset").addEventListener("click", lessonReset);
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

/* The download card is only for Android phones that are not already using the app. */
const inAndroidApp = /ChessLarpApp/.test(navigator.userAgent);
// "Desktop site" mode hides "Android" from the user agent, so also ask the platform hint.
const onAndroidBrowser = !inAndroidApp && (/Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android");
if (inAndroidApp) document.querySelector("#download-menu")?.classList.add("hidden");
function hideAppDownload() {
  const card = document.querySelector("#app-download");
  if (card) card.hidden = true;
}
const isStandalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
const onIos = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (isStandalone) document.querySelector("#download-menu")?.classList.add("hidden");
if (onIos && !isStandalone) {
  // iPhone/iPad: no APK, so the card points to the Add-to-Home-Screen (PWA) steps instead.
  const card = document.querySelector("#app-download");
  card.querySelector(".eyebrow").textContent = "IPHONE & IPAD APP";
  card.querySelector("#app-download-title").textContent = "Add Chess to your Home Screen";
  card.querySelector(".app-download-text p").textContent = "Opens full-screen and works offline. Takes ten seconds.";
  const link = card.querySelector("#app-download-link");
  link.removeAttribute("download");
  link.href = "/download";
  link.lastChild.textContent = "Show me how";
  card.querySelector(".app-download-actions small").textContent = "";
}
function appCardAllowed() {
  try { if (localStorage.getItem("chessLarpAppInstalled") === "1") return false; } catch (_error) { /* ignore */ }
  return onAndroidBrowser || (onIos && !isStandalone);
}
hideAppDownload();
document.querySelector("#app-already")?.addEventListener("click", () => {
  try { localStorage.setItem("chessLarpAppInstalled", "1"); } catch (_error) { /* ignore */ }
  hideAppDownload();
});
document.querySelector("#app-download-link")?.addEventListener("click", () => {
  // Assume it gets installed once they download it; the app itself confirms it on first sign-in.
  try { localStorage.setItem("chessLarpAppInstalled", "1"); } catch (_error) { /* ignore */ }
  window.setTimeout(hideAppDownload, 1500);
});

api("/api/session")
  .then(({ user }) => {
    if (/ChessLarpApp/.test(navigator.userAgent)) {
      try { localStorage.setItem("chessLarpAppInstalled", "1"); } catch (_error) { /* ignore */ }
      if (user) void api("/api/app/installed", { method: "POST", body: "{}" }).catch(() => {});
    }
    if (appCardAllowed()) document.querySelector("#app-download").hidden = false;
    if (user) syncMateEffect(user.mateEffect);
    return Promise.resolve(setAccountView(user)).then(() => {
      // "New game" after a match comes back here and searches again straight away.
      const wanted = new URLSearchParams(window.location.search).get("quickmatch");
      if (wanted && user) {
        history.replaceState(null, "", "/");
        const select = document.querySelector("#time-control");
        if ([...select.options].some((option) => option.value === wanted)) select.value = wanted;
        document.querySelector("#quick-match").click();
      }
    });
  })
  .catch((error) => tell(error.message));
void loadLiveMatches();
window.setInterval(loadLiveMatches, 5000);

// Leave the queue when the page closes so nobody gets paired with an empty seat.
window.addEventListener("pagehide", () => {
  if (matchmakingTimer && navigator.sendBeacon) {
    navigator.sendBeacon("/api/matchmaking/cancel", new Blob(["{}"], { type: "application/json" }));
  }
});

// Notification taps from the Android app land on /#puzzles.
if (window.location.hash === "#puzzles") {
  window.setTimeout(() => document.querySelector("#puzzles-toggle")?.click(), 400);
}

/* ---------- Settings, email and password reset ---------- */
const settingsModal = document.querySelector("#settings-modal");
function say(id, text, good = false) {
  const el = document.querySelector(id);
  el.textContent = text || "";
  el.classList.toggle("good", Boolean(text) && good);
  el.classList.toggle("bad", Boolean(text) && !good);
}
function readBoardPrefs() {
  try { return JSON.parse(localStorage.getItem("chessBoardSettings") || "{}"); } catch (_error) { return {}; }
}
async function refreshAccountSettings() {
  const signedIn = Boolean(signedInUser);
  document.querySelector("#settings-account").classList.toggle("hidden", !signedIn);
  document.querySelector("#settings-signin-note").classList.toggle("hidden", signedIn);
  if (!signedIn) return;
  try {
    const info = await api("/api/account");
    const status = document.querySelector("#email-status");
    if (!info.email) status.textContent = "No email on this account yet. Add one so you can reset your password.";
    else if (info.emailVerified) status.textContent = `${info.email} is confirmed. Password reset emails go here.`;
    else status.textContent = `${info.email} is waiting to be confirmed.${info.emailConfigured ? "" : " This server cannot send email yet."}`;
    document.querySelector("#email-input").value = info.email || "";
    document.querySelector("#email-resend").classList.toggle("hidden", !(info.email && !info.emailVerified && info.emailConfigured));
    document.querySelector("#email-remove").classList.toggle("hidden", !info.email);
  } catch (error) { say("#settings-message", error.message); }
}
const SETTING_DEFAULTS = { theme: null, premoves: "multiple", coordinates: true, highlights: true, autoflip: true,
  sound: true, voice: true, animations: true, mateEffect: "edit", mateSound: "built-in" };
function fillSettingsForm() {
  const prefs = { ...SETTING_DEFAULTS, ...readBoardPrefs() };
  document.querySelector("#ls-theme").value = window.ChessTheme ? window.ChessTheme.current() : "light";
  const radio = document.querySelector(`input[name="ls-premove"][value="${prefs.premoves}"]`);
  if (radio) radio.checked = true;
  ["coordinates", "highlights", "autoflip", "sound", "voice", "animations"].forEach((key) => {
    document.querySelector(`#ls-${key}`).checked = prefs[key] !== false;
  });
}
document.querySelector("#settings-toggle").addEventListener("click", () => {
  document.querySelector(".feature-menu")?.removeAttribute("open");
  fillSettingsForm();
  say("#settings-message", "");
  settingsModal.classList.remove("hidden");
  void refreshAccountSettings();
});
document.querySelector("#save-settings").addEventListener("click", () => {
  const next = {
    ...readBoardPrefs(),
    theme: document.querySelector("#ls-theme").value,
    premoves: document.querySelector('input[name="ls-premove"]:checked')?.value || "multiple",
    coordinates: document.querySelector("#ls-coordinates").checked,
    highlights: document.querySelector("#ls-highlights").checked,
    autoflip: document.querySelector("#ls-autoflip").checked,
    sound: document.querySelector("#ls-sound").checked,
    voice: document.querySelector("#ls-voice").checked,
    animations: document.querySelector("#ls-animations").checked,
  };
  try { localStorage.setItem("chessBoardSettings", JSON.stringify(next)); } catch (_error) { /* ignore */ }
  if (window.ChessTheme) window.ChessTheme.apply(next.theme);
  say("#settings-message", "Settings saved.", true);
});
document.querySelector("#close-settings").addEventListener("click", () => settingsModal.classList.add("hidden"));
settingsModal.addEventListener("click", (event) => { if (event.target === settingsModal) settingsModal.classList.add("hidden"); });

document.querySelector("#email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/account/email", { method: "POST", body: JSON.stringify({
      email: document.querySelector("#email-input").value, password: document.querySelector("#email-password").value }) });
    document.querySelector("#email-password").value = "";
    say("#settings-message", result.message, true);
    void refreshAccountSettings();
  } catch (error) { say("#settings-message", error.message); }
});
document.querySelector("#email-resend").addEventListener("click", async () => {
  try { say("#settings-message", (await api("/api/account/email/resend", { method: "POST", body: "{}" })).message, true); }
  catch (error) { say("#settings-message", error.message); }
});
document.querySelector("#email-remove").addEventListener("click", async () => {
  const password = document.querySelector("#email-password").value;
  if (!password) { say("#settings-message", "Type your password above to remove the email."); return; }
  try {
    say("#settings-message", (await api("/api/account/email/remove", { method: "POST", body: JSON.stringify({ password }) })).message, true);
    document.querySelector("#email-password").value = "";
    void refreshAccountSettings();
  } catch (error) { say("#settings-message", error.message); }
});
document.querySelector("#password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/account/password", { method: "POST", body: JSON.stringify({
      password: document.querySelector("#pw-current").value, newPassword: document.querySelector("#pw-new").value }) });
    document.querySelector("#pw-current").value = "";
    document.querySelector("#pw-new").value = "";
    say("#settings-message", result.message, true);
  } catch (error) { say("#settings-message", error.message); }
});

const forgotModal = document.querySelector("#forgot-modal");
document.querySelector("#forgot-open").addEventListener("click", () => {
  say("#forgot-message", "");
  document.querySelector("#forgot-input").value = document.querySelector("#username-input").value;
  forgotModal.classList.remove("hidden");
});
document.querySelector("#close-forgot").addEventListener("click", () => forgotModal.classList.add("hidden"));
document.querySelector("#forgot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/password/forgot", { method: "POST", body: JSON.stringify({ identifier: document.querySelector("#forgot-input").value }) });
    say("#forgot-message", result.message, true);
  } catch (error) { say("#forgot-message", error.message); }
});

// Landing from an email link: reset form, or a confirmation result.
(() => {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  if (window.location.pathname === "/reset-password" && token) {
    const modal = document.querySelector("#reset-modal");
    modal.classList.remove("hidden");
    document.querySelector("#reset-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const result = await api("/api/password/reset", { method: "POST", body: JSON.stringify({ token, password: document.querySelector("#reset-input").value }) });
        say("#reset-message", result.message, true);
        window.setTimeout(() => { window.location.href = "/"; }, 1800);
      } catch (error) { say("#reset-message", error.message); }
    });
  } else if (params.get("email") === "verified") {
    tell("Email confirmed. You can now reset your password by email.");
  } else if (params.get("email") === "invalid") {
    tell("That confirmation link is invalid or has expired. Send a new one from Settings.");
  }
})();


// ---- bottom tab bar (phones): mirrors the menu buttons ----
(() => {
  const tabs = document.querySelector("#bottom-tabs");
  const menu = document.querySelector("#feature-menu");
  if (!tabs || !menu) return;
  const buttons = [...tabs.querySelectorAll("button")];
  const mark = (id) => buttons.forEach((b) => b.classList.toggle("on", b.dataset.tabTarget === id));
  tabs.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const target = button.dataset.tabTarget;
    if (target === "more") {
      menu.open = !menu.open;
      return;
    }
    menu.open = false;
    document.querySelector(`#${target}`)?.click();
    mark(target);
    window.scrollTo({ top: 0 });
  });
  document.addEventListener("click", (event) => {
    if (menu.open && !event.target.closest("#feature-menu") && !event.target.closest("#bottom-tabs")) menu.open = false;
  });
  // Choosing something from the "More" sheet closes it.
  menu.querySelector(".feature-menu-popover")?.addEventListener("click", (event) => {
    if (event.target.closest("button, a")) setTimeout(() => { menu.open = false; }, 0);
  });
})();
