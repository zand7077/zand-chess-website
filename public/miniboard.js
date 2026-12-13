/* Shared interactive board for puzzles and lessons.
 * Mirrors the game board (public/app.js): click or drag to move, a dot on
 * every empty legal square, a ring on every legal destination, the selected
 * square outlined, the last move tinted and a king in check shown in red.
 * Depends on the vendored chess.js (window.Chess). */
(function () {
  const FILES = "abcdefgh";
  const SVG_SKINS = { spatial: "spatial", chessnut: "chessnut", golden: "fantasy" };

  function pieceImage(skin, code) {
    const folder = SVG_SKINS[skin];
    if (folder) return `/skins/${folder}/${code[0]}${code[1].toUpperCase()}.svg`;
    return `/skins/neo/${code}.png`;
  }

  class MiniBoard {
    constructor(element, options = {}) {
      this.element = element;
      this.onMove = options.onMove || (() => false);
      this.pieceSkin = options.pieceSkin || "neo";
      this.orientation = "w";
      this.interactive = true;
      this.chess = new window.Chess();
      this.selected = null;
      this.lastMove = null;
      this.marks = new Map();
      this.drag = null;
      this.squares = new Map();
      this.build();
    }

    build() {
      this.element.classList.add("mb-board");
      this.element.replaceChildren();
      for (let index = 0; index < 64; index += 1) {
        const square = document.createElement("button");
        square.type = "button";
        square.className = "mb-square";
        const rank = document.createElement("span");
        rank.className = "mb-coord mb-rank";
        const file = document.createElement("span");
        file.className = "mb-coord mb-file";
        const dot = document.createElement("span");
        dot.className = "mb-dot";
        const piece = document.createElement("span");
        piece.className = "mb-piece";
        square.append(rank, file, dot, piece);
        square.addEventListener("click", () => {
          if (this.suppressClick) { this.suppressClick = false; return; }
          this.handleClick(square.dataset.square);
        });
        this.element.append(square);
      }
      this.element.addEventListener("pointerdown", (event) => this.pointerDown(event));
      this.element.addEventListener("pointermove", (event) => this.pointerMove(event), { passive: false });
      this.element.addEventListener("pointerup", (event) => this.pointerUp(event));
      this.element.addEventListener("pointercancel", () => this.cancelDrag());
    }

    setSkin(skin) {
      this.pieceSkin = skin || "neo";
      this.render();
    }

    setPosition(fen, { lastMove = null, orientation, animate = null } = {}) {
      this.chess.load(fen);
      this.lastMove = lastMove;
      this.selected = null;
      this.marks.clear();
      if (orientation) this.orientation = orientation;
      this.render();
      if (animate) this.animate(animate.from, animate.to);
    }

    get fen() { return this.chess.fen(); }
    get turn() { return this.chess.turn(); }

    setInteractive(value) {
      this.interactive = value;
      if (!value) this.selected = null;
      this.element.classList.toggle("mb-locked", !value);
      this.render();
    }

    mark(square, kind) {
      if (kind) this.marks.set(square, kind); else this.marks.delete(square);
      this.render();
    }

    clearMarks() {
      this.marks.clear();
      this.render();
    }

    /* Plays a move on the board without asking onMove (opponent replies). */
    play(uci, { animate = true } = {}) {
      const move = this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
      if (!move) return null;
      this.lastMove = { from: move.from, to: move.to };
      this.selected = null;
      this.marks.clear();
      this.render();
      if (animate) this.animate(move.from, move.to);
      try { window.ChessSfx?.play(window.ChessSfx.forSan(move.san)); } catch (_error) { /* optional */ }
      return move;
    }

    undo() {
      this.chess.undo();
      const history = this.chess.history({ verbose: true });
      const last = history[history.length - 1];
      this.lastMove = last ? { from: last.from, to: last.to } : null;
      this.render();
    }

    flashWrong(squareName) {
      const square = this.squares.get(squareName);
      if (!square) return;
      try { window.ChessSfx?.play("wrong"); } catch (_error) { /* optional */ }
      square.classList.remove("mb-wrong");
      void square.offsetWidth;
      square.classList.add("mb-wrong");
    }

    pieceAt(name) {
      const piece = this.chess.get(name);
      return piece ? `${piece.color}${piece.type}` : null;
    }

    legalTargets(from) {
      return this.chess.moves({ square: from, verbose: true }).map((move) => move.to);
    }

    ownsPiece(name) {
      const piece = this.chess.get(name);
      return Boolean(piece && piece.color === this.chess.turn());
    }

    async attempt(from, to) {
      if (!this.interactive) return;
      const moves = this.chess.moves({ square: from, verbose: true }).filter((move) => move.to === to);
      if (!moves.length) {
        this.selected = null;
        this.render();
        return;
      }
      const promotion = moves.some((move) => move.promotion) ? "q" : undefined;
      this.selected = null;
      this.render();
      await this.onMove(from, to, promotion);
    }

    handleClick(name) {
      if (!this.interactive || !name) return;
      if (!this.selected) {
        if (this.ownsPiece(name)) { this.selected = name; this.render(); try { window.ChessSfx?.play("select"); } catch (_error) { /* optional */ } }
        return;
      }
      if (this.ownsPiece(name)) {
        this.selected = name === this.selected ? null : name;
        this.render();
        if (this.selected) { try { window.ChessSfx?.play("select"); } catch (_error) { /* optional */ } }
        return;
      }
      void this.attempt(this.selected, name);
    }

    pointerDown(event) {
      if (event.button !== 0 || !this.interactive) return;
      const square = event.target.closest(".mb-square");
      if (!square || !this.ownsPiece(square.dataset.square)) return;
      this.drag = {
        pointerId: event.pointerId,
        from: square.dataset.square,
        startX: event.clientX,
        startY: event.clientY,
        started: false,
        ghost: null,
        target: null,
      };
      square.setPointerCapture(event.pointerId);
    }

    pointerMove(event) {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.started) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
        drag.started = true;
        this.selected = drag.from;
        const size = this.squares.get(drag.from).getBoundingClientRect().width;
        const ghost = document.createElement("div");
        ghost.className = "mb-drag-ghost";
        ghost.style.width = `${size}px`;
        ghost.style.height = `${size}px`;
        ghost.style.backgroundImage = `url("${pieceImage(this.pieceSkin, this.pieceAt(drag.from))}")`;
        document.body.append(ghost);
        drag.ghost = ghost;
        this.render();
      }
      event.preventDefault();
      drag.ghost.style.left = `${event.clientX}px`;
      drag.ghost.style.top = `${event.clientY}px`;
      const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest(".mb-square");
      const target = hovered && this.element.contains(hovered) ? hovered.dataset.square : null;
      if (target !== drag.target) {
        drag.target = target;
        this.render();
      }
    }

    pointerUp(event) {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.started) { this.drag = null; return; }
      this.suppressClick = true;
      window.setTimeout(() => { this.suppressClick = false; }, 0);
      const { from, target } = drag;
      this.cancelDrag();
      if (target && target !== from) void this.attempt(from, target);
      else { this.selected = from; this.render(); }
    }

    cancelDrag() {
      this.drag?.ghost?.remove();
      this.drag = null;
      this.render();
    }

    animate(from, to) {
      const target = this.squares.get(to);
      const source = this.squares.get(from);
      if (!target || !source || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const piece = target.querySelector(".mb-piece");
      const a = source.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      piece.style.transition = "none";
      piece.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px)`;
      piece.style.zIndex = "5";
      void piece.offsetWidth;
      piece.style.transition = "transform .22s cubic-bezier(.2,.8,.2,1)";
      piece.style.transform = "";
      window.setTimeout(() => { piece.style.zIndex = ""; piece.style.transition = ""; }, 240);
    }

    render() {
      const source = this.drag?.started ? this.drag.from : this.selected;
      const targets = new Set(source && this.interactive ? this.legalTargets(source) : []);
      const checkSquare = this.chess.in_check()
        ? this.chess.SQUARES.find((name) => {
          const piece = this.chess.get(name);
          return piece && piece.type === "k" && piece.color === this.chess.turn();
        })
        : null;
      const squares = [...this.element.querySelectorAll(".mb-square")];
      this.squares.clear();
      squares.forEach((square, index) => {
        const displayRow = Math.floor(index / 8);
        const displayCol = index % 8;
        const row = this.orientation === "w" ? displayRow : 7 - displayRow;
        const col = this.orientation === "w" ? displayCol : 7 - displayCol;
        const name = `${FILES[col]}${8 - row}`;
        this.squares.set(name, square);
        square.dataset.square = name;
        const code = this.pieceAt(name);
        const classes = ["mb-square", (row + col) % 2 === 0 ? "light" : "dark"];
        if (this.lastMove && (this.lastMove.from === name || this.lastMove.to === name)) classes.push("last-move");
        if (this.selected === name) classes.push("selected");
        if (targets.has(name)) classes.push("capture-target");
        if (checkSquare === name) classes.push("check");
        if (this.drag?.started && this.drag.from === name) classes.push("drag-origin");
        if (this.drag?.started && this.drag.target === name && this.drag.target !== this.drag.from) classes.push("drag-target");
        const markKind = this.marks.get(name);
        if (markKind) classes.push(`mark-${markKind}`);
        square.className = classes.join(" ");
        const [rank, file, dot, piece] = square.children;
        rank.textContent = String(8 - row);
        rank.hidden = displayCol !== 0;
        file.textContent = FILES[col];
        file.hidden = displayRow !== 7;
        dot.hidden = !targets.has(name) || Boolean(code);
        piece.dataset.piece = code || "";
        piece.style.backgroundImage = code ? `url("${pieceImage(this.pieceSkin, code)}")` : "";
        square.setAttribute("aria-label", `${code ? `${code[0] === "w" ? "White" : "Black"} ${code[1]}` : "Empty"} ${name}`);
      });
    }
  }

  window.MiniBoard = MiniBoard;
})();
