from __future__ import annotations

import base64
import hashlib
import hmac
import smtplib
import sys
from email.message import EmailMessage
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict
import bz2
import io
import zstandard
import chess.pgn
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import chess
import chess.variant
from openings import book_opening
from flask import Blueprint, Flask, current_app, g, jsonify, redirect, request, send_file, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash


ROOT = Path(__file__).resolve().parent
bp = Blueprint("chess", __name__)
ROOM_CODE = re.compile(r"^[A-Z2-9]{8}$")
PRESENCE_TIMEOUT_MS = 5000
USERNAME = re.compile(r"^[A-Za-z0-9_]{3,20}$")
PIECE_VALUES = {"p": 1.0, "n": 3.2, "b": 3.3, "r": 5.0, "q": 9.0}
TIME_CONTROLS = {
    "bullet_1_0": {"label": "Bullet · 1+0", "seconds": 60, "increment": 0},
    "bullet_2_1": {"label": "Bullet · 2+1", "seconds": 120, "increment": 1},
    "blitz_3_0": {"label": "Blitz · 3+0", "seconds": 180, "increment": 0},
    "blitz_3_2": {"label": "Blitz · 3+2", "seconds": 180, "increment": 2},
    "blitz_5_0": {"label": "Blitz · 5+0", "seconds": 300, "increment": 0},
    "rapid_10_0": {"label": "Rapid · 10+0", "seconds": 600, "increment": 0},
    "rapid_15_10": {"label": "Rapid · 15+10", "seconds": 900, "increment": 10},
}
MATCH_BOT_ELOS = {200, 400, 1000, 1200, 1600, 1800}  # stand-ins when matchmaking finds nobody
BOT_ELOS = MATCH_BOT_ELOS | {2400, 2800, 2830}
BOT_PROFILES = {
    200: ("Ben", "Beginner bot"),
    400: ("Coach Rowan", "Coach bot"),
    1000: ("Mia", "Intermediate bot"),
    1200: ("Coach Ava", "Coach bot"),
    1600: ("Karti", "Character bot"),
    1800: ("Coach Magnus", "Coach bot"),
    2400: ("Levy Rozman", "Master-level bot"),
    2800: ("Hikaru Nakamura", "Grandmaster-level bot"),
    2830: ("Magnus Carlsen", "Grandmaster-level bot"),
}
PUZZLES = (
    {
        "id": "back-rank-f1",
        "title": "Back-Rank Mate",
        "theme": "Mate in 1",
        "difficulty": "Easy",
        "rating": 800,
        "fen": "7k/6pp/8/8/8/8/6PP/5RK1 w - - 0 1",
        "solution": "f1f8",
        "hint": "Bring the rook to the eighth rank.",
    },
    {
        "id": "fools-mate",
        "title": "Classic Queen Mate",
        "theme": "Mate in 1",
        "difficulty": "Easy",
        "rating": 850,
        "fen": "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2",
        "solution": "d8h4",
        "hint": "The queen can attack down the h4-e1 diagonal.",
    },
)

def load_offline_puzzles() -> tuple[dict[str, Any], ...]:
    """Verified mate puzzles used when the Lichess library can't be downloaded."""
    path = Path(__file__).resolve().parent / "puzzles_offline.json"
    try:
        return tuple(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return ()


def load_generated_puzzles() -> tuple[dict[str, Any], ...]:
    """Engine-verified mate-in-2..4 and tactics puzzles (see tools/make_puzzles.py)."""
    path = Path(__file__).resolve().parent / "puzzles_generated.json"
    try:
        return tuple(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return ()


PUZZLES = PUZZLES + load_offline_puzzles() + load_generated_puzzles()
PUZZLE_LIBRARY_CACHE: list[dict[str, Any]] = []
PUZZLE_DAILY_CACHE: dict[str, dict[str, Any]] = {}


def puzzle_legal_moves(fen: str) -> list[str]:
    try:
        board = chess.Board(fen)
        return [move.uci() for move in board.legal_moves]
    except ValueError:
        return []


def improved_puzzle_title(theme_text: str, rating: int) -> str:
    themes = [part.strip().replace("-", " ").title() for part in theme_text.split(",") if part.strip()]
    primary = themes[0] if themes else "Tactical"
    if primary.lower() in {"mate", "mate in 1", "mate in 2"}:
        label = primary
    elif "mate" in primary.lower():
        label = f"{primary} Finish"
    else:
        label = f"{primary} Pattern"
    difficulty = "Easy" if rating < 1200 else "Medium" if rating < 1800 else "Advanced"
    return f"{label} · {difficulty}"


def fetch_live_daily_puzzle() -> dict[str, Any] | None:
    today = datetime.now(timezone.utc).date().isoformat()
    if today in PUZZLE_DAILY_CACHE:
        return PUZZLE_DAILY_CACHE[today]
    sources = (
        ("lichess", "https://lichess.org/api/puzzle/daily"),
        ("chesscom", "https://api.chess.com/pub/puzzle"),
    )
    for source, url in sources:
        try:
            with urllib.request.urlopen(url, timeout=4) as response:
                data = json.loads(response.read().decode("utf-8"))
            if source == "lichess":
                puzzle = data["puzzle"]
                puzzle_id = f"live-{puzzle['id']}"
                fen = puzzle["fen"]
                solution = puzzle["solution"]
                title = improved_puzzle_title(", ".join(puzzle["themes"][:3]), int(puzzle["rating"]))
                rating = int(puzzle["rating"])
                themes = ", ".join(puzzle["themes"][:3]) or "Tactics"
            else:
                puzzle_id = f"chesscom-{today}"
                fen = data["fen"]
                solution = []
                pgn = data.get("pgn", "")
                try:
                    game = chess.pgn.read_game(io.StringIO(pgn))
                    if game is not None:
                        board = game.board()
                        for move in game.mainline_moves():
                            solution.append(move.uci())
                            board.push(move)
                except (ValueError, AttributeError):
                    pass
                title = "Daily Combination"
                rating = 1200
                themes = "Daily tactic"
            normalized = {
                "id": puzzle_id,
                "title": title,
                "theme": themes,
                "difficulty": "Daily",
                "rating": rating,
                "fen": fen,
                "solutionMoves": solution,
                "solution": " ".join(solution),
                "hint": "Look for the forcing move: check, capture, or threat.",
            }
            PUZZLE_DAILY_CACHE[today] = normalized
            return normalized
        except (urllib.error.URLError, TimeoutError, KeyError, json.JSONDecodeError):
            continue
    return None


def load_lichess_puzzle_library(limit: int = 500) -> list[dict[str, Any]]:
    if PUZZLE_LIBRARY_CACHE:
        return PUZZLE_LIBRARY_CACHE[:limit]
    url = "https://database.lichess.org/lichess_db_puzzle.csv.zst"
    try:
        with urllib.request.urlopen(url, timeout=12) as response:
            decompressor = zstandard.ZstdDecompressor()
            text = ""
            count = 0
            with decompressor.stream_reader(response) as reader:
                while count < limit:
                    chunk = reader.read(64 * 1024)
                    if not chunk:
                        break
                    text += chunk.decode("utf-8", "ignore")
                    lines = text.split("\n")
                    text = lines.pop()
                    for line in lines:
                        if not line or line.startswith("PuzzleId"):
                            continue
                        fields = line.split(",")
                        if len(fields) < 8:
                            continue
                        puzzle_id, fen, moves, rating, _deviation, _popularity, _plays, themes = fields[:8]
                        solution_moves = moves.strip().split()
                        if not fen or not solution_moves:
                            continue
                        numeric_rating = int(rating) if rating.isdigit() else 800
                        theme_text = themes.replace(" ", ", ")
                        normalized_fen = fen
                        normalized_moves = solution_moves
                        setup_move = None
                        if solution_moves:
                            try:
                                puzzle_board = chess.Board(fen)
                                opponent_move = chess.Move.from_uci(solution_moves[0])
                                if opponent_move in puzzle_board.legal_moves:
                                    puzzle_board.push(opponent_move)
                                    normalized_fen = puzzle_board.fen()
                                    normalized_moves = solution_moves[1:]
                                    setup_move = solution_moves[0]
                            except (ValueError, IndexError):
                                pass
                        PUZZLE_LIBRARY_CACHE.append({
                            "id": f"library-{puzzle_id}",
                            "title": improved_puzzle_title(theme_text or "Tactics", numeric_rating),
                            "theme": theme_text or "Tactics",
                            "difficulty": "Easy" if numeric_rating < 1200 else "Medium" if numeric_rating < 1800 else "Hard",
                            "rating": numeric_rating,
                            "fen": normalized_fen,
                            "solutionMoves": normalized_moves,
                            "solution": " ".join(normalized_moves),
                            "hint": "Find the forcing move and calculate every reply.",
                            "setupFen": fen if setup_move else None,
                            "setupMove": setup_move,
                        })
                        count += 1
                        if count >= limit:
                            break
    except (urllib.error.URLError, TimeoutError, OSError, EOFError):
        pass
    return PUZZLE_LIBRARY_CACHE[:limit]
DAILY_COIN_REWARD = 200
BOT_GAME_COIN_REWARDS = {
    200: {"win": 10, "draw": 5, "loss": 3},
    400: {"win": 12, "draw": 6, "loss": 4},
    1000: {"win": 20, "draw": 10, "loss": 6},
    1200: {"win": 24, "draw": 12, "loss": 7},
    1600: {"win": 35, "draw": 18, "loss": 10},
    1800: {"win": 40, "draw": 20, "loss": 12},
    2400: {"win": 60, "draw": 30, "loss": 15},
    2800: {"win": 80, "draw": 40, "loss": 18},
    2830: {"win": 80, "draw": 40, "loss": 18},
}
BOT_GAME_DAILY_CAP = 60
PLAYER_GAME_DAILY_CAP = 250
MIN_REWARDED_GAME_PLIES = 8
OWNER_USERNAME = "zand"
SHOP_SKINS = {
    "board": (
        {"id": "classic", "name": "Stone & Slate", "price": 0},
        {"id": "grove", "name": "Moss Grove", "price": 100},
        {"id": "lagoon", "name": "Blue Lagoon", "price": 100},
        {"id": "copper", "name": "Copper Field", "price": 100},
        {"id": "amethyst", "name": "Amethyst", "price": 100},
        {"id": "midnight", "name": "Midnight", "price": 100},
        {"id": "rosewood", "name": "Rosewood", "price": 100},
        {"id": "monochrome", "name": "Monochrome", "price": 100},
        {"id": "nebula", "name": "Celestial Atlas", "price": 500},
        {"id": "obsidian", "name": "Obsidian Court", "price": 500},
        {"id": "inferno", "name": "Inferno", "price": 500},
        {"id": "frost", "name": "Frostbound", "price": 500},
        {"id": "dynasty", "name": "Jade Dynasty", "price": 500},
    ),
    "piece": (
        {"id": "neo", "name": "Neo", "price": 0},
        {"id": "ivory", "name": "Gilded Ivory", "price": 100},
        {"id": "onyx", "name": "Onyx & Pearl", "price": 100},
        {"id": "jade", "name": "Jade", "price": 100},
        {"id": "sapphire", "name": "Sapphire", "price": 100},
        {"id": "rose", "name": "Rose Quartz", "price": 100},
        {"id": "spatial", "name": "Spatial", "price": 500},
        {"id": "chessnut", "name": "Chessnut", "price": 500},
    ),
}
OWNER_SPECIAL_SKINS = (
    {"id": "golden", "name": "Golden Sovereign", "price": 0},
)


def bot_display_name(elo: int) -> str:
    if elo in (400, 1200, 1800):
        name, _kind = BOT_PROFILES[elo]
        return f"{name} ({elo} Elo)"
    if elo in (2400, 2800, 2830):
        return f"{BOT_PROFILES[elo][0]} ({elo})"
    if elo == 1600:
        return "Karti"
    if elo == 200:
        return "Beginner"
    return f"Stockfish ({elo} Elo)"


class DatabaseIntegrityError(Exception):
    pass


class DatabaseConnection:
    def __init__(self, connection, backend: str) -> None:
        self.connection = connection
        self.backend = backend

    def execute(self, query: str, parameters: tuple = ()):
        if self.backend == "sqlite":
            try:
                return self.connection.execute(query, parameters)
            except sqlite3.IntegrityError as exception:
                raise DatabaseIntegrityError from exception

        ignore_conflict = bool(re.search(r"INSERT\s+OR\s+IGNORE\s+INTO", query, re.IGNORECASE))
        query = re.sub(
            r"([A-Za-z_.]+)\s*=\s*\?\s+COLLATE NOCASE",
            r"LOWER(\1) = LOWER(?)",
            query,
            flags=re.IGNORECASE,
        )
        query = re.sub(
            r"([A-Za-z_.]+)\s+COLLATE NOCASE",
            r"LOWER(\1)",
            query,
            flags=re.IGNORECASE,
        )
        query = query.replace("?", "%s")
        if self.backend == "postgres":
            query = re.sub(
                r"INSERT\s+OR\s+IGNORE\s+INTO",
                "INSERT INTO",
                query,
                flags=re.IGNORECASE,
            )
            if ignore_conflict:
                query = query.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
            query = re.sub(r"BEGIN\s+IMMEDIATE", "BEGIN", query, flags=re.IGNORECASE)
            import psycopg

            try:
                return self.connection.execute(query, parameters)
            except psycopg.IntegrityError as exception:
                raise DatabaseIntegrityError from exception

        if self.backend == "mysql":
            query = re.sub(
                r"INSERT\s+OR\s+IGNORE\s+INTO",
                "INSERT IGNORE INTO",
                query,
                flags=re.IGNORECASE,
            )
            query = re.sub(r"BEGIN\s+IMMEDIATE", "BEGIN", query, flags=re.IGNORECASE)
            import pymysql

            try:
                cursor = self.connection.cursor()
                cursor.execute(query, parameters)
                return cursor
            except pymysql.err.IntegrityError as exception:
                raise DatabaseIntegrityError from exception

        raise RuntimeError(f"Unsupported database backend: {self.backend}")

    def commit(self) -> None:
        self.connection.commit()

    def rollback(self) -> None:
        self.connection.rollback()

    def close(self) -> None:
        self.connection.close()


def connect_database(backend: str, config: dict[str, Any]) -> DatabaseConnection:
    if backend == "sqlite":
        connection = sqlite3.connect(config["DATABASE"], timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return DatabaseConnection(connection, backend)
    if backend == "postgres":
        import psycopg
        from psycopg.rows import dict_row

        ca_file = config.get("DB_SSL_CA")
        ssl_options = (
            {"sslmode": "verify-full", "sslrootcert": ca_file}
            if ca_file else {"sslmode": "require"}
        )
        connection = psycopg.connect(
            host=config["DB_HOST"],
            port=int(config["DB_PORT"]),
            dbname=config["DB_NAME"],
            user=config["DB_USERNAME"],
            password=config["DB_PASSWORD"],
            **ssl_options,
            row_factory=dict_row,
            connect_timeout=10,
        )
        return DatabaseConnection(connection, backend)
    if backend == "mysql":
        import pymysql
        from pymysql.cursors import DictCursor

        connection = pymysql.connect(
            host=config["DB_HOST"],
            port=int(config["DB_PORT"]),
            database=config["DB_NAME"],
            user=config["DB_USERNAME"],
            password=config["DB_PASSWORD"],
            charset="utf8mb4",
            cursorclass=DictCursor,
            connect_timeout=10,
            ssl_disabled=False,
            ssl_ca=config.get("DB_SSL_CA"),
            ssl_verify_cert=bool(config.get("DB_SSL_CA")),
            ssl_verify_identity=bool(config.get("DB_SSL_CA")),
        )
        return DatabaseConnection(connection, backend)
    raise RuntimeError(f"Unsupported database backend: {backend}")


REMEMBER_ME_LIFETIME = timedelta(days=30)


def persistent_secret_key() -> str:
    """Return CHESS_SECRET_KEY, or a key saved next to the app.

    Without a stable key every restart invalidates all session cookies, which
    signs everyone out (and would make "Keep me signed in" useless)."""
    configured = os.environ.get("CHESS_SECRET_KEY")
    if configured:
        return configured
    key_path = Path(os.environ.get("CHESS_SECRET_KEY_FILE", ROOT / ".secret_key"))
    try:
        existing = key_path.read_text(encoding="utf-8").strip()
        if len(existing) >= 32:
            return existing
    except OSError:
        pass
    key = secrets.token_hex(32)
    try:
        key_path.write_text(key, encoding="utf-8")
        key_path.chmod(0o600)
    except OSError:
        pass  # Read-only filesystem: fall back to a per-process key.
    return key


def start_session(user_id: int, remember: bool) -> None:
    session.clear()
    session.permanent = remember
    session["user_id"] = user_id


def load_env_file() -> None:
    """Read KEY=value lines from a .env file next to app.py (real environment variables win)."""
    try:
        text = (ROOT / ".env").read_text(encoding="utf-8")
    except OSError:
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key.strip(), value)



# ------------------------------ Admin console ------------------------------

@bp.get("/admin/")
def admin_page():
    return send_from_directory(ROOT / "public", "admin.html")


def require_admin():
    if session.get("admin_authenticated") is not True:
        return jsonify(error="Administrator sign-in required."), 401
    return None


@bp.post("/api/admin/login")
def admin_login():
    configured = os.environ.get("CHESS_ADMIN_PASSWORD", "")
    supplied = json_body().get("password")
    if not configured or not isinstance(supplied, str) or not hmac.compare_digest(supplied, configured):
        return jsonify(error="Incorrect administrator password."), 401
    session["admin_authenticated"] = True
    session.permanent = True
    return jsonify(ok=True)


@bp.post("/api/admin/logout")
def admin_logout():
    session.pop("admin_authenticated", None)
    return jsonify(ok=True)


@bp.get("/api/admin/overview")
def admin_overview():
    failure = require_admin()
    if failure: return failure
    games = database().execute("""
        SELECT g.room_code, g.status, g.time_control, g.result, g.created_at,
               g.white_time_ms, g.black_time_ms, g.clock_started_at,
               w.username AS white_name, b.username AS black_name,
               g.moves_json
        FROM games g
        LEFT JOIN users w ON w.id = g.white_user_id
        LEFT JOIN users b ON b.id = g.black_user_id
        ORDER BY g.id DESC LIMIT 200
    """).fetchall()
    return jsonify(
        games=[{
            "roomId": r["room_code"], "status": r["status"], "timeControl": r["time_control"],
            "result": r["result"], "createdAt": str(r["created_at"]),
            "white": r["white_name"] or "Guest", "black": r["black_name"] or "Guest",
            "whiteTimeMs": r["white_time_ms"], "blackTimeMs": r["black_time_ms"],
            "paused": r["clock_started_at"] is not None and r["clock_started_at"] <= 0,
            "blocked": [x[7:] for x in json.loads(r["moves_json"]) if isinstance(x, str) and x.startswith("@BLOCK:")]
        } for r in games]
    )


@bp.get("/api/admin/accounts")
def admin_accounts():
    failure = require_admin()
    if failure: return failure
    rows = database().execute("SELECT * FROM users ORDER BY id DESC LIMIT 500").fetchall()
    safe = []
    for row in rows:
        item = {k: row[k] for k in row.keys() if k not in ("password_hash",)}
        safe.append(item)
    return jsonify(accounts=safe)


@bp.post("/api/admin/accounts/<int:user_id>")
def admin_update_account(user_id: int):
    failure = require_admin()
    if failure: return failure
    body = json_body()
    allowed = {
        "username": ("username", 20), "email": ("email", 254),
        "country": ("country", 80), "bio": ("bio", 500),
        "rating": ("rating", 100000),
        "bullet_rating": ("bullet_rating", 100000), "blitz_rating": ("blitz_rating", 100000),
        "rapid_rating": ("rapid_rating", 100000), "coins": ("coins", 1000000000),
    }
    updates, values = [], []
    for key, (column, maximum) in allowed.items():
        if key not in body: continue
        value = body[key]
        if key == "username":
            if not isinstance(value, str) or not USERNAME.fullmatch(value):
                return jsonify(error="Username must be 3–20 letters, numbers or underscores."), 400
        elif key in ("email", "country", "bio"):
            if not isinstance(value, str) or len(value) > maximum:
                return jsonify(error=f"Invalid value for {key}."), 400
        elif not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > maximum:
            return jsonify(error=f"Invalid value for {key}."), 400
        updates.append(f"{column} = ?")
        values.append(value)
    if not updates: return jsonify(error="No editable fields supplied."), 400
    values.append(user_id)
    try:
        cursor = database().execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", tuple(values))
        database().commit()
        if cursor.rowcount == 0: return jsonify(error="Account not found."), 404
    except DatabaseIntegrityError:
        database().rollback()
        return jsonify(error="That username is already in use."), 409
    return jsonify(ok=True)


@bp.post("/api/admin/accounts/<int:user_id>/password")
def admin_reset_password(user_id: int):
    failure = require_admin()
    if failure: return failure
    password = json_body().get("password")
    if not isinstance(password, str) or len(password) < 8 or len(password) > 200:
        return jsonify(error="New password must be between 8 and 200 characters."), 400
    cursor = database().execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (generate_password_hash(password), user_id),
    )
    database().commit()
    if cursor.rowcount == 0: return jsonify(error="Account not found."), 404
    return jsonify(ok=True)


@bp.get("/api/admin/rooms/<code>")
def admin_room_detail(code: str):
    failure = require_admin()
    if failure: return failure
    room = load_room(code.upper())
    if room is None: return jsonify(error="Room not found."), 404
    board, _ = room_board(room)
    white_ms, black_ms = remaining_clocks(room)
    stored = json.loads(room["moves_json"])
    return jsonify(
        roomId=room["room_code"], status=room["status"], fen=board.fen(),
        whiteTimeMs=white_ms, blackTimeMs=black_ms,
        paused=room["clock_started_at"] is not None and room["clock_started_at"] <= 0,
        blocked=[x[7:] for x in stored if isinstance(x, str) and x.startswith("@BLOCK:")],
        white=room["white_name"] or "Guest", black=room["black_name"] or "Guest",
    )


@bp.post("/api/admin/rooms/<code>")
def admin_update_room(code: str):
    failure = require_admin()
    if failure: return failure
    connection = database()
    room = load_room(code.upper())
    if room is None: return jsonify(error="Room not found."), 404
    body = json_body()
    stored = json.loads(room["moves_json"])
    fen = body.get("fen")
    forced_move = body.get("forceMove")
    if forced_move is not None:
        if not isinstance(forced_move, str) or not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", forced_move):
            return jsonify(error="Enter a move in UCI format, such as e2e4 or e7e8q."), 400
        board, _history = room_board(room)
        try:
            move = chess.Move.from_uci(forced_move)
            board.push(move)  # Deliberately bypass normal legality checks for administrator intervention.
        except (ValueError, AssertionError):
            return jsonify(error="That move could not be applied."), 400
        stored = [x for x in stored if isinstance(x, str) and x.startswith("@BLOCK:")]
        stored.insert(0, "@FEN:" + board.fen())
        connection.execute(
            "UPDATE games SET moves_json = ?, grades_json = '[]', result = NULL, status = 'active' WHERE room_code = ?",
            (json.dumps(stored), room["room_code"]),
        )
    if fen is not None:
        if not isinstance(fen, str) or len(fen) > 200:
            return jsonify(error="Invalid FEN."), 400
        try:
            chess.Board(fen)
        except ValueError:
            return jsonify(error="FEN could not be parsed."), 400
        stored = [x for x in stored if isinstance(x, str) and x.startswith("@BLOCK:")]
        stored.insert(0, "@FEN:" + fen)
        connection.execute(
            "UPDATE games SET moves_json = ?, grades_json = '[]', result = NULL, status = 'active' WHERE room_code = ?",
            (json.dumps(stored), room["room_code"]),
        )
    for side, key in (("w", "whiteTimeMs"), ("b", "blackTimeMs")):
        if key in body:
            value = body[key]
            if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 86400000:
                return jsonify(error=f"{key} must be between 0 and 86400000."), 400
            column = "white_time_ms" if side == "w" else "black_time_ms"
            connection.execute(f"UPDATE games SET {column} = ? WHERE room_code = ?", (value, room["room_code"]))
    if ("whiteTimeMs" in body or "blackTimeMs" in body) and room["status"] == "active" and not (
        room["clock_started_at"] is not None and room["clock_started_at"] <= 0
    ):
        connection.execute(
            "UPDATE games SET clock_started_at = ? WHERE room_code = ?",
            (int(time.time() * 1000), room["room_code"]),
        )
    if "paused" in body:
        if not isinstance(body["paused"], bool): return jsonify(error="paused must be true or false."), 400
        current = load_room(room["room_code"])
        if body["paused"]:
            wms, bms = remaining_clocks(current)
            connection.execute(
                "UPDATE games SET white_time_ms = ?, black_time_ms = ?, clock_started_at = -1 WHERE room_code = ? AND status = 'active'",
                (wms, bms, room["room_code"]),
            )
        else:
            connection.execute(
                "UPDATE games SET clock_started_at = ? WHERE room_code = ? AND status = 'active' AND clock_started_at <= 0",
                (int(time.time() * 1000), room["room_code"]),
            )
    if "blocked" in body:
        side = body["blocked"]
        if side not in ("w", "b", None): return jsonify(error="blocked must be w, b or null."), 400
        stored = [x for x in stored if not (isinstance(x, str) and x.startswith("@BLOCK:"))]
        if side: stored.append("@BLOCK:" + side)
        connection.execute("UPDATE games SET moves_json = ? WHERE room_code = ?", (json.dumps(stored), room["room_code"]))
    connection.commit()
    return admin_room_detail(code)



@bp.post("/api/admin/timers")
def admin_global_timers():
    failure = require_admin()
    if failure: return failure
    paused = json_body().get("paused")
    if not isinstance(paused, bool): return jsonify(error="paused must be true or false."), 400
    connection = database()
    active = connection.execute("SELECT * FROM games WHERE status = 'active'").fetchall()
    now_ms = int(time.time() * 1000)
    for room in active:
        started = room["clock_started_at"]
        if paused and (started is None or started > 0):
            white_ms, black_ms = remaining_clocks(room, now_ms)
            connection.execute(
                "UPDATE games SET white_time_ms = ?, black_time_ms = ?, clock_started_at = -1 WHERE id = ?",
                (white_ms, black_ms, room["id"]),
            )
        elif not paused and started is not None and started <= 0:
            connection.execute(
                "UPDATE games SET clock_started_at = ? WHERE id = ?",
                (now_ms, room["id"]),
            )
    connection.commit()
    return jsonify(ok=True, affected=len(active), paused=paused)


def create_app(
    database_path: str | Path | None = None,
    secret_key: str | None = None,
) -> Flask:
    load_env_file()
    app = Flask(__name__, static_folder="public", static_url_path="")
    secure_cookies = os.environ.get("CHESS_SECURE_COOKIES")
    if secure_cookies is None:
        secure_cookies = os.environ.get("CHESS_ENV", "").lower() == "production"
    app.config.update(
        SECRET_KEY=secret_key or persistent_secret_key(),
        PERMANENT_SESSION_LIFETIME=REMEMBER_ME_LIFETIME,
        MAX_CONTENT_LENGTH=8 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=(
            secure_cookies if isinstance(secure_cookies, bool)
            else secure_cookies.lower() == "true"
        ),
    )
    wasmer_database = {
        name: os.environ.get(name)
        for name in ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USERNAME", "DB_PASSWORD")
    }
    if database_path is not None or not wasmer_database["DB_HOST"]:
        if os.environ.get("CHESS_ENV", "").lower() == "production":
            raise RuntimeError(
                "Production requires Wasmer's managed database connection variables."
            )
        app.config["DATABASE_BACKEND"] = "sqlite"
        app.config["DATABASE"] = str(
            database_path or os.environ.get("CHESS_DATABASE") or ROOT / "chess.sqlite3"
        )
        Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
    else:
        missing = [name for name, value in wasmer_database.items() if not value]
        if missing:
            raise RuntimeError(
                "Wasmer database configuration is incomplete: "
                + ", ".join(missing)
            )
        configured_engine = os.environ.get("CHESS_DB_ENGINE", "").lower()
        host = wasmer_database["DB_HOST"].lower()
        if configured_engine in ("postgres", "postgresql"):
            backend = "postgres"
        elif configured_engine == "mysql":
            backend = "mysql"
        elif host.startswith("psql."):
            backend = "postgres"
        elif host.startswith("db."):
            backend = "mysql"
        else:
            raise RuntimeError(
                "Cannot identify Wasmer database engine from DB_HOST. "
                "Set CHESS_DB_ENGINE to 'postgres' or 'mysql'."
            )
        app.config["DATABASE_BACKEND"] = backend
        app.config.update(wasmer_database)
        app.config["DB_SSL_CA"] = os.environ.get("CHESS_DB_SSL_CA")
    initialize_database(app.config["DATABASE_BACKEND"], app.config)

    @app.after_request
    def cache_stockfish_assets(response):
        if request.path in {
            "/engine/stockfish-19-lite-single.js",
            "/engine/stockfish-19-lite-single.wasm",
        }:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    app.register_blueprint(bp)
    return app


def initialize_database(backend: str, config: dict[str, Any]) -> None:
    if backend == "sqlite":
        connection = sqlite3.connect(config["DATABASE"])
        try:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY,
                    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    password_hash TEXT NOT NULL,
                    rating INTEGER NOT NULL DEFAULT 800,
                    bullet_rating INTEGER NOT NULL DEFAULT 800,
                    blitz_rating INTEGER NOT NULL DEFAULT 800,
                    rapid_rating INTEGER NOT NULL DEFAULT 800,
                    rated_games INTEGER NOT NULL DEFAULT 0,
                    coins INTEGER NOT NULL DEFAULT 0,
                    daily_claim_date TEXT,
                    board_skin TEXT NOT NULL DEFAULT 'classic',
                    piece_skin TEXT NOT NULL DEFAULT 'neo',
                    puzzle_rating INTEGER NOT NULL DEFAULT 800,
                    puzzle_solved INTEGER NOT NULL DEFAULT 0,
                    puzzle_streak INTEGER NOT NULL DEFAULT 0,
                    puzzle_streak_date TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS user_skins (
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    skin_type TEXT NOT NULL CHECK(skin_type IN ('board', 'piece')),
                    skin_id TEXT NOT NULL,
                    acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY(user_id, skin_type, skin_id)
                );
                CREATE TABLE IF NOT EXISTS friend_requests (
                    id INTEGER PRIMARY KEY,
                    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(sender_id, receiver_id),
                    CHECK(sender_id != receiver_id)
                );
                CREATE TABLE IF NOT EXISTS friendships (
                    user_one INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    user_two INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY(user_one, user_two),
                    CHECK(user_one < user_two)
                );
                CREATE TABLE IF NOT EXISTS games (
                    id INTEGER PRIMARY KEY,
                    room_code TEXT NOT NULL UNIQUE,
                    white_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    black_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    white_guest_id TEXT,
                    black_guest_id TEXT,
                    invited_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    creator_side TEXT NOT NULL DEFAULT 'w',
                    bot_elo INTEGER,
                    is_skin_preview INTEGER NOT NULL DEFAULT 0,
                    moves_json TEXT NOT NULL DEFAULT '[]',
                    grades_json TEXT NOT NULL DEFAULT '[]',
                    rating_changes_json TEXT,
                    time_control TEXT NOT NULL DEFAULT 'rapid_10_0',
                    white_time_ms INTEGER NOT NULL DEFAULT 600000,
                    black_time_ms INTEGER NOT NULL DEFAULT 600000,
                    increment_seconds INTEGER NOT NULL DEFAULT 0,
                    clock_started_at INTEGER,
                    white_last_seen_at INTEGER,
                    black_last_seen_at INTEGER,
                    rematch_requested_by TEXT,
                    game_round INTEGER NOT NULL DEFAULT 1,
                    result TEXT,
                    status TEXT NOT NULL CHECK(status IN ('waiting', 'active', 'completed')),
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS coin_game_rewards (
                    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
                    game_round INTEGER NOT NULL,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    opponent_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    amount INTEGER NOT NULL CHECK(amount > 0),
                    source TEXT NOT NULL CHECK(source IN ('bot', 'player')),
                    reward_day TEXT NOT NULL,
                    PRIMARY KEY(game_id, game_round, user_id)
                );
                CREATE INDEX IF NOT EXISTS coin_game_rewards_user_day
                    ON coin_game_rewards(user_id, reward_day, source);
                CREATE INDEX IF NOT EXISTS coin_game_rewards_opponent_day
                    ON coin_game_rewards(user_id, opponent_user_id, reward_day);
                CREATE TABLE IF NOT EXISTS global_chat_messages (
                    id INTEGER PRIMARY KEY,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    message TEXT NOT NULL,
                    created_at_ms INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS room_chat_messages (
                    id INTEGER PRIMARY KEY,
                    room_code TEXT NOT NULL REFERENCES games(room_code) ON DELETE CASCADE,
                    side TEXT NOT NULL CHECK(side IN ('w', 'b')),
                    author_name TEXT NOT NULL,
                    message TEXT NOT NULL,
                    created_at_ms INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS room_chat_typing (
                    room_code TEXT NOT NULL REFERENCES games(room_code) ON DELETE CASCADE,
                    side TEXT NOT NULL CHECK(side IN ('w', 'b')),
                    typing_until_ms INTEGER NOT NULL,
                    PRIMARY KEY(room_code, side)
                );
                CREATE TABLE IF NOT EXISTS matchmaking_queue (
                    user_id INTEGER PRIMARY KEY,
                    time_control TEXT NOT NULL,
                    rating INTEGER NOT NULL,
                    range_width INTEGER NOT NULL DEFAULT 100,
                    requested_at_ms INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS matchmaking_tickets (
                    user_id INTEGER PRIMARY KEY,
                    time_control TEXT NOT NULL,
                    rating INTEGER NOT NULL,
                    range_width INTEGER NOT NULL DEFAULT 100,
                    requested_at_ms INTEGER NOT NULL,
                    last_seen_ms INTEGER NOT NULL,
                    room_code TEXT,
                    player_side TEXT,
                    opponent_name TEXT
                );
                """
            )
            user_columns = {
                row[1] for row in connection.execute("PRAGMA table_info(users)")
            }
            for name, definition in (
                ("rating", "INTEGER NOT NULL DEFAULT 800"),
                ("bullet_rating", "INTEGER NOT NULL DEFAULT 800"),
                ("blitz_rating", "INTEGER NOT NULL DEFAULT 800"),
                ("rapid_rating", "INTEGER NOT NULL DEFAULT 800"),
                ("rated_games", "INTEGER NOT NULL DEFAULT 0"),
                ("coins", "INTEGER NOT NULL DEFAULT 0"),
                ("daily_claim_date", "TEXT"),
                ("board_skin", "TEXT NOT NULL DEFAULT 'classic'"),
                ("piece_skin", "TEXT NOT NULL DEFAULT 'neo'"),
                ("mate_effect", "TEXT NOT NULL DEFAULT 'edit'"),
                ("puzzle_rating", "INTEGER NOT NULL DEFAULT 800"),
                ("puzzle_solved", "INTEGER NOT NULL DEFAULT 0"),
                ("puzzle_streak", "INTEGER NOT NULL DEFAULT 0"),
                ("puzzle_streak_date", "TEXT"),
                ("daily_puzzle_streak", "INTEGER NOT NULL DEFAULT 0"),
                ("daily_puzzle_date", "TEXT"),
                ("app_installed", "INTEGER NOT NULL DEFAULT 0"),
                ("email", "TEXT"),
                ("email_verified", "INTEGER NOT NULL DEFAULT 0"),
                ("bio", "TEXT"),
                ("country", "TEXT"),
                ("avatar_style", "INTEGER NOT NULL DEFAULT 0"),
                ("last_seen_at", "INTEGER"),
            ):
                if name not in user_columns:
                    connection.execute(f"ALTER TABLE users ADD COLUMN {name} {definition}")
            game_columns = {
                row[1] for row in connection.execute("PRAGMA table_info(games)")
            }
            if "rating_changes_json" not in game_columns:
                connection.execute(
                    "ALTER TABLE games ADD COLUMN rating_changes_json TEXT"
                )
            column_types = {
                "creator_side": "TEXT NOT NULL DEFAULT 'w'",
                "bot_elo": "INTEGER",
                "is_skin_preview": "INTEGER NOT NULL DEFAULT 0",
                "time_control": "TEXT NOT NULL DEFAULT 'rapid_10_0'",
                "white_time_ms": "INTEGER NOT NULL DEFAULT 600000",
                "black_time_ms": "INTEGER NOT NULL DEFAULT 600000",
                "increment_seconds": "INTEGER NOT NULL DEFAULT 0",
                "clock_started_at": "INTEGER",
                "white_last_seen_at": "INTEGER",
                "black_last_seen_at": "INTEGER",
                "rematch_requested_by": "TEXT",
                "game_round": "INTEGER NOT NULL DEFAULT 1",
            }
            for name, definition in column_types.items():
                if name not in game_columns:
                    connection.execute(
                        f"ALTER TABLE games ADD COLUMN {name} {definition}"
                    )
            for name, columns in (
                ("games_white_user_status_created", "white_user_id, status, created_at DESC, id DESC"),
                ("games_black_user_status_created", "black_user_id, status, created_at DESC, id DESC"),
                ("games_status_created", "status, created_at DESC"),
                ("games_invited_status_created", "invited_user_id, status, created_at DESC"),
            ):
                connection.execute(
                    f"CREATE INDEX IF NOT EXISTS {name} ON games ({columns})"
                )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS global_chat_created "
                "ON global_chat_messages (created_at_ms DESC, id DESC)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS room_chat_room_created "
                "ON room_chat_messages (room_code, id DESC)"
            )
            connection.execute(
                "UPDATE users SET piece_skin = 'neo' WHERE piece_skin = 'kiwen-suwi'"
            )
            connection.execute(
                "DELETE FROM user_skins WHERE skin_type = 'piece' AND skin_id = 'kiwen-suwi'"
            )
            migrate_replaced_piece_skins(
                DatabaseConnection(connection, "sqlite")
            )
            migrate_removed_board_skin(DatabaseConnection(connection, "sqlite"))
            connection.commit()
        finally:
            connection.close()
        return

    connection = connect_database(backend, config)
    if backend == "postgres":
        schema = (
            """
            CREATE TABLE IF NOT EXISTS users (
                id BIGSERIAL PRIMARY KEY,
                username VARCHAR(20) NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                rating INTEGER NOT NULL DEFAULT 800,
                coins INTEGER NOT NULL DEFAULT 0,
                daily_claim_date VARCHAR(10),
                board_skin VARCHAR(24) NOT NULL DEFAULT 'classic',
                piece_skin VARCHAR(24) NOT NULL DEFAULT 'neo',
                puzzle_rating INTEGER NOT NULL DEFAULT 800,
                puzzle_solved INTEGER NOT NULL DEFAULT 0,
                puzzle_streak INTEGER NOT NULL DEFAULT 0,
                puzzle_streak_date VARCHAR(10),
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS user_skins (
                user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                skin_type VARCHAR(8) NOT NULL CHECK(skin_type IN ('board', 'piece')),
                skin_id VARCHAR(24) NOT NULL,
                acquired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY(user_id, skin_type, skin_id)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS friend_requests (
                id BIGSERIAL PRIMARY KEY,
                sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                receiver_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(sender_id, receiver_id),
                CHECK(sender_id != receiver_id)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS friendships (
                user_one BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                user_two BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY(user_one, user_two),
                CHECK(user_one < user_two)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS games (
                id BIGSERIAL PRIMARY KEY,
                room_code VARCHAR(8) NOT NULL UNIQUE,
                white_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
                black_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
                white_guest_id TEXT,
                black_guest_id TEXT,
                invited_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
                creator_side VARCHAR(1) NOT NULL DEFAULT 'w',
                bot_elo INTEGER,
                is_skin_preview INTEGER NOT NULL DEFAULT 0,
                moves_json TEXT NOT NULL DEFAULT '[]',
                grades_json TEXT NOT NULL DEFAULT '[]',
                rating_changes_json TEXT,
                time_control VARCHAR(24) NOT NULL DEFAULT 'rapid_10_0',
                white_time_ms BIGINT NOT NULL DEFAULT 600000,
                black_time_ms BIGINT NOT NULL DEFAULT 600000,
                increment_seconds INTEGER NOT NULL DEFAULT 0,
                clock_started_at BIGINT,
                white_last_seen_at BIGINT,
                black_last_seen_at BIGINT,
                rematch_requested_by VARCHAR(1),
                game_round INTEGER NOT NULL DEFAULT 1,
                result VARCHAR(255),
                status VARCHAR(16) NOT NULL CHECK(status IN ('waiting', 'active', 'completed')),
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS coin_game_rewards (
                game_id BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
                game_round INTEGER NOT NULL,
                user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                opponent_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
                amount INTEGER NOT NULL CHECK(amount > 0),
                source VARCHAR(8) NOT NULL CHECK(source IN ('bot', 'player')),
                reward_day VARCHAR(10) NOT NULL,
                PRIMARY KEY(game_id, game_round, user_id)
            )
            """,
            "CREATE INDEX IF NOT EXISTS coin_game_rewards_user_day ON coin_game_rewards (user_id, reward_day, source)",
            "CREATE INDEX IF NOT EXISTS coin_game_rewards_opponent_day ON coin_game_rewards (user_id, opponent_user_id, reward_day)",
            """
            CREATE TABLE IF NOT EXISTS global_chat_messages (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                message VARCHAR(280) NOT NULL,
                created_at_ms BIGINT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS room_chat_messages (
                id BIGSERIAL PRIMARY KEY,
                room_code VARCHAR(8) NOT NULL REFERENCES games(room_code) ON DELETE CASCADE,
                side VARCHAR(1) NOT NULL CHECK(side IN ('w', 'b')),
                author_name VARCHAR(20) NOT NULL,
                message VARCHAR(280) NOT NULL,
                created_at_ms BIGINT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS room_chat_typing (
                room_code VARCHAR(8) NOT NULL REFERENCES games(room_code) ON DELETE CASCADE,
                side VARCHAR(1) NOT NULL CHECK(side IN ('w', 'b')),
                typing_until_ms BIGINT NOT NULL,
                PRIMARY KEY(room_code, side)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS matchmaking_queue (
                user_id BIGINT PRIMARY KEY,
                time_control VARCHAR(24) NOT NULL,
                rating INTEGER NOT NULL,
                range_width INTEGER NOT NULL DEFAULT 100,
                requested_at_ms BIGINT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS matchmaking_tickets (
                user_id BIGINT PRIMARY KEY,
                time_control VARCHAR(24) NOT NULL,
                rating INTEGER NOT NULL,
                range_width INTEGER NOT NULL DEFAULT 100,
                requested_at_ms BIGINT NOT NULL,
                last_seen_ms BIGINT NOT NULL,
                room_code VARCHAR(8),
                player_side VARCHAR(1),
                opponent_name VARCHAR(40)
            )
            """,
            "CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (LOWER(username))",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS rating INTEGER NOT NULL DEFAULT 800",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS bullet_rating INTEGER NOT NULL DEFAULT 800",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS blitz_rating INTEGER NOT NULL DEFAULT 800",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS rapid_rating INTEGER NOT NULL DEFAULT 800",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS rated_games INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS coins INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_claim_date VARCHAR(10)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS board_skin VARCHAR(24) NOT NULL DEFAULT 'classic'",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS piece_skin VARCHAR(24) NOT NULL DEFAULT 'neo'",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS mate_effect VARCHAR(24) NOT NULL DEFAULT 'edit'",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS puzzle_rating INTEGER NOT NULL DEFAULT 800",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS puzzle_solved INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS puzzle_streak INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS puzzle_streak_date VARCHAR(10)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_puzzle_streak INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_puzzle_date VARCHAR(10)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS app_installed INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(254)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS country VARCHAR(2)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_style INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at BIGINT",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS rating_changes_json TEXT",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS creator_side VARCHAR(1) NOT NULL DEFAULT 'w'",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS bot_elo INTEGER",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS is_skin_preview INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS white_last_seen_at BIGINT",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS black_last_seen_at BIGINT",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS rematch_requested_by VARCHAR(1)",
            "ALTER TABLE games ADD COLUMN IF NOT EXISTS game_round INTEGER NOT NULL DEFAULT 1",
            "CREATE INDEX IF NOT EXISTS games_white_user_status_created ON games (white_user_id, status, created_at DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS games_black_user_status_created ON games (black_user_id, status, created_at DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS games_status_created ON games (status, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS games_invited_status_created ON games (invited_user_id, status, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS global_chat_created ON global_chat_messages (created_at_ms DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS room_chat_room_created ON room_chat_messages (room_code, id DESC)",
        )
        try:
            for statement in schema:
                connection.execute(statement)
            connection.execute(
                "UPDATE users SET piece_skin = 'neo' WHERE piece_skin = ?",
                ("kiwen-suwi",),
            )
            connection.execute(
                "DELETE FROM user_skins WHERE skin_type = ? AND skin_id = ?",
                ("piece", "kiwen-suwi"),
            )
            migrate_replaced_piece_skins(connection)
            migrate_removed_board_skin(connection)
            connection.commit()
        finally:
            connection.close()
        return

    schema = (
        """
        CREATE TABLE IF NOT EXISTS users (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(20) NOT NULL UNIQUE,
            username_key VARCHAR(20) GENERATED ALWAYS AS (LOWER(username)) STORED UNIQUE,
            password_hash TEXT NOT NULL,
            rating INTEGER NOT NULL DEFAULT 800,
            coins INTEGER NOT NULL DEFAULT 0,
            daily_claim_date VARCHAR(10),
            board_skin VARCHAR(24) NOT NULL DEFAULT 'classic',
            piece_skin VARCHAR(24) NOT NULL DEFAULT 'neo',
            puzzle_rating INTEGER NOT NULL DEFAULT 800,
            puzzle_solved INTEGER NOT NULL DEFAULT 0,
            puzzle_streak INTEGER NOT NULL DEFAULT 0,
            puzzle_streak_date VARCHAR(10),
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS user_skins (
            user_id BIGINT NOT NULL,
            skin_type VARCHAR(8) NOT NULL,
            skin_id VARCHAR(24) NOT NULL,
            acquired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY(user_id, skin_type, skin_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS friend_requests (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            sender_id BIGINT NOT NULL,
            receiver_id BIGINT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(sender_id, receiver_id),
            FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS friendships (
            user_one BIGINT NOT NULL,
            user_two BIGINT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY(user_one, user_two),
            FOREIGN KEY (user_one) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (user_two) REFERENCES users(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS games (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            room_code VARCHAR(8) NOT NULL UNIQUE,
            white_user_id BIGINT,
            black_user_id BIGINT,
            white_guest_id VARCHAR(64),
            black_guest_id VARCHAR(64),
            invited_user_id BIGINT,
            creator_side VARCHAR(1) NOT NULL DEFAULT 'w',
            bot_elo INTEGER,
            is_skin_preview INTEGER NOT NULL DEFAULT 0,
            moves_json TEXT NOT NULL,
            grades_json TEXT NOT NULL,
            rating_changes_json TEXT,
            time_control VARCHAR(24) NOT NULL DEFAULT 'rapid_10_0',
            white_time_ms BIGINT NOT NULL DEFAULT 600000,
            black_time_ms BIGINT NOT NULL DEFAULT 600000,
            increment_seconds INTEGER NOT NULL DEFAULT 0,
            clock_started_at BIGINT,
            white_last_seen_at BIGINT,
            black_last_seen_at BIGINT,
            rematch_requested_by VARCHAR(1),
            game_round INTEGER NOT NULL DEFAULT 1,
            result VARCHAR(255),
            status VARCHAR(16) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (white_user_id) REFERENCES users(id) ON DELETE SET NULL,
            FOREIGN KEY (black_user_id) REFERENCES users(id) ON DELETE SET NULL,
            FOREIGN KEY (invited_user_id) REFERENCES users(id) ON DELETE SET NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS coin_game_rewards (
            game_id BIGINT NOT NULL,
            game_round INTEGER NOT NULL,
            user_id BIGINT NOT NULL,
            opponent_user_id BIGINT NULL,
            amount INTEGER NOT NULL,
            source VARCHAR(8) NOT NULL,
            reward_day VARCHAR(10) NOT NULL,
            PRIMARY KEY(game_id, game_round, user_id),
            KEY coin_game_rewards_user_day (user_id, reward_day, source),
            KEY coin_game_rewards_opponent_day (user_id, opponent_user_id, reward_day),
            FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (opponent_user_id) REFERENCES users(id) ON DELETE SET NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS global_chat_messages (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id BIGINT NOT NULL,
            message VARCHAR(280) NOT NULL,
            created_at_ms BIGINT NOT NULL,
            KEY global_chat_created (created_at_ms, id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS room_chat_messages (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            room_code VARCHAR(8) NOT NULL,
            side VARCHAR(1) NOT NULL,
            author_name VARCHAR(20) NOT NULL,
            message VARCHAR(280) NOT NULL,
            created_at_ms BIGINT NOT NULL,
            KEY room_chat_room_created (room_code, id),
            FOREIGN KEY (room_code) REFERENCES games(room_code) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS room_chat_typing (
            room_code VARCHAR(8) NOT NULL,
            side VARCHAR(1) NOT NULL,
            typing_until_ms BIGINT NOT NULL,
            PRIMARY KEY(room_code, side),
            FOREIGN KEY (room_code) REFERENCES games(room_code) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS matchmaking_queue (
            user_id BIGINT PRIMARY KEY,
            time_control VARCHAR(24) NOT NULL,
            rating INTEGER NOT NULL,
            range_width INTEGER NOT NULL DEFAULT 100,
            requested_at_ms BIGINT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS matchmaking_tickets (
            user_id BIGINT PRIMARY KEY,
            time_control VARCHAR(24) NOT NULL,
            rating INTEGER NOT NULL,
            range_width INTEGER NOT NULL DEFAULT 100,
            requested_at_ms BIGINT NOT NULL,
            last_seen_ms BIGINT NOT NULL,
            room_code VARCHAR(8),
            player_side VARCHAR(1),
            opponent_name VARCHAR(40)
        )
        """,
    )
    try:
        for statement in schema:
            connection.execute(statement)
        if backend == "postgres":
            user_columns = {
                row["column_name"] for row in connection.execute(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema = current_schema() AND table_name = 'users'"
                ).fetchall()
            }
        else:
            user_columns = {
                row["Field"] for row in connection.execute("SHOW COLUMNS FROM users").fetchall()
            }
        user_column_types = {
            "coins": "INTEGER NOT NULL DEFAULT 0",
            "daily_claim_date": "VARCHAR(10)",
            "board_skin": "VARCHAR(24) NOT NULL DEFAULT 'classic'",
            "piece_skin": "VARCHAR(24) NOT NULL DEFAULT 'neo'",
            "mate_effect": "VARCHAR(24) NOT NULL DEFAULT 'edit'",
            "puzzle_rating": "INTEGER NOT NULL DEFAULT 800",
            "puzzle_solved": "INTEGER NOT NULL DEFAULT 0",
            "puzzle_streak": "INTEGER NOT NULL DEFAULT 0",
            "puzzle_streak_date": "VARCHAR(10)",
            "daily_puzzle_streak": "INTEGER NOT NULL DEFAULT 0",
            "daily_puzzle_date": "VARCHAR(10)",
            "app_installed": "INTEGER NOT NULL DEFAULT 0",
            "email": "VARCHAR(254)",
            "email_verified": "INTEGER NOT NULL DEFAULT 0",
            "bio": "TEXT",
            "country": "VARCHAR(2)",
            "avatar_style": "INTEGER NOT NULL DEFAULT 0",
            "last_seen_at": "BIGINT",
            "bullet_rating": "INTEGER NOT NULL DEFAULT 800",
            "blitz_rating": "INTEGER NOT NULL DEFAULT 800",
            "rapid_rating": "INTEGER NOT NULL DEFAULT 800",
            "rated_games": "INTEGER NOT NULL DEFAULT 0",
        }
        for name, definition in user_column_types.items():
            if name not in user_columns:
                connection.execute(f"ALTER TABLE users ADD COLUMN {name} {definition}")
        if backend == "postgres":
            columns = {
                row["column_name"] for row in connection.execute(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema = current_schema() AND table_name = 'games'"
                ).fetchall()
            }
        else:
            columns = {
                row["Field"] for row in connection.execute("SHOW COLUMNS FROM games").fetchall()
            }
        column_types = {
            "creator_side": "VARCHAR(1) NOT NULL DEFAULT 'w'",
            "bot_elo": "INTEGER",
            "is_skin_preview": "INTEGER NOT NULL DEFAULT 0",
            "time_control": "VARCHAR(24) NOT NULL DEFAULT 'rapid_10_0'",
            "white_time_ms": "BIGINT NOT NULL DEFAULT 600000",
            "black_time_ms": "BIGINT NOT NULL DEFAULT 600000",
            "increment_seconds": "INTEGER NOT NULL DEFAULT 0",
            "clock_started_at": "BIGINT",
            "white_last_seen_at": "BIGINT",
            "black_last_seen_at": "BIGINT",
            "rematch_requested_by": "VARCHAR(1)",
            "game_round": "INTEGER NOT NULL DEFAULT 1",
        }
        for name, definition in column_types.items():
            if name not in columns:
                connection.execute(f"ALTER TABLE games ADD COLUMN {name} {definition}")
        existing_indexes = {
            row["Key_name"] for row in connection.execute("SHOW INDEX FROM games").fetchall()
        }
        for name, columns in (
            ("games_white_user_status_created", "white_user_id, status, created_at DESC, id DESC"),
            ("games_black_user_status_created", "black_user_id, status, created_at DESC, id DESC"),
            ("games_status_created", "status, created_at DESC"),
            ("games_invited_status_created", "invited_user_id, status, created_at DESC"),
        ):
            if name not in existing_indexes:
                connection.execute(f"CREATE INDEX {name} ON games ({columns})")
        if backend == "mysql":
            chat_indexes = {
                row["Key_name"]
                for table in ("global_chat_messages", "room_chat_messages")
                for row in connection.execute(f"SHOW INDEX FROM {table}").fetchall()
            }
            if "global_chat_created" not in chat_indexes:
                connection.execute(
                    "CREATE INDEX global_chat_created "
                    "ON global_chat_messages (created_at_ms, id)"
                )
            if "room_chat_room_created" not in chat_indexes:
                connection.execute(
                    "CREATE INDEX room_chat_room_created "
                    "ON room_chat_messages (room_code, id)"
                )
        connection.execute(
            "UPDATE users SET piece_skin = ? WHERE piece_skin = ?",
            ("neo", "kiwen-suwi"),
        )
        connection.execute(
            "DELETE FROM user_skins WHERE skin_type = ? AND skin_id = ?",
            ("piece", "kiwen-suwi"),
        )
        migrate_replaced_piece_skins(connection)
        migrate_removed_board_skin(connection)
        connection.commit()
    finally:
        connection.close()


def database() -> DatabaseConnection:
    if "database" not in g:
        connection = connect_database(
            current_app.config["DATABASE_BACKEND"], current_app.config
        )
        g.database = connection
    return g.database


@bp.teardown_app_request
def close_database(_error: BaseException | None) -> None:
    connection = g.pop("database", None)
    if connection is not None:
        connection.close()


@bp.get("/")
def lobby_page():
    return send_from_directory(ROOT / "public", "lobby.html")


ANDROID_APK_NAME = "ChessLarp.apk"
ANDROID_RELEASE_URL = (
    "https://github.com/zand7077/zand-chess-website/releases/download/android-latest/ChessLarp.apk"
)


@bp.get("/download/android")
def download_android():
    """Serve the Android app from this server if present, else from GitHub."""
    downloads = ROOT / "public" / "downloads"
    if (downloads / ANDROID_APK_NAME).is_file():
        return send_from_directory(
            downloads,
            ANDROID_APK_NAME,
            as_attachment=True,
            mimetype="application/vnd.android.package-archive",
            max_age=300,
        )
    return redirect(os.environ.get("CHESS_ANDROID_APK_URL", ANDROID_RELEASE_URL), code=302)


_app_version_cache: dict[str, Any] = {"at": 0.0, "code": 0}


@bp.get("/api/app/version")
def app_version():
    """Latest Android build number, read from the android-latest GitHub release notes."""
    now = time.time()
    if now - _app_version_cache["at"] > 600:
        _app_version_cache["at"] = now
        try:
            request_obj = urllib.request.Request(
                "https://api.github.com/repos/zand7077/zand-chess-website/releases/tags/android-latest",
                headers={"Accept": "application/vnd.github+json", "User-Agent": "chesslarp"},
            )
            with urllib.request.urlopen(request_obj, timeout=6) as response:
                body = json.loads(response.read().decode("utf-8")).get("body") or ""
            match = re.search(r"versionCode=(\d+)", body)
            if match:
                _app_version_cache["code"] = int(match.group(1))
        except Exception:  # offline or rate limited: keep the last known value
            pass
    return jsonify(versionCode=_app_version_cache["code"])


@bp.get("/play")
def chess_page():
    return send_from_directory(ROOT / "public", "index.html")


@bp.get("/sw.js")
def service_worker():
    response = send_from_directory(ROOT / "public", "sw.js", mimetype="text/javascript")
    response.headers["Cache-Control"] = "no-cache"
    response.headers["Service-Worker-Allowed"] = "/"
    return response


@bp.get("/download")
def download_page():
    return send_from_directory(ROOT / "public", "download.html")


@bp.get("/local")
def local_page():
    return send_from_directory(ROOT / "public", "local.html")


@bp.get("/health")
def health():
    return jsonify(status="ok")


def todays_daily_puzzle(today_key: str) -> dict[str, Any]:
    daily = PUZZLES[sum(ord(character) for character in today_key) % len(PUZZLES)]
    live_daily = fetch_live_daily_puzzle()
    return live_daily or daily


def daily_streak_state(row: Any, today_key: str, yesterday_key: str) -> dict[str, Any]:
    """Current daily-puzzle streak: it lapses if yesterday's puzzle was missed."""
    date = row["daily_puzzle_date"] if row else None
    streak = row["daily_puzzle_streak"] if row else 0
    if date not in (today_key, yesterday_key):
        streak = 0
    return {"dailyStreak": streak, "dailyDone": date == today_key}


def puzzle_public(puzzle: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": puzzle["id"],
        "title": puzzle["title"],
        "theme": puzzle["theme"],
        "difficulty": puzzle["difficulty"],
        "rating": puzzle["rating"],
        "fen": puzzle["fen"],
        "hint": puzzle["hint"],
        "solutionMoves": puzzle.get("solutionMoves", [puzzle["solution"]] if puzzle.get("solution") else []),
        "setupFen": puzzle.get("setupFen"),
        "setupMove": puzzle.get("setupMove"),
    }


@bp.get("/puzzles.json")
def puzzles_bundle():
    """The whole built-in library, cached by the service worker so puzzles work offline."""
    response = jsonify(puzzles=[puzzle_public(puzzle) for puzzle in PUZZLES])
    response.headers["Cache-Control"] = "no-cache"
    return response


@bp.get("/api/puzzles")
def puzzle_list():
    user = current_user()
    today = datetime.now(timezone.utc).date()
    today_key = today.isoformat()
    yesterday_key = today.fromordinal(today.toordinal() - 1).isoformat()
    daily = todays_daily_puzzle(today_key)
    library = load_lichess_puzzle_library(500)
    featured = list(PUZZLES) + library
    profile = None
    if user is not None:
        row = database().execute(
            """
            SELECT puzzle_rating, puzzle_solved, puzzle_streak, puzzle_streak_date,
                   daily_puzzle_streak, daily_puzzle_date
            FROM users WHERE id = ?
            """,
            (user["id"],),
        ).fetchone()
        profile = {
            "rating": row["puzzle_rating"] if row else 800,
            "solved": row["puzzle_solved"] if row else 0,
            "streak": row["puzzle_streak"] if row else 0,
            "streakDate": row["puzzle_streak_date"] if row else None,
            **daily_streak_state(row, today_key, yesterday_key),
        }
    return jsonify(puzzles=[puzzle_public(puzzle) for puzzle in featured], daily={
        "id": daily["id"],
        "title": daily["title"],
        "theme": daily["theme"],
        "difficulty": daily["difficulty"],
        "rating": daily["rating"],
        "fen": daily["fen"],
        "hint": daily["hint"],
        "solutionMoves": daily.get("solutionMoves", [daily["solution"]] if daily.get("solution") else []),
        "setupFen": daily.get("setupFen"),
        "setupMove": daily.get("setupMove"),
        "date": today_key,
    }, profile=profile or {
        "rating": 800,
        "solved": 0,
        "streak": 0,
        "streakDate": None,
        "dailyStreak": 0,
        "dailyDone": False,
    })


@bp.post("/api/puzzles/<puzzle_id>/solve")
def solve_puzzle(puzzle_id: str):
    puzzle = next((item for item in PUZZLES if item["id"] == puzzle_id), None)
    if puzzle is None:
        live = fetch_live_daily_puzzle()
        if live and live["id"] == puzzle_id:
            puzzle = live
    if puzzle is None:
        puzzle = next((item for item in load_lichess_puzzle_library(500) if item["id"] == puzzle_id), None)
    if puzzle is None:
        return error("That puzzle could not be found.", 404)
    move = json_body().get("move")
    if not isinstance(move, str) or not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", move):
        return error("Enter a move in coordinate notation.")
    progress = json_body().get("progressMoves", [])
    if not isinstance(progress, list) or not all(
        isinstance(item, str) and re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", item)
        for item in progress
    ):
        return error("The puzzle progress is invalid.")
    practice = json_body().get("practice") is True
    board = chess.Board(puzzle["fen"])
    solution_moves = puzzle.get("solutionMoves", [puzzle["solution"]] if puzzle.get("solution") else [])
    if not solution_moves:
        return error("That puzzle has no solution recorded.", 409)
    if len(progress) >= len(solution_moves) or progress != solution_moves[:len(progress)]:
        return error("The puzzle progress does not match the solution.")
    for uci in progress:
        board.push_uci(uci)
    solution_index = len(progress)
    candidate = chess.Move.from_uci(move.lower())
    if candidate not in board.legal_moves:
        return jsonify(correct=False, error="That move is not legal in this position.")
    correct = move.lower() == solution_moves[solution_index]
    if not correct:
        # Any other checkmate also solves the puzzle.
        check_board = board.copy()
        check_board.push(candidate)
        correct = check_board.is_checkmate()
    if correct:
        san = board.san(candidate)
        board.push(candidate)
        reply_move = None
        reply_san = None
        completed = solution_index == len(solution_moves) - 1 or board.is_checkmate()
        if not completed and solution_index + 1 < len(solution_moves):
            reply_uci = solution_moves[solution_index + 1]
            reply = chess.Move.from_uci(reply_uci)
            if reply in board.legal_moves:
                reply_san = board.san(reply)
                board.push(reply)
                reply_move = reply_uci
        if not completed:
            return jsonify(
                correct=True,
                san=san,
                replyMove=reply_move,
                replySan=reply_san,
                fen=board.fen(),
                legalMoves=puzzle_legal_moves(board.fen()),
                completed=False,
                checkmate=board.is_checkmate(),
            )
        user = current_user()
        profile = None
        if user is not None and not practice:
            connection = database()
            row = connection.execute(
                "SELECT puzzle_rating, puzzle_solved, puzzle_streak, puzzle_streak_date, "
                "daily_puzzle_streak, daily_puzzle_date FROM users WHERE id = ?",
                (user["id"],),
            ).fetchone()
            today = datetime.now(timezone.utc).date()
            today_key = today.isoformat()
            yesterday_key = (today.fromordinal(today.toordinal() - 1)).isoformat()
            old_rating = row["puzzle_rating"]
            expected = 1 / (1 + 10 ** ((puzzle["rating"] - old_rating) / 400))
            new_rating = max(100, round(old_rating + 32 * (1 - expected)))
            old_streak_date = row["puzzle_streak_date"]
            new_streak = (
                row["puzzle_streak"] + 1
                if old_streak_date in (today_key, yesterday_key)
                else 1
            )
            daily_date = row["daily_puzzle_date"]
            daily_streak = row["daily_puzzle_streak"] if daily_date in (today_key, yesterday_key) else 0
            if puzzle["id"] == todays_daily_puzzle(today_key)["id"] and daily_date != today_key:
                daily_streak += 1
                daily_date = today_key
            connection.execute(
                """
                UPDATE users SET puzzle_rating = ?, puzzle_solved = puzzle_solved + 1,
                    puzzle_streak = ?, puzzle_streak_date = ?,
                    daily_puzzle_streak = ?, daily_puzzle_date = ?
                WHERE id = ?
                """,
                (new_rating, new_streak, today_key, daily_streak, daily_date, user["id"]),
            )
            connection.commit()
            profile = {
                "rating": new_rating,
                "solved": row["puzzle_solved"] + 1,
                "streak": new_streak,
                "streakDate": today_key,
                "dailyStreak": daily_streak,
                "dailyDone": daily_date == today_key,
            }
        daily = None
        if user is not None and practice:
            # Practice solves earn no rating, but finishing the daily puzzle still counts for the streak.
            today = datetime.now(timezone.utc).date()
            today_key = today.isoformat()
            yesterday_key = today.fromordinal(today.toordinal() - 1).isoformat()
            if puzzle["id"] == todays_daily_puzzle(today_key)["id"]:
                connection = database()
                row = connection.execute(
                    "SELECT daily_puzzle_streak, daily_puzzle_date FROM users WHERE id = ?",
                    (user["id"],),
                ).fetchone()
                streak = row["daily_puzzle_streak"] if row["daily_puzzle_date"] in (today_key, yesterday_key) else 0
                if row["daily_puzzle_date"] != today_key:
                    streak += 1
                    connection.execute(
                        "UPDATE users SET daily_puzzle_streak = ?, daily_puzzle_date = ? WHERE id = ?",
                        (streak, today_key, user["id"]),
                    )
                    connection.commit()
                daily = {"dailyStreak": streak, "dailyDone": True}
        elif profile is not None:
            daily = {"dailyStreak": profile["dailyStreak"], "dailyDone": profile["dailyDone"]}
        return jsonify(
            correct=True,
            san=san,
            checkmate=board.is_checkmate(),
            profile=profile,
            daily=daily,
            fen=board.fen(),
            completed=True,
        )
    user = current_user()
    profile = None
    if user is not None and not practice:
        connection = database()
        row = connection.execute(
            "SELECT puzzle_rating, puzzle_solved, puzzle_streak, puzzle_streak_date, "
            "daily_puzzle_streak, daily_puzzle_date FROM users WHERE id = ?",
            (user["id"],),
        ).fetchone()
        expected = 1 / (1 + 10 ** ((puzzle["rating"] - row["puzzle_rating"]) / 400))
        new_rating = max(100, round(row["puzzle_rating"] + 32 * (0 - expected)))
        connection.execute(
            "UPDATE users SET puzzle_rating = ?, puzzle_streak = 0 WHERE id = ?",
            (new_rating, user["id"]),
        )
        connection.commit()
        profile = {
            "rating": new_rating,
            "solved": row["puzzle_solved"],
            "streak": 0,
            "streakDate": row["puzzle_streak_date"],
            **daily_streak_state(
                row,
                datetime.now(timezone.utc).date().isoformat(),
                datetime.now(timezone.utc).date().fromordinal(datetime.now(timezone.utc).date().toordinal() - 1).isoformat(),
            ),
        }
    return jsonify(correct=False, profile=profile)


def error(message: str, status: int = 400):
    return jsonify(error=message), status


def json_body() -> dict[str, Any]:
    value = request.get_json(silent=True)
    return value if isinstance(value, dict) else {}


def current_user() -> sqlite3.Row | None:
    user_id = session.get("user_id")
    if not isinstance(user_id, int):
        return None
    return database().execute(
        "SELECT id, username, rating, piece_skin FROM users WHERE id = ?", (user_id,)
    ).fetchone()


def guest_id() -> str:
    value = session.get("guest_id")
    if not isinstance(value, str):
        value = secrets.token_urlsafe(24)
        session["guest_id"] = value
    return value


def shown_country(code: str | None) -> str | None:
    return code if code in COUNTRIES else None


def user_json(user: sqlite3.Row | None) -> dict[str, Any] | None:
    if user is None:
        return None
    return {
        "id": user["id"],
        "username": user["username"],
        "rating": user["rating"],
        "pieceSkin": user["piece_skin"] if "piece_skin" in user.keys() else "neo",
        "country": shown_country(user["country"]) if "country" in user.keys() else None,
    }


@bp.get("/api/session")
def session_info():
    user = current_user()
    payload = user_json(user)
    if user is not None:
        touch_last_seen(user["id"])
    if payload is not None and user is not None:
        row = database().execute(
            "SELECT app_installed, mate_effect FROM users WHERE id = ?", (user["id"],)
        ).fetchone()
        payload = {
            **payload,
            "appInstalled": bool(row and row["app_installed"]),
            "mateEffect": row["mate_effect"] if row else "edit",
        }
    return jsonify(user=payload)


def mark_app_installed(user_id: int) -> None:
    connection = database()
    connection.execute("UPDATE users SET app_installed = 1 WHERE id = ?", (user_id,))
    connection.commit()


@bp.post("/api/app/installed")
def app_installed():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    mark_app_installed(user["id"])
    return jsonify(ok=True)


@bp.get("/api/notifications")
def notifications():
    """Things the Android app may turn into phone notifications."""
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    if request.headers.get("X-ChessLarp-App"):
        mark_app_installed(user["id"])
    connection = database()
    items: list[dict[str, Any]] = []
    invites = connection.execute(
        """
        SELECT g.room_code,
            CASE WHEN g.white_user_id = g.invited_user_id
                THEN black.username ELSE white.username END AS inviter
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE g.invited_user_id = ? AND g.status = 'waiting' AND g.is_skin_preview = 0
        ORDER BY g.created_at DESC LIMIT 5
        """,
        (user["id"],),
    ).fetchall()
    for invite in invites:
        items.append({
            "id": f"invite:{invite['room_code']}",
            "title": f"{invite['inviter'] or 'A friend'} invited you to play",
            "body": "Tap to join the game.",
            "url": f"/play?room={invite['room_code']}",
        })
    today = datetime.now(timezone.utc).date()
    today_key = today.isoformat()
    yesterday_key = today.fromordinal(today.toordinal() - 1).isoformat()
    row = connection.execute(
        "SELECT daily_puzzle_streak, daily_puzzle_date FROM users WHERE id = ?",
        (user["id"],),
    ).fetchone()
    # Only people on a streak get a reminder, and only until they have solved today's puzzle.
    if row and row["daily_puzzle_date"] == yesterday_key and row["daily_puzzle_streak"] > 0 \
            and datetime.now(timezone.utc).hour >= 12:
        streak = row["daily_puzzle_streak"]
        items.append({
            "id": f"daily:{today_key}",
            "title": f"Keep your {streak}-day streak alive",
            "body": "Today's daily puzzle is waiting.",
            "url": "/#puzzles",
        })
    return jsonify(items=items)


def migrate_replaced_piece_skins(connection: DatabaseConnection) -> None:
    for old_skin, new_skin in (
        ("fantasy", "spatial"),
        ("celtic", "chessnut"),
        # Classic Ivory was retired so Neo is the default set everywhere.
        ("classic", "neo"),
    ):
        connection.execute(
            "UPDATE users SET piece_skin = ? WHERE piece_skin = ?",
            (new_skin, old_skin),
        )
        connection.execute(
            """
            INSERT OR IGNORE INTO user_skins(user_id, skin_type, skin_id, acquired_at)
            SELECT user_id, skin_type, ?, acquired_at
            FROM user_skins WHERE skin_type = 'piece' AND skin_id = ?
            """,
            (new_skin, old_skin),
        )
        connection.execute(
            "DELETE FROM user_skins WHERE skin_type = 'piece' AND skin_id = ?",
            (old_skin,),
        )


def migrate_removed_board_skin(connection: DatabaseConnection) -> None:
    connection.execute(
        "UPDATE users SET board_skin = 'monochrome' WHERE board_skin = 'glacier'"
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO user_skins(user_id, skin_type, skin_id, acquired_at)
        SELECT user_id, skin_type, 'monochrome', acquired_at
        FROM user_skins WHERE skin_type = 'board' AND skin_id = 'glacier'
        """
    )
    connection.execute(
        "DELETE FROM user_skins WHERE skin_type = 'board' AND skin_id = 'glacier'"
    )


def shop_snapshot(user_id: int) -> dict[str, Any]:
    user = database().execute(
        """
        SELECT username, coins, daily_claim_date, board_skin, piece_skin
        FROM users WHERE id = ?
        """,
        (user_id,),
    ).fetchone()
    if user is None:
        raise RuntimeError("The signed-in shop account could not be loaded.")
    owned = {
        (row["skin_type"], row["skin_id"])
        for row in database().execute(
            "SELECT skin_type, skin_id FROM user_skins WHERE user_id = ?",
            (user_id,),
        ).fetchall()
    }
    owned.update({
        ("board", "classic"),
        ("piece", "neo"),
        ("piece", "spatial"),
    })
    is_owner = user["username"].casefold() == OWNER_USERNAME
    if is_owner:
        owned.update(("piece", skin["id"]) for skin in OWNER_SPECIAL_SKINS)
    today = datetime.now(timezone.utc).date().isoformat()
    return {
        "coins": user["coins"],
        "dailyReward": DAILY_COIN_REWARD,
        "canClaimDaily": user["daily_claim_date"] != today,
        "boardSkin": user["board_skin"],
        "pieceSkin": user["piece_skin"],
        "skins": {
            kind: [
                {**skin, "owned": (kind, skin["id"]) in owned,
                 "equipped": user[f"{kind}_skin"] == skin["id"]}
                for skin in skins
            ]
            for kind, skins in SHOP_SKINS.items()
        },
        "specialSkins": [
            {
                **skin,
                "owned": ("piece", skin["id"]) in owned,
                "equipped": user["piece_skin"] == skin["id"],
                "ownerOnly": True,
            }
            for skin in OWNER_SPECIAL_SKINS
        ],
    }


def lock_shop_account(user_id: int):
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    statement = "SELECT coins, daily_claim_date FROM users WHERE id = ?"
    if connection.backend != "sqlite":
        statement += " FOR UPDATE"
    user = connection.execute(statement, (user_id,)).fetchone()
    if user is None:
        connection.rollback()
        raise RuntimeError("The signed-in shop account could not be loaded.")
    return connection, user


@bp.get("/api/shop")
def get_shop():
    user = current_user()
    if user is None:
        return error("Sign in to use the shop and save cosmetics to your account.", 401)
    return jsonify(shop_snapshot(user["id"]))


@bp.post("/api/shop/daily")
def claim_daily_coins():
    user = current_user()
    if user is None:
        return error("Sign in to collect daily coins.", 401)
    connection, account = lock_shop_account(user["id"])
    today = datetime.now(timezone.utc).date().isoformat()
    if account["daily_claim_date"] == today:
        connection.rollback()
        return error("Your daily coins have already been collected.", 409)
    connection.execute(
        "UPDATE users SET coins = coins + ?, daily_claim_date = ? WHERE id = ?",
        (DAILY_COIN_REWARD, today, user["id"]),
    )
    connection.commit()
    return jsonify(shop_snapshot(user["id"]))


@bp.post("/api/shop/purchase")
def purchase_shop_skin():
    user = current_user()
    if user is None:
        return error("Sign in to purchase cosmetics.", 401)
    body = json_body()
    skin_type = body.get("type")
    skin_id = body.get("skinId")
    if not isinstance(skin_type, str) or not isinstance(skin_id, str):
        return error("Choose a skin from the shop.")
    if any(skin["id"] == skin_id for skin in OWNER_SPECIAL_SKINS):
        return error("Owner-exclusive skins cannot be purchased.", 403)
    catalog = SHOP_SKINS.get(skin_type)
    skin = next(
        (entry for entry in catalog or () if entry["id"] == skin_id),
        None,
    )
    if skin is None or skin["price"] == 0:
        return error("Choose a skin from the shop.")
    connection, account = lock_shop_account(user["id"])
    exists = connection.execute(
        "SELECT 1 FROM user_skins WHERE user_id = ? AND skin_type = ? AND skin_id = ?",
        (user["id"], skin_type, skin_id),
    ).fetchone()
    if exists is not None:
        connection.rollback()
        return error("You already own this skin.", 409)
    if account["coins"] < skin["price"]:
        connection.rollback()
        return error("You do not have enough coins for this skin.", 409)
    connection.execute(
        "UPDATE users SET coins = coins - ? WHERE id = ?",
        (skin["price"], user["id"]),
    )
    connection.execute(
        "INSERT INTO user_skins(user_id, skin_type, skin_id) VALUES (?, ?, ?)",
        (user["id"], skin_type, skin_id),
    )
    connection.commit()
    return jsonify(shop_snapshot(user["id"]))


@bp.post("/api/shop/equip")
def equip_shop_skin():
    user = current_user()
    if user is None:
        return error("Sign in to equip cosmetics.", 401)
    body = json_body()
    skin_type = body.get("type")
    skin_id = body.get("skinId")
    if not isinstance(skin_type, str) or not isinstance(skin_id, str):
        return error("Choose a skin from the shop.")
    owner_skin = next(
        (skin for skin in OWNER_SPECIAL_SKINS if skin["id"] == skin_id),
        None,
    )
    is_owner = user["username"].casefold() == OWNER_USERNAME
    if owner_skin is not None and (skin_type != "piece" or not is_owner):
        return error("This skin is reserved for the site owner.", 403)
    catalog = SHOP_SKINS.get(skin_type)
    if owner_skin is None and not any(
        skin["id"] == skin_id for skin in catalog or ()
    ):
        return error("Choose a skin from the shop.")
    free_skin = any(
        skin["id"] == skin_id and skin["price"] == 0 for skin in catalog or ()
    )
    owned = owner_skin is not None or free_skin or database().execute(
        "SELECT 1 FROM user_skins WHERE user_id = ? AND skin_type = ? AND skin_id = ?",
        (user["id"], skin_type, skin_id),
    ).fetchone() is not None
    if not owned:
        return error("Purchase this skin before equipping it.", 403)
    database().execute(
        f"UPDATE users SET {skin_type}_skin = ? WHERE id = ?",
        (skin_id, user["id"]),
    )
    database().commit()
    return jsonify(shop_snapshot(user["id"]))


# who is watching which room right now (in memory: it only has to be roughly right)
_SPECTATORS: dict[str, dict[str, float]] = {}
SPECTATOR_WINDOW_SECONDS = 25


def note_spectator(code: str) -> int:
    now = time.time()
    who = str(current_user()["id"]) if current_user() else f"g{guest_id()}"
    watchers = _SPECTATORS.setdefault(code, {})
    watchers[who] = now
    for key in [k for k, seen in watchers.items() if now - seen > SPECTATOR_WINDOW_SECONDS]:
        del watchers[key]
    return len(watchers)


def spectator_count(code: str) -> int:
    now = time.time()
    return sum(1 for seen in _SPECTATORS.get(code, {}).values() if now - seen <= SPECTATOR_WINDOW_SECONDS)


@bp.get("/api/live-matches")
def live_matches():
    # kind=players: people (and the disguised matchmaking opponents), kind=bots: practice games
    # against bots and coaches, which have their own list so they do not bury real games.
    kind = "bots" if request.args.get("kind") == "bots" else "players"
    bot_filter = (
        "g.bot_elo IS NOT NULL AND g.black_user_id IS NULL"
        if kind == "bots"
        else "(g.bot_elo IS NULL OR g.black_user_id IS NOT NULL)"
    )
    matches = database().execute(
        f"""
        SELECT g.room_code, g.bot_elo, white.username AS white_name, black.username AS black_name,
            white.country AS wcountry, black.country AS bcountry,
            white.bullet_rating AS wb, white.blitz_rating AS wz, white.rapid_rating AS wr,
            black.bullet_rating AS bb, black.blitz_rating AS bz, black.rapid_rating AS br,
            g.time_control, g.moves_json
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE g.status = 'active' AND g.is_skin_preview = 0 AND {bot_filter}
        ORDER BY g.created_at DESC
        LIMIT 50
        """
    ).fetchall()
    items = []
    for match in matches:
        pool = rating_pool(match["time_control"])
        column = {"bullet": ("wb", "bb"), "blitz": ("wz", "bz"), "rapid": ("wr", "br")}[pool]
        is_bot = kind == "bots"
        items.append({
            "roomCode": match["room_code"],
            "kind": kind,
            "whiteName": match["white_name"] or "Guest",
            "whiteCountry": shown_country(match["wcountry"]),
            "blackCountry": shown_country(match["bcountry"]),
            "whiteRating": match[column[0]] if match["white_name"] else None,
            "blackName": (
                bot_display_name(match["bot_elo"])
                if match["bot_elo"] is not None and not match["black_name"] else match["black_name"] or "Guest"
            ),
            "blackRating": match["bot_elo"] if is_bot else (match[column[1]] if match["black_name"] else None),
            "timeControl": TIME_CONTROLS.get(match["time_control"], TIME_CONTROLS["rapid_10_0"])["label"],
            "movesPlayed": len([m for m in json.loads(match["moves_json"]) if not is_marker(m)]),
            "viewers": spectator_count(match["room_code"]),
        })
    if kind == "players":
        # featured game first: highest combined rating
        items.sort(key=lambda m: ((m["whiteRating"] or 0) + (m["blackRating"] or 0)), reverse=True)
    return jsonify(matches=items)


@bp.get("/api/global-chat")
def get_global_chat():
    user = current_user()
    user_id = user["id"] if user is not None else -1
    messages = database().execute(
        """
        SELECT m.id, m.user_id, u.username, m.message, m.created_at_ms,
            f.user_one AS friend_user_one,
            sent.id AS sent_request_id,
            received.id AS received_request_id
        FROM global_chat_messages m
        JOIN users u ON u.id = m.user_id
        LEFT JOIN friendships f ON
            (f.user_one = ? AND f.user_two = m.user_id)
            OR (f.user_two = ? AND f.user_one = m.user_id)
        LEFT JOIN friend_requests sent
            ON sent.sender_id = ? AND sent.receiver_id = m.user_id
        LEFT JOIN friend_requests received
            ON received.sender_id = m.user_id AND received.receiver_id = ?
        ORDER BY m.created_at_ms DESC, m.id DESC
        LIMIT 50
        """,
        (user_id, user_id, user_id, user_id),
    ).fetchall()
    return jsonify(messages=[
        {
            "id": row["id"],
            "userId": row["user_id"],
            "username": row["username"],
            "message": row["message"],
            "createdAt": row["created_at_ms"],
            "own": user is not None and row["user_id"] == user["id"],
            "isFriend": row["friend_user_one"] is not None,
            "sentRequestId": row["sent_request_id"],
            "receivedRequestId": row["received_request_id"],
        }
        for row in reversed(messages)
    ])


@bp.post("/api/global-chat")
def post_global_chat():
    user = require_user()
    if user is None:
        return error("Sign in to join the global chat.", 401)
    message = json_body().get("message")
    if not isinstance(message, str):
        return error("Enter a chat message.")
    message = message.strip()
    if not message or len(message) > 280:
        return error("Chat messages must be between 1 and 280 characters.")
    database().execute(
        """
        INSERT INTO global_chat_messages(user_id, message, created_at_ms)
        VALUES (?, ?, ?)
        """,
        (user["id"], message, int(time.time() * 1000)),
    )
    database().commit()
    return jsonify(ok=True), 201


@bp.get("/api/leaderboard")
def leaderboard():
    # Players have a separate rating for each clock (bullet, blitz, rapid), so rank by the chosen one.
    pool = request.args.get("pool", "rapid")
    if pool not in ("bullet", "blitz", "rapid"):
        pool = "rapid"
    column = f"{pool}_rating"
    leaders = database().execute(
        f"""
        SELECT id, username, country, {column} AS rating FROM users
        WHERE password_hash NOT LIKE '!fake%'
        ORDER BY {column} DESC, LOWER(username) ASC, id ASC
        LIMIT 10
        """
    ).fetchall()
    return jsonify(pool=pool, leaders=[user_json(user) for user in leaders])


@bp.get("/api/users/<int:user_id>/profile")
def user_profile(user_id: int):
    profile = database().execute(
        "SELECT id, username, rating, created_at FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    if profile is None:
        return error("That account could not be found.", 404)

    record = database().execute(
        """
        SELECT
            COUNT(CASE WHEN
                (white_user_id = ? AND result LIKE 'White wins%')
                OR (black_user_id = ? AND result LIKE 'Black wins%')
                THEN 1 END) AS wins,
            COUNT(CASE WHEN result LIKE 'Draw%' THEN 1 END) AS draws,
            COUNT(*) AS total
        FROM games
        WHERE ((white_user_id = ? AND status = 'completed')
            OR (black_user_id = ? AND status = 'completed'))
            AND result IS NOT NULL AND is_skin_preview = 0
        """,
        (user_id, user_id, user_id, user_id),
    ).fetchone()

    games = database().execute(
        """
        SELECT g.result, g.created_at, g.bot_elo,
            CASE WHEN g.white_user_id = ? THEN 'white' ELSE 'black' END AS side,
            CASE WHEN g.white_user_id = ? THEN black.username ELSE white.username END AS opponent,
            g.rating_changes_json
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE (g.white_user_id = ? OR g.black_user_id = ?)
            AND g.status = 'completed' AND g.result IS NOT NULL
            AND g.is_skin_preview = 0
        ORDER BY g.created_at DESC, g.id DESC
        LIMIT 10
        """,
        (user_id, user_id, user_id, user_id),
    ).fetchall()

    wins = record["wins"] or 0
    draws = record["draws"] or 0
    recent_games = []
    for game in games:
        won = game["result"].startswith(
            "White wins" if game["side"] == "white" else "Black wins"
        )
        drawn = game["result"].startswith("Draw")
        outcome = "win" if won else "draw" if drawn else "loss"
        rating_change = None
        if game["rating_changes_json"]:
            changes = json.loads(game["rating_changes_json"])
            side_change = changes.get(game["side"])
            if side_change:
                rating_change = side_change.get("change")
        recent_games.append({
            "outcome": outcome,
            "result": game["result"],
            "opponent": (
                bot_display_name(game["bot_elo"])
                if game["bot_elo"] is not None and not game["opponent"] else game["opponent"] or "Guest"
            ),
            "playedAt": str(game["created_at"]),
            "ratingChange": rating_change,
        })

    return jsonify(
        profile={
            "id": profile["id"],
            "username": profile["username"],
            "rating": profile["rating"],
            "memberSince": str(profile["created_at"]),
            "record": {
                "wins": wins,
                "draws": draws,
                "losses": (record["total"] or 0) - wins - draws,
            },
            "recentGames": recent_games,
        }
    )


def touch_last_seen(user_id: int) -> None:
    """Record that the account is active, at most once a minute."""
    now = int(time.time())
    if session.get("seen_at", 0) > now - 60:
        return
    session["seen_at"] = now
    try:
        connection = database()
        connection.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now, user_id))
        connection.commit()
    except Exception:  # last-seen is cosmetic; never break a request over it
        pass


ONLINE_WINDOW_SECONDS = 300
AVATAR_DIR = ROOT / "uploads" / "avatars"


def is_online(last_seen_at) -> bool:
    return bool(last_seen_at) and int(time.time()) - int(last_seen_at) < ONLINE_WINDOW_SECONDS


def avatar_url(user_id: int) -> str | None:
    path = AVATAR_DIR / f"{int(user_id)}.jpg"
    try:
        return f"/avatar/{int(user_id)}.jpg?v={int(path.stat().st_mtime)}"
    except OSError:
        return None


@bp.get("/avatar/<int:user_id>.jpg")
def avatar_file(user_id: int):
    path = AVATAR_DIR / f"{user_id}.jpg"
    if not path.is_file():
        return error("No picture.", 404)
    response = send_file(path, mimetype="image/jpeg", max_age=86400)
    return response


@bp.post("/api/profile/picture")
def upload_profile_picture():
    user = require_user()
    if user is None:
        return error("Sign in to change your picture.", 401)
    data_url = json_body().get("image")
    if not isinstance(data_url, str) or "," not in data_url or len(data_url) > 400_000:
        return error("Choose a smaller picture.")
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1], validate=True)
    except Exception:
        return error("That picture could not be read.")
    if len(raw) > 250_000:
        return error("Choose a smaller picture.")
    try:
        from PIL import Image  # re-encode so nothing but pixels is ever stored
        import io
        image = Image.open(io.BytesIO(raw))
        image.load()
        image = image.convert("RGB")
        side = min(image.size)
        left, top = (image.width - side) // 2, (image.height - side) // 2
        image = image.crop((left, top, left + side, top + side)).resize((256, 256))
        buffer = io.BytesIO()
        image.save(buffer, "JPEG", quality=86)
        raw = buffer.getvalue()
    except ImportError:
        if raw[:3] != b"\xff\xd8\xff":
            return error("Use a JPEG or PNG picture.")
    except Exception:
        return error("That picture could not be read.")
    AVATAR_DIR.mkdir(parents=True, exist_ok=True)
    (AVATAR_DIR / f"{user['id']}.jpg").write_bytes(raw)
    return jsonify(ok=True, avatarUrl=avatar_url(user["id"]))


@bp.delete("/api/profile/picture")
def delete_profile_picture():
    user = require_user()
    if user is None:
        return error("Sign in to change your picture.", 401)
    try:
        (AVATAR_DIR / f"{user['id']}.jpg").unlink()
    except OSError:
        pass
    return jsonify(ok=True)


# ---------------------------------------------------------------------------------------------
# Extra tables (created on first use so every database backend gets them) and fair-play signals
# ---------------------------------------------------------------------------------------------
_FEATURE_TABLES_READY = False


def ensure_feature_tables() -> None:
    global _FEATURE_TABLES_READY
    if _FEATURE_TABLES_READY:
        return
    connection = database()
    statements = [
        """CREATE TABLE IF NOT EXISTS cheat_signals (
            game_id BIGINT NOT NULL, user_id BIGINT NOT NULL, kind VARCHAR(32) NOT NULL,
            score DOUBLE PRECISION, detail TEXT, created_at BIGINT NOT NULL,
            PRIMARY KEY (game_id, user_id, kind))""",
        """CREATE TABLE IF NOT EXISTS tournaments (
            id VARCHAR(64) PRIMARY KEY, kind VARCHAR(16) NOT NULL, time_control VARCHAR(32) NOT NULL,
            variant VARCHAR(24) NOT NULL, starts_at BIGINT NOT NULL, ends_at BIGINT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS tournament_players (
            tournament_id VARCHAR(64) NOT NULL, user_id BIGINT NOT NULL, score DOUBLE PRECISION NOT NULL DEFAULT 0,
            games INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0, joined_at BIGINT NOT NULL,
            PRIMARY KEY (tournament_id, user_id))""",
        """CREATE TABLE IF NOT EXISTS tournament_games (
            room_code VARCHAR(16) PRIMARY KEY, tournament_id VARCHAR(64) NOT NULL,
            white_id BIGINT NOT NULL, black_id BIGINT NOT NULL, applied INTEGER NOT NULL DEFAULT 0)""",
        """CREATE TABLE IF NOT EXISTS tournament_waiting (
            tournament_id VARCHAR(64) NOT NULL, user_id BIGINT NOT NULL, since BIGINT NOT NULL,
            room_code VARCHAR(16), PRIMARY KEY (tournament_id, user_id))""",
    ]
    for statement in statements:
        connection.execute(statement)
    connection.commit()
    _FEATURE_TABLES_READY = True


@bp.post("/api/rooms/<code>/focus")
def report_focus_loss(code: str):
    """The game page tells us how often a player left the tab during their own turns."""
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    user = current_user()
    count = json_body().get("count")
    if user is None or not isinstance(count, int) or isinstance(count, bool) or not 0 < count < 500:
        return jsonify(ok=True)
    ensure_feature_tables()
    connection = database()
    connection.execute("DELETE FROM cheat_signals WHERE game_id = ? AND user_id = ? AND kind = 'focus'", (room["id"], user["id"]))
    connection.execute(
        "INSERT INTO cheat_signals(game_id, user_id, kind, score, detail, created_at) VALUES (?, ?, 'focus', ?, ?, ?)",
        (room["id"], user["id"], float(count), f"{count} tab switches on own turns", int(time.time())),
    )
    connection.commit()
    return jsonify(ok=True)


def side_move_quality(grades: list[dict[str, Any]], side_index: int) -> tuple[int, float, float]:
    """(moves graded, share of near-best moves, mean win-chance given up) for one side."""
    losses = []
    for index, grade in enumerate(grades):
        if index % 2 != side_index or not isinstance(grade, dict):
            continue
        loss = grade.get("expectedLoss")
        if isinstance(loss, (int, float)):
            losses.append(float(loss))
        elif isinstance(grade.get("centipawnLoss"), (int, float)):
            losses.append(min(1.0, float(grade["centipawnLoss"]) / 400.0))
    if not losses:
        return 0, 0.0, 1.0
    best = sum(1 for loss in losses if loss <= 0.005) / len(losses)
    return len(losses), best, sum(losses) / len(losses)


def fair_play_report(limit: int = 400) -> list[dict[str, Any]]:
    """Signals, not verdicts: games where a human's play looks engine-like, tab-switching, or too good for the rating."""
    ensure_feature_tables()
    connection = database()
    games = connection.execute(
        """
        SELECT g.id, g.room_code, g.time_control, g.result, g.grades_json, g.white_user_id, g.black_user_id,
            w.username AS wn, b.username AS bn,
            w.bullet_rating AS wb, w.blitz_rating AS wz, w.rapid_rating AS wr, w.created_at AS wc,
            b.bullet_rating AS bb, b.blitz_rating AS bz, b.rapid_rating AS br, b.created_at AS bc,
            w.password_hash AS wh, b.password_hash AS bh
        FROM games g JOIN users w ON w.id = g.white_user_id JOIN users b ON b.id = g.black_user_id
        WHERE g.status = 'completed' AND g.bot_elo IS NULL AND g.is_skin_preview = 0
        ORDER BY g.id DESC LIMIT ?
        """,
        (limit,),
    ).fetchall()
    focus = {}
    for row in connection.execute("SELECT game_id, user_id, score FROM cheat_signals WHERE kind = 'focus'").fetchall():
        focus[(row["game_id"], row["user_id"])] = row["score"]
    accounts: dict[int, dict[str, Any]] = {}
    for game in games:
        if str(game["wh"]).startswith("!fake") or str(game["bh"]).startswith("!fake"):
            continue
        try:
            grades = json.loads(game["grades_json"] or "[]")
        except ValueError:
            continue
        pool = rating_pool(game["time_control"])
        key = {"bullet": ("wb", "bb"), "blitz": ("wz", "bz"), "rapid": ("wr", "br")}[pool]
        ratings = (game[key[0]] or 800, game[key[1]] or 800)
        for side_index, (uid, name, created) in enumerate(((game["white_user_id"], game["wn"], game["wc"]),
                                                            (game["black_user_id"], game["bn"], game["bc"]))):
            entry = accounts.setdefault(uid, {"userId": uid, "username": name, "games": 0, "flags": 0, "score": 0.0, "signals": []})
            entry["games"] += 1
            moves, best_share, mean_loss = side_move_quality(grades, side_index)
            rating = ratings[side_index]
            opponent = ratings[1 - side_index]
            reasons = []
            if moves >= 20:
                needed = 0.78 + min(0.12, max(0, rating - 1200) / 6000)
                if best_share >= needed and mean_loss <= 0.012:
                    reasons.append((2.0, f"engine-like: {round(best_share * 100)}% best moves over {moves} moves"))
                won = (game["result"] or "").startswith("White" if side_index == 0 else "Black") and "wins" in (game["result"] or "")
                if won and opponent - rating >= 200 and best_share >= 0.7:
                    reasons.append((1.5, f"beat a {opponent - rating}-point higher player with {round(best_share * 100)}% best moves"))
            tabs = focus.get((game["id"], uid), 0)
            if tabs >= 5:
                reasons.append((min(2.0, tabs / 5), f"left the tab {int(tabs)} times on their own turns"))
            if reasons:
                entry["flags"] += 1
                entry["score"] += sum(weight for weight, _text in reasons)
                entry["signals"].append({"room": game["room_code"], "reasons": [text for _w, text in reasons]})
    report = [entry for entry in accounts.values() if entry["flags"]]
    for entry in report:
        entry["score"] = round(entry["score"] * (1 + entry["flags"] / max(1, entry["games"])), 1)
        entry["signals"] = entry["signals"][:8]
    report.sort(key=lambda item: item["score"], reverse=True)
    return report[:50]


@bp.get("/api/admin/fair-play")
def admin_fair_play():
    failure = require_admin()
    if failure:
        return failure
    return jsonify(report=fair_play_report())


# ---------------------------------------------------------------------------------------------
# Tournaments: an arena runs for a whole day (daily) or week (weekly). Players join, press
# "Find game" and are paired with whoever else is waiting; wins score 2, draws 1, and a streak of
# wins doubles the points. Results are read from the ordinary games the pairing creates.
# ---------------------------------------------------------------------------------------------
DAILY_ROTATION = [  # Monday .. Sunday: (time control, variant)
    ("blitz_3_0", "standard"), ("blitz_3_2", "standard"), ("bullet_2_1", "standard"),
    ("blitz_5_0", "standard"), ("bullet_1_0", "standard"), ("rapid_10_0", "standard"), ("blitz_3_0", "standard"),
]
TOURNAMENT_WAIT_TTL = 15  # seconds without a poll before a waiting player is dropped from the pool


def tournament_windows(now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = day_start - timedelta(days=day_start.weekday())
    time_control, variant = DAILY_ROTATION[day_start.weekday()]
    iso = week_start.isocalendar()
    names = {"standard": ""}
    return [
        {"id": f"daily-{day_start:%Y-%m-%d}", "kind": "daily", "timeControl": time_control, "variant": variant,
         "name": f"Daily {TIME_CONTROLS[time_control]['label'].split(' · ')[0]} Arena{names.get(variant, '')}",
         "startsAt": int(day_start.timestamp()), "endsAt": int((day_start + timedelta(days=1)).timestamp())},
        {"id": f"weekly-{iso[0]}-W{iso[1]:02d}", "kind": "weekly", "timeControl": "rapid_10_0", "variant": "standard",
         "name": "Weekly Rapid Championship",
         "startsAt": int(week_start.timestamp()), "endsAt": int((week_start + timedelta(days=7)).timestamp())},
    ]


def ensure_tournaments() -> list[dict[str, Any]]:
    ensure_feature_tables()
    connection = database()
    windows = tournament_windows()
    for window in windows:
        if connection.execute("SELECT 1 FROM tournaments WHERE id = ?", (window["id"],)).fetchone() is None:
            try:
                connection.execute(
                    "INSERT INTO tournaments(id, kind, time_control, variant, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (window["id"], window["kind"], window["timeControl"], window["variant"], window["startsAt"], window["endsAt"]),
                )
                connection.commit()
            except Exception:  # another request created it first
                connection.rollback()
    return windows


def apply_tournament_results(tournament_id: str) -> None:
    """Score every finished tournament game that has not been counted yet."""
    connection = database()
    rows = connection.execute(
        """
        SELECT t.room_code, t.white_id, t.black_id, g.result
        FROM tournament_games t JOIN games g ON g.room_code = t.room_code
        WHERE t.tournament_id = ? AND t.applied = 0 AND g.status = 'completed' AND g.result IS NOT NULL
        ORDER BY g.id
        """,
        (tournament_id,),
    ).fetchall()
    for row in rows:
        result = row["result"] or ""
        if result.startswith("White wins"):
            outcomes = {row["white_id"]: "win", row["black_id"]: "loss"}
        elif result.startswith("Black wins"):
            outcomes = {row["white_id"]: "loss", row["black_id"]: "win"}
        elif result.startswith("Draw"):
            outcomes = {row["white_id"]: "draw", row["black_id"]: "draw"}
        else:  # closed rooms and the like do not count
            connection.execute("UPDATE tournament_games SET applied = 1 WHERE room_code = ?", (row["room_code"],))
            continue
        for uid, outcome in outcomes.items():
            player = connection.execute(
                "SELECT score, games, streak FROM tournament_players WHERE tournament_id = ? AND user_id = ?",
                (tournament_id, uid),
            ).fetchone()
            if player is None:
                continue
            streak = player["streak"]
            points = 0
            if outcome == "win":
                points = 4 if streak >= 2 else 2
                streak += 1
            elif outcome == "draw":
                points = 2 if streak >= 2 else 1
                streak = 0
            else:
                streak = 0
            connection.execute(
                "UPDATE tournament_players SET score = score + ?, games = games + 1, streak = ? "
                "WHERE tournament_id = ? AND user_id = ?",
                (points, streak, tournament_id, uid),
            )
        connection.execute("UPDATE tournament_games SET applied = 1 WHERE room_code = ?", (row["room_code"],))
    if rows:
        connection.commit()


def tournament_standings(tournament_id: str, limit: int = 20) -> list[dict[str, Any]]:
    rows = database().execute(
        """
        SELECT p.user_id, p.score, p.games, u.username, u.country, u.last_seen_at
        FROM tournament_players p JOIN users u ON u.id = p.user_id
        WHERE p.tournament_id = ? ORDER BY p.score DESC, p.games ASC, p.joined_at ASC LIMIT ?
        """,
        (tournament_id, limit),
    ).fetchall()
    return [
        {"rank": index + 1, "userId": row["user_id"], "username": row["username"], "score": row["score"],
         "games": row["games"], "online": is_online(row["last_seen_at"]), "avatarUrl": avatar_url(row["user_id"]),
         "country": shown_country(row["country"])}
        for index, row in enumerate(rows)
    ]


def tournament_json(window: dict[str, Any], user_id: int | None, now: int) -> dict[str, Any]:
    connection = database()
    apply_tournament_results(window["id"])
    count = connection.execute("SELECT COUNT(*) AS n FROM tournament_players WHERE tournament_id = ?", (window["id"],)).fetchone()["n"]
    mine = None
    if user_id is not None:
        row = connection.execute(
            "SELECT score, games FROM tournament_players WHERE tournament_id = ? AND user_id = ?", (window["id"], user_id)
        ).fetchone()
        if row is not None:
            better = connection.execute(
                "SELECT COUNT(*) AS n FROM tournament_players WHERE tournament_id = ? AND score > ?", (window["id"], row["score"])
            ).fetchone()["n"]
            mine = {"score": row["score"], "games": row["games"], "rank": better + 1}
    return {
        **window,
        "timeLabel": TIME_CONTROLS[window["timeControl"]]["label"],
        "players": count,
        "mine": mine,
        "standings": tournament_standings(window["id"]),
        "live": window["startsAt"] <= now < window["endsAt"],
        "now": now,
    }


@bp.get("/tournaments")
def tournaments_page():
    return send_from_directory(ROOT / "public", "tournaments.html")


@bp.get("/api/tournaments")
def list_tournaments():
    windows = ensure_tournaments()
    user = current_user()
    now = int(time.time())
    connection = database()
    finished = connection.execute(
        "SELECT id, kind, time_control, ends_at FROM tournaments WHERE ends_at <= ? ORDER BY ends_at DESC LIMIT 6", (now,)
    ).fetchall()
    past = []
    for row in finished:
        apply_tournament_results(row["id"])
        top = tournament_standings(row["id"], 3)
        past.append({"id": row["id"], "kind": row["kind"], "timeLabel": TIME_CONTROLS.get(row["time_control"], {}).get("label", ""),
                     "endedAt": row["ends_at"], "podium": top})
    return jsonify(
        tournaments=[tournament_json(window, user["id"] if user else None, now) for window in windows],
        past=past, signedIn=user is not None,
    )


@bp.post("/api/tournaments/<tournament_id>/join")
def join_tournament(tournament_id: str):
    user = require_user()
    if user is None:
        return error("Sign in to join a tournament.", 401)
    window = next((w for w in ensure_tournaments() if w["id"] == tournament_id), None)
    if window is None:
        return error("That tournament is not running.", 404)
    connection = database()
    if connection.execute(
        "SELECT 1 FROM tournament_players WHERE tournament_id = ? AND user_id = ?", (tournament_id, user["id"])
    ).fetchone() is None:
        connection.execute(
            "INSERT INTO tournament_players(tournament_id, user_id, joined_at) VALUES (?, ?, ?)",
            (tournament_id, user["id"], int(time.time())),
        )
        connection.commit()
    return jsonify(ok=True)


def active_tournament_room(user_id: int, tournament_id: str) -> str | None:
    row = database().execute(
        """
        SELECT t.room_code FROM tournament_games t JOIN games g ON g.room_code = t.room_code
        WHERE t.tournament_id = ? AND (t.white_id = ? OR t.black_id = ?) AND g.status = 'active'
        ORDER BY g.id DESC LIMIT 1
        """,
        (tournament_id, user_id, user_id),
    ).fetchone()
    return row["room_code"] if row else None


def try_pair_tournament(tournament_id: str, user_id: int, time_control: str) -> str | None:
    """Pair the caller with the best waiting opponent, if there is one."""
    connection = database()
    now = int(time.time())
    connection.execute("DELETE FROM tournament_waiting WHERE tournament_id = ? AND since < ? AND room_code IS NULL",
                       (tournament_id, now - TOURNAMENT_WAIT_TTL))
    connection.commit()
    others = connection.execute(
        """
        SELECT w.user_id, COALESCE(p.score, 0) AS score FROM tournament_waiting w
        LEFT JOIN tournament_players p ON p.tournament_id = w.tournament_id AND p.user_id = w.user_id
        WHERE w.tournament_id = ? AND w.user_id != ? AND w.room_code IS NULL ORDER BY w.since
        """,
        (tournament_id, user_id),
    ).fetchall()
    if not others:
        return None
    mine = connection.execute(
        "SELECT score FROM tournament_players WHERE tournament_id = ? AND user_id = ?", (tournament_id, user_id)
    ).fetchone()
    my_score = mine["score"] if mine else 0
    opponent = min(others, key=lambda row: abs(row["score"] - my_score))
    settings = TIME_CONTROLS[time_control]
    code = new_room_code()
    my_side = "w" if secrets.randbelow(2) == 0 else "b"
    white_id, black_id = (user_id, opponent["user_id"]) if my_side == "w" else (opponent["user_id"], user_id)
    connection.execute("BEGIN IMMEDIATE")
    claimed = connection.execute(
        "UPDATE tournament_waiting SET room_code = ? WHERE tournament_id = ? AND user_id = ? AND room_code IS NULL",
        (code, tournament_id, opponent["user_id"]),
    )
    if getattr(claimed, "rowcount", 1) == 0:  # someone else paired them first
        connection.rollback()
        return None
    connection.execute(
        """
        INSERT INTO games(room_code, white_user_id, black_user_id, creator_side, moves_json, grades_json, status,
            time_control, white_time_ms, black_time_ms, increment_seconds)
        VALUES (?, ?, ?, ?, '[]', '[]', 'active', ?, ?, ?, ?)
        """,
        (code, white_id, black_id, my_side, time_control,
         int(settings["seconds"]) * 1000, int(settings["seconds"]) * 1000, int(settings["increment"])),
    )
    connection.execute(
        "INSERT INTO tournament_games(room_code, tournament_id, white_id, black_id) VALUES (?, ?, ?, ?)",
        (code, tournament_id, white_id, black_id),
    )
    connection.execute("DELETE FROM tournament_waiting WHERE tournament_id = ? AND user_id = ?", (tournament_id, user_id))
    connection.commit()
    return code


@bp.post("/api/tournaments/<tournament_id>/find")
def find_tournament_game(tournament_id: str):
    user = require_user()
    if user is None:
        return error("Sign in to play in a tournament.", 401)
    window = next((w for w in ensure_tournaments() if w["id"] == tournament_id), None)
    if window is None:
        return error("That tournament is not running.", 404)
    connection = database()
    if connection.execute(
        "SELECT 1 FROM tournament_players WHERE tournament_id = ? AND user_id = ?", (tournament_id, user["id"])
    ).fetchone() is None:
        connection.execute(
            "INSERT INTO tournament_players(tournament_id, user_id, joined_at) VALUES (?, ?, ?)",
            (tournament_id, user["id"], int(time.time())),
        )
    existing = active_tournament_room(user["id"], tournament_id)
    if existing:
        connection.commit()
        return jsonify(status="matched", roomCode=existing)
    connection.execute("DELETE FROM tournament_waiting WHERE tournament_id = ? AND user_id = ?", (tournament_id, user["id"]))
    connection.execute(
        "INSERT INTO tournament_waiting(tournament_id, user_id, since) VALUES (?, ?, ?)",
        (tournament_id, user["id"], int(time.time())),
    )
    connection.commit()
    code = try_pair_tournament(tournament_id, user["id"], window["timeControl"])
    return jsonify(status="matched", roomCode=code) if code else jsonify(status="waiting")


@bp.get("/api/tournaments/<tournament_id>/status")
def tournament_find_status(tournament_id: str):
    user = require_user()
    if user is None:
        return error("Sign in to play in a tournament.", 401)
    window = next((w for w in ensure_tournaments() if w["id"] == tournament_id), None)
    if window is None:
        return error("That tournament is not running.", 404)
    connection = database()
    row = connection.execute(
        "SELECT room_code FROM tournament_waiting WHERE tournament_id = ? AND user_id = ?", (tournament_id, user["id"])
    ).fetchone()
    if row is None:
        return jsonify(status="idle")
    if row["room_code"]:
        connection.execute("DELETE FROM tournament_waiting WHERE tournament_id = ? AND user_id = ?", (tournament_id, user["id"]))
        connection.commit()
        return jsonify(status="matched", roomCode=row["room_code"])
    connection.execute("UPDATE tournament_waiting SET since = ? WHERE tournament_id = ? AND user_id = ?",
                       (int(time.time()), tournament_id, user["id"]))
    connection.commit()
    code = try_pair_tournament(tournament_id, user["id"], window["timeControl"])
    return jsonify(status="matched", roomCode=code) if code else jsonify(status="waiting")


@bp.post("/api/tournaments/<tournament_id>/cancel")
def cancel_tournament_find(tournament_id: str):
    user = require_user()
    if user is None:
        return error("Sign in first.", 401)
    connection = database()
    connection.execute("DELETE FROM tournament_waiting WHERE tournament_id = ? AND user_id = ? AND room_code IS NULL",
                       (tournament_id, user["id"]))
    connection.commit()
    return jsonify(ok=True)


COUNTRIES = {
    "AF": "Afghanistan",
    "AX": "Aland Islands",
    "AL": "Albania",
    "DZ": "Algeria",
    "AS": "American Samoa",
    "AD": "Andorra",
    "AO": "Angola",
    "AI": "Anguilla",
    "AQ": "Antarctica",
    "AG": "Antigua and Barbuda",
    "AR": "Argentina",
    "AM": "Armenia",
    "AW": "Aruba",
    "AU": "Australia",
    "AT": "Austria",
    "AZ": "Azerbaijan",
    "BS": "Bahamas",
    "BH": "Bahrain",
    "BD": "Bangladesh",
    "BB": "Barbados",
    "BY": "Belarus",
    "BE": "Belgium",
    "BZ": "Belize",
    "BJ": "Benin",
    "BM": "Bermuda",
    "BT": "Bhutan",
    "BO": "Bolivia",
    "BQ": "Bonaire, Sint Eustatius and Saba",
    "BA": "Bosnia and Herzegovina",
    "BW": "Botswana",
    "BV": "Bouvet Island",
    "BR": "Brazil",
    "IO": "British Indian Ocean Territory",
    "BN": "Brunei Darussalam",
    "BG": "Bulgaria",
    "BF": "Burkina Faso",
    "BI": "Burundi",
    "CV": "Cabo Verde",
    "KH": "Cambodia",
    "CM": "Cameroon",
    "CA": "Canada",
    "KY": "Cayman Islands",
    "CF": "Central African Republic",
    "TD": "Chad",
    "CL": "Chile",
    "CN": "China",
    "CX": "Christmas Island",
    "CC": "Cocos (Keeling) Islands",
    "CO": "Colombia",
    "KM": "Comoros",
    "CK": "Cook Islands",
    "CR": "Costa Rica",
    "HR": "Croatia",
    "CU": "Cuba",
    "CW": "Cura\u00e7ao",
    "CY": "Cyprus",
    "CZ": "Czechia",
    "CI": "C\u00f4te d'Ivoire",
    "CD": "Democratic Republic of the Congo",
    "DK": "Denmark",
    "DJ": "Djibouti",
    "DM": "Dominica",
    "DO": "Dominican Republic",
    "EC": "Ecuador",
    "EG": "Egypt",
    "SV": "El Salvador",
    "GQ": "Equatorial Guinea",
    "ER": "Eritrea",
    "EE": "Estonia",
    "SZ": "Eswatini",
    "ET": "Ethiopia",
    "FK": "Falkland Islands",
    "FO": "Faroe Islands",
    "FM": "Federated States of Micronesia",
    "FJ": "Fiji",
    "FI": "Finland",
    "FR": "France",
    "GF": "French Guiana",
    "PF": "French Polynesia",
    "TF": "French Southern Territories",
    "GA": "Gabon",
    "GM": "Gambia",
    "GE": "Georgia",
    "DE": "Germany",
    "GH": "Ghana",
    "GI": "Gibraltar",
    "GR": "Greece",
    "GL": "Greenland",
    "GD": "Grenada",
    "GP": "Guadeloupe",
    "GU": "Guam",
    "GT": "Guatemala",
    "GG": "Guernsey",
    "GN": "Guinea",
    "GW": "Guinea-Bissau",
    "GY": "Guyana",
    "HT": "Haiti",
    "HM": "Heard Island and McDonald Islands",
    "VA": "Holy See",
    "HN": "Honduras",
    "HK": "Hong Kong",
    "HU": "Hungary",
    "IS": "Iceland",
    "IN": "India",
    "ID": "Indonesia",
    "IR": "Iran",
    "IQ": "Iraq",
    "IE": "Ireland",
    "IM": "Isle of Man",
    "IL": "Israel",
    "IT": "Italy",
    "JM": "Jamaica",
    "JP": "Japan",
    "JE": "Jersey",
    "JO": "Jordan",
    "KZ": "Kazakhstan",
    "KE": "Kenya",
    "KI": "Kiribati",
    "KW": "Kuwait",
    "KG": "Kyrgyzstan",
    "LA": "Laos",
    "LV": "Latvia",
    "LB": "Lebanon",
    "LS": "Lesotho",
    "LR": "Liberia",
    "LY": "Libya",
    "LI": "Liechtenstein",
    "LT": "Lithuania",
    "LU": "Luxembourg",
    "MO": "Macau",
    "MG": "Madagascar",
    "MW": "Malawi",
    "MY": "Malaysia",
    "MV": "Maldives",
    "ML": "Mali",
    "MT": "Malta",
    "MH": "Marshall Islands",
    "MQ": "Martinique",
    "MR": "Mauritania",
    "MU": "Mauritius",
    "YT": "Mayotte",
    "MX": "Mexico",
    "MD": "Moldova",
    "MC": "Monaco",
    "MN": "Mongolia",
    "ME": "Montenegro",
    "MS": "Montserrat",
    "MA": "Morocco",
    "MZ": "Mozambique",
    "MM": "Myanmar",
    "NA": "Namibia",
    "NR": "Nauru",
    "NP": "Nepal",
    "NL": "Netherlands",
    "NC": "New Caledonia",
    "NZ": "New Zealand",
    "NI": "Nicaragua",
    "NE": "Niger",
    "NG": "Nigeria",
    "NU": "Niue",
    "NF": "Norfolk Island",
    "KP": "North Korea",
    "MK": "North Macedonia",
    "MP": "Northern Mariana Islands",
    "NO": "Norway",
    "OM": "Oman",
    "PK": "Pakistan",
    "PW": "Palau",
    "PA": "Panama",
    "PG": "Papua New Guinea",
    "PY": "Paraguay",
    "PE": "Peru",
    "PH": "Philippines",
    "PN": "Pitcairn",
    "PL": "Poland",
    "PT": "Portugal",
    "PR": "Puerto Rico",
    "QA": "Qatar",
    "CG": "Republic of the Congo",
    "RO": "Romania",
    "RU": "Russia",
    "RW": "Rwanda",
    "RE": "R\u00e9union",
    "BL": "Saint Barth\u00e9lemy",
    "SH": "Saint Helena, Ascension and Tristan da Cunha",
    "KN": "Saint Kitts and Nevis",
    "LC": "Saint Lucia",
    "MF": "Saint Martin",
    "PM": "Saint Pierre and Miquelon",
    "VC": "Saint Vincent and the Grenadines",
    "WS": "Samoa",
    "SM": "San Marino",
    "ST": "Sao Tome and Principe",
    "SA": "Saudi Arabia",
    "SN": "Senegal",
    "RS": "Serbia",
    "SC": "Seychelles",
    "SL": "Sierra Leone",
    "SG": "Singapore",
    "SX": "Sint Maarten",
    "SK": "Slovakia",
    "SI": "Slovenia",
    "SB": "Solomon Islands",
    "SO": "Somalia",
    "ZA": "South Africa",
    "GS": "South Georgia and the South Sandwich Islands",
    "KR": "South Korea",
    "SS": "South Sudan",
    "ES": "Spain",
    "LK": "Sri Lanka",
    "PS": "State of Palestine",
    "SD": "Sudan",
    "SR": "Suriname",
    "SJ": "Svalbard and Jan Mayen",
    "SE": "Sweden",
    "CH": "Switzerland",
    "SY": "Syria",
    "TW": "Taiwan",
    "TJ": "Tajikistan",
    "TZ": "Tanzania",
    "TH": "Thailand",
    "TL": "Timor-Leste",
    "TG": "Togo",
    "TK": "Tokelau",
    "TO": "Tonga",
    "TT": "Trinidad and Tobago",
    "TN": "Tunisia",
    "TM": "Turkmenistan",
    "TC": "Turks and Caicos Islands",
    "TV": "Tuvalu",
    "TR": "T\u00fcrkiye",
    "UG": "Uganda",
    "UA": "Ukraine",
    "AE": "United Arab Emirates",
    "GB": "United Kingdom",
    "US": "United States",
    "UM": "United States Minor Outlying Islands",
    "UY": "Uruguay",
    "UZ": "Uzbekistan",
    "VU": "Vanuatu",
    "VE": "Venezuela",
    "VN": "Vietnam",
    "VG": "Virgin Islands (British)",
    "VI": "Virgin Islands (U.S.)",
    "WF": "Wallis and Futuna",
    "EH": "Western Sahara",
    "YE": "Yemen",
    "ZM": "Zambia",
    "ZW": "Zimbabwe",
}
RATING_POOLS = ("rapid", "blitz", "bullet")


def pool_for_time_control(time_control: str) -> str:
    return "bullet" if time_control.startswith("bullet") else "blitz" if time_control.startswith("blitz") else "rapid"


def count_moves(moves_json: str | None) -> int:
    try:
        return len([item for item in json.loads(moves_json or "[]") if not is_marker(item)])
    except ValueError:
        return 0


@bp.get("/member/<username>")
def member_page(username: str):
    return send_from_directory(ROOT / "public", "profile.html")


@bp.get("/api/members/<username>")
def member_profile(username: str):
    db = database()
    profile = db.execute(
        "SELECT id, username, rating, bullet_rating, blitz_rating, rapid_rating, puzzle_rating, "
        "puzzle_solved, daily_puzzle_streak, created_at, bio, country, avatar_style, last_seen_at "
        "FROM users WHERE username = ? COLLATE NOCASE",
        (username,),
    ).fetchone()
    if profile is None:
        return error("That account could not be found.", 404)
    uid = profile["id"]
    viewer = current_user()

    rows = db.execute(
        """
        SELECT g.room_code, g.result, g.created_at, g.bot_elo, g.time_control, g.moves_json,
            g.rating_changes_json,
            CASE WHEN g.white_user_id = ? THEN 'white' ELSE 'black' END AS side,
            CASE WHEN g.white_user_id = ? THEN black.username ELSE white.username END AS opponent,
            CASE WHEN g.white_user_id = ? THEN black.id ELSE white.id END AS opponent_id
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE (g.white_user_id = ? OR g.black_user_id = ?)
            AND g.status = 'completed' AND g.result IS NOT NULL AND g.is_skin_preview = 0
        ORDER BY g.created_at DESC, g.id DESC
        """,
        (uid, uid, uid, uid, uid),
    ).fetchall()

    stats = {pool: {"games": 0, "wins": 0, "draws": 0, "losses": 0, "best": None} for pool in RATING_POOLS}
    history = {pool: [] for pool in RATING_POOLS}
    games = []
    for game in rows:
        won = game["result"].startswith("White wins" if game["side"] == "white" else "Black wins")
        drawn = game["result"].startswith("Draw")
        outcome = "win" if won else "draw" if drawn else "loss"
        pool = pool_for_time_control(game["time_control"])
        bucket = stats[pool]
        bucket["games"] += 1
        bucket["wins" if won else "draws" if drawn else "losses"] += 1
        change = after = before = None
        if game["rating_changes_json"]:
            side_change = json.loads(game["rating_changes_json"]).get(game["side"])
            if side_change:
                change, after, before = side_change.get("change"), side_change.get("after"), side_change.get("before")
        if after is not None:
            history[pool].append({"t": str(game["created_at"]), "rating": after})
            bucket["best"] = after if bucket["best"] is None else max(bucket["best"], after)
        games.append({
            "code": game["room_code"],
            "outcome": outcome,
            "result": game["result"],
            "opponent": bot_display_name(game["bot_elo"]) if game["bot_elo"] is not None and not game["opponent"] else game["opponent"] or "Guest",
            "opponentIsBot": game["bot_elo"] is not None and not game["opponent"],
            "opponentRating": game["bot_elo"],
            "side": game["side"],
            "ratingChange": change,
            "ratingAfter": after,
            "timeControl": TIME_CONTROLS.get(game["time_control"], {}).get("label", game["time_control"]),
            "pool": pool,
            "moves": (count_moves(game["moves_json"]) + 1) // 2,
            "playedAt": str(game["created_at"]),
        })
    for pool in RATING_POOLS:
        history[pool].reverse()  # oldest first for the chart
        current = profile[f"{pool}_rating"]
        stats[pool]["rating"] = current
        stats[pool]["best"] = max(stats[pool]["best"] or current, current)
        stats[pool]["history"] = history[pool][-120:]

    friends = db.execute(
        """
        SELECT u.id, u.username, u.rating, u.country, u.avatar_style, u.last_seen_at FROM friendships f
        JOIN users u ON u.id = CASE WHEN f.user_one = ? THEN f.user_two ELSE f.user_one END
        WHERE f.user_one = ? OR f.user_two = ?
        ORDER BY u.rating DESC, LOWER(u.username)
        """,
        (uid, uid, uid),
    ).fetchall()
    relation = None
    if viewer is not None and viewer["id"] != uid:
        low, high = sorted((viewer["id"], uid))
        if db.execute("SELECT 1 FROM friendships WHERE user_one = ? AND user_two = ?", (low, high)).fetchone():
            relation = "friends"
        elif db.execute(
            "SELECT 1 FROM friend_requests WHERE sender_id = ? AND receiver_id = ?", (viewer["id"], uid)
        ).fetchone():
            relation = "requested"
    total = sum(stats[pool]["games"] for pool in RATING_POOLS)
    return jsonify(profile={
        "id": uid,
        "username": profile["username"],
        "joinedAt": str(profile["created_at"]),
        "lastSeen": profile["last_seen_at"],
        "serverNow": int(time.time()),
        "bio": profile["bio"] or "",
        "country": shown_country(profile["country"]),
        "countryHidden": profile["country"] == "--",
        "countryName": COUNTRIES.get(profile["country"] or ""),
        "avatarStyle": profile["avatar_style"] or 0,
        "avatarUrl": avatar_url(uid),
        "online": is_online(profile["last_seen_at"]),
        "isSelf": viewer is not None and viewer["id"] == uid,
        "signedIn": viewer is not None,
        "relation": relation,
        "stats": stats,
        "record": {
            "games": total,
            "wins": sum(stats[pool]["wins"] for pool in RATING_POOLS),
            "draws": sum(stats[pool]["draws"] for pool in RATING_POOLS),
            "losses": sum(stats[pool]["losses"] for pool in RATING_POOLS),
        },
        "puzzles": {
            "rating": profile["puzzle_rating"],
            "solved": profile["puzzle_solved"],
            "dailyStreak": profile["daily_puzzle_streak"],
        },
        "friends": [
            {"username": f["username"], "rating": f["rating"], "country": f["country"],
             "avatarStyle": f["avatar_style"] or 0, "avatarUrl": avatar_url(f["id"]),
             "online": is_online(f["last_seen_at"])}
            for f in friends
        ],
        "games": games[:100],
    })


@bp.post("/api/profile/detect-country")
def detect_country():
    """The browser guesses the country from its time zone / language; we only fill an empty one."""
    user = require_user()
    if user is None:
        return jsonify(ok=True)
    code = json_body().get("country")
    if isinstance(code, str) and code.upper() in COUNTRIES:
        database().execute(
            "UPDATE users SET country = ? WHERE id = ? AND (country IS NULL OR country = '')", (code.upper(), user["id"])
        )
        database().commit()
    return jsonify(ok=True)


@bp.post("/api/profile")
def update_profile():
    user = require_user()
    if user is None:
        return error("Sign in to edit your profile.", 401)
    body = json_body()
    bio = body.get("bio", "")
    country = body.get("country") or "--"  # "--" = chose not to show one
    avatar_style = body.get("avatarStyle", 0)
    if not isinstance(bio, str) or len(bio) > 160:
        return error("Your bio can be up to 160 characters.")
    if country != "--" and country not in COUNTRIES:
        return error("Choose a country from the list.")
    if not isinstance(avatar_style, int) or isinstance(avatar_style, bool) or not 0 <= avatar_style < 12:
        return error("Choose one of the avatars.")
    connection = database()
    connection.execute(
        "UPDATE users SET bio = ?, country = ?, avatar_style = ? WHERE id = ?",
        (bio.strip(), country, avatar_style, user["id"]),
    )
    connection.commit()
    return jsonify(ok=True)


MATE_EFFECTS = {"edit", "shatter", "fall", "glitch", "malevolent", "hollow", "hollow-fired", "titan", "slayer", "revenant", "off"}


@bp.post("/api/mate-effect")
def set_mate_effect():
    user = require_user()
    if user is None:
        return error("Sign in to save your checkmate effect.", 401)
    effect = json_body().get("effect")
    if effect not in MATE_EFFECTS:
        return error("Choose one of the checkmate effects.")
    connection = database()
    connection.execute("UPDATE users SET mate_effect = ? WHERE id = ?", (effect, user["id"]))
    connection.commit()
    return jsonify(ok=True)


@bp.get("/api/countries")
def countries():
    return jsonify(countries=COUNTRIES)


@bp.post("/api/register")
def register():
    body = json_body()
    username = body.get("username")
    password = body.get("password")
    if not isinstance(username, str) or not USERNAME.fullmatch(username):
        return error("Usernames must be 3–20 letters, numbers, or underscores.")
    if not isinstance(password, str) or len(password) < 10 or len(password) > 128:
        return error("Passwords must be between 10 and 128 characters.")
    try:
        database().execute(
            "INSERT INTO users(username, password_hash) VALUES (?, ?)",
            (username, generate_password_hash(password)),
        )
        database().commit()
    except DatabaseIntegrityError:
        return error("That username is already taken.", 409)
    user = database().execute(
        "SELECT id, username, rating FROM users WHERE username = ? COLLATE NOCASE",
        (username,),
    ).fetchone()
    if user is None:
        raise RuntimeError("The newly created account could not be loaded.")
    start_session(user["id"], body.get("remember") is True)
    return jsonify(user=user_json(user)), 201


@bp.post("/api/login")
def login():
    body = json_body()
    username = body.get("username")
    password = body.get("password")
    if not isinstance(username, str) or not isinstance(password, str):
        return error("Enter your username and password.")
    user = database().execute(
        "SELECT id, username, password_hash, rating FROM users WHERE username = ? COLLATE NOCASE",
        (username,),
    ).fetchone()
    if user is None or not check_password_hash(user["password_hash"], password):
        return error("Username or password is incorrect.", 401)
    start_session(user["id"], body.get("remember") is True)
    return jsonify(user=user_json(user))


# ---------- Email: account email, verification and password reset ----------

EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")
TOKEN_LIFETIMES = {"verify": 24 * 3600, "reset": 3600}
_token_table_ready = False
_forgot_attempts: dict[str, list[float]] = {}


def email_configured() -> bool:
    return bool(os.environ.get("SMTP_HOST") and os.environ.get("SMTP_FROM"))


def send_email(to: str, subject: str, body: str) -> None:
    """Send through the SMTP server named in the environment (SMTP_HOST, SMTP_PORT,
    SMTP_USER, SMTP_PASSWORD, SMTP_FROM; SMTP_SSL=1 for implicit TLS on port 465)."""
    message = EmailMessage()
    message["From"] = os.environ["SMTP_FROM"]
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER")
    password = os.environ.get("SMTP_PASSWORD", "")
    if os.environ.get("SMTP_SSL") == "1":
        client: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=15)
    else:
        client = smtplib.SMTP(host, port, timeout=15)
        client.starttls()
    with client:
        if user:
            client.login(user, password)
        client.send_message(message)


def send_email_in_background(to: str, subject: str, body: str) -> None:
    def work() -> None:
        try:
            send_email(to, subject, body)
            print(f"Email sent to {to}: {subject}", flush=True)
        except Exception as exc:  # never break a request over a mail failure
            print(f"Could not send email to {to}: {exc}", flush=True)

    threading.Thread(target=work, daemon=True).start()


def site_url() -> str:
    configured = os.environ.get("SITE_URL")
    return (configured or request.host_url).rstrip("/")


def ensure_token_table() -> None:
    global _token_table_ready
    if _token_table_ready:
        return
    connection = database()
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS account_tokens (
            token_hash VARCHAR(64) PRIMARY KEY,
            user_id INTEGER NOT NULL,
            kind VARCHAR(16) NOT NULL,
            email VARCHAR(254),
            expires_at INTEGER NOT NULL
        )
        """
    )
    connection.commit()
    _token_table_ready = True


def make_token(user_id: int, kind: str, email: str | None = None) -> str:
    ensure_token_table()
    token = secrets.token_urlsafe(32)
    connection = database()
    connection.execute("DELETE FROM account_tokens WHERE user_id = ? AND kind = ?", (user_id, kind))
    connection.execute(
        "INSERT INTO account_tokens(token_hash, user_id, kind, email, expires_at) VALUES (?, ?, ?, ?, ?)",
        (hashlib.sha256(token.encode()).hexdigest(), user_id, kind, email, int(time.time()) + TOKEN_LIFETIMES[kind]),
    )
    connection.commit()
    return token


def take_token(token: str, kind: str) -> Any:
    """Look a token up and consume it. Returns the row or None when invalid or expired."""
    ensure_token_table()
    digest = hashlib.sha256(token.encode()).hexdigest()
    connection = database()
    row = connection.execute(
        "SELECT user_id, email, expires_at FROM account_tokens WHERE token_hash = ? AND kind = ?",
        (digest, kind),
    ).fetchone()
    if row is None:
        return None
    connection.execute("DELETE FROM account_tokens WHERE token_hash = ?", (digest,))
    connection.commit()
    return row if row["expires_at"] >= time.time() else None


def send_verification(user_id: int, username: str, email: str) -> None:
    token = make_token(user_id, "verify", email)
    link = f"{site_url()}/verify-email?token={token}"
    send_email_in_background(
        email,
        "Confirm your email for Chess",
        f"Hi {username},\n\nConfirm this email address for your account by opening:\n{link}\n\n"
        "The link works for 24 hours. If you did not ask for this, ignore this email.",
    )


@bp.get("/api/account")
def account_info():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    row = database().execute("SELECT email, email_verified FROM users WHERE id = ?", (user["id"],)).fetchone()
    return jsonify(
        username=user["username"],
        email=row["email"],
        emailVerified=bool(row["email_verified"]),
        emailConfigured=email_configured(),
    )


def password_ok(user_id: int, password: Any) -> bool:
    if not isinstance(password, str):
        return False
    row = database().execute("SELECT password_hash FROM users WHERE id = ?", (user_id,)).fetchone()
    return bool(row and check_password_hash(row["password_hash"], password))


@bp.post("/api/account/email")
def set_account_email():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    body = json_body()
    email = body.get("email")
    if not isinstance(email, str) or len(email.strip()) > 254 or not EMAIL_PATTERN.fullmatch(email.strip()):
        return error("Enter a valid email address.")
    email = email.strip().lower()
    if not password_ok(user["id"], body.get("password")):
        return error("Your password is incorrect.", 403)
    connection = database()
    taken = connection.execute(
        "SELECT id FROM users WHERE LOWER(email) = ? AND email_verified = 1 AND id != ?",
        (email, user["id"]),
    ).fetchone()
    if taken is not None:
        return error("That email is already used by another account.", 409)
    connection.execute("UPDATE users SET email = ?, email_verified = 0 WHERE id = ?", (email, user["id"]))
    connection.commit()
    if not email_configured():
        return jsonify(ok=True, emailSent=False,
                       message="Email saved, but this server cannot send email yet, so it can't be confirmed.")
    send_verification(user["id"], user["username"], email)
    return jsonify(ok=True, emailSent=True, message=f"We sent a confirmation link to {email}.")


@bp.post("/api/account/email/resend")
def resend_verification():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    row = database().execute("SELECT email, email_verified FROM users WHERE id = ?", (user["id"],)).fetchone()
    if not row["email"] or row["email_verified"]:
        return error("There is no email waiting to be confirmed.")
    if not email_configured():
        return error("This server cannot send email yet.", 503)
    send_verification(user["id"], user["username"], row["email"])
    return jsonify(ok=True, message=f"We sent a confirmation link to {row['email']}.")


@bp.post("/api/account/email/remove")
def remove_account_email():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    if not password_ok(user["id"], json_body().get("password")):
        return error("Your password is incorrect.", 403)
    connection = database()
    connection.execute("UPDATE users SET email = NULL, email_verified = 0 WHERE id = ?", (user["id"],))
    connection.commit()
    return jsonify(ok=True, message="Email removed.")


@bp.get("/verify-email")
def verify_email():
    token = request.args.get("token", "")
    row = take_token(token, "verify") if token else None
    if row is None:
        return redirect("/?email=invalid")
    connection = database()
    connection.execute(
        "UPDATE users SET email_verified = 1 WHERE id = ? AND LOWER(email) = ?",
        (row["user_id"], (row["email"] or "").lower()),
    )
    connection.commit()
    return redirect("/?email=verified")


@bp.post("/api/account/password")
def change_password():
    user = current_user()
    if user is None:
        return error("Sign in first.", 401)
    body = json_body()
    new_password = body.get("newPassword")
    if not password_ok(user["id"], body.get("password")):
        return error("Your current password is incorrect.", 403)
    if not isinstance(new_password, str) or not 10 <= len(new_password) <= 128:
        return error("Passwords must be between 10 and 128 characters.")
    connection = database()
    connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", (generate_password_hash(new_password), user["id"]))
    connection.commit()
    return jsonify(ok=True, message="Password changed.")


@bp.post("/api/password/forgot")
def forgot_password():
    """Always answers the same way so nobody can probe which usernames or emails exist."""
    body = json_body()
    identifier = body.get("identifier")
    generic = jsonify(ok=True, message="If that account has a confirmed email, a reset link is on its way.")
    if not isinstance(identifier, str) or not identifier.strip():
        return error("Enter your username or email.")
    if not email_configured():
        return error("This server cannot send email yet, so passwords can't be reset by email.", 503)
    now = time.time()
    key = request.remote_addr or "unknown"
    recent = [t for t in _forgot_attempts.get(key, []) if now - t < 600]
    if len(recent) >= 5:
        return error("Too many reset requests. Try again in a few minutes.", 429)
    _forgot_attempts[key] = recent + [now]
    identifier = identifier.strip()[:254]
    row = database().execute(
        """
        SELECT id, username, email FROM users
        WHERE (username = ? COLLATE NOCASE OR LOWER(email) = ?) AND email IS NOT NULL AND email_verified = 1
        LIMIT 1
        """,
        (identifier, identifier.lower()),
    ).fetchone()
    if row is None:
        print(f"Password reset: no account with a confirmed email matches {identifier!r}. "
              "Add an email in Settings and open the confirmation link first.", flush=True)
    if row is not None:
        print(f"Password reset: sending a reset link to {row['email']}.", flush=True)
        token = make_token(row["id"], "reset")
        send_email_in_background(
            row["email"],
            "Reset your Chess password",
            f"Hi {row['username']},\n\nReset your password by opening:\n{site_url()}/reset-password?token={token}\n\n"
            "The link works for one hour. If you did not ask for this, ignore this email.",
        )
    return generic


@bp.get("/reset-password")
def reset_password_page():
    return send_from_directory(ROOT / "public", "lobby.html")


@bp.post("/api/password/reset")
def reset_password():
    body = json_body()
    token = body.get("token")
    password = body.get("password")
    if not isinstance(password, str) or not 10 <= len(password) <= 128:
        return error("Passwords must be between 10 and 128 characters.")
    row = take_token(token, "reset") if isinstance(token, str) and token else None
    if row is None:
        return error("This reset link is invalid or has expired. Ask for a new one.", 400)
    connection = database()
    connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", (generate_password_hash(password), row["user_id"]))
    connection.commit()
    return jsonify(ok=True, message="Password updated. You can sign in now.")


@bp.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


def require_user() -> sqlite3.Row | None:
    return current_user()


@bp.get("/api/dashboard")
def dashboard():
    user = require_user()
    if user is None:
        return error("Sign in to use your friends list.", 401)
    connection = database()
    now_ms = int(time.time() * 1000)
    connection.execute(
        """
        UPDATE games SET
            white_last_seen_at = CASE WHEN white_user_id = ? THEN ? ELSE white_last_seen_at END,
            black_last_seen_at = CASE WHEN black_user_id = ? THEN ? ELSE black_last_seen_at END
        WHERE status = 'waiting' AND invited_user_id IS NOT NULL
            AND (
                (creator_side = 'w' AND white_user_id = ?)
                OR (creator_side = 'b' AND black_user_id = ?)
            )
        """,
        (user["id"], now_ms, user["id"], now_ms, user["id"], user["id"]),
    )
    connection.commit()

    friends = connection.execute(
        """
        SELECT u.id, u.username, u.rating, u.country, u.last_seen_at FROM friendships f
        JOIN users u ON u.id = CASE WHEN f.user_one = ? THEN f.user_two ELSE f.user_one END
        WHERE f.user_one = ? OR f.user_two = ?
        ORDER BY u.username COLLATE NOCASE
        """,
        (user["id"], user["id"], user["id"]),
    ).fetchall()
    friend_ids = [friend["id"] for friend in friends]
    live_rooms: dict[int, str] = {}
    if friend_ids:
        marks = ",".join("?" for _ in friend_ids)
        for row in connection.execute(
            f"""
            SELECT room_code, white_user_id, black_user_id FROM games
            WHERE status = 'active' AND is_skin_preview = 0 AND bot_elo IS NULL
                AND (white_user_id IN ({marks}) OR black_user_id IN ({marks}))
            """,
            (*friend_ids, *friend_ids),
        ).fetchall():
            for uid in (row["white_user_id"], row["black_user_id"]):
                if uid in friend_ids:
                    live_rooms[uid] = row["room_code"]
    requests = connection.execute(
        """
        SELECT r.id, u.id AS user_id, u.username FROM friend_requests r
        JOIN users u ON u.id = r.sender_id WHERE r.receiver_id = ?
        ORDER BY r.created_at
        """,
        (user["id"],),
    ).fetchall()
    sent_requests = connection.execute(
        """
        SELECT r.id, u.id AS user_id, u.username FROM friend_requests r
        JOIN users u ON u.id = r.receiver_id WHERE r.sender_id = ?
        ORDER BY r.created_at
        """,
        (user["id"],),
    ).fetchall()
    invitations = connection.execute(
        """
        SELECT g.room_code,
            CASE WHEN g.white_user_id = g.invited_user_id
                THEN black.username ELSE white.username END AS inviter
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE g.invited_user_id = ? AND g.status = 'waiting'
            AND g.is_skin_preview = 0
        ORDER BY g.created_at DESC
        """,
        (user["id"],),
    ).fetchall()
    games = connection.execute(
        """
        SELECT g.room_code, g.status, g.created_at, g.bot_elo, g.creator_side,
            g.invited_user_id, g.white_user_id, g.black_user_id,
            g.white_last_seen_at, g.black_last_seen_at,
            white.username AS white_name, black.username AS black_name
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE (g.white_user_id = ? OR g.black_user_id = ?)
            AND g.status != 'completed' AND g.is_skin_preview = 0
        ORDER BY g.created_at DESC
        """,
        (user["id"], user["id"]),
    ).fetchall()
    now_ms = int(time.time() * 1000)
    game_items = []
    for game in games:
        creator_side = game["creator_side"]
        opponent_side = "b" if creator_side == "w" else "w"
        opponent_color = "black" if opponent_side == "b" else "white"
        creator_color = "white" if creator_side == "w" else "black"
        opponent_seen = game[f"{opponent_color}_last_seen_at"]
        game_item = dict(game)
        game_item["is_creator"] = game[f"{creator_color}_user_id"] == user["id"]
        game_item["opponent_present"] = (
            game["status"] == "waiting"
            and game["invited_user_id"] is not None
            and opponent_seen is not None
            and now_ms - opponent_seen <= PRESENCE_TIMEOUT_MS
        )
        if game["bot_elo"] is not None and not game["black_name"]:
            game_item["black_name"] = bot_display_name(game["bot_elo"])
        game_items.append(game_item)

    return jsonify(
        friends=sorted(
            [{**user_json(friend), "online": is_online(friend["last_seen_at"]), "avatarUrl": avatar_url(friend["id"]),
              "liveRoom": live_rooms.get(friend["id"])}
             for friend in friends],
            key=lambda f: (not f["online"], f["username"].lower())),
        requests=[dict(row) for row in requests],
        sentRequests=[dict(row) for row in sent_requests],
        invitations=[dict(row) for row in invitations],
        games=game_items,
    )


@bp.post("/api/friends/requests")
def send_friend_request():
    user = require_user()
    if user is None:
        return error("Sign in to add friends.", 401)
    body = json_body()
    username = body.get("username")
    user_id = body.get("userId")
    if isinstance(user_id, int):
        target = database().execute(
            "SELECT id, username, rating FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    elif isinstance(username, str) and username.strip():
        target = database().execute(
            "SELECT id, username, rating FROM users WHERE username = ? COLLATE NOCASE",
            (username.strip(),),
        ).fetchone()
    else:
        return error("Enter a username.")
    if target is None:
        return error("No account has that username or ID.", 404)
    if target["id"] == user["id"]:
        return error("You cannot add yourself as a friend.")
    first, second = sorted((user["id"], target["id"]))
    if database().execute(
        "SELECT 1 FROM friendships WHERE user_one = ? AND user_two = ?",
        (first, second),
    ).fetchone():
        return error("You are already friends.", 409)
    outgoing = database().execute(
        "SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ?",
        (user["id"], target["id"]),
    ).fetchone()
    if outgoing:
        return jsonify(status="pending", requestId=outgoing["id"], friend=user_json(target))
    incoming = database().execute(
        "SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ?",
        (target["id"], user["id"]),
    ).fetchone()
    if incoming:
        database().execute(
            "DELETE FROM friend_requests WHERE id = ?", (incoming["id"],)
        )
        database().execute(
            "INSERT INTO friendships(user_one, user_two) VALUES (?, ?)",
            (first, second),
        )
        database().commit()
        return jsonify(status="friends", friend=user_json(target))
    try:
        database().execute(
            "INSERT INTO friend_requests(sender_id, receiver_id) VALUES (?, ?)",
            (user["id"], target["id"]),
        )
        database().commit()
    except DatabaseIntegrityError:
        return error("A friend request is already waiting.", 409)
    return jsonify(status="sent", friend=user_json(target)), 201


@bp.post("/api/friends/requests/<int:request_id>")
def answer_friend_request(request_id: int):
    user = require_user()
    if user is None:
        return error("Sign in to manage friend requests.", 401)
    body = json_body()
    accept = body.get("accept")
    if not isinstance(accept, bool):
        return error("Choose whether to accept this request.")
    connection = database()
    row = connection.execute(
        "SELECT sender_id FROM friend_requests WHERE id = ? AND receiver_id = ?",
        (request_id, user["id"]),
    ).fetchone()
    if row is None:
        return error("That friend request no longer exists.", 404)
    connection.execute("DELETE FROM friend_requests WHERE id = ?", (request_id,))
    if accept:
        first, second = sorted((user["id"], row["sender_id"]))
        connection.execute(
            "INSERT OR IGNORE INTO friendships(user_one, user_two) VALUES (?, ?)",
            (first, second),
        )
    connection.commit()
    return jsonify(ok=True)


def new_room_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    connection = database()
    for _attempt in range(10):
        code = "".join(secrets.choice(alphabet) for _ in range(8))
        if connection.execute(
            "SELECT 1 FROM games WHERE room_code = ?", (code,)
        ).fetchone() is None:
            return code
    raise RuntimeError("Could not allocate a unique room code.")


def room_user_is_friend(user_id: int, friend_id: int) -> bool:
    first, second = sorted((user_id, friend_id))
    return database().execute(
        "SELECT 1 FROM friendships WHERE user_one = ? AND user_two = ?",
        (first, second),
    ).fetchone() is not None


def requested_time_control() -> tuple[str, dict[str, int | str]] | None:
    value = json_body().get("timeControl", "rapid_10_0")
    if not isinstance(value, str) or value not in TIME_CONTROLS:
        return None
    return value, TIME_CONTROLS[value]


def rating_pool(time_control: str) -> str:
    if time_control.startswith("bullet"):
        return "bullet"
    if time_control.startswith("blitz"):
        return "blitz"
    return "rapid"


MATCH_WIDEN_EVERY_MS = 4000
MATCH_WIDEN_STEP = 100
MATCH_MAX_WIDTH = 900
MATCH_STALE_MS = 8000
MATCH_BOT_FALLBACK_MS = 20000
# when nobody else is searching, a bot opponent is found after just a short, natural-looking wait
MATCH_ALONE_FALLBACK_MS = 2500
MATCH_RESULT_TTL_MS = 60000


def ticket_width(ticket, now_ms: int) -> int:
    elapsed = max(0, now_ms - int(ticket["requested_at_ms"]))
    grown = int(ticket["range_width"]) + elapsed // MATCH_WIDEN_EVERY_MS * MATCH_WIDEN_STEP
    return min(MATCH_MAX_WIDTH, max(int(ticket["range_width"]), grown))


def matched_response(ticket, rating: int):
    return jsonify(
        status="matched",
        matchedBy="player",
        roomCode=ticket["room_code"],
        playerSide=ticket["player_side"],
        opponentName=ticket["opponent_name"] or "Opponent",
        rating=rating,
    )


FAKE_PREFIX = "!fake"
FAKE_ACCOUNT_COUNT = 48
FAKE_FIRST = ["alex", "sam", "jay", "mia", "leo", "nora", "kai", "zoe", "omar", "ivy", "liam", "ruby", "max", "ella",
              "finn", "lucy", "ravi", "anya", "theo", "maya", "luca", "isla", "hugo", "tara", "noah", "elif", "dev", "sara"]
FAKE_TAIL = ["chess", "gambit", "knight", "pawn", "rook", "fork", "mate", "blitz", "queen", "castle", "tempo", "endgame"]


def ensure_fake_accounts(connection: DatabaseConnection) -> None:
    """Create the pool of matchmaking opponents once. They look like ordinary players,
    cannot be signed in to, and are rated like anyone else."""
    have = connection.execute(
        "SELECT COUNT(*) AS n FROM users WHERE password_hash LIKE ?", (FAKE_PREFIX + "%",)
    ).fetchone()["n"]
    attempts = 0
    while have < FAKE_ACCOUNT_COUNT and attempts < FAKE_ACCOUNT_COUNT * 6:
        attempts += 1
        first, tail = secrets.choice(FAKE_FIRST), secrets.choice(FAKE_TAIL)
        style = secrets.randbelow(4)
        name = (
            f"{first}_{tail}" if style == 0 else f"{first}{tail}{secrets.randbelow(99)}" if style == 1
            else f"{first.capitalize()}{tail.capitalize()}" if style == 2 else f"{tail}.{first}{secrets.randbelow(900) + 10}"
        )[:20]
        if connection.execute("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE", (name,)).fetchone():
            continue
        rating = 500 + secrets.randbelow(1100)
        connection.execute(
            "INSERT INTO users(username, password_hash, rating, bullet_rating, blitz_rating, rapid_rating, "
            "rated_games, country, avatar_style, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (name, f"{FAKE_PREFIX}${secrets.token_hex(16)}", rating, rating, rating, rating,
             20 + secrets.randbelow(300), secrets.choice(list(COUNTRIES)), secrets.randbelow(12), int(time.time())),
        )
        have += 1


def pick_fake_opponent(connection: DatabaseConnection, pool: str, rating: int):
    """A random matchmaking account, nudged to a rating close to the player's."""
    ensure_fake_accounts(connection)
    rows = connection.execute(
        f"SELECT id, username, {pool}_rating AS rating FROM users WHERE password_hash LIKE ? "
        f"ORDER BY ABS({pool}_rating - ?) LIMIT 8",
        (FAKE_PREFIX + "%", rating),
    ).fetchall()
    chosen = secrets.choice(rows)
    # Close to the player's rating but never identical: 8 to 50 points either way.
    offset = (8 + secrets.randbelow(43)) * (1 if secrets.randbelow(2) else -1)
    target = max(100, rating + offset)
    connection.execute(
        f"UPDATE users SET rating = ?, {pool}_rating = ? WHERE id = ?", (target, target, chosen["id"])
    )
    return chosen["id"], chosen["username"]


def find_opponent(connection: DatabaseConnection, ticket, now_ms: int):
    """Pick the closest-rated, longest-waiting live ticket both players accept."""
    my_width = ticket_width(ticket, now_ms)
    candidates = connection.execute(
        """
        SELECT user_id, rating, range_width, requested_at_ms
        FROM matchmaking_tickets
        WHERE time_control = ? AND user_id != ? AND room_code IS NULL
          AND last_seen_ms >= ?
        """,
        (ticket["time_control"], ticket["user_id"], now_ms - MATCH_STALE_MS),
    ).fetchall()
    best = None
    for row in candidates:
        gap = abs(int(row["rating"]) - int(ticket["rating"]))
        if gap > max(my_width, ticket_width(row, now_ms)):
            continue
        key = (gap, int(row["requested_at_ms"]))
        if best is None or key < best[0]:
            best = (key, row)
    return best[1] if best else None


def pair_players(connection: DatabaseConnection, ticket, opponent) -> tuple[str, str, str]:
    settings = TIME_CONTROLS[ticket["time_control"]]
    code = new_room_code()
    my_side = "w" if secrets.randbelow(2) == 0 else "b"
    white_id, black_id = (
        (ticket["user_id"], opponent["user_id"]) if my_side == "w"
        else (opponent["user_id"], ticket["user_id"])
    )
    connection.execute(
        """
        INSERT INTO games(
            room_code, white_user_id, black_user_id, creator_side,
            moves_json, grades_json, status, time_control,
            white_time_ms, black_time_ms, increment_seconds
        )
        VALUES (?, ?, ?, ?, '[]', '[]', 'active', ?, ?, ?, ?)
        """,
        (
            code, white_id, black_id, my_side, ticket["time_control"],
            int(settings["seconds"]) * 1000, int(settings["seconds"]) * 1000,
            int(settings["increment"]),
        ),
    )
    names = {
        row["id"]: row["username"]
        for row in connection.execute(
            "SELECT id, username FROM users WHERE id IN (?, ?)",
            (ticket["user_id"], opponent["user_id"]),
        ).fetchall()
    }
    # Leave a result on the waiting player's ticket so their next poll finds the game.
    connection.execute(
        "UPDATE matchmaking_tickets SET room_code = ?, player_side = ?, opponent_name = ? "
        "WHERE user_id = ?",
        (code, "b" if my_side == "w" else "w",
         names.get(ticket["user_id"], "Opponent"), opponent["user_id"]),
    )
    connection.execute(
        "DELETE FROM matchmaking_tickets WHERE user_id = ?", (ticket["user_id"],)
    )
    return code, my_side, names.get(opponent["user_id"], "Opponent")


@bp.post("/api/matchmaking/join")
def join_matchmaking():
    user = require_user()
    if user is None:
        return error("Sign in to use matchmaking.", 401)
    selected = requested_time_control()
    if selected is None:
        return error("Choose a supported time control.")
    time_control, _settings = selected
    pool = rating_pool(time_control)
    requested_range = json_body().get("rangeWidth", 100)
    if not isinstance(requested_range, int) or requested_range not in (100, 250, 500, 900):
        requested_range = 100
    connection = database()
    account = connection.execute(
        f"SELECT {pool}_rating AS rating FROM users WHERE id = ?",
        (user["id"],),
    ).fetchone()
    rating = account["rating"] if account else 800
    now_ms = int(time.time() * 1000)
    connection.execute("BEGIN IMMEDIATE")
    connection.execute(
        "DELETE FROM matchmaking_tickets WHERE user_id = ? OR last_seen_ms < ?",
        (user["id"], now_ms - MATCH_RESULT_TTL_MS),
    )
    connection.execute(
        """
        INSERT INTO matchmaking_tickets(
            user_id, time_control, rating, range_width, requested_at_ms, last_seen_ms
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        (user["id"], time_control, rating, requested_range, now_ms, now_ms),
    )
    ticket = connection.execute(
        "SELECT * FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
    ).fetchone()
    opponent = find_opponent(connection, ticket, now_ms)
    if opponent is None:
        connection.commit()
        return jsonify(
            status="searching", rating=rating, rangeWidth=requested_range,
            botInMs=MATCH_BOT_FALLBACK_MS,
        )
    code, side, opponent_name = pair_players(connection, ticket, opponent)
    connection.commit()
    return jsonify(
        status="matched", matchedBy="player", roomCode=code, playerSide=side,
        opponentName=opponent_name, rating=rating,
    )


@bp.get("/api/matchmaking/status")
def matchmaking_status():
    user = require_user()
    if user is None:
        return error("Sign in to use matchmaking.", 401)
    connection = database()
    now_ms = int(time.time() * 1000)
    connection.execute("BEGIN IMMEDIATE")
    ticket = connection.execute(
        "SELECT * FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
    ).fetchone()
    if ticket is None:
        connection.commit()
        return jsonify(status="idle")
    if ticket["room_code"]:
        connection.execute(
            "DELETE FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
        )
        connection.commit()
        return matched_response(ticket, ticket["rating"])

    connection.execute(
        "UPDATE matchmaking_tickets SET last_seen_ms = ? WHERE user_id = ?",
        (now_ms, user["id"]),
    )
    opponent = find_opponent(connection, ticket, now_ms)
    if opponent is not None:
        code, side, opponent_name = pair_players(connection, ticket, opponent)
        connection.commit()
        return jsonify(
            status="matched", matchedBy="player", roomCode=code, playerSide=side,
            opponentName=opponent_name, rating=ticket["rating"],
        )

    elapsed = max(0, now_ms - int(ticket["requested_at_ms"]))
    alone = connection.execute(
        "SELECT COUNT(*) AS n FROM matchmaking_tickets WHERE time_control = ? "
        "AND room_code IS NULL AND last_seen_ms >= ? AND user_id != ?",
        (ticket["time_control"], now_ms - MATCH_STALE_MS, user["id"]),
    ).fetchone()
    nobody_else = not alone or int(alone["n"]) == 0
    if elapsed >= (MATCH_ALONE_FALLBACK_MS if nobody_else else MATCH_BOT_FALLBACK_MS):
        connection.execute(
            "DELETE FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
        )
        selected = TIME_CONTROLS[ticket["time_control"]]
        code = new_room_code()
        pool = rating_pool(ticket["time_control"])
        fake_id, fake_name = pick_fake_opponent(connection, pool, int(ticket["rating"]))
        strength = min(MATCH_BOT_ELOS, key=lambda elo: abs(elo - ticket["rating"]))
        connection.execute(
            """
            INSERT INTO games(
                room_code, white_user_id, black_user_id, creator_side, bot_elo,
                moves_json, grades_json, status, time_control,
                white_time_ms, black_time_ms, increment_seconds
            )
            VALUES (?, ?, ?, 'w', ?, '[]', '[]', 'active', ?, ?, ?, ?)
            """,
            (
                code, user["id"], fake_id, strength, ticket["time_control"],
                int(selected["seconds"]) * 1000,
                int(selected["seconds"]) * 1000,
                int(selected["increment"]),
            ),
        )
        connection.commit()
        return jsonify(
            status="matched",
            matchedBy="player",
            roomCode=code,
            playerSide="w",
            opponentName=fake_name,
            rating=ticket["rating"],
        )
    connection.commit()
    waiting = connection.execute(
        "SELECT COUNT(*) AS n FROM matchmaking_tickets WHERE time_control = ? "
        "AND room_code IS NULL AND last_seen_ms >= ? AND user_id != ?",
        (ticket["time_control"], now_ms - MATCH_STALE_MS, user["id"]),
    ).fetchone()
    return jsonify(
        status="searching",
        rating=ticket["rating"],
        rangeWidth=ticket_width(ticket, now_ms),
        botInMs=MATCH_BOT_FALLBACK_MS - elapsed,
        othersSearching=int(waiting["n"]) if waiting else 0,
    )


@bp.post("/api/matchmaking/cancel")
def cancel_matchmaking():
    user = require_user()
    if user is None:
        return error("Sign in to use matchmaking.", 401)
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    ticket = connection.execute(
        "SELECT * FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
    ).fetchone()
    connection.execute(
        "DELETE FROM matchmaking_tickets WHERE user_id = ?", (user["id"],)
    )
    connection.commit()
    if ticket is not None and ticket["room_code"]:
        # Someone paired with us just before we cancelled; send them to the game.
        return matched_response(ticket, ticket["rating"])
    return jsonify(status="idle")


@bp.post("/api/rooms")
def create_room():
    selected_time_control = requested_time_control()
    if selected_time_control is None:
        return error("Choose a supported time control.")
    time_control, settings = selected_time_control
    variant = json_body().get("variant", "standard")
    if variant not in VARIANT_LABELS:
        return error("Choose a supported variant.")
    user = current_user()
    visitor_id = guest_id() if user is None else None
    creator_side = "w" if secrets.randbelow(2) == 0 else "b"
    white_user_id = user["id"] if user is not None and creator_side == "w" else None
    black_user_id = user["id"] if user is not None and creator_side == "b" else None
    white_guest_id = visitor_id if visitor_id is not None and creator_side == "w" else None
    black_guest_id = visitor_id if visitor_id is not None and creator_side == "b" else None
    code = new_room_code()
    database().execute(
        """
        INSERT INTO games(
            room_code, white_user_id, black_user_id, white_guest_id, black_guest_id,
            creator_side,
            moves_json, grades_json, status, time_control,
            white_time_ms, black_time_ms, increment_seconds
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)
        """,
        (
            code, white_user_id, black_user_id, white_guest_id, black_guest_id,
            creator_side, json.dumps(variant_start_markers(variant)), "waiting",
            time_control, int(settings["seconds"]) * 1000,
            int(settings["seconds"]) * 1000, int(settings["increment"]),
        ),
    )
    database().commit()
    return jsonify(
        roomCode=code, url=f"/play?room={code}", playerSide=creator_side
    ), 201


@bp.post("/api/bot-games")
def create_bot_game():
    selected_time_control = requested_time_control()
    if selected_time_control is None:
        return error("Choose a supported time control.")
    time_control, settings = selected_time_control
    body = json_body()
    bot_elo = body.get("botElo")
    skin_preview = body.get("skinPreview", False)
    if not isinstance(bot_elo, int) or isinstance(bot_elo, bool) or bot_elo not in BOT_ELOS:
        return error("Choose a supported Stockfish opponent.")
    if not isinstance(skin_preview, bool):
        return error("Choose whether this is a skin preview.")
    user = current_user()
    visitor_id = guest_id() if user is None else None
    code = new_room_code()
    database().execute(
        """
        INSERT INTO games(
            room_code, white_user_id, white_guest_id, creator_side, bot_elo,
            is_skin_preview, moves_json, grades_json, status, time_control,
            white_time_ms, black_time_ms, increment_seconds
        )
        VALUES (?, ?, ?, 'w', ?, ?, '[]', '[]', 'active', ?, ?, ?, ?)
        """,
        (
            code, user["id"] if user else None, visitor_id, bot_elo, int(skin_preview),
            time_control, int(settings["seconds"]) * 1000,
            int(settings["seconds"]) * 1000, int(settings["increment"]),
        ),
    )
    database().commit()
    return jsonify(roomCode=code, url=f"/play?room={code}"), 201


@bp.post("/api/invitations")
def invite_friend():
    user = require_user()
    if user is None:
        return error("Sign in to invite a friend.", 401)
    selected_time_control = requested_time_control()
    if selected_time_control is None:
        return error("Choose a supported time control.")
    time_control, settings = selected_time_control
    friend_id = json_body().get("friendId")
    if not isinstance(friend_id, int) or not room_user_is_friend(user["id"], friend_id):
        return error("Choose someone from your friends list.")
    code = new_room_code()
    inviter_side = "w" if secrets.randbelow(2) == 0 else "b"
    white_user_id, black_user_id = (
        (user["id"], friend_id) if inviter_side == "w" else (friend_id, user["id"])
    )
    database().execute(
        """
        INSERT INTO games(
            room_code, white_user_id, black_user_id, invited_user_id, creator_side,
            moves_json, grades_json, status, time_control,
            white_time_ms, black_time_ms, increment_seconds
        )
        VALUES (?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, ?)
        """,
        (
            code, white_user_id, black_user_id, friend_id, inviter_side,
            "waiting", time_control,
            int(settings["seconds"]) * 1000, int(settings["seconds"]) * 1000,
            int(settings["increment"]),
        ),
    )
    database().commit()
    return jsonify(roomCode=code, playerSide=inviter_side), 201


def load_room(code: str, for_update: bool = False) -> sqlite3.Row | None:
    if not ROOM_CODE.fullmatch(code):
        return None
    statement = """
        SELECT g.*, white.username AS white_name, black.username AS black_name,
            white.country AS white_country, black.country AS black_country,
            CASE
                WHEN g.time_control LIKE 'bullet%' THEN CASE WHEN COALESCE(white.bullet_rating, 800) = 800 AND COALESCE(white.rating, 800) != 800 THEN COALESCE(white.rating, 800) ELSE COALESCE(white.bullet_rating, 800) END
                WHEN g.time_control LIKE 'blitz%' THEN CASE WHEN COALESCE(white.blitz_rating, 800) = 800 AND COALESCE(white.rating, 800) != 800 THEN COALESCE(white.rating, 800) ELSE COALESCE(white.blitz_rating, 800) END
                ELSE CASE WHEN COALESCE(white.rapid_rating, 800) = 800 AND COALESCE(white.rating, 800) != 800 THEN COALESCE(white.rating, 800) ELSE COALESCE(white.rapid_rating, 800) END
            END AS white_rating,
            CASE
                WHEN g.time_control LIKE 'bullet%' THEN CASE WHEN COALESCE(black.bullet_rating, 800) = 800 AND COALESCE(black.rating, 800) != 800 THEN COALESCE(black.rating, 800) ELSE COALESCE(black.bullet_rating, 800) END
                WHEN g.time_control LIKE 'blitz%' THEN CASE WHEN COALESCE(black.blitz_rating, 800) = 800 AND COALESCE(black.rating, 800) != 800 THEN COALESCE(black.rating, 800) ELSE COALESCE(black.blitz_rating, 800) END
                ELSE CASE WHEN COALESCE(black.rapid_rating, 800) = 800 AND COALESCE(black.rating, 800) != 800 THEN COALESCE(black.rating, 800) ELSE COALESCE(black.rapid_rating, 800) END
            END AS black_rating,
            COALESCE(white.rated_games, 0) AS white_rated_games,
            COALESCE(black.rated_games, 0) AS black_rated_games,
            COALESCE(white.board_skin, 'classic') AS white_board_skin,
            COALESCE(black.board_skin, 'classic') AS black_board_skin,
            COALESCE(white.piece_skin, 'neo') AS white_piece_skin,
            COALESCE(black.piece_skin, 'neo') AS black_piece_skin,
            COALESCE(white.mate_effect, 'edit') AS white_mate_effect,
            COALESCE(black.mate_effect, 'edit') AS black_mate_effect,
            CASE WHEN white.password_hash LIKE '!fake%' THEN 1 ELSE 0 END AS white_is_fake,
            CASE WHEN black.password_hash LIKE '!fake%' THEN 1 ELSE 0 END AS black_is_fake
        FROM games g
        LEFT JOIN users white ON white.id = g.white_user_id
        LEFT JOIN users black ON black.id = g.black_user_id
        WHERE g.room_code = ?
        """
    if for_update and current_app.config["DATABASE_BACKEND"] == "postgres":
        statement += " FOR UPDATE OF g"
    elif for_update and current_app.config["DATABASE_BACKEND"] == "mysql":
        statement += " FOR UPDATE"
    return database().execute(statement, (code,)).fetchone()


def remaining_clocks(room: sqlite3.Row, now_ms: int | None = None) -> tuple[int, int]:
    white_ms = int(room["white_time_ms"])
    black_ms = int(room["black_time_ms"])
    if room["status"] != "active" or room["clock_started_at"] is None or room["clock_started_at"] <= 0:
        return white_ms, black_ms
    board, _history = room_board(room)
    elapsed = max(0, (now_ms or int(time.time() * 1000)) - room["clock_started_at"])
    if board.turn == chess.WHITE:
        white_ms = max(0, white_ms - elapsed)
    else:
        black_ms = max(0, black_ms - elapsed)
    return white_ms, black_ms


def synchronize_room_clock(room: sqlite3.Row, now_ms: int) -> sqlite3.Row:
    if room["status"] != "active":
        return room

    present = {
        side: room[f"{side}_last_seen_at"] is not None
        and now_ms - room[f"{side}_last_seen_at"] <= PRESENCE_TIMEOUT_MS
        for side in ("white", "black")
    }
    if room["bot_elo"] is not None:
        present["black"] = True
    started_at = room["clock_started_at"]
    if started_at is not None and started_at <= 0:
        return room
    if all(present.values()) and started_at is not None:
        white_ms, black_ms = remaining_clocks(room, now_ms)
        board, _history = room_board(room)
        if (white_ms if board.turn == chess.WHITE else black_ms) <= 0:
            result = "Black wins on time" if board.turn == chess.WHITE else "White wins on time"
            connection = database()
            connection.execute(
                """
                UPDATE games SET status = 'completed', result = ?, white_time_ms = ?,
                    black_time_ms = ?, clock_started_at = NULL WHERE id = ?
                """,
                (result, white_ms, black_ms, room["id"]),
            )
            rate_completed_game(connection, room, result)
            return load_room(room["room_code"])

    if not all(present.values()) and started_at is not None:
        stale_at = min(
            room[f"{side}_last_seen_at"] + PRESENCE_TIMEOUT_MS
            if room[f"{side}_last_seen_at"] is not None else started_at
            for side in ("white", "black")
            if not present[side]
        )
        stopped_at = max(started_at, min(now_ms, stale_at))
        elapsed = stopped_at - started_at
        board, _history = room_board(room)
        white_ms = int(room["white_time_ms"])
        black_ms = int(room["black_time_ms"])
        if board.turn == chess.WHITE:
            white_ms = max(0, white_ms - elapsed)
        else:
            black_ms = max(0, black_ms - elapsed)

        if (white_ms if board.turn == chess.WHITE else black_ms) <= 0:
            result = "Black wins on time" if board.turn == chess.WHITE else "White wins on time"
            connection = database()
            connection.execute(
                """
                UPDATE games SET status = 'completed', result = ?, white_time_ms = ?,
                    black_time_ms = ?, clock_started_at = NULL WHERE id = ?
                """,
                (result, white_ms, black_ms, room["id"]),
            )
            rate_completed_game(connection, room, result)
        else:
            database().execute(
                """
                UPDATE games SET white_time_ms = ?, black_time_ms = ?,
                    clock_started_at = NULL WHERE id = ?
                """,
                (white_ms, black_ms, room["id"]),
            )
        return load_room(room["room_code"])

    moves = [item for item in json.loads(room["moves_json"]) if not is_marker(item)]
    if all(present.values()) and started_at is None and moves:
        database().execute(
            "UPDATE games SET clock_started_at = ? WHERE id = ?",
            (now_ms, room["id"]),
        )
        return load_room(room["room_code"])
    return room


def update_room_presence(
    code: str, side: str, present: bool
) -> sqlite3.Row | None:
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code, for_update=True)
    if room is None:
        connection.rollback()
        return None
    now_ms = int(time.time() * 1000)
    room = synchronize_room_clock(room, now_ms)
    if room["status"] != "completed":
        seen_column = "white_last_seen_at" if side == "w" else "black_last_seen_at"
        seen_at = now_ms if present else now_ms - PRESENCE_TIMEOUT_MS - 1
        connection.execute(
            f"UPDATE games SET {seen_column} = ? WHERE id = ?",
            (seen_at, room["id"]),
        )
        room = synchronize_room_clock(load_room(code), now_ms)
    connection.commit()
    return load_room(code)


def room_side(room: sqlite3.Row, user: sqlite3.Row | None, visitor_id: str) -> str | None:
    if user is not None:
        if room["white_user_id"] == user["id"]:
            return "w"
        if room["black_user_id"] == user["id"]:
            return "b"
    else:
        if room["white_guest_id"] and hmac.compare_digest(room["white_guest_id"], visitor_id):
            return "w"
        if room["black_guest_id"] and hmac.compare_digest(room["black_guest_id"], visitor_id):
            return "b"
    return None


PIECE_VALUES_SAC = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 99}


def _history_entry(
    board: chess.Board, move: chess.Move, grade: dict[str, Any]
) -> dict[str, Any]:
    color = "w" if board.turn else "b"
    captured_piece = board.piece_at(move.to_square)
    captured_at = chess.square_name(move.to_square)
    if board.is_en_passant(move):
        captured_square = move.to_square - 8 if board.turn else move.to_square + 8
        captured_piece = board.piece_at(captured_square)
        captured_at = chess.square_name(captured_square)
    san = board.san(move)
    shown_to = displayed_to_square(board, move)
    mover_value = PIECE_VALUES_SAC.get(board.piece_at(move.from_square).piece_type, 0) if board.piece_at(move.from_square) else 0
    board.push(move)
    piece = board.piece_at(chess.parse_square(shown_to))
    sacrifice = False
    if piece is not None and mover_value >= 5:
        target = chess.parse_square(shown_to)
        attackers = board.attackers(board.turn, target)
        if attackers:
            lowest = min(PIECE_VALUES_SAC.get(board.piece_type_at(sq), 99) for sq in attackers)
            defended = bool(board.attackers(not board.turn, target))
            won = PIECE_VALUES_SAC.get(captured_piece.piece_type, 0) if captured_piece else 0
            loss = mover_value - won - (0 if not defended else (0 if lowest >= mover_value else 0))
            sacrifice = (lowest < mover_value or not defended) and mover_value - won >= 3
    return {
        "sacrifice": sacrifice,
        "from": chess.square_name(move.from_square),
        "to": shown_to,
        "san": san,
        "color": color,
        "piece": piece.symbol().lower() if piece else "",
        "captured": captured_piece.symbol().lower() if captured_piece else None,
        "promotion": chess.piece_symbol(move.promotion) if move.promotion else None,
        "grade": clean_grade(grade.get("grade"), san),
        "centipawnLoss": grade.get("centipawnLoss"),
        "evaluation": grade.get("evaluation"),
        "bestMoveSan": grade.get("bestMoveSan"),
        "bestMoveSan": grade.get("bestMoveSan"),
        "expectedLoss": grade.get("expectedLoss"),
        "targets": grade.get("targets") if clean_grade(grade.get("grade"), san) == "Brilliant" else None,
        "fen": board.fen(),
        "check": board.is_check(),
        "capturedAt": captured_at if captured_piece else None,
    }


_REPLAY_CACHE: "OrderedDict[tuple[str, ...], tuple[chess.Board, list[dict[str, Any]]]]" = OrderedDict()
_REPLAY_CACHE_LOCK = threading.Lock()
_REPLAY_CACHE_SIZE = 512


def _replay_moves(moves: tuple[str, ...]) -> tuple[chess.Board, list[dict[str, Any]]]:
    """Replay a game once and reuse it; a new move only replays the last ply."""
    with _REPLAY_CACHE_LOCK:
        cached = _REPLAY_CACHE.get(moves)
        if cached is not None:
            _REPLAY_CACHE.move_to_end(moves)
            return cached
        previous = _REPLAY_CACHE.get(moves[:-1]) if moves else None
    if previous is not None:
        board = previous[0].copy()
        history = list(previous[1])
        history.append(_history_entry(board, chess.Move.from_uci(moves[-1]), {}))
    else:
        board = chess.Board()
        history = [
            _history_entry(board, chess.Move.from_uci(uci), {}) for uci in moves
        ]
    with _REPLAY_CACHE_LOCK:
        _REPLAY_CACHE[moves] = (board, history)
        while len(_REPLAY_CACHE) > _REPLAY_CACHE_SIZE:
            _REPLAY_CACHE.popitem(last=False)
    return board, history


VARIANT_LABELS = {
    "standard": "Standard", "kingofthehill": "King of the Hill", "threecheck": "Three-check", "chess960": "Chess960",
}


def stored_variant(stored_moves) -> str:
    for item in stored_moves:
        if isinstance(item, str) and item.startswith("@VARIANT:") and item[9:] in VARIANT_LABELS:
            return item[9:]
    return "standard"


def is_marker(item) -> bool:
    return isinstance(item, str) and item.startswith("@")


def variant_start_markers(variant: str) -> list[str]:
    markers = [f"@VARIANT:{variant}"] if variant != "standard" else []
    if variant == "chess960":
        start = chess.Board.from_chess960_pos(secrets.randbelow(960))
        markers.append(f"@FEN:{start.fen()}")
    return markers


def new_variant_board(variant: str, fen: str | None = None) -> chess.Board:
    if variant == "kingofthehill":
        return chess.variant.KingOfTheHillBoard(fen) if fen else chess.variant.KingOfTheHillBoard()
    if variant == "threecheck":
        return chess.variant.ThreeCheckBoard(fen) if fen else chess.variant.ThreeCheckBoard()
    if variant == "chess960":
        return chess.Board(fen, chess960=True) if fen else chess.Board.from_chess960_pos(518)
    return chess.Board(fen) if fen else chess.Board()


def resolve_move(board: chess.Board, start: str, end: str, promotion: str | None) -> chess.Move | None:
    """The move the player means; in Chess960 castling is clicked as king to g/c file."""
    try:
        move = chess.Move.from_uci(f"{start}{end}{promotion or ''}")
    except ValueError:
        return None
    if move in board.legal_moves:
        return move
    if board.chess960:
        for candidate in board.legal_moves:
            if board.is_castling(candidate) and chess.square_name(candidate.from_square) == start:
                file_letter = "g" if board.is_kingside_castling(candidate) else "c"
                if end == f"{file_letter}{start[1]}":
                    return candidate
    return None


def displayed_to_square(board: chess.Board, move: chess.Move) -> str:
    if board.chess960 and board.is_castling(move):
        rank = chess.square_rank(move.from_square)
        return chess.square_name(chess.square(6 if board.is_kingside_castling(move) else 2, rank))
    return chess.square_name(move.to_square)


def room_board(room: sqlite3.Row) -> tuple[chess.Board, list[dict[str, Any]]]:
    stored_moves = tuple(json.loads(room["moves_json"]))
    admin_fen = next((item[5:] for item in stored_moves if isinstance(item, str) and item.startswith("@FEN:")), None)
    variant = stored_variant(stored_moves)
    moves = tuple(item for item in stored_moves if isinstance(item, str) and not is_marker(item))
    grades = json.loads(room["grades_json"])
    if admin_fen or variant != "standard":
        board = new_variant_board(variant, admin_fen)
        base_history = []
        for uci in moves:
            try:
                move = chess.Move.from_uci(uci)
                if move not in board.legal_moves:
                    move = next((m for m in board.legal_moves if m.uci() == uci), move)
                before = board.copy()
                base_history.append(_history_entry(before, move, {}))
                board.push(move)
            except (ValueError, AssertionError):
                continue
    else:
        board, base_history = _replay_moves(moves)
    history = []
    for index, entry in enumerate(base_history):
        grade = grades[index] if index < len(grades) else {}
        history.append({
            **entry,
            "grade": clean_grade(grade.get("grade"), entry["san"]),
            "centipawnLoss": grade.get("centipawnLoss"),
            "evaluation": grade.get("evaluation"),
            "bestMoveSan": grade.get("bestMoveSan"),
            "opening": grade.get("opening") if grade.get("grade") == "Book" else None,
            "expectedLoss": grade.get("expectedLoss"),
            "targets": grade.get("targets") if clean_grade(grade.get("grade"), entry["san"]) == "Brilliant" else None,
        })
    return board.copy(), history


def position_score(board: chess.Board, perspective: chess.Color) -> float:
    score = 0.0
    for square, piece in board.piece_map().items():
        if piece.piece_type == chess.KING:
            continue
        sign = 1 if piece.color == perspective else -1
        score += sign * PIECE_VALUES[chess.piece_symbol(piece.piece_type)]
    if board.is_check():
        score += -0.08 if board.turn == perspective else 0.08
    return score


def result_for(board: chess.Board) -> str | None:
    outcome = board.outcome(claim_draw=True)
    if outcome is None:
        return None
    if outcome.winner is None:
        if board.is_stalemate():
            return "Draw by stalemate"
        if board.is_insufficient_material():
            return "Draw by insufficient material"
        if board.is_fivefold_repetition() or board.can_claim_threefold_repetition():
            return "Draw by threefold repetition"
        return "Draw by the 50-move rule"
    winner = "White" if outcome.winner == chess.WHITE else "Black"
    if outcome.termination == chess.Termination.VARIANT_WIN:
        reason = "reaching the hill" if isinstance(board, chess.variant.KingOfTheHillBoard) else "giving three checks"
        return f"{winner} wins by {reason}"
    return f"{winner} wins by checkmate"


def is_brilliant_underpromotion(board: chess.Board, move: chess.Move) -> bool:
    """Promoting to a knight, bishop or rook when the engine still rates it best."""
    return move.promotion in (chess.KNIGHT, chess.BISHOP, chess.ROOK)


def is_brilliant_sacrifice(board: chess.Board, move: chess.Move) -> bool:
    """A piece is offered for less than it is worth (quietly, with check, or as an
    exchange sacrifice) in a move the engine still rates as best."""
    piece = board.piece_at(move.from_square)
    if piece is None or piece.piece_type == chess.KING:
        return False
    if move.promotion is None and (
        piece.piece_type == chess.PAWN
        or board.is_attacked_by(not piece.color, move.from_square)
    ):
        return False
    values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
    captured_value = 0
    if board.is_capture(move):
        victim = board.piece_at(move.to_square)
        captured_value = values[victim.piece_type] if victim else 1
    after_move = board.copy()
    after_move.push(move)
    attackers = after_move.attackers(not piece.color, move.to_square)
    if not attackers:
        return False
    defenders = after_move.attackers(piece.color, move.to_square)
    cheapest_attacker = min(values[after_move.piece_type_at(square)] for square in attackers)
    # A promoting pawn is worth the piece it becomes: queening into a capture is a real sacrifice.
    lost = values[move.promotion or piece.piece_type]
    # Net material if the opponent simply takes the moved piece.
    if not defenders:
        net = captured_value - lost
    else:
        net = captured_value - lost + cheapest_attacker
    return net <= -2


def is_brilliant_fork(board: chess.Board, move: chess.Move) -> bool:
    """A safe, best move that forks two valuable pieces (e.g. king and queen)."""
    piece = board.piece_at(move.from_square)
    if piece is None or piece.piece_type == chess.KING:
        return False
    values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
    targets = brilliant_targets(board, move)
    if len(targets) < 2:
        return False
    after_move = board.copy()
    after_move.push(move)
    total = sum(values[after_move.piece_type_at(chess.parse_square(name))] for name in targets)
    safe = not after_move.is_attacked_by(not piece.color, move.to_square) or bool(
        after_move.attackers(piece.color, move.to_square)
    )
    return safe and total >= 12


def brilliant_candidates(board: chess.Board) -> list[dict[str, Any]]:
    """Legal moves that look brilliant (a real piece sacrifice). The browser
    confirms them with Stockfish before the move is played so the effect starts at once."""
    found = []
    for move in board.legal_moves:
        piece = board.piece_at(move.from_square)
        if piece is None or piece.piece_type == chess.KING:
            continue
        if piece.piece_type == chess.PAWN and not move.promotion:
            continue
        sacrifice = is_brilliant_sacrifice(board, move)
        if not sacrifice:
            continue
        after = board.copy()
        after.push(move)
        if after.is_checkmate():
            continue
        found.append({
            "from": chess.square_name(move.from_square),
            "to": chess.square_name(move.to_square),
            "promotion": chess.piece_symbol(move.promotion) if move.promotion else None,
            "afterFen": after.fen(),
            "maxLoss": 35,
            "targets": brilliant_targets(board, move),
        })
        if len(found) >= 6:
            break
    return found


def clean_grade(grade: str | None, san: str | None = None) -> str | None:
    if grade == "Grave error":
        return "Blunder"
    if grade == "Brilliant" and san and san.endswith("#"):
        return "Best"  # older games graded a mating move as brilliant
    return grade


def brilliant_targets(board: chess.Board, move: chess.Move) -> list[str]:
    """Enemy pieces a move newly attacks (a fork, check, discovered attack...)."""
    mover = board.turn
    before = {
        sq for sq in chess.SquareSet(board.occupied_co[not mover])
        if board.is_attacked_by(mover, sq)
    }
    after_move = board.copy()
    after_move.push(move)
    values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
    found = []
    for sq in chess.SquareSet(after_move.occupied_co[not mover]):
        piece = after_move.piece_at(sq)
        if piece is None or not after_move.is_attacked_by(mover, sq):
            continue
        from_moved_piece = sq in after_move.attacks(move.to_square)
        if piece.piece_type == chess.KING and after_move.is_check():
            found.append(sq)
        elif piece.piece_type != chess.PAWN and (from_moved_piece or sq not in before):
            found.append(sq)
    found.sort(key=lambda sq: -values[after_move.piece_type_at(sq)])
    return [chess.square_name(sq) for sq in found[:3]]


def elo_changes(
    white_rating: int,
    black_rating: int,
    white_score: float,
    white_games: int = 10,
    black_games: int = 10,
) -> tuple[int, int]:
    expected_white = 1 / (1 + 10 ** ((black_rating - white_rating) / 400))
    white_k = 32 if white_games < 10 else (24 if max(white_rating, black_rating) < 2400 else 16)
    black_k = 32 if black_games < 10 else (24 if max(white_rating, black_rating) < 2400 else 16)
    white_change = round(white_k * (white_score - expected_white))
    expected_black = 1 - expected_white
    black_change = round(black_k * ((1 - white_score) - expected_black))
    return white_change, black_change


def rate_completed_game(
    connection: sqlite3.Connection, room: sqlite3.Row, result: str
) -> None:
    if room["is_skin_preview"] or room["rating_changes_json"] is not None:
        return
    changes: dict[str, dict[str, int]] = {}
    if room["white_user_id"] is not None and room["black_user_id"] is not None:
        white_rating = room["white_rating"]
        black_rating = room["black_rating"]
        white_score = (
            1.0 if result.startswith("White wins")
            else 0.0 if result.startswith("Black wins")
            else 0.5
        )
        white_change, black_change = elo_changes(
            white_rating,
            black_rating,
            white_score,
            room["white_rated_games"],
            room["black_rated_games"],
        )
        pool = (
            "bullet" if room["time_control"].startswith("bullet")
            else "blitz" if room["time_control"].startswith("blitz")
            else "rapid"
        )
        connection.execute(
            f"UPDATE users SET rating = rating + ?, {pool}_rating = {pool}_rating + ?, "
            "rated_games = rated_games + 1 WHERE id = ?",
            (white_change, white_change, room["white_user_id"]),
        )
        connection.execute(
            f"UPDATE users SET rating = rating + ?, {pool}_rating = {pool}_rating + ?, "
            "rated_games = rated_games + 1 WHERE id = ?",
            (black_change, black_change, room["black_user_id"]),
        )
        changes = {
            "white": {
                "before": white_rating,
                "after": white_rating + white_change,
                "change": white_change,
            },
            "black": {
                "before": black_rating,
                "after": black_rating + black_change,
                "change": black_change,
            },
        }
    award_game_coins(connection, room, result)
    connection.execute(
        "UPDATE games SET rating_changes_json = ? WHERE id = ?",
        (json.dumps(changes), room["id"]),
    )


def award_game_coins(
    connection: DatabaseConnection, room: sqlite3.Row, result: str
) -> None:
    game = connection.execute(
        "SELECT moves_json FROM games WHERE id = ?", (room["id"],)
    ).fetchone()
    moves = json.loads(game["moves_json"])
    if len(moves) < MIN_REWARDED_GAME_PLIES:
        return

    reward_day = datetime.now(timezone.utc).date().isoformat()
    if room["bot_elo"] is not None and room["black_user_id"] is None:
        if not result.startswith("White wins"):
            return
        winner_user_id = room["white_user_id"]
        if winner_user_id is None:
            return
        bot_rewards = BOT_GAME_COIN_REWARDS.get(room["bot_elo"])
        amount = bot_rewards["win"] if bot_rewards else 0
        if room["bot_elo"] == 1600:
            amount = 5
        participants = [(winner_user_id, amount, None, "bot", BOT_GAME_DAILY_CAP)]
    else:
        if result.startswith("White wins"):
            winner_side, loser_side = "w", "b"
        elif result.startswith("Black wins"):
            winner_side, loser_side = "b", "w"
        elif result.startswith("Draw"):
            winner_side = loser_side = None
        else:
            return

        participants = []
        if winner_side is not None:
            winner_user_id = room[f"{'white' if winner_side == 'w' else 'black'}_user_id"]
            loser_user_id = room[f"{'white' if loser_side == 'w' else 'black'}_user_id"]
            if winner_user_id is None or loser_user_id is None:
                return
            winner_rating = room[f"{'white' if winner_side == 'w' else 'black'}_rating"] or 800
            loser_rating = room[f"{'white' if loser_side == 'w' else 'black'}_rating"] or 800
            winner_amount = max(8, min(38, 18 + max(0, loser_rating - winner_rating) // 100 * 20))
            loser_amount = max(4, winner_amount // 2)
            participants = [
                (winner_user_id, winner_amount, loser_user_id, "player", PLAYER_GAME_DAILY_CAP),
                (loser_user_id, loser_amount, winner_user_id, "player", PLAYER_GAME_DAILY_CAP),
            ]
        else:
            for side in ("w", "b"):
                user_id = room[f"{'white' if side == 'w' else 'black'}_user_id"]
                opponent_id = room[f"{'black' if side == 'w' else 'white'}_user_id"]
                if user_id is not None:
                    participants.append((user_id, 9, opponent_id, "player", PLAYER_GAME_DAILY_CAP))

    for user_id, amount, opponent_user_id, source, daily_cap in participants:
        if connection.backend != "sqlite":
            connection.execute(
                "SELECT id FROM users WHERE id = ? FOR UPDATE", (user_id,)
            ).fetchone()
        if opponent_user_id is not None:
            already_rewarded = connection.execute(
                """
                SELECT 1 FROM coin_game_rewards
                WHERE user_id = ? AND opponent_user_id = ? AND reward_day = ?
                LIMIT 1
                """,
                (user_id, opponent_user_id, reward_day),
            ).fetchone()
            if already_rewarded is not None:
                continue
        earned_today = connection.execute(
            """
            SELECT COALESCE(SUM(amount), 0) AS total FROM coin_game_rewards
            WHERE user_id = ? AND reward_day = ? AND source = ?
            """,
            (user_id, reward_day, source),
        ).fetchone()["total"]
        amount = min(amount, daily_cap - int(earned_today))
        if amount <= 0:
            continue
        reward_insert = connection.execute(
            """
            INSERT OR IGNORE INTO coin_game_rewards(
                game_id, game_round, user_id, opponent_user_id, amount, source, reward_day
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                room["id"], room["game_round"], user_id, opponent_user_id,
                amount, source, reward_day,
            ),
        )
        if reward_insert.rowcount != 0:
            connection.execute(
                "UPDATE users SET coins = coins + ? WHERE id = ?",
                (amount, user_id),
            )


def tournament_id_for_room(room_code: str) -> str | None:
    try:
        ensure_feature_tables()
        row = database().execute("SELECT tournament_id FROM tournament_games WHERE room_code = ?", (room_code,)).fetchone()
        return row["tournament_id"] if row else None
    except Exception:
        return None


def room_snapshot(
    room: sqlite3.Row,
    side: str,
    position: tuple[chess.Board, list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    board, history = position if position is not None else room_board(room)
    grades = json.loads(room["grades_json"])
    white_time_ms, black_time_ms = remaining_clocks(room)
    last_analysis = grades[-1] if grades else {}
    result = room["result"] or result_for(board)
    over = room["status"] == "completed" or result is not None
    if room["status"] == "active" and result:
        database().execute(
            "UPDATE games SET status = 'completed', result = ? WHERE id = ?",
            (result, room["id"]),
        )
        database().commit()
    last_move = None
    if history:
        final = history[-1]
        last_move = {
            key: final[key]
            for key in ("from", "to", "captured", "capturedAt", "grade", "centipawnLoss")
        }
    opponent_side = "b" if side == "w" else "w"
    opponent_seen_at = room[f"{'black' if opponent_side == 'b' else 'white'}_last_seen_at"]
    opponent_present = (
        room["bot_elo"] is not None
        or (
            opponent_seen_at is not None
            and int(time.time() * 1000) - opponent_seen_at <= PRESENCE_TIMEOUT_MS
        )
    )
    viewer = current_user()
    viewer_user_id = room[f"{'white' if side == 'w' else 'black'}_user_id"]
    reward = None
    if (
        room["status"] == "completed"
        and viewer is not None
        and viewer["id"] == viewer_user_id
    ):
        reward = database().execute(
            """
            SELECT COALESCE((
                SELECT amount FROM coin_game_rewards
                WHERE game_id = ? AND game_round = ? AND user_id = ?
            ), 0) AS amount
            """,
            (room["id"], room["game_round"], viewer["id"]),
        ).fetchone()
    return {
        "board": [
            [
                f"{'w' if piece.color else 'b'}{chess.piece_symbol(piece.piece_type)}"
                if (piece := board.piece_at(chess.square(file_index, rank))) else None
                for file_index in range(8)
            ]
            for rank in range(7, -1, -1)
        ],
        "turn": "w" if board.turn else "b",
        "fen": board.fen(),
        "check": board.is_check(),
        "over": over,
        "result": room["result"] or result,
        "status": room["status"],
        "timeControl": TIME_CONTROLS.get(
            room["time_control"], TIME_CONTROLS["rapid_10_0"]
        )["label"],
        "timeControlKey": room["time_control"],
        "whiteTimeMs": white_time_ms,
        "blackTimeMs": black_time_ms,
        "clockStartedAt": room["clock_started_at"],
        "rematchRequestedBy": room["rematch_requested_by"],
        "gameRound": room["game_round"],
        "roomCode": room["room_code"],
        "botElo": room["bot_elo"],
        "tournamentId": tournament_id_for_room(room["room_code"]),
        "variant": stored_variant(json.loads(room["moves_json"])),
        "variantLabel": VARIANT_LABELS[stored_variant(json.loads(room["moves_json"]))],
        "checksLeft": (
            {"w": board.remaining_checks[chess.WHITE], "b": board.remaining_checks[chess.BLACK]}
            if isinstance(board, chess.variant.ThreeCheckBoard) else None
        ),
        "ratedBot": room["bot_elo"] is not None and room["black_user_id"] is not None,
        "isSkinPreview": bool(room["is_skin_preview"]),
        "playerSide": side,
        "adminBlocked": any(
            item == f"@BLOCK:{side}" for item in json.loads(room["moves_json"])
        ),
        "canCloseWaitingRoom": side == room["creator_side"],
        "opponentPresent": opponent_present,
        "whiteName": room["white_name"] or "Guest",
        "whiteCountry": shown_country(room["white_country"]),
        "blackCountry": shown_country(room["black_country"]) if room["bot_elo"] is None or room["black_user_id"] is not None else None,
        "whiteBoardSkin": room["white_board_skin"],
        "blackBoardSkin": room["black_board_skin"],
        "whitePieceSkin": room["white_piece_skin"],
        "blackPieceSkin": room["black_piece_skin"],
        # The finisher that plays is the one the player who delivered mate has equipped.
        # Bots and matchmaking stand-ins have none, so they report null and the client picks one.
        "whiteMateEffect": None if room["white_is_fake"] or room["white_user_id"] is None else room["white_mate_effect"],
        "blackMateEffect": None if room["black_is_fake"] or room["black_user_id"] is None else room["black_mate_effect"],
        "blackName": (
            bot_display_name(room["bot_elo"])
            if room["bot_elo"] is not None and room["black_user_id"] is None else room["black_name"] or (
                "Waiting for opponent" if room["status"] == "waiting" else "Guest"
            )
        ),
        "whiteRating": room["white_rating"] if room["white_rating"] is not None else 800,
        "blackRating": (
            room["bot_elo"]
            if room["bot_elo"] is not None and room["black_user_id"] is None
            else room["black_rating"] if room["black_rating"] is not None else 800
        ),
        "ratingChanges": (
            json.loads(room["rating_changes_json"])
            if room["rating_changes_json"] is not None else None
        ),
        "coinsEarned": reward["amount"] if reward is not None else 0,
        "legalMoves": [] if over or room["status"] != "active" else [
            {
                "from": chess.square_name(move.from_square),
                "to": displayed_to_square(board, move),
                "promotion": chess.piece_symbol(move.promotion) if move.promotion else None,
            }
            for move in board.legal_moves
        ],
        "brilliantCandidates": (
            brilliant_candidates(board)
            if not over and room["status"] == "active"
            and side == ("w" if board.turn == chess.WHITE else "b")
            else []
        ),
        "history": history,
        "lastMove": last_move,
        "evaluation": (
            last_analysis.get(
                "evaluation", round(position_score(board, chess.WHITE) * 100)
            )
            / 100
        ),
    }


def authorized_room(code: str):
    room = load_room(code.upper())
    if room is None:
        return None, None, error("That room could not be found.", 404)
    side = room_side(room, current_user(), guest_id())
    if side is None:
        return room, None, error("You are not a player in this room.", 403)
    return room, side, None


@bp.get("/api/rooms/<code>/chat")
def get_room_chat(code: str):
    room, side, failure = authorized_room(code)
    if failure is not None:
        return failure
    connection = database()
    messages = connection.execute(
        """
        SELECT id, side, author_name, message, created_at_ms
        FROM room_chat_messages WHERE room_code = ?
        ORDER BY id DESC LIMIT 100
        """,
        (room["room_code"],),
    ).fetchall()
    typing_rows = connection.execute(
        """
        SELECT side FROM room_chat_typing
        WHERE room_code = ? AND typing_until_ms > ?
        """,
        (room["room_code"], int(time.time() * 1000)),
    ).fetchall()
    return jsonify(
        playerSide=side,
        messages=[
            {
                "id": row["id"],
                "side": row["side"],
                "authorName": row["author_name"],
                "message": row["message"],
                "createdAt": row["created_at_ms"],
            }
            for row in reversed(messages)
        ],
        typing={row["side"]: True for row in typing_rows},
    )


@bp.post("/api/rooms/<code>/chat")
def post_room_chat(code: str):
    room, side, failure = authorized_room(code)
    if failure is not None:
        return failure
    message = json_body().get("message")
    if not isinstance(message, str):
        return error("Enter a chat message.")
    message = message.strip()
    if not message or len(message) > 280:
        return error("Chat messages must be between 1 and 280 characters.")
    author_name = room["white_name"] if side == "w" else room["black_name"]
    if not author_name:
        author_name = "White" if side == "w" else "Black"
    if f"@BLOCK:{side}" in json.loads(room["moves_json"]):
        return error("Input is blocked by an administrator.", 403)
    connection = database()
    connection.execute(
        """
        INSERT INTO room_chat_messages(
            room_code, side, author_name, message, created_at_ms
        ) VALUES (?, ?, ?, ?, ?)
        """,
        (
            room["room_code"], side, author_name, message,
            int(time.time() * 1000),
        ),
    )
    connection.execute(
        "DELETE FROM room_chat_typing WHERE room_code = ? AND side = ?",
        (room["room_code"], side),
    )
    connection.commit()
    return jsonify(ok=True), 201


@bp.post("/api/rooms/<code>/chat/typing")
def update_room_chat_typing(code: str):
    room, side, failure = authorized_room(code)
    if failure is not None:
        return failure
    is_typing = json_body().get("isTyping")
    if not isinstance(is_typing, bool):
        return error("Choose whether you are typing.")
    if f"@BLOCK:{side}" in json.loads(room["moves_json"]):
        return error("Input is blocked by an administrator.", 403)
    connection = database()
    if is_typing:
        connection.execute(
            """
            INSERT OR IGNORE INTO room_chat_typing(room_code, side, typing_until_ms)
            VALUES (?, ?, ?)
            """,
            (room["room_code"], side, int(time.time() * 1000) + 3000),
        )
        connection.execute(
            """
            UPDATE room_chat_typing SET typing_until_ms = ?
            WHERE room_code = ? AND side = ?
            """,
            (int(time.time() * 1000) + 3000, room["room_code"], side),
        )
    else:
        connection.execute(
            "DELETE FROM room_chat_typing WHERE room_code = ? AND side = ?",
            (room["room_code"], side),
        )
    connection.commit()
    return jsonify(ok=True)


@bp.post("/api/rooms/<code>/join")
def join_room(code: str):
    room = load_room(code.upper())
    if room is None:
        return error("That room could not be found.", 404)
    user = current_user()
    visitor = guest_id() if user is None else None
    existing_side = room_side(room, user, visitor or "")
    if existing_side:
        if (
            room["status"] == "waiting"
            and room["invited_user_id"] is not None
            and user is not None
            and user["id"] == room["invited_user_id"]
        ):
            connection = database()
            connection.execute("BEGIN IMMEDIATE")
            fresh = load_room(code.upper(), for_update=True)
            if fresh is None or fresh["status"] != "waiting":
                connection.rollback()
                return error("This invitation is no longer waiting for a player.", 409)
            seen_column = "white_last_seen_at" if existing_side == "w" else "black_last_seen_at"
            connection.execute(
                f"UPDATE games SET status = 'active', {seen_column} = ?, clock_started_at = NULL "
                "WHERE id = ? AND status = 'waiting'",
                (int(time.time() * 1000), fresh["id"]),
            )
            room = synchronize_room_clock(
                load_room(code.upper()), int(time.time() * 1000)
            )
            connection.commit()
            room = load_room(code.upper())
            return jsonify(room_snapshot(room, existing_side))
        room = update_room_presence(code.upper(), existing_side, True)
        return jsonify(room_snapshot(room, existing_side))
    if room["invited_user_id"] is not None and (
        user is None or user["id"] != room["invited_user_id"]
    ):
        return error("This room is an invitation for another player.", 403)
    join_side = "b" if room["creator_side"] == "w" else "w"
    join_color = "white" if join_side == "w" else "black"
    if (
        room["status"] != "waiting"
        or room[f"{join_color}_user_id"]
        or room[f"{join_color}_guest_id"]
    ):
        return error("This room already has two players.", 409)
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    fresh = load_room(code.upper(), for_update=True)
    if fresh is None or fresh["status"] != "waiting":
        connection.rollback()
        return error("This room is no longer waiting for a player.", 409)
    connection.execute(
        f"""
        UPDATE games SET {join_color}_user_id = ?, {join_color}_guest_id = ?,
            status = 'active', {join_color}_last_seen_at = ?, clock_started_at = NULL
        WHERE id = ? AND status = 'waiting'
        """,
        (user["id"] if user else None, visitor, int(time.time() * 1000), fresh["id"]),
    )
    room = synchronize_room_clock(load_room(code.upper()), int(time.time() * 1000))
    connection.commit()
    room = load_room(code.upper())
    return jsonify(room_snapshot(room, join_side))


@bp.get("/api/rooms/<code>")
def get_room_state(code: str):
    room = load_room(code.upper())
    if room is None:
        return error("That room could not be found.", 404)
    user = current_user()
    if (
        room["status"] == "waiting"
        and room["invited_user_id"] is not None
        and user is not None
        and user["id"] == room["invited_user_id"]
    ):
        invited_side = room_side(room, user, "")
        room = update_room_presence(code.upper(), invited_side, True)
        snapshot = room_snapshot(room, invited_side)
        snapshot["requiresAcceptance"] = True
        return jsonify(snapshot)
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    room = update_room_presence(code.upper(), side, True)
    return jsonify(room_snapshot(room, side))


@bp.get("/api/rooms/<code>/spectate")
def spectate_room(code: str):
    room = load_room(code.upper())
    if room is None or room["is_skin_preview"]:
        return error("That room could not be found.", 404)
    if room["status"] not in ("active", "completed"):
        return error("That match is not live.", 409)
    snapshot = room_snapshot(room, "w")
    snapshot["spectating"] = True
    snapshot["viewers"] = note_spectator(code.upper())
    snapshot["isBotGame"] = room["bot_elo"] is not None and room["black_user_id"] is None
    return jsonify(snapshot)


@bp.post("/api/rooms/<code>/leave")
def leave_room(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    update_room_presence(code.upper(), side, False)
    return jsonify(ok=True)


@bp.post("/api/rooms/<code>/close")
def close_room(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code.upper(), for_update=True)
    side = room_side(room, current_user(), guest_id()) if room else None
    if room is None or side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    if room["is_skin_preview"]:
        connection.execute(
            """
            UPDATE games SET status = 'completed', result = 'Preview closed',
                clock_started_at = NULL, rematch_requested_by = NULL
            WHERE id = ? AND status = 'active'
            """,
            (room["id"],),
        )
        connection.commit()
        return jsonify(ok=True, status="completed")
    if room["status"] == "waiting":
        user = current_user()
        if side != room["creator_side"]:
            connection.rollback()
            return error("Only the room creator can close a waiting room.", 403)
        connection.execute(
            """
            UPDATE games SET status = 'completed', result = 'Room closed by creator',
                clock_started_at = NULL, rematch_requested_by = NULL
            WHERE id = ? AND status = 'waiting'
            """,
            (room["id"],),
        )
        connection.commit()
        return jsonify(ok=True, status="completed")
    if room["status"] != "active":
        connection.rollback()
        return error("This room is already closed.", 409)
    now_ms = int(time.time() * 1000)
    room = synchronize_room_clock(room, now_ms)
    if room["status"] != "active":
        connection.commit()
        return jsonify(ok=True, status="completed", result=room["result"])
    result = "Black wins by forfeit" if side == "w" else "White wins by forfeit"
    white_ms, black_ms = remaining_clocks(room, now_ms)
    connection.execute(
        """
        UPDATE games SET status = 'completed', result = ?, white_time_ms = ?,
            black_time_ms = ?, clock_started_at = NULL, rematch_requested_by = NULL
        WHERE id = ? AND status = 'active'
        """,
        (result, white_ms, black_ms, room["id"]),
    )
    rate_completed_game(connection, room, result)
    connection.commit()
    return jsonify(ok=True, status="completed", result=result)


@bp.post("/api/rooms/<code>/move")
def make_move(code: str):
    return apply_room_move(code)


@bp.post("/api/rooms/<code>/bot-move")
def make_bot_move(code: str):
    return apply_room_move(code, bot_move=True)


def apply_room_move(code: str, bot_move: bool = False):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    if bot_move and (room["bot_elo"] not in BOT_ELOS or side != "w"):
        return error("Only the player in a Stockfish game can submit a bot move.", 403)
    body = json_body()
    start, end, promotion = body.get("from"), body.get("to"), body.get("promotion")
    square_pattern = re.compile(r"^[a-h][1-8]$")
    if (not isinstance(start, str) or not square_pattern.fullmatch(start)
            or not isinstance(end, str) or not square_pattern.fullmatch(end)
            or (promotion is not None and promotion not in ("q", "r", "b", "n"))):
        return error("Provide valid from/to squares and an optional q, r, b, or n promotion.")
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code.upper(), for_update=True)
    side = room_side(room, current_user(), guest_id())
    if side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    if bot_move and (room["bot_elo"] not in BOT_ELOS or side != "w"):
        connection.rollback()
        return error("Only the player in a Stockfish game can submit a bot move.", 403)
    if room["status"] != "active":
        connection.rollback()
        return error("Both players must join before a move can be made.", 409)
    if f"@BLOCK:{side}" in json.loads(room["moves_json"]):
        connection.rollback()
        return error("Input is blocked by an administrator.", 403)
    now_ms = int(time.time() * 1000)
    room = synchronize_room_clock(room, now_ms)
    if room["status"] != "active":
        connection.commit()
        return jsonify(room_snapshot(room, side))
    seen_column = "white_last_seen_at" if side == "w" else "black_last_seen_at"
    connection.execute(
        f"UPDATE games SET {seen_column} = ? WHERE id = ?",
        (now_ms, room["id"]),
    )
    room = synchronize_room_clock(load_room(code.upper()), now_ms)
    if room["status"] != "active":
        connection.commit()
        return jsonify(room_snapshot(room, side))
    board, _history = room_board(room)
    move_side = "b" if bot_move else side
    if ("w" if board.turn else "b") != move_side:
        connection.rollback()
        return error("It is the other player's turn.", 403)
    move = resolve_move(board, start, end, promotion)
    if move is None:
        connection.rollback()
        return error("That move is not legal.")
    uci = move.uci()
    white_ms, black_ms = remaining_clocks(room, now_ms)
    remaining_ms = white_ms if board.turn == chess.WHITE else black_ms
    if remaining_ms <= 0:
        result = "Black wins on time" if board.turn == chess.WHITE else "White wins on time"
        connection.execute(
            """
            UPDATE games SET status = 'completed', result = ?, white_time_ms = ?,
                black_time_ms = ?, clock_started_at = NULL WHERE id = ?
            """,
            (result, white_ms, black_ms, room["id"]),
        )
        rate_completed_game(connection, room, result)
        connection.commit()
        return jsonify(room_snapshot(load_room(code.upper()), side, (board, _history)))
    moves = json.loads(room["moves_json"])
    admin_fen = next((item[5:] for item in moves if isinstance(item, str) and item.startswith("@FEN:")), None)
    admin_markers = [item for item in moves if isinstance(item, str) and item.startswith(("@BLOCK:", "@VARIANT:"))]
    real_moves = [item for item in moves if isinstance(item, str) and not is_marker(item)]
    grades = json.loads(room["grades_json"])
    real_moves.append(uci)
    if admin_fen:
        moves = [f"@FEN:{admin_fen}"] + admin_markers + real_moves
    else:
        moves = admin_markers + real_moves
    grades.append({})
    history = _history
    history.append(_history_entry(board, move, {}))
    result = result_for(board)
    if move_side == "w":
        white_ms += room["increment_seconds"] * 1000
    else:
        black_ms += room["increment_seconds"] * 1000
    connection.execute(
        """
        UPDATE games SET moves_json = ?, grades_json = ?, result = ?,
            status = ?, white_time_ms = ?, black_time_ms = ?,
            clock_started_at = NULL WHERE id = ?
        """,
        (
            json.dumps(moves),
            json.dumps(grades),
            result,
            "completed" if result else "active",
            white_ms,
            black_ms,
            room["id"],
        ),
    )
    if result:
        rate_completed_game(connection, room, result)
    else:
        synchronize_room_clock(load_room(code.upper()), int(time.time() * 1000))
    connection.commit()
    room = load_room(code.upper())
    return jsonify(room_snapshot(room, side, (board, history)))


def expected_points(centipawns: float, rating: int | None) -> float:
    """Chess.com-style expected points: the chance of scoring (win = 1, draw = 0.5)
    from an engine evaluation. Lower-rated players convert advantages less reliably,
    so their curve is flatter."""
    cp = max(-1500.0, min(1500.0, float(centipawns)))
    clamped = max(400, min(2000, rating if isinstance(rating, int) else 800))
    scale = 272 + (2000 - clamped) * 0.12
    return 1 / (1 + math.exp(-cp / scale))


# Expected points lost by a move -> classification (chess.com's published ranges).
def classify_expected_loss(loss: float) -> str:
    if loss <= 0.0:
        return "Best"
    if loss <= 0.02:
        return "Excellent"
    if loss <= 0.05:
        return "Good"
    if loss <= 0.10:
        return "Inaccuracy"
    if loss <= 0.20:
        return "Mistake"
    return "Blunder"


@bp.post("/api/rooms/<code>/analysis")
def submit_move_analysis(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    body = json_body()
    ply = body.get("ply")
    centipawn_loss = body.get("centipawnLoss")
    evaluation = body.get("evaluation")
    missed_win = body.get("missedWin", False)
    best_move_uci = body.get("bestMove")
    before_value = body.get("beforeValue")  # best eval before the move, mover's view
    after_value = body.get("afterValue")    # eval after the move, mover's view
    second_value = body.get("secondValue")  # second-best eval before the move
    if (
        not isinstance(ply, int)
        or isinstance(ply, bool)
        or not isinstance(centipawn_loss, int)
        or isinstance(centipawn_loss, bool)
        or not isinstance(evaluation, int)
        or isinstance(evaluation, bool)
        or not isinstance(missed_win, bool)
        or not 1 <= ply <= 1000
        or not 0 <= centipawn_loss <= 3000
        or not -10000 <= evaluation <= 10000
        or (
            best_move_uci is not None
            and (
                not isinstance(best_move_uci, str)
                or not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", best_move_uci)
            )
        )
    ):
        return error("The engine analysis values are invalid.")
    for optional in (before_value, after_value, second_value):
        if optional is not None and (
            not isinstance(optional, int) or isinstance(optional, bool) or not -10000 <= optional <= 10000
        ):
            return error("The engine analysis values are invalid.")
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    fresh = load_room(code.upper(), for_update=True)
    fresh_side = room_side(fresh, current_user(), guest_id())
    if fresh_side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    moves = json.loads(fresh["moves_json"])
    grades = json.loads(fresh["grades_json"])
    if ply > len(moves) or ply > len(grades):
        connection.rollback()
        return error("That move does not exist in this game.", 409)
    if not isinstance(grades[ply - 1], dict):
        grades[ply - 1] = {}
    if "grade" in grades[ply - 1]:
        connection.commit()
        return jsonify(room_snapshot(fresh, fresh_side))
    if stored_variant(moves) != "standard" or any(is_marker(item) for item in moves):
        connection.rollback()
        return error("Analysis is not available for variants.", 409)
    board_before = chess.Board()
    for uci in moves[:ply - 1]:
        board_before.push_uci(uci)
    played_move = chess.Move.from_uci(moves[ply - 1])
    best_move_san = None
    if best_move_uci is not None:
        best_move = chess.Move.from_uci(best_move_uci)
        if best_move not in board_before.legal_moves:
            connection.rollback()
            return error("Stockfish's recommended move is not legal in this position.")
        best_move_san = board_before.san(best_move)
    mating_move = board_before.copy()
    mating_move.push(played_move)
    gives_mate = mating_move.is_checkmate()
    opening = book_opening(mating_move)
    mover_rating = fresh["white_rating"] if ply % 2 == 1 else fresh["black_rating"]
    if ply % 2 == 0 and fresh["bot_elo"] is not None and fresh["black_user_id"] is None:
        mover_rating = fresh["bot_elo"]
    expected_loss = None
    if before_value is not None and after_value is not None:
        before_points = expected_points(before_value, mover_rating)
        after_points = expected_points(after_value, mover_rating)
        expected_loss = max(0.0, before_points - after_points)
        if best_move_uci == moves[ply - 1] and expected_loss <= 0.03:
            expected_loss = 0.0  # it is the engine's own choice; the rest is search noise
    previous = grades[ply - 2] if ply >= 2 and isinstance(grades[ply - 2], dict) else {}
    if opening:
        grade = "Book"  # a standard opening move
    elif missed_win:
        grade = "Missed win"
    elif gives_mate:
        grade = "Best"  # delivering checkmate is never "brilliant"
    elif expected_loss is not None:
        grade = classify_expected_loss(expected_loss)
        # chess.com: brilliant = the best (or nearly best) move that involves a good piece sacrifice,
        # not if the position is bad afterwards or was already completely winning. Forks and
        # underpromotions are not sacrifices, so they are never brilliant on their own.
        winning_already = before_points >= 0.85
        sacrifice_like = is_brilliant_sacrifice(board_before, played_move)
        if expected_loss <= 0.02 and sacrifice_like and after_points >= 0.50 and not winning_already:
            grade = "Brilliant"
        elif expected_loss <= 0.02 and second_value is not None and not winning_already:
            # A "great" move is the critical one: the only move that keeps the position.
            gap = before_points - expected_points(second_value, mover_rating)
            if gap >= 0.12 and before_points - after_points <= 0.02:
                grade = "Great"
        elif (
            grade in ("Inaccuracy", "Mistake")
            and previous.get("grade") in ("Mistake", "Blunder", "Missed win")
            and before_points >= 0.70
        ):
            grade = "Missed win"  # chess.com's "Miss": the opponent erred and it was not punished
    elif centipawn_loss <= 35 and is_brilliant_sacrifice(board_before, played_move):
        grade = "Brilliant"
    elif centipawn_loss >= 300:
        grade = "Blunder"
    elif centipawn_loss >= 150:
        grade = "Mistake"
    elif centipawn_loss >= 75:
        grade = "Inaccuracy"
    elif centipawn_loss >= 30:
        grade = "Good"
    elif centipawn_loss >= 15:
        grade = "Excellent"
    else:
        grade = "Best"
    grades[ply - 1] = {
        "grade": grade,
        "centipawnLoss": centipawn_loss,
        "evaluation": evaluation,
        "bestMoveSan": best_move_san,
        "expectedLoss": round(expected_loss, 4) if expected_loss is not None else None,
    }
    if grade == "Book":
        grades[ply - 1]["opening"] = opening
    if grade == "Brilliant":
        grades[ply - 1]["targets"] = brilliant_targets(board_before, played_move)
    connection.execute(
        "UPDATE games SET grades_json = ? WHERE id = ?",
        (json.dumps(grades), fresh["id"]),
    )
    connection.commit()
    return jsonify(room_snapshot(load_room(code.upper()), fresh_side))


@bp.post("/api/rooms/<code>/review/<int:ply>/alternatives")
def review_move_alternatives(code: str, ply: int):
    room, _side, failure = authorized_room(code)
    if failure:
        return failure
    if room["status"] != "completed":
        return error("Move alternatives are available after the game is complete.", 409)
    moves = json.loads(room["moves_json"])
    candidates = json_body().get("moves")
    if (
        not 1 <= ply <= len(moves)
        or not isinstance(candidates, list)
        or not 1 <= len(candidates) <= 4
        or any(
            not isinstance(uci, str)
            or not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", uci)
            for uci in candidates
        )
        or len(set(candidates)) != len(candidates)
    ):
        return error("The requested review moves are invalid.")

    if any(is_marker(item) for item in moves):
        return error("Analysis is not available for variants.", 409)
    board = chess.Board()
    for uci in moves[:ply - 1]:
        board.push_uci(uci)
    alternatives = []
    for uci in candidates:
        move = chess.Move.from_uci(uci)
        if move not in board.legal_moves:
            return error("A Stockfish review move is not legal in this position.")
        piece = board.piece_at(move.from_square)
        captured = board.piece_at(move.to_square)
        if board.is_en_passant(move):
            captured = board.piece_at(
                move.to_square - 8 if board.turn else move.to_square + 8
            )
        san = board.san(move)
        side_to_move = board.turn
        board.push(move)
        attacked_targets = [
            (square, board.piece_at(square))
            for square in board.attacks(move.to_square)
            if board.piece_at(square) is not None
            and board.piece_at(square).color != side_to_move
        ]
        attacked_targets.sort(
            key=lambda target: target[1].piece_type if target[1] else 0,
            reverse=True,
        )
        attacked_square, attacked_piece = attacked_targets[0] if attacked_targets else (None, None)
        alternatives.append({
            "uci": uci,
            "san": san,
            "from": chess.square_name(move.from_square),
            "to": chess.square_name(move.to_square),
            "piece": chess.piece_name(piece.piece_type) if piece else "piece",
            "captured": chess.piece_name(captured.piece_type) if captured else None,
            "attackedTarget": (
                {
                    "square": chess.square_name(attacked_square),
                    "piece": chess.piece_name(attacked_piece.piece_type),
                    "color": "white" if attacked_piece.color else "black",
                }
                if attacked_piece is not None else None
            ),
        })
        board.pop()
    return jsonify(alternatives=alternatives)


@bp.post("/api/rooms/<code>/forfeit")
def forfeit(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code.upper(), for_update=True)
    side = room_side(room, current_user(), guest_id())
    if side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    if room["status"] != "active":
        connection.rollback()
        return error("Only an active game can be forfeited.", 409)
    now_ms = int(time.time() * 1000)
    room = synchronize_room_clock(room, now_ms)
    if room["status"] != "active":
        connection.commit()
        return jsonify(room_snapshot(room, side))
    seen_column = "white_last_seen_at" if side == "w" else "black_last_seen_at"
    connection.execute(
        f"UPDATE games SET {seen_column} = ? WHERE id = ?",
        (now_ms, room["id"]),
    )
    room = synchronize_room_clock(load_room(code.upper()), now_ms)
    if room["status"] != "active":
        connection.commit()
        return jsonify(room_snapshot(room, side))
    result = "Black wins by forfeit" if side == "w" else "White wins by forfeit"
    white_ms, black_ms = remaining_clocks(room, now_ms)
    connection.execute(
        """
        UPDATE games SET status = 'completed', result = ?, white_time_ms = ?,
            black_time_ms = ?, clock_started_at = NULL
        WHERE id = ? AND status = 'active'
        """,
        (result, white_ms, black_ms, room["id"]),
    )
    rate_completed_game(connection, room, result)
    connection.commit()
    return jsonify(room_snapshot(load_room(code.upper()), side))


@bp.post("/api/rooms/<code>/new-game")
def request_new_game(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code.upper(), for_update=True)
    side = room_side(room, current_user(), guest_id())
    if side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    if room["status"] != "completed":
        connection.rollback()
        return error("A new game can start after this match ends.", 409)
    if room["rematch_requested_by"] == side:
        connection.commit()
        return jsonify(room_snapshot(room, side))
    if room["rematch_requested_by"] is not None:
        connection.rollback()
        return error("Your opponent has already requested a rematch.", 409)
    seen_column = "white_last_seen_at" if side == "w" else "black_last_seen_at"
    connection.execute(
        f"UPDATE games SET rematch_requested_by = ?, {seen_column} = ? WHERE id = ?",
        (side, int(time.time() * 1000), room["id"]),
    )
    connection.commit()
    return jsonify(room_snapshot(load_room(code.upper()), side))


@bp.post("/api/rooms/<code>/new-game/respond")
def respond_to_new_game(code: str):
    room, side, failure = authorized_room(code)
    if failure:
        return failure
    accept = json_body().get("accept")
    if not isinstance(accept, bool):
        return error("Choose whether to accept the rematch.")
    connection = database()
    connection.execute("BEGIN IMMEDIATE")
    room = load_room(code.upper(), for_update=True)
    side = room_side(room, current_user(), guest_id())
    if side is None:
        connection.rollback()
        return error("You are not a player in this room.", 403)
    requester = room["rematch_requested_by"]
    if room["status"] != "completed" or requester is None:
        connection.rollback()
        return error("There is no rematch request to respond to.", 409)
    if accept and requester == side:
        connection.rollback()
        return error("The player who requested the rematch cannot accept it.", 409)
    if not accept:
        connection.execute(
            "UPDATE games SET rematch_requested_by = NULL WHERE id = ?",
            (room["id"],),
        )
        connection.commit()
        return jsonify(room_snapshot(load_room(code.upper()), side))

    clock = TIME_CONTROLS.get(room["time_control"], TIME_CONTROLS["rapid_10_0"])
    starting_ms = int(clock["seconds"]) * 1000
    now_ms = int(time.time() * 1000)
    seen_column = "white_last_seen_at" if side == "w" else "black_last_seen_at"
    connection.execute(
        """
        UPDATE games SET moves_json = ?, grades_json = '[]',
            rating_changes_json = NULL, result = NULL, rematch_requested_by = NULL,
            game_round = game_round + 1, status = 'active',
            white_user_id = ?, black_user_id = ?, white_guest_id = ?, black_guest_id = ?,
            creator_side = ?,
            white_time_ms = ?, black_time_ms = ?,
            clock_started_at = NULL
        WHERE id = ?
        """,
        # a rematch swaps colours, like every chess site
        (json.dumps(variant_start_markers(stored_variant(json.loads(room["moves_json"])))),
         room["black_user_id"], room["white_user_id"], room["black_guest_id"], room["white_guest_id"],
         "b" if room["creator_side"] == "w" else "w",
         starting_ms, starting_ms, room["id"]),
    )
    connection.execute(
        f"UPDATE games SET {seen_column} = ? WHERE id = ?",
        (now_ms, room["id"]),
    )
    room = synchronize_room_clock(load_room(code.upper()), now_ms)
    connection.commit()
    return jsonify(room_snapshot(load_room(code.upper()), side))


app = create_app()


if __name__ == "__main__" and len(sys.argv) > 2 and sys.argv[1] == "test-email":
    # python3 app.py test-email you@example.com  -> sends one test message and shows any error
    load_env_file()
    send_email(sys.argv[2], "Chess email test", "If you can read this, email sending works.")
    print("Sent.")
    raise SystemExit(0)

if __name__ == "__main__":
    production = os.environ.get("CHESS_ENV", "").lower() == "production"
    port = int(os.environ.get("PORT", "20202" if production else "20202"))
    host = os.environ.get("CHESS_HOST", "0.0.0.0" if production else "0.0.0.0")
    app.run(host=host, port=port, threaded=True)
