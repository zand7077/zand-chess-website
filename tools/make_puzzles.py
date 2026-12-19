"""Turns the raw output of tools/gen_puzzles.py (JSON lines) into puzzles_generated.json.

Usage: python3 tools/make_puzzles.py raw1.jsonl raw2.jsonl > puzzles_generated.json
Every puzzle was found by Stockfish, which also verified that the solution line is forced
(mate in 2-4, or a clearly winning tactic where the first move is the only good one).
"""
import json, random, sys, chess

random.seed(7)
seen, out = set(), []
for path in sys.argv[1:]:
    for line in open(path):
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if r["fen"] in seen:
            continue
        board = chess.Board(r["fen"])
        sol = r["solutionMoves"]
        ok = True
        for uci in sol:  # re-verify that every move is legal and mates end in checkmate
            mv = chess.Move.from_uci(uci)
            if mv not in board.legal_moves:
                ok = False
                break
            board.push(mv)
        if not ok:
            continue
        themes = r["themes"]
        mate = any(t.startswith("Mate in") for t in themes)
        if mate and not board.is_checkmate():
            continue
        if mate and int(themes[0].split()[-1]) > 4:
            continue
        seen.add(r["fen"])
        mine = (len(sol) + 1) // 2
        rating = 900 + 70 * min(r["depth"], 13) + 110 * (mine - 1) + random.randint(-50, 50)
        rating = max(900, min(2300, rating))
        diff = "Easy" if rating < 1200 else "Medium" if rating < 1800 else "Hard"
        hint = (f"There is a forced mate — look for checks and moves that leave the king no squares."
                if mate else "A forcing move wins material here. Check every capture, check and threat.")
        out.append({
            "id": "gen-%04d" % (len(out) + 1),
            "title": f"{themes[0]} · {diff}",
            "theme": ", ".join(themes),
            "difficulty": diff,
            "rating": rating,
            "fen": r["fen"],
            "solutionMoves": sol,
            "solution": " ".join(sol),
            "hint": hint,
            "setupFen": r["setupFen"],
            "setupMove": r["setupMove"],
        })
random.shuffle(out)
for i, p in enumerate(out):
    p["id"] = "gen-%04d" % (i + 1)
json.dump(out, sys.stdout, separators=(",", ":"))
