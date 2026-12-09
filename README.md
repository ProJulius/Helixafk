# AFK slot bot — Discord bot + license-key website

A Discord bot that runs a small fleet of **afk slots**, plus a website where a
customer signs in with a **username and password**, redeems a **license key**
inside the dashboard, and manages the same fleet. One slot = one linked
Minecraft account, connected to whatever server its owner chose.

The owner (user id `1280146743236890769`) hands out timed access with
`/whitelist` (which also says **how many accounts** a person may link) or with
license keys from `/key`. Keys are never pre-linked to a Discord user: the first
website account that redeems one claims it, and the dashboard data is then
bound to that key in `data/users.json`.

The website and the bot share one process, one `Store` and one `SlotManager`:
start/stop on the site and on the Discord panel act on exactly the same slots.

## Two ways in

1. **Whitelist** — the owner runs `/whitelist add user duration accounts`.
2. **License key** — the owner runs `/key create plan duration accounts count`,
   sends the code to the customer, and the customer creates a website account
   and redeems the code in the dashboard. First use activates the slot time and
   claims the key for that website account. The plan sets the perks and default
   accounts; `accounts:` can lower or raise the count for that key.

A key looks like `3AB3-481A-F840-18AA` (16 hexadecimal characters in four
groups; case-insensitive, dashes optional). One key can be used once; it either
gives both time and accounts or nothing at all. Keys issued in the older
12-character format still redeem normally. Redeeming a key never links the
website account to Discord; a legacy key that still carries an owner from an
older build is simply claimed by whoever redeems it first.

## The website

`npm start` starts the Discord bot **and** the website in the same process
(`WEB_ENABLED: true`). The site is served from `web/public` and has:

- a marketing homepage at `/`
- a username/password sign-in page at `/login`
- the customer dashboard at `/dashboard`

Sign-in is **username + password**, and the browser is remembered with a
30-day session cookie (plus a trusted-device fingerprint, so a new quick-tunnel
hostname does not sign anybody out). Accounts live in `data/web-accounts.json`
as salted scrypt hashes; the plain password is never stored. New customers can
create an account from the same page.

A freshly created account sees a **blank dashboard with one license-key box**.
Every feature stays locked (the API answers `403`) until a valid key is
redeemed. Redeeming a key activates the whitelist entry in `data/users.json`:
the key is claimed by the website account, which keeps its own identity. The
full dashboard appears immediately after a successful redemption.

Keys stack. An account that already has access can add another key from the
license dialog: each key contributes its own accounts, macros and proxy exits,
and keeps its own expiry, so when the first key runs out only its perks
disappear. A permanent key keeps the whole stack alive, and the same key can
never be redeemed twice.

Legacy key-only sign-in (`POST /api/login` with `{key}`) is still accepted for
old bookmarks, and the old Discord OAuth endpoints remain server-side but are no
longer used by the login page.

Because the site and the bot share one `Store`, the Discord panel sees exactly
the same whitelist/keys: a customer who redeemed a key on the website can use
the panel, DMs and the AFK dashboard immediately.

The dashboard mirrors the customer panel: account linking, start/stop (single or
all), balance, live stats, per-account server settings (the session/address,
port, version and balance command can differ for every linked account), an
explicit account picker for the macro toggles and the chat composer,
per-account labels, macros (Auto Sell and Type in Chat), Discord webhook alerts
(join, leave, kick and death) to the customer's own channel, and account
unlinking. Owner-only Discord commands (`/whitelist`, `/blacklist`, `/key`,
`/slots`, `/userstats`, `/panel`) intentionally stay in Discord.
`DISCORD_AFK_ENABLED` can pause the whole Discord side and leave the website
only.

The browser is remembered by **both** the hashed IP and a local browser
fingerprint (`assets/device.js`: canvas, WebGL, screen, timezone, languages).
When both still match, `/login` signs the customer straight back in without the
license key; `Forget` next to the device chip drops that trust. Only hashes are
stored in `data/web-sessions.json` (`devices`), never the raw IP or cookie.

Local URL after `npm start`: `http://localhost:3000` (see `WEB_*` in
`config.js`). For a public deployment set `WEB_HOST` to `0.0.0.0` behind a
reverse proxy, set `WEB_BASE_URL` to the public HTTPS origin, and enable
`WEB_TRUST_PROXY` and `WEB_SECURE_COOKIES` when TLS terminates at the proxy.

The injector download button is driven by `WEB_INJECTOR_URL`; while it is empty
the dashboard shows a "not published yet" state instead of a dead link.

### Phones and tablets

The landing page, sign-in, dashboard and 404 are responsive. On phones
(`max-width: 760px`) the dashboard reflows to one column: the summary becomes a
two-row grid, the connection map uses a two-column proxy row with wrapped IPv6
text, account actions get their own full-width line, and forms, modal cards and
the chat composer fill the screen. Inputs use a 16px font so iOS does not zoom
on focus, and interactive controls are at least 44px tall. A `420px` refinement
covers narrow phones, a `761-900px` block lifts the smallest labels and targets
on tablets, and `hover: none` removes sticky hover effects after a tap.

Click-to-connect and account-to-proxy drag still work at phone widths: tap a
proxy (or **Direct**) then an account, or drag an account node up onto a route.
The marketing story column on `/login` is hidden on phones to keep the form
front and centre.

### Per-account WARP proxy

The dashboard draws a **Connection map**: proxies sit on the top row, accounts on
the bottom row, and a line connects every account to the route it uses. Click a
proxy (or **Direct**), then click an account, or drag an account node up onto
Direct/a proxy, to move that account onto that route. The account's saved setting
is `proxy: { enabled, egress, exitIp, checkedAt }`.

The map shows the local proxy exits the current plan allows. **Standard** sees
none, **Advanced** gets one exit, and **Pro**, **Business** and legacy
full-access grants get all of them. A stacked key set adds the proxy perks of
every active key. Each proxy node shows its current exit IP and a refresh button
that probes the configured exit-IP endpoint through that egress again. Changing
plan or revoking a key also takes effect on reconnect: an account whose route is
no longer included goes back to the direct connection.

The owner does not inherit the free pool. The Proxies page shows a **Generate
proxy** button instead: each press appends a private exit above the current pool
(`warp7` on port `1086`, then `warp8` on `:1087`, and so on), registers it with
`wgcf`, starts it, waits for the exit-IP probe, and reserves it with
`proxyClaims`. That reservation is a standing resource, so it survives a direct
route, an unlink, a reload and a restart, ready for any owner account. A failed
generation removes the half-written profile and port again. The pool stops at 32
exits.

Exits are exclusive. The first customer to route an account through an exit
reserves it in `data/users.json` (`proxyClaims`), and no other customer can pick
it while that reservation exists. That is what keeps a friend's three accounts
and the owner's three generated exits on six different public IPs. Releasing the
last account, unlinking it, or losing access frees a customer exit again.

The bot starts six free WARP devices on boot (one `wireproxy` SOCKS5 listener per
device on `127.0.0.1:1080` through `:1085`), probes the chosen egress, and
restarts a dead egress on its 60-second monitor. Missing profiles (`warp4..6` on
an older three-exit install) are registered with `wgcf` automatically on the
next start, one device at a time, without touching the existing listeners.
Owner-generated `warpN` profiles are rediscovered on boot, so a restart keeps
their ports and claims. A live session is restarted when its route changes; a
stopped account stays stopped.

The Minecraft connection is a small built-in SOCKS5 client (`egress.js`), so no
extra dependency is needed. Domain targets are sent to the proxy as domain names
(SRV is resolved locally only for the default port), which keeps DNS inside WARP.
Some servers reject WARP/datacenter exits. DonutSMP, for example, answers `we do
not allow connecting from your internet provider` after a successful WARP login.
The proxy itself is working when that message appears; the server is refusing
the exit. hugosmp.net is the intended target.

Some premium proxies instead answer the Mojang check with `You are not logged
into your Minecraft account`. That is the proxy's `offline_mode_player` message:
the game socket went through WARP but the Mojang `session/minecraft/join` call
still left directly, so a server with `prevent-proxy-connections` saw two
different addresses. On that exact kick the slot retries once with the join
routed through the same WARP egress (`socksHttpsAgent` in `egress.js`, passed as
minecraft-protocol's `agent`), so both connections share one public IP. A direct
account binds the Mojang join to the game socket's own local address and address
family, so the two calls still match when the server appends the client IP to
`hasJoined`. Both paths prefer IPv4, because a dual-stack host can otherwise open
the game socket on one family and the join on the other. `windsmp.net` needs this
matching; a second failure logs a hint that the server may block VPNs or need a
whitelist/login command.

### Bedrock Edition

Each account has an **Edition** setting in the dashboard. **Java Edition** is
the default and keeps using mineflayer. **Bedrock Edition** connects the same
linked account through `bedrock-protocol` (installed with `npm install`). The
default port changes to `19132`; a server on another port still works.

Bedrock runs over RakNet/UDP, so the per-account WARP proxies do not apply and
the dashboard shows the route as **Bedrock · UDP direct**. Microsoft sign-in is
handled by `bedrock-protocol` on the first connection: the device code is
printed to `bot.out.log` as
`bedrock sign-in: open <url> and enter code <code>`. Complete it once; the
token is cached in `.auth_cache/` for later reconnects. The linked account must
own Minecraft: Bedrock Edition. For a server with `online-mode` turned off,
select **Offline-mode server** instead.

Chat relay, the balance command, join/leave/kick alerts and account limits keep
working on Bedrock. Auto-sell, the proxy map and macros that inspect the Java
world are Java-only and are skipped for a Bedrock account.

## The customer panel

Located once in `PANEL_CHANNEL_ID` (`1566871061716767894`) and re-checked every
`PANEL_REFRESH_MS` (5 min). It is customer-facing only: **no fleet numbers and
no per-customer data** — the owner sees that with `/slots` and `/userstats`.
It has eight buttons:

| Button | What it does |
|---|---|
| **redeem key** | opens a modal, turns a key into access |
| **auth** | lists your linked accounts, then issues a Microsoft device code for one more |
| **start afk** | shows a private account picker, one button per linked account |
| **stop** | disconnects them (stays down until start) |
| **my stats** | your access, accounts, servers, balances, uptime, kicks |
| **balance** | reads your balance from the server |
| **server** | opens a modal for host / port / version / balance command |
| **macros** | sends the per-account macro toggles to your DMs (see below) |

**Start afk** answers privately with an account picker: a second embed, visible
only to the customer who pressed the button, with one button per linked account
labelled with the Minecraft username. Pressing an account button connects exactly
that account and answers privately: first that it is connecting, then that it is
**connected** once the account is really on the server. The bot never sends an
unsolicited message when accounts come online.

Every answer a panel button produces is **ephemeral**, so the channel only ever
holds the panel itself. Nothing piles up in the channel when customers press
buttons or update macros.

Owner-only features deliberately stay as slash commands (`/whitelist`,
`/blacklist`, `/key`, `/slots`, `/userstats`, `/panel`).

### Macros (the **macros** button)

Pressing **macros** only sends a **private DM** with a second embed and one
account picker per macro, then replies `Sent a DM to you with an embed.` If the
customer's DMs are closed the bot replies with a short explanation instead of
rendering the toggles in the channel. The DM can be sent again at any time.

Every macro and toggle has its own picker, so the customer chooses exactly which
linked accounts run it. The picker lists the accounts with their current state,
and clearing a selection turns it off for those accounts.

Two toggles ship today:

| Macro | What it does |
|---|---|
| **Auto Sell (Hugo SMP)** | every 5 s: runs `/sell`, waits 0.3 s, shift-clicks the whole inventory into the sell GUI, clicks the paper confirm item, then waits for the next round. |
| **Type in Chat** | while on for an account, anything the customer types in a DM to the bot is typed into that account's chat. The bot answers in the DM with which accounts received it. |

Details that matter:

- Both toggles are **per account** and saved in `users[id].accounts[].macros`, so
  they survive restarts and two linked accounts can run different macros. Auto
  sell runs on **every account it is enabled for** while that account is online.
- A macro never touches a slot until it has been online for
  `MACRO_SETTLE_MS` (10 s), so a join or a reconnect is never interrupted by the
  sell cycle. Macros only run on fully online accounts.
- Auto sell only runs when the account's configured host contains `hugo`
  (`AUTO_SELL_HOST_MATCH`), so the default `donutsmp.net` can never receive a
  stray `/sell`. An empty list runs it on any server.
- Turning it off stops before the next round; a cycle already in flight is
  allowed to finish.
- A different menu being open (a chest, a shop) makes the round skip instead of
  clicking blindly. A leftover sell GUI is reused rather than reopened.
- An empty inventory is never confirmed: the fresh sell GUI is closed instead of
  clicking the paper on an empty sale (that used to spam the server every 5 s).
- The DM relay only ever reads **direct messages**; guild messages are ignored,
  and it requires the **message content intent** in the Discord developer portal.
- All timings live in `config.js` (`AUTO_SELL_*`, `MACRO_SETTLE_MS`,
  `CHAT_RELAY_MAX_LENGTH`).

### The macro studio (`/dashboard/macros`)

The dashboard's **Macros** tab hosts the visual editor. The studio itself is
served at `/macros` only for the dashboard iframe (`?embed=1`); opening
`/macros` directly redirects to `/dashboard/macros`. It is separate from the
built-in toggles above; both keep working.

- The page opens with a **Presets** gallery: Auto Sell, Anti-AFK, Stash
  Deposit, Afk area, Death Respawn and Trade Confirm. Each preset is a real
  macro built from the catalogue below, so a switch press imports and enables
  it (or pauses the saved copy), while its Edit button selects that macro in
  the builder. Search plus the Newest / Popular / All sort keep the cards
  usable on a phone.
- The builder header shows the saved / draft state, Reset, Save macro and the
  live **Macros / Assigned / Triggers / Actions / Daily runs** stats that the
  dashboard strip above the frame reads.
- The flow is **trigger -> ordered steps -> finish**. One trigger per macro, from
  a palette of **33 triggers**:
  - **Lifecycle:** Join, Disconnect, Respawn, World change, Death, Bot stops
    moving, Infinite, Manual.
  - **Time:** Timer (repeat every N seconds), Schedule (daily HH:MM),
    Night / day.
  - **Chat / players:** Chat message (contains text), Player joins, Player
    leaves, Player appears, Player disappears, Called (someone says your name).
  - **World / blocks:** Block broken, Block in range, Sign opens, Window opens,
    Dialog opens, Teleported.
  - **Combat / stats:** Damaged (lost at least N HP), Health low, Hunger low,
    Tool durability, Inventory full.
  - **Entities / items:** Mob appears, Mob leaves, Item appears, Item
    disappears, Sound plays.
  - Every trigger uses a shared field schema (text, textarea, number, select)
    declared once in `custom-macros.js`; the inspector renders the matching
    inputs automatically.
- Steps run in order, from a palette of **19 actions**: Send chat (message or
  `/command`), Wait (0.2-60 s), Auto sell (the same Hugo SMP `/sell` cycle),
  Stop account, End macro, Jump, Sneak on/off, Sprint on/off, Move
  (direction + seconds), Look (yaw + pitch), Equip item, Drop item (count), Use
  held item, Attack nearest mob, Eat food, Respawn, Reconnect, Sleep, Stop
  moving. Reorder a step by dragging its card, or with the up/down tools and
  the inspector.
- The **Details** palette has a **search box** that filters triggers and
  actions as you type, so 33 triggers stay usable on a phone. The
  **Actions to add** dock appends any action to the end of the flow in one
  click, and any chip can be dragged straight onto a step (drop above or below
  it) or anywhere in the flow to append it.
- Optional **stop conditions** end a run on death or after a number of seconds.
- **Accounts** opens a checkbox picker; a macro only ever runs on the accounts
  you assigned. Offline accounts are skipped.
- Edits are explicit: the toolbar shows **Draft**, **Unsaved changes** or
  **Saved**. Save requires a name and valid trigger / step fields; a macro can
  be saved before its first account is assigned. Run now requires a saved,
  clean macro.
- Limits: the plan sets how many macros a customer may keep (Standard 1,
  Advanced 5, Pro 15, Business and legacy full access unlimited). Every macro
  has at most 20 steps and 50 accounts.
- Storage is per website user in `data/users.json` as `user.customMacros[]`.
  `CustomMacroManager` (`custom-macros.js`) owns execution: it listens to the
  slot events (`online`, `death`, `chat`, `health`, `respawn`, `world`,
  `teleport`, `window`, `player`, `entity`, `blockBroken`, `sound`), ticks timers
  and state checks once a second, enforces a per-account busy lock, waits 2.5 s
  after a join, and suppresses a macro's own chat echo for 4 s.
- Triggers that arrive while the same account is already running are **queued
  once per macro** instead of being dropped or stacking, so a burst of sounds or
  several state matches in one tick cannot starve another macro.
- Pi cost stays low on purpose: `mc.js` forwards small flat payloads, filters
  entities to player/mob/item before emitting, throttles sounds to one per
  250 ms per account, only counts a nearby air block as broken (radius squared
  ≤ 256), and `CustomMacroManager` caches the user macro list for 1 s, applies
  1 s (1.5 s for noisy events) cooldowns, and only scans state when a macro that
  needs that state actually exists.
- API: `GET/POST /api/macros`, `PUT/DELETE /api/macros/:id`,
  `POST /api/macros/:id/run`; the page and API require a signed-in account with
  active access.

## Command list

> **Slash commands are owner-only.** Everybody else gets a private "not allowed"
> reply and the command does not run. Customers keep the panel buttons, the
> per-account macro panel in DMs and the chat relay. The owner is the only user
> who can invoke the commands below.

| Command | Who | What it does |
|---|---|---|
| `/auth` | owner | link a Minecraft account, or add another one (shows what is already linked first) |
| `/start [account]` | owner | connect every account, or just one |
| `/stop [duration] [account]` | owner | disconnect; with a duration it comes back by itself |
| `/logout [account]` | owner | unlink one account and delete its tokens |
| `/server host port version balance_command` | owner | show or change the server (no options = show) |
| `/bal [account]` | owner | ask the server for balances and show its reply |
| `/slot` | owner | your accounts, their states, servers, balances, uptime |
| `/slots [user]` | owner | what is online and on which server |
| `/userstats [user]` | owner | access, accounts, servers, balances, sessions, kicks |
| `/whitelist add\|remove\|list` | owner | give somebody time **and accounts** |
| `/blacklist add\|remove\|list` | owner | block somebody, optionally temporary |
| `/key create [plan] [duration] [accounts] [count]` | owner | generate license keys; the first website account that redeems one claims it |
| `/key list` / `/key revoke key:...` | owner | active keys only (revoked ones are hidden) / revoke a key and remove its access |
| `/key revokeall except:... confirm:true` | owner | revoke every key except one; claimed access is removed and empty slots stop |
| `/panel` | owner | post or refresh the customer panel |
| `/help` | owner | the whole list |

### Limits

- `MAX_SLOTS` = **25** connections online at once.
- `MAX_ACCOUNTS` = **100** linked Minecraft accounts for the whole bot.
- `MAX_ACCOUNTS_PER_USER` = **50** linked accounts for one person (one key).
- A whitelist entry says how many of a person's accounts may run: `accounts: 1`
  means one account online, `accounts: 3` means up to three. Extras are refused
  at `/start` and swept offline if the limit is lowered while they run.

### Plans

A key carries a **plan** and its own account count. The plan sets the perks and
the default account count; `accounts:` only replaces the number, so
`/key create plan:business accounts:3` is Business with 3 slots instead of 50.

| Plan | Default accounts | Custom macros | Proxies |
|---|---|---|---|
| Standard | 1 | 1 | 0 |
| Advanced | 5 | 5 | 1 |
| Pro | 15 | 15 | unlimited |
| Business | 50 | unlimited | unlimited |

Keys and grants created before plans existed have no plan and keep **full
access** (unlimited macros and proxies), so upgrading never downgrades an
existing customer. A manual `/whitelist add` is also full access.

Stacked keys combine their perks: account slots, custom macros and proxy exits
all add up, with an unlimited perk staying unlimited. The strongest tier still
names the plan in the dashboard.

Revoking a key removes that key's grant from every account that redeemed it and
stops the slots of anyone left without access. The dashboard stays signed in but
locks itself and asks for a new license key, so the customer can redeem again
without a password reset; the revoked key itself is never shown. Revoking an
already-revoked key is harmless.
`/key revokeall except:<code> confirm:true` does that for every other key after
showing a preview first.

### Deploying without terminal access

If the only way in is the dev portal (**ZIP -> Orange Pi**), the same bulk
revoke runs once at startup from `revoke-once.js`. On the first boot after the
deploy it revokes every key except `1922-0B15-07C2-C092`, removes their grants,
and writes `data/.revoke-all-except-1922-0B15-07C2-C092.done`. Every later start
is a no-op and keys created afterwards are never touched. If the exception key
is missing, it logs a message and changes nothing.

Check the portal job log or `bot.out.log` for:

```
[revoke-once] kept 1922-0B15-07C2-C092; revoked N key(s), M account(s) lost access
```

After confirming that line, the hook can stay in place: the marker prevents it
from ever running again.

### Website owner access from a deploy

`owners.js` lists website logins that get the same dashboard owner access as
`admin.js owner <username>`. The current deploy adds `Julius`. At boot the
username is resolved through `data/web-accounts.json`: the identity is the
linked Discord id when the login is bound, otherwise its `web-...` id. This is
the config-free path for the dev portal, which never copies `config.js`.

### Durations

`30m`, `2h`, `7d`, `3w`, `6mo`, `1y`, `45 minutes`, `permanent`. A bare number
means hours. Default is **7 days**, the longest accepted is 10 years. An active
blacklist always wins; removing a blacklist does **not** whitelist anyone.

## Behaviour

- **Reconnect with backoff.** A kick, disconnect, network error or connect
  timeout retries after 6 s, then 12, 24, 48 and finally every 60 s, forever,
  for as long as the slot is started. The delay resets as soon as a connection
  spawns, and the third failure in a row logs a port hint.
- **Logins to one server are staggered.** A bot with five accounts on the same
  server serialises them: one login at a time, with a 3-4.5 s gap after each
  spawn. Hugo SMP treats several logins from one address in the same moment as
  duplicate sessions and kicks all but the first with "you are already online";
  staggering lets the whole group in. Accounts on different servers, or behind
  different WARP egresses, do not wait for each other.
- **A login rate limit backs off for longer.** "You are logging in too fast"
  is not counted as a failed connection; the slot retries after 30-45 s
  (jittered) so the limiter drains instead of being re-tripped.
- **A real sign-in failure pauses the slot** instead of hammering Microsoft with
  an expired device code. The state becomes `needs auth`, the user runs `/auth`
  again, and the slot resumes by itself.
- **No afk jumping at all.** An afk kick just reconnects.
- **`/stop` stays stopped** until `/start`; `/stop 2h` comes back by itself.
- **Autostart is stored per account**, so a bot restart brings every running
  account back automatically (`AUTO_RESUME`).
- **Expired access is enforced live**: a whitelist that runs out while an account
  is online disconnects it within the sweep interval (60 s).
- **One token cache per account**: `.auth_cache/user-<discord id>` for the first
  account and `user-<discord id>-<n>` for the rest.

## Discord login: "Connect Timeout Error (discord.com:443, timeout: 10000ms)"

That was undici's default 10 s TCP connect timeout with happy-eyeballs picking a
dead IPv6 route. `network.js` now:

1. sets `dns.setDefaultResultOrder('ipv4first')`,
2. builds one undici `Agent` with a 30 s connect timeout, keep-alive and address
   racing, and installs it globally (gateway, `@discordjs/rest` and `fetch`),
3. falls back to DNS-over-HTTPS (Cloudflare) when the system resolver fails,
4. retries `client.login()` with exponential backoff (2 s → 60 s, 8 attempts),
5. only gives up immediately for a genuinely invalid token,
6. logs `shardDisconnect` / `shardError` instead of dying silently.

## Running 24/7

The bot runs with plain `node index.js` (no systemd, pm2, docker or restart
wrapper). It has to stay up on its own, so the failure modes are handled where
they happen instead of by supervision:

- **A dead minecraft socket cannot kill the process.** When a session is torn
  down, mineflayer still forwards a late socket error (`write EPIPE`,
  `ECONNRESET`) to `bot.emit('error')`. With every listener removed that would
  become an uncaught exception. `mc.js` keeps one no-op `error` listener on the
  bot and the raw client after teardown, so the error is absorbed and the normal
  reconnect policy takes over.
- **No log floods.** mineflayer's own `bot.on('error', console.log)` is disabled
  (`logErrors: false`, `hideErrors: true` in `mc.js`). A malformed packet used to
  print a ten-line stack; now the slot logs one line, so a long-running log file
  cannot fill the disk.
- **Discord login retries itself.** `network.loginWithRetry` tries the gateway
  eight times with backoff (2 s → 60 s) before giving up.
- **A gateway reconnect race cannot kill the process.** `@discordjs/ws` clears
  its socket error handler while tearing a connection down; if the TLS
  handshake then fails (`ECONNRESET` is common after a network blip), `ws`
  emits `error` with no listener and Node exits. `index.js` wraps
  `WebSocket.prototype.emit` so an error only crashes when listeners exist;
  unhandled socket errors are logged as `discord socket error ignored during
  reconnect` and the shard reconnects through its normal close path.
- **An idle slot cannot starve the Pi.** Two things keep mineflayer cheap:
  `MC_VIEW_DISTANCE` (2) limits the chunk columns a slot asks for, and
  `MC_LOAD_WORLD` (false) drops the world packet handlers entirely (chunks,
  block updates, light, explosions) and turns physics off. The second one is
  the important one: a busy server streams block updates, and mineflayer
  rebuilds two Block/Biome objects for each, which pinned the Orange Pi's only
  core at 100%. AFK play never reads blocks, so none of that work is needed.
- **Free quick tunnel (`tunnel.js`).** `cloudflared tunnel --url
  http://127.0.0.1:3000 --no-autoupdate` is started with the bot and every new
  `https://<name>.trycloudflare.com` address is written into **one** message in
  `TUNNEL_CHANNEL_ID` (`1568354220254429346`). The message id is stored in
  `data/tunnel-message.json`, so a restart edits the same message instead of
  posting a new one; only if that message was deleted does it send a new one.
  Quick-tunnel addresses are random and change on every restart; the message
  says so.
- **`url.txt` mirror.** On every new address the bot writes `url.txt` in the
  project folder and commits the same file to `cosmofn/helixafk` through the
  GitHub Contents API (`URL_SYNC_REPO`/`URL_SYNC_PATH`). The token is read from
  `data/github-token.txt` (gitignored), never from `config.js`. `url.txt` always
  contains just the current public URL and a newline.
  Install cloudflared once with `npm i -g cloudflared`.
- **One process only.** `data/users.json` and `.auth_cache/` may be opened by a
  single process. Do not start a second copy next to the tunnel.

### Files to copy to the pi

Copy `index.js`, `config.js`, `tunnel.js`, `mc.js`, `egress.js`, `slots.js`,
`store.js`, `web/sessions.js`, `web/server.js`, `web/public/assets/dashboard.js`,
`web/public/assets/helix.css`, the new font files under
`web/public/assets/fonts/` and the updated `package.json`. Do **not** overwrite
`config.js` blindly if the pi already holds a different token/owner id; instead
add the `TUNNEL_*` and `EGRESS_*` blocks to the pi's existing file. `data/` and
`.auth_cache/` stay on the pi. The WARP binaries/profiles live in `egress/` and
are created once by `egress-setup.sh` (see Setup).

## Setup

```bash
cd "C:\Users\Ivan\Downloads\helix1"
npm install
npm start
```

`npm start` boots the bot and the website together. The site listens on
`http://localhost:3000` by default. If the port is busy the site logs a warning
and the bot keeps running.

Public deployment checklist:

1. Set `WEB_HOST` to `0.0.0.0` (or keep `127.0.0.1` and proxy to it).
2. Set `WEB_BASE_URL` to the public HTTPS origin, e.g. `https://afk.example.com`.
3. Terminate TLS at a reverse proxy (Caddy, nginx, Cloudflare Tunnel) and enable
   `WEB_TRUST_PROXY: true` plus `WEB_SECURE_COOKIES: true` so sessions use
   `Secure` cookies and the login limiter sees real client IPs.
4. Set `WEB_INJECTOR_URL` when the client build is published.
5. Keep `data/`, `.auth_cache/` and `config.js` private; they grant access.

WARP egress setup (once per machine, Linux arm64 in the current deployment):

```bash
sh egress-setup.sh
```

It downloads `wgcf` and `wireproxy` into `egress/bin`, registers one free WARP
device per egress under `egress/profiles/warp1..6`, writes a SOCKS5 listener on
`EGRESS_PORTS`, and is idempotent. The bot then starts and monitors those
processes itself; no Docker and no `warp-cli` are used. A profile that is missing
later is created automatically at the next start, so growing the pool does not
require another shell session. Set `EGRESS_ENABLED: false` to skip the whole
stack on machines that cannot run it.

Invite URL (built from the app id in `config.js`):

```
https://discord.com/oauth2/authorize?client_id=1568600633144250458&scope=bot%20applications.commands&permissions=8
```

Commands register **per guild only**, so they appear instantly and exist exactly
once. The global command set is cleared on boot to remove the duplicates that
older builds created.

### Website accounts and the redeem gate

Accounts are stored in `data/web-accounts.json`:

- username: 3-32 characters, lowercased, `[a-z0-9_.-]`
- password: 8-128 characters, stored as a salted scrypt hash
- each account starts with a synthetic identity (`web-<24 hex>`), so it can use
  the dashboard without a Discord account
- a key pre-linked to a Discord user by an older build is still claimed by the
  website account and never binds it to Discord; the synthetic identity stays

`POST /api/register` creates an account and signs it in; `POST /api/login`
accepts `{username, password}`. Both issue the same 30-day session cookie and
remembered-device record as the legacy key login.

`POST /api/redeem` also works for an account that already has access. It
validates the key, refuses revoked keys and keys claimed by another account,
and refuses a key the same account already redeemed. A new key is appended to
the account's existing key grants, so accounts are added and each key's timer
runs independently. Every other dashboard endpoint answers `403` until
`slots.access(id).ok` is true, and the dashboard UI shows only the redeem card
until then.

The old Discord OAuth endpoints (`/auth/discord`, `/auth/callback`) and the
legacy `{key}` login remain server-side for old links/bookmarks, but the login
page no longer uses them.

### Account maintenance (`admin.js`)

Two things need to touch the data files directly: removing a website login and
giving a login owner access. `admin.js` does both without hand-editing JSON.

> **Stop Helix first.** `data/users.json`, `data/web-accounts.json` and
> `data/web-sessions.json` are held in memory and rewritten on the next save, so
> a running bot would overwrite the change. Start Helix again afterwards.

```bash
# who exists, and which id each login maps to
node admin.js list

# give the login "Julius" owner access (writes EXTRA_OWNER_IDS in config.js)
node admin.js owner Julius

# remove the demo login and its sessions/remembered devices
node admin.js delete preview --yes

# take extra owner access away again
node admin.js revoke-owner Julius

# preview revoking every license key except one
node admin.js revoke-keys --except 1922-0B15-07C2-C092 --dry-run

# apply it (stop Helix first)
node admin.js revoke-keys --except 1922-0B15-07C2-C092 --yes
```

- `owner` adds the login's dashboard identity (`linkedId` when the login is bound
  to Discord, otherwise `web-<24 hex>`) to `EXTRA_OWNER_IDS`. Nothing else about
  the account moves, so its linked Minecraft accounts and settings stay put. A
  `.bak-<timestamp>` copy of `config.js` is written first.
- `delete` needs `--yes`. It removes the login, every session and every
  remembered device for that identity. Dashboard data is removed when the login
  still uses its own `web-...` id; a login bound to a Discord id keeps that id's
  data (pass `--purge` to remove it anyway).
- `revoke-owner` removes an extra owner. It refuses to touch `OWNER_ID` itself.
- `revoke-keys --except <code>` requires `--yes`; `--dry-run` previews it. It
  revokes every other key, strips their grants from `users.json`, and keeps the
  named key exactly as it is. The exception is required, so a typo can never
  wipe every license.

### Discord webhook alerts

Every customer can paste a Discord channel webhook into the dashboard's
**Discord alerts** card and choose which events they want. Alerts are sent to
that channel only; Helix never stores or forwards them anywhere else.

- **Joined the server** when an account spawns.
- **Left the server** when an account disconnects, with the reason when one is
  available.
- **Kicked** with the server's kick message.
- **Died** with the death broadcast when the server sends one ("Steve was slain
  by Zombie"), otherwise a plain "Died on the server."

`POST /api/alerts` saves the webhook URL and toggles; `POST /api/alerts/test`
posts a test embed (rate limited to one every 10 seconds). Only Discord webhook
URLs are accepted (`discord.com`, `discordapp.com`, `canary.` and `ptb.`), so the
endpoint can never be pointed at another host. Reconnect loops are deduplicated:
a repeated join/leave alerts once a minute, the same kick reason once per 10
minutes, and the same death once every 10 seconds. Delivery failures are logged
and never touch the Minecraft session.

## First sign-in

Discord: `/auth` (or the **auth** button) posts a Microsoft device code
**privately**. Open the link, type the code, done. Signing in again with an
account that is already linked refreshes its tokens instead of adding a
duplicate.

Website: open `/login`, create an account (or sign in) with a username and
password. The browser is remembered. The dashboard is blank apart from the
license-key box; redeem the key once and the full dashboard unlocks. The same
account works on the Discord panel, DM commands and the AFK dashboard
immediately.

> Only one bot process may use `.auth_cache/` and `data/users.json` at a time.
> The website runs inside that same process, so do not start a second copy.

## Files

| File | Purpose |
|---|---|
| `index.js` | Discord client, slash commands, panel buttons/modals, macro panel/toggles, panel posting, boot/shutdown |
| `panel.js` | the panel embed, its eight buttons, the macros dm and the redeem/server modals |
| `macros.js` | macro catalogue, auto sell GUI work, `MacroManager` (repeat enabled macros) |
| `custom-macros.js` | custom macro schema/limits, 33-trigger + 19-action catalogues with field schemas, trigger + step execution, `CustomMacroManager` (event triggers, 1 s timer/state tick, per-account run queue) |
| `accounts.js` | link/unlink helpers shared by `/auth` and the panel |
| `admin.js` | offline maintenance: list logins, grant/revoke extra owner, delete a login with its sessions and devices, bulk-revoke every key except one |
| `alerts.js` | Discord webhook alerts: URL safety, embed payloads, delivery, dedupe, `AlertManager` |
| `slots.js` | `SlotManager`: one session per (user, account), caps, access checks, sweeps, resume |
| `mc.js` | one Minecraft connection: auth hook, backoff, auth pause, balance, stats, per-account SOCKS5 route |
| `egress.js` | local WARP egresses: `wireproxy` lifecycle, `wgcf` profile provisioning, SOCKS5 client, exit-IP probe, least-used picker |
| `egress-setup.sh` | one-time `wgcf` + `wireproxy` setup for six free WARP devices |
| `store.js` | `data/users.json` v3: access lists and grants, accounts, settings, macro toggles, keys with plans, hard revoke, panel pointer |
| `plans.js` | plan definitions (Standard, Advanced, Pro, Business), legacy full access, stacked perks, account/macro/proxy limits |
| `revoke-once.js` | one-time startup bulk revoke for the ZIP-only deployment; marker-guarded and safe on later boots |
| `owners.js` | website logins granted dashboard owner access from a deploy; resolved through `data/web-accounts.json` |
| `keys.js` | redeem key generation and normalisation |
| `duration.js` | duration parsing/formatting |
| `style.js` | house style: professional sentence case, emoji stripping, embed builders |
| `auth.js` | per-account Microsoft sign-in, device code, cache clearing |
| `network.js` | Discord connect hardening, retries, DNS/DoH |
| `tunnel.js` | free Cloudflare quick tunnel: URL parsing, dedupe |
| `balance.js` | balance parsing + millions formatting for legacy numeric balances |
| `kick.js` | flattens Minecraft 1.20.3+ NBT kick payloads |
| `config.js` | token, owner id, panel channel, timings, limits, paths |

## Data file (schema v3)

`data/users.json` is one object:

```json
{
  "version": 3,
  "users": {
    "<discord id>": {
      "discordId": "...",
      "whitelist": { "addedBy": "...", "addedAt": 0, "expiresAt": null, "accounts": 2, "note": "" },
      "blacklist": null,
      "settings": { "host": "...", "port": 25565, "version": "auto", "balanceCommand": "/bal" },
      "macros": { "autoSell": false, "chatRelay": false },
      "customMacros": [
        {
          "id": "cm_...", "name": "Welcome back", "enabled": true,
          "trigger": { "type": "join", "everySec": 60, "match": "" },
          "steps": [ { "id": "st_...", "type": "chat", "text": "hello" } ],
          "accounts": ["user-<discord id>"],
          "stop": { "onDeath": false, "afterSec": 0 },
          "createdAt": 0, "updatedAt": 0
        }
      ],
      "accounts": [
        {
          "authKey": "user-<discord id>",
          "username": "...", "uuid": "...", "linkedAt": 0, "autostart": true,
          "label": null,
          "server": null,
          "proxy": { "enabled": false, "egress": null, "exitIp": null, "checkedAt": null },
          "macros": { "autoSell": false, "chatRelay": false },
          "stats": { "sessionsStarted": 0, "reconnects": 0, "totalOnlineMs": 0, "lastBalance": null }
        }
      ]
    }
  },
  "keys": { "3AB3-481A-F840-18AA": { "durationMs": 0, "accounts": 3, "plan": "business", "claimedBy": null, "revoked": false } },
  "panel": { "channelId": "...", "messageId": "...", "postedAt": 0 }
}
```

Schema v2 files (`minecraft`, flat `stats`, flat `autostart`) are migrated
automatically on load: the old link becomes one account with
`authKey: "user-<discord id>"`, so existing token caches keep working.

## Tests

```bash
npm test
```

**1918 checks, all offline** (Microsoft, Discord, Minecraft and Bedrock are stubbed):

| File | Checks | Covers |
|---|---|---|
| `alerts.test.js` | 60 | webhook URL safety, embed payloads, delivery (success/400/429 retry/network), dedupe, master switch |
| `balance.test.js` | 24 | parsing + millions formatting |
| `kick.test.js` | 6 | NBT kick payloads |
| `duration.test.js` | 39 | every duration form, clamping, formatting |
| `keys.test.js` | 43 | code format, normalisation, collisions, look-alike rejection |
| `accounts.test.js` | 17 | warm-cache sign-ins force a fresh Microsoft prompt, cancelled and duplicate link attempts drop their tokens, hashed prismarine-auth cache files are found and cleared |
| `admin.test.js` | 28 | offline list/delete/owner commands and `revoke-keys` dry run, refusal and apply |
| `revoke-once.test.js` | 15 | startup bulk revoke, marker idempotence, missing-exception safety |
| `owners.test.js` | 14 | website owner resolution, bound/unbound identities, missing accounts file, SlotManager owner gate |
| `sessions.test.js` | 9 | revoked-key session/device removal, unrelated sessions survive, disk persistence |
| `store.test.js` | 263 | access lists, accounts, stats, keys, plans and plan-aware grants, stacked plan perks, hard revoke, bulk revoke, panel pointer, account caps, v2 to v3 migration, persistence, corrupt files, webhook/alert settings, per-account proxy, exclusive proxy claims, Java/Bedrock edition settings |
| `style.test.js` | 64 | professional sentence case, proper nouns, emoji stripping, embed tone |
| `network.test.js` | 28 | retry/backoff, ipv4 preference, DoH fallback, dispatcher wiring |
| `connect-queue.test.js` | 35 | per-route login queue (FIFO, gap, route keys, release), session holds a slot until spawn, stop cancels a queued wait, kick frees the slot, English/German/Dutch session-lock wording, login rate-limit backoff |
| `mc.test.js` | 71 | mineflayer log flooding off, one-line error, bad packet cannot escape, a late socket error after teardown cannot crash the process, 2-chunk view distance, physics off from creation, world/block packets dropped after plugin injection, death messages, SOCKS5 route, premium-auth kick retries the Mojang join through the same proxy (and only that kick), direct join bound to the game socket address/family, SOCKS-tunnelled HTTPS agent, SRV handling, cheap custom-macro forwards (health/respawn/world/teleport/window/player/entity/block/sound throttling) |
| `bedrock.test.js` | 33 | Bedrock client options (host/port/version/offline/cache/JS RakNet), spawn/chat/balance mapping, text-packet sending, kick reason + reconnect, late client errors absorbed, device-code logging, expired sign-in pause, edition switch picks `BedrockSession` |
| `egress.test.js` | 59 | SOCKS5 handshake/rejection, IPv4 preference, chunked/JSON exit-IP probe, port checks, wireproxy lifecycle, monitor restart, dynamic exit generation and rollback, profile rediscovery on boot, least-used egress, slot route pass-through |
| `tunnel.test.js` | 25 | quick-tunnel URL parsing, dedupe, restart, spawn failures |
| `urlsync.test.js` | 22 | token file, message-id persistence, url.txt create/update/no-op, branch, local copy, disabled/offline |
| `web.test.js` | 376 | static pages, fonts, favicons/manifest, official header logo, CSP, login, mandatory remembered devices (stable fingerprint parts, browser updates, new networks, saved fingerprints/IPs survive a website restart, no-cookie restore after a host change), dashboard API, alerts save/test, plan-based proxy pool (owner generation, Standard, Advanced, Pro, stacked keys), lockout for revoked/expired keys, explicit proxy assignment/test/direct, exclusive exits, per-account Java/Bedrock edition, connect-again never reuses an old Microsoft sign-in, customer 403s, plan limits, hard revoke ends a keyless password session, macro studio page/API (create/update/run/delete + auth, 33-trigger/19-action catalogue with field schemas), logout |
| `macros.test.js` | 86 | auto sell cycle (chat, shift-clicks, paper confirm, edge cases), host guard, settle gate, manager rounds/busy/errors, persisted per-account toggles |
| `custom-macros.test.js` | 122 | 33-trigger/19-action catalogues (unique types, icons, field schemas, valid defaults), normalization/clamping, store CRUD + persistence + macro cap, manual runs, wait/sell/stop/move/look/drop/reconnect steps, offline/unassigned accounts, busy lock, time/death stop conditions, every new event trigger (world, teleport, damage, health, hunger, mobs, players, sign, block, sound, inventory, durability, night, block in range, idle), echo suppression |
| `panel.test.js` | 88 | embed, eight buttons, start-account picker, per-account macro pickers, modals, posting/editing, pause switch |
| `commands.test.js` | 391 | every command and button, gates, `/auth` ordering, account limits, plans, keys, hard revoke, `revokeall`, redeem, backoff, session locks, auth pause, slot cap, live expiry, private start picker, macro pickers, dm chat relay, ephemeral-reply audit, style audit of every reply, shipped Discord switch, owner-only slash commands, websocket safety net |

`commands.test.js` replaces `auth.authenticate`, `auth.clearCache` and
`mineflayer.createBot` before the bot modules load, points the store, auth cache
and panel at temp folders, and shortens every timer, so the suite never logs into
Microsoft, never joins a server and never touches the real data.

Only one process may open the real `data/users.json`, so run the suite while the
bot is stopped (the suite uses its own temp file).

## Configuration (`config.js`)

```js
DISCORD_TOKEN, DISCORD_APP_ID, OWNER_ID, EXTRA_OWNER_IDS

MC_HOST: 'donutsmp.net', MC_PORT: 25565, MC_VERSION: '1.21.11',
BALANCE_COMMAND: '/bal',

// per-account WARP egresses (wgcf + wireproxy, gated by plan)
EGRESS_ENABLED: true,
EGRESS_DIR: path.join(__dirname, 'egress'),
EGRESS_PORTS: [1080, 1081, 1082, 1083, 1084, 1085],
EGRESS_START_TIMEOUT: 90000,
EGRESS_PROBE_TIMEOUT: 20000,
EGRESS_PROBE_URL: 'https://cloudflare.com/cdn-cgi/trace',
EGRESS_MONITOR_MS: 60000,

RECONNECT_DELAY: 6000,        // first retry after a kick
RECONNECT_MAX_DELAY: 60000,   // backoff cap
RECONNECT_SESSION_LOCK_DELAY: 10000, // "already online" retries, fixed and short
CONNECT_STAGGER_MS: 3000,     // one login at a time per server (+0-1.5 s jitter)
CONNECT_STAGGER_JITTER_MS: 1500,
RECONNECT_RATE_LIMIT_DELAY: 30000, // "logging in too fast" (+0-15 s jitter)
RECONNECT_RATE_LIMIT_JITTER_MS: 15000,
AUTH_RETRY_DELAY: 60000,      // slower retry when sign-in failed
BALANCE_TIMEOUT: 20000,
CONNECT_TIMEOUT: 60000,

MAX_SLOTS: 25,
MAX_ACCOUNTS: 100,
MAX_ACCOUNTS_PER_USER: 50,
DEFAULT_ACCOUNTS_PER_USER: 1,
DEFAULT_WHITELIST_MS: 7d,
ACCESS_SWEEP_INTERVAL: 60000,
MAX_ACCESS_MS: 10 years,
AUTO_RESUME: true,

PANEL_CHANNEL_ID: '1566183062516007056',
PANEL_REFRESH_MS: 300000,

AUTO_SELL_INTERVAL_MS: 5000,  // how often an enabled macro repeats
AUTO_SELL_COMMAND: '/sell',
AUTO_SELL_OPEN_DELAY_MS: 300, // requested pause between /sell and the gui
AUTO_SELL_WINDOW_WAIT_MS: 2000,
AUTO_SELL_CLICK_DELAY_MS: 120,
AUTO_SELL_CLICK_TIMEOUT_MS: 1500,
AUTO_SELL_CLOSE_DELAY_MS: 300,
AUTO_SELL_HOST_MATCH: ['hugo'], // empty = every server
MACRO_SETTLE_MS: 10000,       // online this long before a macro touches a slot
CHAT_RELAY_MAX_LENGTH: 240,   // cap for a dm typed into game chat

DISCORD_CONNECT_TIMEOUT: 30000,
DISCORD_REQUEST_TIMEOUT: 30000,
DISCORD_LOGIN_RETRIES: 8,
DISCORD_IPV4_FIRST: true,
DISCORD_DOH_FALLBACK: true,
DISCORD_PROXY: null,
DISCORD_AFK_ENABLED: true, // false pauses the Discord panel/commands; website only

// free quick tunnel (random url, edited into one channel message)
TUNNEL_ENABLED: true,
TUNNEL_COMMAND: 'cloudflared',
TUNNEL_CHANNEL_ID: '1568354220254429346',
TUNNEL_ANNOUNCE: true,
TUNNEL_EDIT_MESSAGE: true,
TUNNEL_MESSAGE_FILE: path.join(__dirname, 'data', 'tunnel-message.json'),
TUNNEL_RETRY_MS: 5000,
TUNNEL_MAX_RETRY_MS: 60000,

// current public url -> url.txt (local + GitHub contents API)
URL_SYNC_ENABLED: true,
URL_SYNC_REPO: 'cosmofn/helixafk',
URL_SYNC_PATH: 'url.txt',
URL_SYNC_BRANCH: '',                       // empty = repository default
URL_SYNC_TOKEN: '',                        // keep empty in source
URL_SYNC_TOKEN_FILE: path.join(__dirname, 'data', 'github-token.txt'),
URL_LOCAL_FILE: path.join(__dirname, 'url.txt'),
```

The token in `config.js`, `data/github-token.txt` and the files in
`.auth_cache/` all grant access — keep this folder private. `.gitignore`
excludes `data/`, `.auth_cache/`, logs and `node_modules/`.

## Notes

- `"You are already online"` means another client holds that account. The slot
  keeps retrying with backoff until that client logs off. On servers such as
  Hugo SMP the same message also appears when several of your accounts log in at
  the same instant; the login queue prevents that, so a fresh "already online"
  now really means an outside client (or a session the server has not dropped
  yet). Sessions are retried every 10-12 s until the server releases them.
- Port `19132` is the **bedrock** port; java servers almost always use `25565`.
  `/server` warns when a **java** account saves `19132`, because a mineflayer
  client can never connect. Set the account's edition to **Bedrock** first; the
  warning is skipped for those accounts.
- `/bal` sends the configured balance command and shows the server's own reply
  as text, so it works on servers that do not use the `$1,234` format. While
  offline it reports the last cached balance.
- Redeem codes use uppercase hexadecimal groups (`3AB3-481A-F840-18AA`) for
  consistency, and redemption ignores case and dashes. Older 12-character keys
  remain valid.
- Minecraft usernames are shown in code spans; every other reply uses
  professional sentence case with normal punctuation and no emojis anywhere.
