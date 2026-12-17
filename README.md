# Chess

A Python-powered chess website. It keeps the existing browser board and uses a
Python/Flask server with SQLite for local development, or Wasmer's managed
PostgreSQL/MySQL database when deployed. Accounts, friends, invitations, and
saved game rooms are stored in the configured database. People can play using a
friend invitation or share a room link with a guest who does not have an account.

## Run locally

From this folder, install the Python dependencies:

```powershell
python -m pip install -r requirements.txt
```

Start the website:

```powershell
python app.py
```

Open [http://127.0.0.1:20202](http://127.0.0.1:20202). By default the local
server listens only on your own computer. Create an account to use
the friends list, or create a room and share its link. The other player can
join without registering. Local accounts and game rooms are saved to
`chess.sqlite3`.

The lobby displays the top 10 accounts by Elo. Select a player to view their
rating, account age, match record, and recent completed games, or send a friend
request.

Friend invitations stay in the lobby after they are sent, so you can keep
using the site while your friend decides when to join. When they accept and
join, the inviter is taken straight into the game. The room also remains in
**Your games**, where you can return to it or close it. Invitation colors are
randomly assigned. The community tabs also list active live matches; choose
**Spectate** to watch a game without joining it or affecting either player's
clock.

Open **Global chat** from the lobby header to talk with other players. Chat is
readable without an account; sign in to post, add a player as a friend, or send
them a game invitation from their message. Game rooms also include a private
chat log with animated typing indicators and speech bubbles above each
player's avatar. On phones, use the floating **Chat** button to open the game
chat without scrolling; one-tap quick messages are available there as well.

Open **Shop** in the lobby to collect 200 free coins once per UTC day and unlock
board-half color themes and piece sets, including the 500-coin Celestial Atlas
board theme with its star-map detailing and premium Spatial and Chessnut art
sets.
Purchased cosmetics and your balance are saved to your account. Guests can
play as before, but need an account to collect coins or use the shop.

The shop's Golden Sovereign collection is visible to visitors but reserved for
the owner. Its golden pieces recolor Maurizio Monge's Fantasy
set. Spatial is by Maurizio Monge and distributed under MIT; Chessnut is by
Alexis Luengas and distributed under Apache 2.0. See the bundled
[MIT license](./public/skins/CHESS-ART-LICENSE.txt),
[Apache license](./public/skins/CHESSNUT-LICENSE.txt), and source projects
([chess-art](https://github.com/maurimo/chess-art),
[chessnut-pieces](https://github.com/LexLuengas/chessnut-pieces)).

Completed games award coins to registered accounts after at least eight plies.
Bot games grant up to 35 coins for wins, 18 for draws, and 10 for losses with a
60-coin daily bot cap. Human games grant 20–60 coins for wins, 10–35 for draws,
and 5–20 for losses based on relative Elo, with a 250-coin daily cap and one reward
per opponent per UTC day. Guest players and short games do not earn game coins.

Usernames must be 3–20 letters, numbers, or underscores. Passwords must be at
least 10 characters. Friend requests must be accepted before either player can
send a friend invitation. New accounts start at 800 Elo. For games between two
registered accounts, the server automatically updates both ratings after a
win, loss, draw, flag, or forfeit using the standard Elo expected-score formula
(K-factor 32). Guest games do not change account ratings.

Games offer bullet, blitz, and rapid clocks with per-player time and Fischer
increments. White's clock starts on White's first move. After that, clocks pause
when either player leaves; a short heartbeat grace period covers temporary
connection interruptions. Each player's clock is enforced by the server; a
player who runs out of time loses. Boards stay oriented from each player's
perspective instead of flipping every turn. Either player can request a rematch
after a game; players can queue a premove during the opponent's turn, which is
submitted automatically and validated when their turn begins. The
new game begins only when the other player accepts.

Move grades and position evaluations use the Stockfish 19 Lite single-threaded
WebAssembly engine in the browser. The engine assets are served from `public/`,
so they do not require runtime downloads or a Stockfish process on the Wasmer
server. Near-best moves that offer an opponent a legal capture of a non-pawn
piece are highlighted as Brilliant. Game analysis uses shorter searches to
return move grades sooner; bot search strength is unchanged. First-use engine
loading may take a moment, and analysis uses the player's device. Stockfish.js is GPL-3.0; its license
and authors are in `public/engine/Copying.txt` and `public/engine/AUTHORS.txt`.
The corresponding source is available at
[Stockfish.js v19.0.1](https://github.com/nmrugg/stockfish.js/tree/v19.0.1).

After a game, either player can open its review, step through or play back the
moves, and read Stockfish's grade, evaluation loss, and preferred move for each
analyzed turn. The review also highlights other top Stockfish continuations on
the board and explains their evaluation and tactical or positional benefits.

You can also play against browser-based Stockfish opponents at approximately
200 or 1000 Elo, or against Karti at approximately 1600 Elo. These strengths
are approximations, and bot games do not change account ratings. During a
friend invitation, the lobby reports when the invited player is present and
offers a shortcut back to the waiting room. The board supports animated
click-and-drag moves and a numbered queue of premoves that can be cancelled
individually.

## Host on the internet

The app detects Wasmer's managed PostgreSQL or MySQL database from its injected
`DB_*` connection variables and initializes the required tables on startup.
Wasmer automatically installs Python dependencies from `requirements.txt` and
detects Flask from `app.py`; connect the GitHub repository's `main` branch and
use automatic build detection. Set these application environment variables:

- `CHESS_SECRET_KEY`: a long, random, private value that remains stable between
  deploys.
- `CHESS_ENV=production`: enables secure session cookies by default.
- `CHESS_DB_ENGINE`: optional; set to `postgres` or `mysql` only if the database
  host does not use Wasmer's usual `psql.` or `db.` hostname prefix.
- `CHESS_DB_SSL_CA`: optional path to a PEM CA certificate file, if your
  database provider supplies one and makes it available to the app.

Wasmer supplies `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, and `DB_PASSWORD`
when its managed database is attached. Do not manually copy those database
credentials into the application settings. The app requires these variables in
production and will refuse to start without them rather than silently writing
data to local SQLite storage. TLS is required for both database engines. The
current connection settings do not validate database server certificates, so
use Wasmer's supplied private database endpoint and do not expose database
credentials or traffic through an untrusted network. Wasmer's managed database
documentation says its certificate is issued by a private CA and recommends
TLS without chain verification (`sslmode=require`). Accordingly, the app uses
that mode by default for Wasmer. If you have the provider's CA certificate,
set `CHESS_DB_SSL_CA` to its file path to enable certificate-chain and hostname
verification (`verify-full`) for PostgreSQL. MySQL likewise verifies the CA
and server identity when the CA file is configured. Without that CA file,
database traffic is encrypted but the server certificate is not authenticated;
this is a limitation of the provider's documented connection setup.

Wasmer should provide `PORT`. In production, the app binds to `0.0.0.0`; locally
it binds to `127.0.0.1` and defaults to port 20202. If configuring a custom
start command, use the Python/Flask runtime settings Wasmer recommends and
forward its `PORT` variable.

```sh
gunicorn --workers 1 --threads 8 --bind "0.0.0.0:$PORT" app:app
```

Confirm the Wasmer deployment provides HTTPS, sets `CHESS_ENV=production`,
attaches the managed database, and supplies a stable secret key. Secure cookies
require HTTPS. Existing local SQLite accounts are not automatically migrated
to Wasmer's database.

The standalone Python desktop game is still available separately:

```powershell
python chess_gui.py
```

## Email (password resets)

Email is optional. To send confirmation and password-reset emails, put these lines in a file named `.env` next to `app.py` (or set them as environment variables), then restart the server:

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587          # 465 with SMTP_SSL=1 for implicit TLS
SMTP_USER=you@example.com
SMTP_PASSWORD=app-password
SMTP_FROM="Chess <you@example.com>"
SITE_URL=https://chesslarp.dynv6.net
```

Without them, players can still save an email but it can't be confirmed, and reset emails are disabled.


## Administrator console

Visit `/admin/` and sign in using `CHESS_ADMIN_PASSWORD` from `.env`. The uploaded development configuration has this temporary value set to `123456`; replace it with a long unique password before making the site publicly accessible.

The console currently supports:
- Listing recent rooms and loading a room by its room ID.
- Setting a room's board from FEN, including custom/illegal positions.
- Forcing a move using UCI notation (for example `e2e4`) without checking chess legality.
- Editing each player's remaining clock time, pausing/resuming a room, and pausing/resuming all active room timers.
- Blocking White or Black input in a room. The affected player sees an `Input Blocked` overlay and server-side move/chat input is rejected.
- Viewing account records, editing usernames, email, country, bio, ratings and coins, and resetting a user's password without their current password.

The administrator password is server-side only and is never sent to the browser. Do not use the temporary password in production. Administrator actions are highly privileged; restrict access to trusted operators and use HTTPS.
