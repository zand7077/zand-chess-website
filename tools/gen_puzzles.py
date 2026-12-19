import chess, chess.engine, random, json, sys, time
ENGINE = ["node", "/home/claude/zand-chess-website/public/engine/stockfish-19-lite-single.js"]
seed = int(sys.argv[1]); out = sys.argv[2]; budget = float(sys.argv[3])
random.seed(seed)
eng = chess.engine.SimpleEngine.popen_uci(ENGINE)
VAL = {chess.PAWN:1, chess.KNIGHT:3, chess.BISHOP:3, chess.ROOK:5, chess.QUEEN:9}
def mat(b, c):
    return sum(VAL.get(p.piece_type,0) for p in b.piece_map().values() if p.color==c)
def cp(info, color):
    return info["score"].pov(color)
def pick_move(board, blunder):
    infos = eng.analyse(board, chess.engine.Limit(depth=6), multipv=6)
    infos = [i for i in infos if i.get("pv")]
    best = cp(infos[0], board.turn).score(mate_score=10000)
    lim = 300 if blunder else 90
    ok = [i for i in infos if best - cp(i, board.turn).score(mate_score=10000) <= lim]
    return random.choice(ok)["pv"][0]
def classify(board, pv):
    b = board.copy(); mover = board.turn
    for m in pv: b.push(m)
    themes = []
    if b.is_checkmate():
        last = pv[-1]; ksq = b.king(not (len(pv)%2==1) if False else b.turn)
        themes.append(f"Mate in {(len(pv)+1)//2}")
        bb = board.copy()
        for m in pv[:-1]: bb.push(m)
        piece = bb.piece_at(last.from_square)
        ksq = b.king(b.turn)
        rank = chess.square_rank(ksq)
        if piece and piece.piece_type == chess.KNIGHT and all(b.piece_at(s) and b.piece_at(s).color == b.turn for s in b.attacks(ksq) if s != ksq) :
            themes.append("Smothered mate")
        elif rank in (0,7) and piece and piece.piece_type in (chess.ROOK, chess.QUEEN) and chess.square_rank(last.to_square) == rank:
            themes.append("Back-rank mate")
    else:
        themes.append("Win material")
    if any(m.promotion for m in pv[::2]): themes.append("Promotion")
    return themes
def found_depth(board, target, maxd=12):
    first = None
    best_at = {}
    with eng.analysis(board, chess.engine.Limit(depth=maxd)) as a:
        for info in a:
            if "pv" in info and "depth" in info: best_at[info["depth"]] = info["pv"][0]
    d = 0
    for k in sorted(best_at):
        if best_at[k] != target: d = k
    return d + 1
def try_position(parent, setup_move, board):
    mover = board.turn
    infos = eng.analyse(board, chess.engine.Limit(depth=9), multipv=2)
    if len(infos) < 2 or not infos[0].get("pv"): return None
    s0 = cp(infos[0], mover); s1 = cp(infos[1], mover)
    m0 = s0.mate(); v0 = s0.score(mate_score=10000); v1 = s1.score(mate_score=10000)
    cand_mate = m0 is not None and 2 <= m0 <= 4
    cand_tac = m0 is None and v0 >= 250 and v0 - v1 >= 220
    if not (cand_mate or cand_tac): return None
    if cand_mate and s1.mate() is not None and s1.mate() <= m0 + 1 and v1 >= 9000: return None
    # parent eval (opponent to move before their move) must not be already lost for them by a lot
    pinf = eng.analyse(parent, chess.engine.Limit(depth=7))
    pe = cp(pinf, mover).score(mate_score=10000)
    if pe > 150 and cand_tac: return None
    # deep verify, walk the line
    b = board.copy(); sol = []
    plies = (2*m0-1) if cand_mate else 5
    for k in range(plies):
        if b.is_game_over(): break
        if b.turn == mover:
            r = eng.analyse(b, chess.engine.Limit(depth=12), multipv=2)
            if not r[0].get("pv"): return None
            a = cp(r[0], mover)
            if cand_mate:
                if a.mate() is None or a.mate() > m0 - (k//2): return None
                if len(r) > 1 and cp(r[1], mover).mate() is not None and cp(r[1], mover).mate() <= a.mate() and k == 0: pass
            else:
                if a.score(mate_score=10000) < 200: return None
                if len(r) > 1 and a.score(mate_score=10000) - cp(r[1], mover).score(mate_score=10000) < 150: 
                    if k == 0: return None
                    break
            sol.append(r[0]["pv"][0]); b.push(r[0]["pv"][0])
        else:
            r = eng.analyse(b, chess.engine.Limit(depth=12))
            if not r.get("pv"): break
            sol.append(r["pv"][0]); b.push(r["pv"][0])
        if cand_mate and b.is_checkmate(): break
    if cand_mate:
        if not b.is_checkmate(): return None
    else:
        if len(sol) % 2 == 0: sol = sol[:-1]
        if len(sol) < 1: return None
        bb = board.copy()
        for m in sol: bb.push(m)
        if mat(bb, mover) - mat(bb, not mover) - (mat(board, mover) - mat(board, not mover)) < 2 and not bb.is_checkmate():
            # material swing too small
            if not any(m.promotion for m in sol): return None
        if bb.is_check() is False and len(sol) % 2 == 1 and bb.turn != mover:
            pass
    fd = found_depth(board, sol[0], 12)
    return sol, fd, m0
done = set(); n = 0; t0 = time.time()
f = open(out, "a")
while time.time() - t0 < budget:
    board = chess.Board()
    for _ in range(random.randint(4, 9)):
        if board.is_game_over(): break
        board.push(random.choice(list(board.legal_moves)) if random.random() < .4 else pick_move(board, False))
    hist = []
    while not board.is_game_over() and board.fullmove_number < 45 and time.time() - t0 < budget:
        parent = board.copy()
        mv = pick_move(board, random.random() < .18)
        board.push(mv)
        if board.fullmove_number >= 8 and not board.is_game_over() and len(board.piece_map()) > 6:
            key = board.board_fen() + str(board.turn)
            if key in done: continue
            res = try_position(parent, mv, board)
            if res:
                sol, fd, m0 = res; done.add(key)
                th = classify(board, sol)
                bb = board.copy()
                solutionMoves = [m.uci() for m in sol]
                rec = {"fen": board.fen(), "setupFen": parent.fen(), "setupMove": mv.uci(), "solutionMoves": solutionMoves,
                       "themes": th, "depth": fd, "mate": m0}
                f.write(json.dumps(rec) + "\n"); f.flush(); n += 1
print("done", n)
eng.quit()
