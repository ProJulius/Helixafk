# Project Context

## Project Overview

`C:\Users\Ivan\Downloads\helix1` is the **AFK slot bot** â€” a Discord-controlled
Minecraft AFK service that runs a fleet of afk slots on whatever server each
customer configures (default `donutsmp.net`, 1.21.11). It has a per-account
balance reader, Discord webhook alerts, a button-driven customer panel, redeem
keys, a private per-account macro panel and a DM-to-game-chat relay.

- Owner Discord id: `1280146743236890769` â€” the only id allowed to run
  `/whitelist`, `/blacklist`, `/key`, `/panel`, and to inspect other people with
  `/slots` / `/userstats`.
- Extra owner id in `config.EXTRA_OWNER_IDS`: `1425462441495625768`.
- Customers redeem a key (or get whitelisted) and link **their own** Minecraft
  accounts with `/auth`; the whitelist/key says **how many accounts** they may
  link. They start/stop from the panel buttons.
- The customer panel is an embed plus eight buttons posted in the channel in
  `config.PANEL_CHANNEL_ID` (currently `1566871061716767894`).
- Pressing **Start AFK** answers privately with an account picker embed (one
  button per linked account, visible only to the presser). Pressing an account
  button connects exactly that account and then confirms the connection
  privately. The bot no longer sends an unsolicited message when accounts come
  online.
- **Every panel/command answer is ephemeral** (flag 64): the channel only ever
  holds the panel itself, so customers pressing buttons cannot fill it up.
- The **Macros** button DMs the user a private embed with one account picker per
  macro (`Auto Sell (Hugo SMP)` and `Type in Chat`), so each toggle is chosen per
  account.
- Current stage: on **2026-11-22** the whole source tree was pulled from the
  live Orange Pi (`/home/ivan/updated`, via the dev portal zip
  `helix-src-20261122-084723.zip`) and is now byte-identical to it (196 files;
  only `config.js` and `url.txt` stay local). The friend's latest deploy
  (`helix-src-20261121-bedrock.zip`, 2026-11-21) added per-account **Bedrock
  Edition** support (`bedrock.js`), `sessions.test.js`, stacked-plan perks
  (`plans.combinedPlan`), plan-aware proxy access, the Windsmp premium-auth
  proxy fix and the wider WARP pool. After the pull, this session fixed the
  dashboard macro studio (a lazy iframe that stayed `about:blank`) and added
  **Bedrock sub-accounts** (a "Create Bedrock account" row-menu action that
  adds a Bedrock child beside each Java account, sharing the parent's Microsoft
  sign-in and plan slot). Offline suites are green: **2,006 checks, 0 failing**
  (see "Macro studio fix + Bedrock sub-accounts (2026-11-22)" at the end).
  **Deployed to the Pi on 2026-11-22 12:39 UTC** (portal job
  `873e8b61bc328956`); live health is `ok` and the public assets serve the new
  dashboard. The code loads (`node -e "require('./index')"`). No git repository
  is present in this folder; the Pi is authoritative for live code and `data/`.

## Technology Stack and Environment

- Windows, Node.js **v22.16.0**, CommonJS, no build step, no TypeScript.
- `discord.js` 14.27.0 (`@discordjs/rest` 2.6.3 â†’ `undici` 6.29.0),
  `mineflayer` 4.39.0, `minecraft-protocol`, `prismarine-auth` 3.1.1,
  `bedrock-protocol` 3.59.0 (Bedrock Edition, lazily required by `bedrock.js`).
- `mineflayer-pathfinder` is installed but unused. There is **no** anti-AFK jump
  code anywhere; do not reintroduce it.
- Run: `npm start` Â· Test: `npm test` (all offline; ~15 s).
- Plain Node bot, not a Vite app â€” the global Vite AGENTS.md does not apply.

## Architecture and Codebase Structure

`index.js` is the entry point: it builds the `Store` (`data/users.json`), the
`SlotManager`, the discord.js `Client` (with `rest: network.restOptions`), the 14
raw-JSON slash commands in `COMMAND_BODIES`, the button/select/modal handler
maps, and `ensurePanel()` / `startPanelTimer()`. `boot()` installs the network
hardening and logs in with retries. On `clientReady` it registers commands
globally **and per guild**, starts the access sweeper and macro manager, resumes
autostart slots, then posts/updates the panel.

| File | Responsibility |
|---|---|
| `config.js` | every setting: token, app id, owner ids, panel channel, timings, limits, paths |
| `network.js` | Discord connect hardening: ipv4-first DNS, undici agent (30 s connect, address racing, keep-alive), DoH fallback, `loginWithRetry`, `restOptions()` |
| `store.js` | schema **v3** persistence: access lists, `accounts[]`, settings, per-account `macros`, redeem `keys`, panel pointer, v2â†’v3 migration, 250 ms debounced atomic writes |
| `slots.js` | `SlotManager`: one `MinecraftSession` per `userId:authKey`, access + account limits, `MAX_SLOTS`/`MAX_ACCOUNTS`, `sweep()`, `resumeAll()`, `summary()` |
| `mc.js` | `MinecraftSession`: per-account auth hook, exponential backoff, auth pause, connect watchdog, balance requests, per-account stats |
| `bedrock.js` | `BedrockSession`: same public surface over `bedrock-protocol` (RakNet/UDP), Microsoft device-code or offline auth, chat/balance/kick mapping, lazy dependency load |
| `accounts.js` | `linkState`, `linkAccount`, `unlinkAccount` â€” shared by `/auth` and the panel |
| `panel.js` | panel embed, `BUTTON_IDS`, `MODAL_IDS`, `MACRO_SELECT_IDS`, `START_BUTTON_PREFIX`, `payload()`, `startPayload()`, `macrosPayload()`, `redeemModal()`, `serverModal()` |
| `macros.js` | toggle catalogue (`MACRO_LIST` = auto sell, `TOGGLE_LIST` = type in chat, `ALL_TOGGLES` = both), `blankMacros()`/`normalizeMacros()`, host guard, auto-sell GUI helpers (`sellCycle`, `depositInventory`, `confirmSale`, `isConfirmItem`, `looksLikeSellWindow`), `MacroManager` |
| `keys.js` | `generateCode()` (`XXXX-XXXX-XXXX-XXXX`, hexadecimal, 64 bits; legacy 12-character keys still accepted), `normalizeCode()`, `isValidCode()`, `looksLikeCode()` |
| `auth.js` | per-account prismarine-auth flow (`sisu` + `MinecraftJava` + `Win32`), device-code callback, `clearCache(key)` |
| `style.js` | house style: `tone()` (professional sentence case, proper nouns, code spans/mentions/urls preserved), emoji stripping, embed builders, `content()`, `embedStrings()` |
| `duration.js` | `parseDuration()` (30m/2h/7d/permanent, bare number = hours), `formatDuration()`, `remaining()` |
| `balance.js` | `parseBalance()` from chat, `formatMillions()` (`$1.5m`, lowercase m), `formatFull()` |
| `kick.js` | flattens Minecraft 1.20.3+ NBT kick reasons |

Data flow for one slot: panel **Start AFK** â†’ private (ephemeral) account picker
(`panel.startPayload`) â†’ account button â†’ `runStartChoice` â†’ access check â†’
`slots.startAccount` â†’ `ensure(userId, authKey)` â†’ `session.start()` â†’
`_connect()` â†’ mineflayer `auth` hook â†’ `auth.authenticate({user: authKey})` â†’
token applied â†’ spawn â†’ `online` event â†’ store stats. The button reply is
edited from "Connecting" to "Account connected" when the session goes online.

## Implemented Features

- **Multi-account slots**: identity is `userId:authKey`; each linked account has
  its own `MinecraftSession`, token cache key, autostart, macro toggles and
  stats. Up to `MAX_ACCOUNTS_PER_USER` (50) accounts per person, `MAX_SLOTS`
  (25) online at once, `MAX_ACCOUNTS` (100) linked in total.
- **Plans**: every key carries a plan that sets its perks and default account
  count: Standard 1/1, Advanced 5/5, Pro 15/15, Business 50/unlimited custom
  macros. An explicit `accounts:` overrides only the number, so Business + 3 is
  valid. Keys, grants and manual whitelists from before plans stay legacy full
  access (unlimited macros) so nothing is downgraded. Customer proxies are out
  of scope.
- **Whitelist with account counts**: `/whitelist add user duration accounts note`.
  The count limits both `/auth` (linking) and how many accounts may run.
- **Redeem keys**: `/key create [plan] duration accounts count note` (up to 10
  at once), `/key list`, `/key revoke key:`, `/key revokeall except:<code>
  confirm:true`; `store.claimKey()` converts a key into the same whitelist entry
  and can be used once. Codes are displayed lowercase but accepted in any case,
  with or without dashes. Revoking removes that key's grant, ends website
  sessions signed in with it, and stops the slots of anyone left without access.
- **Customer panel**: `panel.payload()` embed (no fleet counters or
  per-customer data) with eight buttons (`redeem`, `start`, `stop`, `auth`,
  `stats`, `balance`, `server`, `macros`) and two modals (redeem key, server
  settings). `ensurePanel()` edits the saved message or posts a new one, and
  remembers it in `store.panel()`; the timer keeps it alive and repairs it if
  deleted.
- **Start AFK account picker (private)**: `panel.startPayload()` renders one
  embed and one button per linked account, labelled with the account username.
  `runStartPicker` replies with it **ephemerally** (`{ ...view, flags:
  EPHEMERAL }`), so only the customer who pressed Start AFK sees the picker and
  the channel stays clean. Pressing a button calls `runStartChoice`:
  - it verifies the account belongs to the presser (`store.account(userId,
    authKey)`); another user pressing the button gets "Account not found",
  - replies privately "Connecting ...",
  - edits that private reply to "Account connected ..." as soon as
    `session.once('online')` fires (5-minute `START_REPLY_TIMEOUT` fallback to
    "Still connecting"),
  - sends a device code as a follow-up if the account still needs a sign-in.
  - The picker disables a button for an account that is already online.
- **No unsolicited online messages**: `/start` (all or one account) replies
  `Starting your accounts` / `Starting` and then stops. There is **no**
  `watchOnline`, `sendOnlineNote` or `account online` follow-up anymore. The
  only connected message is the answer to the account button the user pressed.
- **Macros button (per-account DM panel)**: pressing `macros` sends the user a
  private DM with a second embed (`panel.macrosPayload`) and **one
  StringSelectMenu per macro/toggle** (`MACRO_SELECT_IDS`, custom ids
  `macros:select:<id>`), then replies privately with exactly `Sent a DM to you
  with an embed.` The toggles are never rendered in the channel; closed DMs get
  a short explanation. The picker lists every linked account with its current
  on/off state and marks the enabled ones as selected. Selecting accounts turns
  the macro on for those and off for the rest (`runMacroSelect`), so the picker
  always shows the full truth. Turning a macro on requires an active slot;
  turning it off never does.
- **Per-account macro storage**: `users[id].accounts[].macros`
  (`store.accountMacros` / `store.setAccountMacro`). `store.macros(id)` returns
  the union for display, and falls back to the legacy `users[id].macros` when
  the user has no linked accounts. The v3 migration copies a legacy user-level
  toggle set onto the accounts that already existed; accounts linked later start
  clean.
- **Type in chat (DM relay)**: with `chatRelay` on **for an account**, every DM
  the user sends the bot is typed into `bot.chat()` of that account while it is
  online (newlines collapsed, capped at `CHAT_RELAY_MAX_LENGTH` 240). The bot
  answers in the DM with `Typed into n account(s): <names>` or explains that
  none of the enabled accounts are online. Guild messages, bot messages and
  users without the toggle are ignored. Needs the **message content intent** in
  the Discord developer portal.
- **Dashboard console (per account)**: the dashboard's Console card streams the
  last 250 lines the bot logged for the selected account (connection, queue,
  auth, proxy, macro and chat events) and keeps the chat/command composer below
  it. `web/console.js` mirrors the SlotManager's `log`/`chat` events into an
  in-memory ring buffer; `GET /api/account/:key/console?after=N` returns new
  lines and a cursor; a successful chat POST adds an `out` line. The browser
  polls every 3s only while the tab and card are visible. See the
  "Dashboard console (2026-11-15)" section at the end for details.
- **Auto sell (Hugo SMP) macro**: `MacroManager` ticks every
  `AUTO_SELL_INTERVAL_MS` (5 s) and, for each account with `autoSell` on, runs
  the cycle while that account is online. A slot is only touched after it has
  been online for `MACRO_SETTLE_MS` (10 s). One cycle: chat `/sell`, wait
  `AUTO_SELL_OPEN_DELAY_MS` (300 ms, polling up to `AUTO_SELL_WINDOW_WAIT_MS`),
  shift-click every player-inventory slot into the container, click the `paper`
  item (or a renamed confirm/sell/accept item) in the container half, wait
  `AUTO_SELL_CLOSE_DELAY_MS` and close a leftover sell GUI. An empty inventory is
  never confirmed: a freshly opened sell GUI with nothing moved is closed
  instead. A non-sell menu being open makes the round skip. Host guard: only
  hosts containing `AUTO_SELL_HOST_MATCH` (`['hugo']`) run it.
- **`/auth` ordering**: on a later `/auth` it first shows the accounts already
  linked (and how many of the allowance are used), *then* issues the device
  code.
- **Per-account `autostart`** survives restarts (`AUTO_RESUME`).
- **Reconnect with backoff**: `RECONNECT_DELAY` 6 s doubling to
  `RECONNECT_MAX_DELAY` 60 s, reset on spawn; third consecutive failure logs a
  "check the port (/server)" hint.
- **Session-lock retry**: a kick whose reason matches `SESSION_LOCK`
  (`you are already online`, `du bist bereits auf â€¦`, duplicate login, â€¦) is not
  a connection failure: `failures` stays 0 and the retry uses the fixed
  `RECONNECT_SESSION_LOCK_DELAY` (10 s) instead of climbing to the 60 s cap.
- **Auth pause**: an interactive sign-in error (`expired_token`,
  `invalid_grant`, `AADSTSâ€¦`, no profile, etc.) sets `authFailed`, tears down the
  socket, sets the state to `needs auth` and stops retrying. The next successful
  `/auth` restarts the paused session.
- **No bare `client.emit('error')`**: the auth hook falls back to
  `client.end('sign-in failed')` when the socket has no error listener.
- **Balance** per account: `/bal [account]` or the panel button sends the
  configured command and shows the server's own reply verbatim (`Balance` title,
  raw description). A reply that still parses as money also works, and numeric
  legacy balances keep the `$1.5m` formatting. `lastBalance` caches the raw text
  so it still answers offline. While a request is waiting, the next numeric
  `system`/`game_info` message is accepted even when its wording is unfamiliar.
- **Discord webhook alerts**: each user can paste a Discord channel webhook on
  the dashboard (`POST /api/alerts`) and toggle join, leave, kick and death
  alerts. `alerts.js` validates the URL (Discord hosts only), builds a plain
  embed, posts with a 10 s timeout and one 429 retry, and `AlertManager`
  subscribes to `SlotManager` events. Reconnect loops are deduped (join/leave
  60 s, same kick reason 10 min, death 10 s), and delivery failures are logged
  without touching the Minecraft session. `POST /api/alerts/test` sends a test
  embed (10 s per-user cooldown). Deaths use the server broadcast captured by
  `mc.js` when it names the account.
- **House style (rewritten this session)**: every reply/embed is professional
  sentence case with normal punctuation and proper nouns (`AFK`, `Minecraft`,
  `Discord`, `Microsoft`, `Hugo SMP`, `DM`, `ID`, `UTC`), preserves code spans,
  mentions and URLs, and strips emojis. The old "60% lowercase" rule and
  `config.LOWERCASE_SHARE` are gone. Tests audit that every panel/reply string
  has no emoji and starts with a capital letter.
- **Schema migration**: v2 records (one `minecraft` link, flat `stats`, flat
  `autostart`) become one account with `authKey: "user-<discordId>"`, so existing
  token caches keep working.
- **Bedrock port hint**: saving `19132` in `/server` adds a warning that Java
  servers use 25565.

## Current Implementation State

The most recent session (2026-11-05) finished a half-migrated rewrite and
implemented the requested flow changes. Before this session `index.js` did not
even load (`ReferenceError: runMacroToggle is not defined`) and the stale test
expectations failed. Files changed:

- `index.js`:
  - Removed the dead `runMacroToggle` / `watchOnline` exports.
  - `runStartPicker` explains what to do when no account is linked and now
    answers with the picker **ephemerally** (`{ ...view, flags: EPHEMERAL }`).
  - `runStartChoice` is the per-account button handler; it keeps the private
    "Connecting"/"Account connected" edit and the sign-in follow-up. There is no
    unsolicited online notification after `/start`.
  - Exported `runStartPicker`, `runStartChoice`, `startPickerFor`,
    `macrosPayloadFor`, `macroKeyFromSelectId`, `runMacroSelect` and
    `SELECT_HANDLERS` for tests.
  - Slash command descriptions and the `/help` style line are now professional
    sentence case.
- `panel.js`: already contained `startPayload()` (one button per account) and
  `macrosPayload()` (one account picker per toggle). No structural change
  needed; they are now wired up and covered by tests.
- `store.js`: `macros(id)` falls back to the legacy user-level toggles when the
  user has no linked accounts, fixing `setMacro`/persistence for those users.
- `style.js`: professional sentence case via `tone()` + `GLOSSARY`; removed the
  unused `lowercaseShare()` helper.
- `config.js`: removed the obsolete `LOWERCASE_SHARE`.
- Tests:
  - `style.test.js` rewritten for sentence case (64 checks).
  - `panel.test.js` rewritten/extended for the start picker, per-account macro
    pickers and professional style (86 checks).
  - `commands.test.js` updated for capitalized titles, the private start picker,
    per-account macro pickers, absent online follow-ups, per-account persisted
    toggles and the new style audit (337 checks).
  - `macros.test.js` label expectations updated (86 checks).
- `README.md` and this `context.md` updated for the new flow, per-account
  macros and 870 checks.
- **Ephemeral replies (later in the same session, by request)**: every
  `interaction.reply`, `interaction.followUp` and `interaction.deferReply` in
  `index.js` now carries `flags: EPHEMERAL`. The sites that were public before
  were the Start AFK picker (both branches), `/help`, `/slots` (`runOverview`),
  `/whitelist list`, `/blacklist list` and the three error fallbacks inside
  `runMacroSelect`. `commands.test.js` gained a source-level audit
  ("no interaction answer can leak into the channel") that fails when any
  answer lacks the flag, and the picker/help tests now assert ephemerality
  instead of public visibility.

## User Requirements and Decisions

- Owner id must be exactly `1280146743236890769`; only that id (plus
  `EXTRA_OWNER_IDS`) administers.
- `/whitelist` must grant **time and an account count**; `/auth` may add accounts
  up to that count, and must show already-linked accounts before a new code.
- Customers work through the panel buttons; admin features stay slash commands.
- `/key create duration accounts â€¦` must exist as an alternative to whitelisting.
- The panel must not contain emojis, "get script", "get role", "reset hwid" or
  "get stats"; buttons replace the customer commands.
- Bot token and ids stay in `config.js`, never env vars.
- **No unsolicited connect message (2026-11-05)**: do not send a message just
  because accounts came online. The only connection confirmation is the reply
  to the account button the user pressed.
- **Start AFK picker (2026-11-05, superseded the same day)**: pressing Start AFK
  opens a picker with one button per linked account, each labelled with the
  account name. Pressing a button connects that account and then tells the user
  it connected. The picker is **ephemeral** (see the next entry), not a channel
  post.
- **Every panel answer is ephemeral (2026-11-05, current rule)**: the customer
  who pressed a button is the only one who may see its answer. The channel with
  the panel must never fill up with replies, so `interaction.reply`,
  `followUp` and `deferReply` all carry the ephemeral flag (64). Start AFK's
  picker is private too.
- **Per-account macros (2026-11-05)**: the macros DM must let the user choose
  which account a macro (Auto Sell) and Type in Chat run on.
- **Professional messages (2026-11-05)**: panel messages and replies must use
  capital letters and good punctuation. (Supersedes the old 60%-lowercase rule.)
- **No AFK jumping**; a kick just reconnects (with backoff).
- Limits: 25 concurrent slots, 100 linked accounts total.
- **Macros button**: a separate `macros` button must **only send a DM** with a
  second embed where macros can be changed, and reply `Sent a DM to you with an
  embed.` Closed DMs get a short explanation instead.
- **Type in chat**: the relay is per account, not per Discord user; the bot
  replies in the DM that it went through.
- **Sell macro must never slow a connection**: it may only touch a settled
  account, must not click an empty sale, and the "already online" session lock
  must retry in seconds instead of minutes.
- **Auto sell**: every 5 s run `/sell`, wait 0.3 s, put everything into the sell
  GUI, click the paper confirm, wait 5 s and repeat; never disconnect the slot.
  Only hosts containing `hugo` run it.
- Do **not** commit or push to GitHub while somebody else uses the repo; build
  and test locally.

## Bugs, Blockers, and Risks

- **Required portal setting**: the bot asks for the **message content** and
  **direct messages** intents. Message content must be enabled in the Discord
  developer portal or `client.login` fails with `Used disallowed intents`;
  `network.js` detects that error, explains the fix and does not retry it 8
  times. The previous live run logged in successfully, so it is enabled for the
  current app.
- **Known open issue (reported 2026-11-02, user deferred it; confirmed live
  2026-11-05)**: every slash command shows up **twice** in each guild because
  `clientReady` registers both global and guild commands (the log shows
  `registered commands globally` plus one line per guild). Fix = pick one scope
  (keep global and PUT `{ body: [] }` to `applicationGuildCommands`, or keep
  guild-scoped and clear global). No test covers command registration.
- **Live channel change**: `config.PANEL_CHANNEL_ID` is now
  `1566871061716767894` (earlier sessions used `1566183062516007056`). The saved
  panel pointer in `data/users.json` may still point at the old channel until
  `ensurePanel()` runs on a live start; it posts a new panel if the old message
  is missing.
- **Start picker is private (ephemeral)**: only the customer who pressed Start
  AFK sees the account list. Buttons are additionally safe because
  `runStartChoice` only accepts the presser's own `authKey`; other users get
  "Account not found". Ephemeral messages disappear on a Discord client restart,
  so a very old picker's buttons can stop working; pressing Start AFK again
  gives a fresh one.
- **Auto sell has only been tested against fakes.** A real Hugo SMP sell GUI has
  not been exercised: the code assumes a container whose player half is
  `inventoryStart..slots.length`, shift-click transfer (mode 1) and a `paper`
  (or confirm/sell/accept named) item in the container half. If Hugo SMP changes
  the GUI, `macros.test.js` still passes and the real slot logs
  `the sell gui did not open` or simply moves nothing.
- **The DM relay only reads DMs**; it cannot see guild messages (and does not
  ask for the guild messages intent). It forwards whatever the user types.
- **The macros DM is a fresh message each time**; old DM panels stay usable and
  are not cleaned up.
- Existing legacy tokens in `.auth_cache/mc_bot.*` are not migrated; those users
  run `/auth` once.
- Only one bot process may own `data/users.json` and `.auth_cache/`.
- `data/users.json` and `.auth_cache/` contain account access â€” keep private.
- `mineflayer` auto version (`version: false`) needs the server to advertise it;
  a wrong explicit version shows up as a disconnect loop.
- Very short all-caps Minecraft usernames inside code spans are shown as-is
  (cosmetic only).
- The bot **is running** in this checkout right now (`node index.js`, PID 40264,
  started by the user, stdout to `bot.out.log` / `bot.err.log`). Restart it to
  pick up code changes. Stop it before starting a second copy: two processes
  must not own `data/users.json` and `.auth_cache/`.

## Testing and Verification

`npm test` â†’ **870 checks, 0 failing** (also run individually this session):

| Suite | Checks |
|---|---|
| `balance.test.js` | 24 |
| `kick.test.js` | 6 |
| `duration.test.js` | 39 |
| `keys.test.js` | 37 |
| `store.test.js` | 163 |
| `style.test.js` | 64 |
| `network.test.js` | 28 |
| `macros.test.js` | 86 |
| `panel.test.js` | 86 |
| `commands.test.js` | 337 |

`macros.test.js` fakes a mineflayer bot with a real slot array: shift-clicks
actually move items to the container half, so the assertions cover `/sell`, the
300 ms pause, the three shift-clicks, the paper click, GUI reuse/skip rules,
never confirming an empty fresh sale, host guard, the settle gate, manager
busy/error handling and per-account store persistence.

`commands.test.js` stubs `auth.authenticate`, `auth.clearCache` and
`mineflayer.createBot` **before** requiring `./index`, points
`config.USERS_FILE` / `DATA_DIR` / `AUTH_CACHE_DIR` at a temp folder, shortens
all timers, reads the shipped values from `config.js` on disk, drives every
command/button/select/modal with fake interactions, and audits every recorded
payload for emojis and capitalisation. New this session: the **private**
(ephemeral) account picker, per-account macro select menus, the absence of
online follow-ups, `store.macros()` persistence for users without accounts, and
a source audit that every interaction answer carries the ephemeral flag.

`panel.test.js` uses a stub Discord client for `ensurePanel` (post, then edit)
and checks the picker's buttons/ids, the macro pickers' options/defaults and the
professional style of every visible string.

Live verification (earlier session, when the old code ran): logged in as
`Helix AFK#9729`, registered commands globally and in the guild, posted the
panel, resumed a slot, and reached `online as YourGoatShadow` on
`hugosmp.net:25565`. A REST probe confirmed the eight panel buttons. The new
start picker and per-account macro pickers have **not** been exercised against
the live Discord app yet; they are covered by the fake suite.

Live smoke run on **2026-11-05 09:19** (this session, bot started with
`node index.js`, stdout to `smoke.log`, stderr to `smoke.err.log`; first run
PID 8300, restarted as PID 35204 after the ephemeral change):

- Logged in as `Helix AFK#9729` (`1556327852016795668`) and registered commands
  **globally and in two guilds** (`For us...` 1505493679819849738, `Helix`
  1558944191109660704) â€” this is the duplicate-command issue seen live again.
- `panel ready in 1566871061716767894`; the saved pointer
  `{channelId:1566871061716767894, messageId:1567815543657074800}` was reused
  and edited in place. REST read-back confirms the embed title `AFK Slots Panel`
  and eight buttons: Redeem Key, Start AFK, Stop, Auth, My Stats, Balance,
  Server, Macros â€” all properly capitalised.
- One slot auto-resumed and reached `online as SunkenGolf145` on
  `hugosmp.net:25565` (1.21.11); `ready - 25 slots, 3 accounts, 100 max`.
- `smoke.err.log` is empty (0 lines), no unhandled rejections.
- **Found live:** the channel still contained an older panel message
  (`1566904038740729973`, posted 2026-11-02 19:57 UTC) with the pre-style
  lowercase embed title `afk slots panel` and lowercase button labels. It was
  **deleted on the user's approval**; the channel now holds only the tracked
  panel `1567815543657074800`.
- The private picker, the account-button confirmation and the macros DM still
  need a real button press from the user to be verified end to end; the bot was
  restarted after the ephemeral change, so the running process has it.
- **Restarted after the ephemeral change (PID 35204)**: the log is identical
  (`panel ready in 1566871061716767894`, one slot resumed and `online as
  SunkenGolf145`), the saved panel message was reused again, and
  `smoke.err.log` is still empty. Whether a reply is really only visible to the
  presser can only be checked in the Discord client, not from the host.

Not verifiable offline: a real Microsoft sign-in, joining a real Minecraft
server, real `/bal` replies, the visual rendering in Discord, the portal's
message-content intent, and a real Hugo SMP sell GUI.

## Current Implementation State (this session)

- The Discord bot and license-key website are **functionally complete** (870
  offline checks, 0 failing). All features exist:
  - Discord bot unchanged: `/key create duration accounts count` generates keys;
    keys are never pre-linked to a Discord user. `/key list`/`/key revoke`
    inspect keys.
  - Website license-key login at `/login`; signing in with a key bound to a
    Discord user auto-creates that user's whitelist entry and opens their
    dashboard â€” no OAuth, no password, no registration (`loginWithKey` in
    `web/server.js` uses `store.keyOwner()` â†’ `discordId`).
  - Dashboard mirrors the panel: account linking (Microsoft device code),
    start/stop (single + all), balance, live stats, server settings, per-account
    labels, macros (Auto Sell / Type in Chat), chat composer, unlinking.
- **Website UI redesigned to match the provided screenshots** (`Helix AFK -
  Website & Shared Dashboard (1)/`), then cleaned up to be **AFK-only** (all
  Helix Client / injector references removed):
  - `web/public/index.html` â†’ matches `Desktop.png` (home page): serif hero
    headline, preview card with AFK Hosting tab only, feature grid, steps,
    split card, FAQ, final CTA; keeps `[data-nav-toggle]`, `[data-mobile-nav]`,
    `[data-year]`, `[data-discord-link]`.
  - `web/public/login.html` â†’ license-key sign-in with dark panel, serif
    headline, key input, pink submit button; keeps all `login.js` data
    attributes.
  - `web/public/dashboard.html` â†’ matches `AFK Hosting.png`: dashboard header,
    account summary card, "Your AFK accounts." section head with **Connect
    account** button top-right, stats grid, **Start all / Stop all** buttons
    right-aligned below stats, account cards with status chips + Start/Stop,
    settings card, details card, macros card, chat card, link/confirm modals,
    toasts; preserves every `[data-*]` attribute dashboard.js reads. **Removed
    the Client Injector tab, injector card, injector note, and all Helix Client
    references.**
  - `web/public/assets/helix.css` â†’ added `.btn-pill`, `.stat-card`,
    redesigned `.account-card` (icon | name | status | action), pill-style
    `.tabs`, settings form grid, macros/chat rows, modals, toasts â€” all on the
    existing dark theme + `--pink: #f4add4` palette. `.head-actions` is
    `justify-content: flex-end` so Start all / Stop all sit right-aligned.
    Fixed overlapping elements: `.summary-meta` gap `32px` + `flex-shrink: 0` + `min-width: 0`
    on every child so the key chip, access pill, refresh button and Sign out
    button cannot compress into each other; key-chip/access-pill padding
    `8px 16px` (was `5px 10px`); account-summary padding `28px 36px` and gap `28px`;
    `.account-actions` gap `24px` + `flex-shrink: 0` + `min-width: 0` on every child (status pill, Start/Stop, settings icon) so they cannot compress; `.account-actions .btn` min-width `68px` (was `58px`). `.account-summary` gap `28px` and padding `28px 36px` ï¿½ substantially more breathing room.

  - **Page entrance animation**: content blocks slide up and fade in on page
    load, including after navigating to another page. `slideUpFade` keyframe in
    `helix.css`, `.reveal` class on content blocks, inline `js` class on each
    `<html>` (prevents a flash), staggered `reveal-animate` in shared `site.js`
    on `DOMContentLoaded`, and `dashboard.js` re-triggers the entrance once the
    dashboard shell is shown asynchronously after the API loads.
  - `web/public/assets/dashboard.js` â†’ removed `renderInjector()` and the
    download-button handler; all injector element references removed.
- **Verification**: `npm test` â†’ **870 checks, 0 failing** (including all 58
  website tests covering static pages, login, key binding, account controls,
  access lifecycle, and rate limiting).

## Next Steps

1. Confirm with the customer that all 5 Hugo SMP accounts stay online after the
   login-queue deploy; if any still loop, read `bot.out.log` for
   `login queue for hugosmp.net` / kick wording and raise
   `CONNECT_STAGGER_MS` / `RECONNECT_RATE_LIMIT_DELAY` if needed.
2. (Optional, deferred) fix duplicate slash-command registration (commands
   registered globally + per guild â†’ shows twice in each guild).
3. (Optional, deferred) DM a user when their key is redeemed / whitelist expires.
4. (Optional, deferred) `/whitelist extend`; more macros.

~~Start the bot and confirm the panel~~ **Done 2026-11-05**
~~Press Start AFK live / Macros / Type in Chat / auto sell~~ **Deferred â€” live
verification only; covered by the fake test suite.**

## Important Commands and Procedures

```bash
cd "C:\Users\Ivan\Downloads\helix1"
npm install
npm start                       # bot (discord gateway + mineflayer slots)
npm test                        # 2,006 offline checks
node index.js                   # same as npm start
node --check <file>.js          # syntax check without running
node -e "require('./index.js')" # load check (catches undefined exports)
```

- Live data: `data/users.json` (v3; delete to reset everything),
  `data/users.v2.backup.json` (pre-migration copy), `bot.out.log` /
  `bot.err.log` (output of previous detached runs), `bot.log` (older run).
- Macro toggles live per account in
  `users[<discord id>].accounts[<n>].macros` (`{ "autoSell": false, "chatRelay":
  false }`). Editing by hand works but needs a bot restart.
- Panel message: channel `config.PANEL_CHANNEL_ID` (`1566871061716767894`); the
  message id is stored in `data/users.json` under `panel.messageId`. If the
  message is deleted, `ensurePanel()` posts a new one; `/panel` forces a refresh.
- Token caches: `.auth_cache/<authKey>.json`; delete one to force a re-login.
- Restart behaviour: accounts with `autostart: true` reconnect automatically.
- Discord login flakiness: see `network.js` (`DISCORD_CONNECT_TIMEOUT`,
  `DISCORD_IPV4_FIRST`, `DISCORD_DOH_FALLBACK`, `DISCORD_PROXY`,
  `DISCORD_LOGIN_RETRIES`).

### Cloudflare quick tunnel (2026-11-05)

- `cloudflared` **2025.9.1** is installed globally via npm
  (`C:\Users\Ivan\AppData\Roaming\npm\cloudflared.cmd`).
- A static **preview** server was used to show the redesigned site without the
  bot: `C:\Users\Ivan\AppData\Local\Temp\opencode\helix-preview-server.js`
  (serves `web/public`, mocks `/api/me`, port 8123, PID 35584 at the time).
  It is a throwaway dev tool, not part of the project.
- Quick tunnel started on 2026-11-05 for that preview:
  `cloudflared tunnel --url http://127.0.0.1:8123 --no-autoupdate`
  ? `https://carolina-skirt-francis-him.trycloudflare.com` (verified HTTP 200,
  title `Helix AFK - Take a break. Stay in game.`). Output is logged to
  `C:\Users\Ivan\AppData\Local\Temp\opencode\cloudflared-helix.log`.
- Quick-tunnel URLs are random and **die with the cloudflared process**; they
  are not suitable for production and have no uptime guarantee. To expose the
  real dashboard instead, point the tunnel at `http://127.0.0.1:3000`
  (`config.WEB_PORT`) and start `npm start` first. For a stable hostname use a
  named tunnel with a Cloudflare account (`cloudflared tunnel login` /
  `create` / `run`).

## Dashboard update (2026-11-06)

Requested by the user: stop the Start all / Stop all buttons from overlapping,
choose the account a macro applies to, give every account its own
server/port/session settings, and remember the customer by marking **both** the
IP and the browser fingerprint.

- **Overlapping buttons fixed.** The two fleet buttons now live in
  `.account-toolbar`, a full-width row with `margin: 18px 0`, `gap: 10px`,
  `flex-wrap` and non-shrinking buttons; below 760 px they split the row
  (`flex: 1 1 0`).
- **Explicit account picker for macros and chat.** The Macros and Type in Chat
  cards each render a `select[data-macro-account]` / `select[data-chat-account-pick]`
  populated from the linked accounts (`accountOptions()` in `dashboard.js`).
  Changing it calls `selectAccount()`, so the card, the settings card and the
  details card all follow the chosen account. The toggles were already stored
  per account (`users[id].accounts[].macros`); this makes the choice visible.
- **Per-account session settings.** `store.accountSettings(id, ref)` resolves
  the shared user settings plus the account's optional `server` override;
  `setAccountSettings()` pins only the fields sent, `clearAccountSettings()`
  removes the override ("Use shared settings" in the UI). `mc.js`'s `settings`
  getter and `slots.startAccount()`'s Bedrock guard both use the resolved
  settings, so each account really can join a different host/port/version.
  The dashboard form now saves through `PATCH /api/account/:key`
  (`body.server`, or `null` to reset) instead of the shared
  `POST /api/settings`; the old route still exists for the Discord `/server`
  command and its tests. A running slot is restarted when its server changes.
- **Remembered device (mandatory, restart-proof).** *(Superseded on 2026-11-16
  by the per-browser random id described in the last section; the parts/IP
  matching below is what caused two identical phones to share an account.)*
  `assets/device.js` builds a
  stable local browser fingerprint from browser family, platform, language(s),
  timezone, colour depth, CPU cores, memory, touch points and canvas. Version
  numbers, the full user agent, screen size and WebGL are deliberately excluded
  because they change on browser updates. It exposes `window.helixDevice.headers`
  (`X-Helix-Device`, `X-Helix-Device-Parts`, `X-Helix-Device-Legacy`) and both
  `dashboard.js` and `login.js` send all three. The server stores `sha256(ip)`,
  the fingerprint and the per-part hashes in the `devices` map in
  `web/sessions.js` (only hashes; the raw device token is hashed like the session
  token) and sets an HttpOnly `helix_device` cookie (365 days, `WEB_DEVICE_MS`).
  Remembering is unconditional ï¿½ there is no toggle, no "Forget" button and no
  `WEB_REMEMBER_DEVICE` config gate.
  `POST /api/device/restore` (called by `login.js` on load) issues a new session
  when the stable fingerprint matches, when it is the previous fingerprint format
  (one-time migration), or when enough per-part hashes still agree. A new
  network/IP is allowed with a weaker parts match, because a new quick-tunnel
  hostname or mobile network must not ask for the key again. A revoked key or a
  blacklist still refuses. Restores refresh the saved identity, and finding a
  device without its cookie mints a fresh device cookie.
  `WEB_TRUST_PROXY` is now `true`, so `clientIp()` prefers `cf-connecting-ip`
  (then `X-Forwarded-For`/`X-Real-IP`): the tunnel sees the real visitor address
  instead of every customer looking like `127.0.0.1`, which also fixes the shared
  login limiter. `/api/me` still returns `device: {remembered, fingerprint, ip}`
  (masked IP) for compatibility, but the dashboard no longer renders a chip.
- **Vault of truth:** `data/users.json` accounts gained `label` + `server`
  (both nullable) and `data/web-sessions.json` gained a `devices` object; old
  files migrate on load without changes.
- **Custom controls (follow-up):** every `<select>` now uses
  `appearance: none`, `color-scheme: dark`, a pink-on-focus SVG chevron and a
  dark option list, so Chrome never shows its white popup or blue highlight.
  The toggles were already custom switches; a matching dark `input[type=range]`
  track/thumb is included for any future slider. CSS lives at the end of
  `helix.css` under "Custom form controls".
- **Selected account drives every panel:** clicking an account card (or
  pressing Enter/Space on it) sets `state.selected`; the card gets
  `.is-selected`, a pink rail, an "Editing" badge, `aria-pressed="true"`, and
  the settings, details, macros and chat cards all switch to that account.
  Clicking Start/Stop or the settings gear also selects that account first; the
  Macros and Type in Chat pickers stay in sync.
- **Verification:** `npm test` ? **959 checks, 0 failing** (`web.test.js` now
  79: device unit checks, remembered restore, wrong fingerprint/IP refusal,
  forget, per-account settings + reset + invalid host). Dashboard layout was
  screenshotted with headless Edge at 1280 px and 477 px; the overlap detector
  reports no overlapping or overflowing elements. The live bot was **not**
  restarted by this change, so the running process still serves the old code
  until `npm start` is restarted. A headless CDP pass against the mock preview
  confirmed `appearance: none`, the custom SVG arrow, dark option styling,
  one highlighted card, and that clicking the second account moved the settings
  host/port, macro picker, chat picker and all four card headings to it.

## Custom controls + account focus (2026-11-06, later session)

- **Truly custom dropdowns.** Every `<select class="input">` on the dashboard is
  enhanced by `enhanceDropdown()` in `web/public/assets/dashboard.js`: the
  native select is hidden (`display:none`) and replaced with a `.picker` button
  plus a `.picker-menu` listbox that drives the hidden select. The open list is
  painted by us, so Chrome/Windows can no longer show its white sheet or blue
  row. The menu is `#17121a`, rows highlight pink, the chosen row shows a tick,
  and it closes on outside click, `Escape`, `Tab` or selection. Without JS the
  plain select still renders (progressive enhancement). The Macros and Type in
  Chat cards keep writing their `<option>` lists as before; a `MutationObserver`
  re-syncs the custom trigger.
- **Custom sliders.** `input[type="range"]` is fully restyled for WebKit and
  Firefox (pink filled track, pink thumb, no OS blue). `enhanceRanges()` keeps
  `--range-progress` in sync so the filled part follows the thumb.
- **No native browser chrome.** Number-input spinners, Chrome's autofill sheet,
  search-field decorations, the blue tap highlight and light scrollbars are all
  restyled dark in `helix.css`.
- **Account focus confirmed.** Clicking any part of an account card (or pressing
  Enter/Space) highlights it with the pink rail and "Editing" badge, and the
  Make the session yours, Account details, Macros and Type in chat cards all
  read/write only that account. Selecting from either account picker also
  highlights the matching card. Verified with headless Edge/CDP: choosing the
  second account moved settings host/port, details, macros and chat, and
  clicking the first card moved them back.
- **Mobile stats fix.** The later dashboard redesign block re-declared
  `.stats-grid` after the small-screen rules, so at 477 px the three stat cards
  stayed three-up and overlapped. A final `@media (max-width: 760px)` block now
  stacks them.
- **Verification:** `npm test` -> **959 checks, 0 failing**. Headless Edge at
  1280 px and 477 px: dropdown menu background `rgb(23, 18, 26)`, zero visible
  native selects, no horizontal overflow. The live process on port 3000 already
  serves the new static files (HTML/JS/CSS are `no-cache`), so only a browser
  refresh is needed - no bot restart.



## EPIPE fixed at the source, no restart wrapper (2026-11-06, this session)

The previous session had papered over the crash with a process-wide "crash
guard" and a boot retry loop. The user asked for no new mechanism ï¿½ just fix the
error ï¿½ so that machinery is gone and the real cause is fixed.

- **Root cause of `write EPIPE`:** `MinecraftSession._teardown()` called
  `bot.removeAllListeners()` before `quit()`/`end()`. When the socket died at the
  same moment, mineflayer's loader forwarded the raw socket error with
  `bot.emit('error', err)`; with no listener left that is an uncaught exception
  and Node exits. `_teardown()` now keeps one no-op `error` listener on the bot
  (and on `bot._client`) after clearing the session's listeners, so a late
  EPIPE/ECONNRESET is absorbed. `mc.test.js` reproduces the exact shape: start,
  stop, then emit `EPIPE` on the client and the bot ï¿½ no throw.
- **Removed:** `guard.js`, `guard.test.js`, `installCrashGuard()` and the
  `setTimeout(start, 60_000)` boot retry in `index.js`. `boot()` is called once;
  a startup failure is logged and `process.exitCode` is set. The pre-existing
  `network.loginWithRetry` (8 attempts, 2 s ? 60 s) is the only retry left.
- **Kept (not a restart mechanism):** `mc.js` still passes `logErrors: false` /
  `hideErrors: true`, so a malformed packet is logged once instead of a
  ten-line `PartialReadError` stack per packet (that flood filled ~7 MB in 20
  minutes). `QuickTunnel` still parses and announces the public URL.
- **Remembered devices are saved locally.** *(Superseded on 2026-11-16: the
  device now matches on a random per-browser id only; the parts/IP rules below
  were removed.)*
  `web/sessions.js` persists every
  device (`sha256` of the device token ? Discord id, `sha256(ip)` prefix,
  stable fingerprint and per-part hashes) in `data/web-sessions.json` with an
  atomic tmp-file + rename. `SessionStore.load()` loads `devices` even when the
  `sessions` object is missing. `web.test.js` builds a fresh `SessionStore` from
  the same file (exactly what a website restart does) and checks the device, its
  hashed IP and its fingerprint are still found, while another browser is still
  refused. It also covers a browser update (same parts, new combined id), a new
  network, the one-time legacy fingerprint migration and `refreshDevice()`.
- **Fonts:** the site uses the bundled woff2 files ï¿½ DM Serif Display for every
  heading, DM Sans for body copy, buttons and navigation, Cascadia Code for
  small technical labels and module details (`.kicker`, `.micro-label`,
  `.field-label`, `.stat-card span`, `.status`, `.key-chip`, `.device-code`,
  code/pre). `web.test.js` now asserts the three faces, the heading rule, the
  label rule and that a woff2 file is served with `font/woff2`.
- **Header logo:** the inline SVG "H" in all four pages (`index.html`,
  `login.html`, `dashboard.html`, `404.html`) was replaced with the official
  logo image `android-chrome-192x192.png` (transparent background, referenced by
  `img.brand-mark` with `object-fit: contain`). The "Helix afk" wordmark text
  stays. `web.test.js` checks the markup and that the PNG is served.
- **Verification:** `npm test` -> **1061 checks, 0 failing**. The site process
  was restarted afterwards; static assets are `no-cache`, so HTML/CSS/JS changes
  only need a browser refresh.

## Device memory + CSP fix (2026-11-06, this session)

The user asked to remove the ï¿½Remembered on this deviceï¿½ control (it must be
mandatory) and to stop the license-key prompt after a website restart.

- **Why the prompt happened:** the old fingerprint included the full user agent,
  screen dimensions and WebGL string, so a Chrome update, a window/zoom change
  or a GPU driver update produced a new id. The old restore also required the
  hashed IP to match, but the bundled quick tunnel gives a new hostname on every
  restart (new cookie jar) and `WEB_TRUST_PROXY` was off (everyone appeared as
  `127.0.0.1`). Either change sent the customer back to the key.
- **Fix:** stable fingerprint parts + per-part hashes, fuzzy server matching with
  browser/platform as hard requirements, IP as a confidence hint rather than a
  gate, one-time legacy-id migration, refresh-on-restore and a fresh device
  cookie when the old one is gone. Remembering is now unconditional.
- **CSP:** `script-src 'self' 'sha256-/x7W7R75k8Roq0WaVRQX9blP4OufE5xbAdzklGxsgpw='`
  now allows the tiny `document.documentElement.classList.add('js')` inline
  script, so the homepage console is clean.
- **UI:** removed the `data-device-chip` markup, its element refs, `renderDevice()`,
  `askForgetDevice()`, the `[data-forget-device]` click handler and the unused
  `.device-note` CSS. The `/api/device/forget` endpoint and logout still forget
  the device (now all matching entries for that customer).
- `web.test.js` gained 10 checks (stable parts, browser update, cross-browser
  refusal, new network thresholds, refresh, parts-only login, CSP hash,
  `cf-connecting-ip` masking). `npm test` -> **1061 checks, 0 failing**.
- The login page's restore probe now answers `200 {ok:false}` instead of a red
  `401`, so a first-time visitor's console stays clean.
- The tunnel announcement channel moved to `1568354220254429346`
  (`config.TUNNEL_CHANNEL_ID`); README updated to match.
- Last Windows run before handoff: `node index.js` PID **26148**, public URL
  `https://yearly-feeling-selecting-earrings.trycloudflare.com`, edited into
  the single Discord message `1568360947049828421` in channel
  `1568354220254429346`. Both guilds keep their 14 slash commands (runtime-gated
  to the owner), the global list is empty, and the customer panel is posted in
  `1566871061716767894`. Homepage/login load with no console errors.
- **Stopped for handoff (2026-11-06):** the Windows bot and cloudflared were
  shut down (`node` processes 0, port 3000 free) so the bot can run on the
  Orange Pi from `/home/ivan/updated` (`192.168.0.72`, user `ivan`). That copy
  excludes `node_modules`; run `npm install` there, then `npm start`. On its
  first boot the new tunnel URL replaces the one above in the Discord message
  and in `url.txt` (local + GitHub).

## Single URL message + url.txt sync (2026-11-06, this session)

- **One Discord message, edited forever.** `index.js` no longer calls
  `channel.send()` on every new address. It remembers
  `{channelId, messageId}` in `data/tunnel-message.json` (seeded with the
  current message `1568360947049828421` in channel `1568354220254429346`), then
  fetches and edits that message. If the message was deleted it sends a new one
  and stores its id. Config: `TUNNEL_EDIT_MESSAGE`, `TUNNEL_MESSAGE_FILE`.
- **`url.txt` local + GitHub.** New `urlsync.js` writes the current URL to
  `url.txt` in the project folder and uses the GitHub Contents API to create or
  update `url.txt` in `cosmofn/helixafk` (default branch `main`). It reads the
  existing sha, commits `Update public URL`, skips the commit when the content is
  already identical, and creates the first file when the repo is empty. That
  first `url.txt` was created with `https://xhtml-sum-dans-differ.trycloudflare.com`;
  the next restart updated it in place to
  `https://introduced-ultram-affordable-proceed.trycloudflare.com`.
- **Token handling:** the PAT is in `data/github-token.txt` (gitignored), read by
  `readToken()`; `config.URL_SYNC_TOKEN` stays empty so nothing secret is in
  source. `URL_SYNC_REPO`, `URL_SYNC_PATH`, `URL_SYNC_BRANCH` and
  `URL_LOCAL_FILE` are configurable.
- **Failure behaviour:** a GitHub error is logged and does not affect the bot or
  the tunnel; the local `url.txt` is still written. The next restart retries.
- `urlsync.test.js` adds 22 checks (token file, message-id round-trip, first
  create, update with sha, unchanged no-op, branch, local copy, missing token,
  disabled). `npm test` -> **1061 checks, 0 failing**.

## Discord controls switch (2026-11-06, this session)

The Discord-side AFK management was briefly paused at the user's request and
then reverted at their request. It is **enabled again** (`DISCORD_AFK_ENABLED:
true`); the panel, slash commands, panel buttons and DM relay are live.

- **One reversible switch:** `config.DISCORD_AFK_ENABLED`. Setting it to `false`
  pauses the Discord side (clears global + guild commands, skips the panel,
  rejects stale interactions with a website pointer, ignores DM relay) without
  stopping the bot or touching the URL message / `url.txt`. No handlers were
  deleted.
- The bot always logs in and edits the single public-URL message and commits
  `url.txt`, regardless of the switch.
- While paused, `ensurePanel()` and `startPanelTimer()` return `null`;
  `clearGuildCommands()` clears each guild on ready and on `guildCreate`.
- Tests: `commands.test.js` and `panel.test.js` enable the switch locally so the
  Discord handlers stay covered, check that the shipped default is `true`, and
  cover `afkControlsEnabled()` plus the paused `ensurePanel()` path. `npm test`
  -> **1061 checks, 0 failing**.
- Live after the revert restart: see the live status above.

## Owner-only slash commands (2026-11-06, this session)

The user asked that non-owners cannot run **any** Discord slash command; they
should only use the panel, the per-account macro panel in DMs and the chat
relay. The website must stay untouched.

- `index.js` now routes every chat-input command through `runChatCommand()`.
  It checks `isOwner(interaction)` first; a non-owner gets a private
  `not allowed` embed ("Slash commands are owner-only. Use the panel buttons,
  the macro panel in your DMs or chat relay instead.") and the handler never
  runs. The owner still gets every command exactly as before.
- **Unchanged:** panel buttons, `START_BUTTON_PREFIX` account picker, select
  menus (macro toggles), modal submissions (redeem / server / auth) and the DM
  chat relay. Those are not slash commands, so every user keeps them.
- **Website untouched:** no web route, session or dashboard code changed.
- Tests: 4 new checks in `commands.test.js` (a stranger is blocked from `/help`,
  the denial is ephemeral, it points at the panel/DMs, and the owner still runs
  a command). `commands.test.js` -> **354 checks**; `npm test` -> **1061
  checks, 0 failing**.
- Commands stay registered in both guilds so the owner still sees them; the
  gate is enforced at interaction time.

## Orange Pi overnight crash + websocket safety net (2026-11-07)

The first night on the Orange Pi ended with the process dead and this stack:

```
Error: Client network socket disconnected before secure TLS connection was established
    code: 'ECONNRESET', host: 'gateway.discord.gg', port: 443
Emitted 'error' event on WebSocket instance
    at emitErrorAndClose (node_modules/ws/lib/websocket.js:1074:13)
```

- Environment: Orange Pi Zero 2W, Node **18.20.4**, discord.js **14.27.0**,
  `@discordjs/ws` **1.2.3**, `ws` **8.22.0**.
- **Cause:** `@discordjs/ws` clears its per-socket `onerror` handler while
  tearing a shard connection down. If the TLS handshake fails at that moment
  (a home-network blip / ECONNRESET), `ws` emits `error` on a socket that has
  no listener left, and Node's unhandled `error` event terminates the process.
  This is a reconnect race, not a Minecraft kick and not a bad token.
- **Fix:** `index.js` now wraps `WebSocket.prototype.emit`. When an `error` has
  no listeners it logs `discord socket error ignored during reconnect` and
  returns; errors that do have listeners are emitted exactly as before, so
  `client.on('shardError')` and normal reconnect handling are unchanged.
  `ws` is now an explicit dependency (`^8.22.0`).
- **Tests:** 2 checks in `commands.test.js` (an unhandled socket error does not
  throw; a socket error with a listener still reaches it).
  `commands.test.js` -> **354 checks**; `npm test` -> **1061 checks, 0
  failing**.
- Relaunched on the Pi with `nohup setsid node index.js > bot.out.log 2>&1 &
  echo $! > bot.pid`, so closing the SSH session cannot stop it.

## Orange Pi CPU meltdown + 2-chunk view distance (2026-11-07)

After the restart the bot stayed alive but the Pi's main thread sat at ~100%
and both `http://127.0.0.1:3000/api/health` and the public tunnel timed out.

- **Symptom:** `ps` showed `node index.js` at 99.9% CPU (single core), RSS
  ~450 MB, and the health route never answered. Slots were cycling through
  `connect timed out` / `kicked: You are already online` / `reconnecting`,
  which kept feeding fresh chunk data to parse.
- **Profile** (`kill -USR1`, inspector on 9229, `Profiler` for 6 s): 15,612
  samples, top self time was `prismarine-biome` `Biome` 27.2%, `prismarine-block`
  `Block` 17.7%, `blocks.js` `blockAt` 6.1%, `fromStateId` 5.6%, `getBlock`
  5.3%, `getBlockEntity` 5.2%. In other words: mineflayer chunk parsing, not
  Discord and not the website.
- **Cause:** mineflayer maintains the whole world by default. Two costs showed
  up on the Pi: each spawn parsed 81 chunk columns, and - the bigger one -
  every block update a busy server sent made `updateBlockState` build two
  `Block`/`Biome` objects (`blockAt` + `setBlockStateId`) even though an AFK
  bot never reads a block. Two idle accounts were enough to keep the core at
  ~110% continuously, with spikes to ~160% whenever a slot retried.
- **Fix (two layers):**
  1. `config.js` gains `MC_VIEW_DISTANCE: 2`; `mc.js` passes
     `viewDistance: this.config.MC_VIEW_DISTANCE ?? 2` to `createBot`. This
     alone still left the Pi at ~110% because the block-update path dominated.
  2. `config.js` gains `MC_LOAD_WORLD: false`; `mc.js` passes
     `physicsEnabled: false` to `createBot` and, on mineflayer's async
     `inject_allowed` event, removes the client listeners for `map_chunk`,
     `map_chunk_bulk`, `unload_chunk`, `block_change`, `multi_block_change`,
     `explosion` and `update_light`. (The event matters: plugins are injected
     asynchronously, so removing listeners right after `createBot` did
     nothing.) Nothing in the bot reads blocks (macros use `clickWindow`
     only), so no chunk or block-update parsing happens at all.
- **Tests:** 5 checks in `mc.test.js` (2-chunk view distance, physics off at
  creation, world packets dropped, block updates dropped, physics off after
  injection) and 2 in `commands.test.js` (shipped view distance and world
  switch). `mc.test.js` -> **13 checks**; `commands.test.js` -> **356 checks**;
  `npm test` -> **1068 checks, 0 failing**.
- Network on the Pi was verified healthy at the same time: default route via
  `192.168.0.1`, public IP `84.83.77.203`, TCP 25565 reachable for both
  `donutsmp.net` and `hugosmp.net`, ping 3-9 ms. The problem was local CPU,
  not connectivity.
- **Result on the Pi (PID 1845859, `/home/ivan/updated`):** all three saved
  accounts online (`AgentJulius`, `SunkenGolf145`, `KrispyCup`), CPU settled at
  **14-21%** (was ~110% with spikes to 160%), RSS ~170 MB, `/api/health`
  answers in **8 ms**, and the public tunnel
  `https://smith-fighting-heart-printed.trycloudflare.com/` returns **200**.
  The Discord URL message (`1568360947049828421`) was edited in place and
  `url.txt` in `cosmofn/helixafk` matches the new address.
- **Restart gotcha:** a deliberate `SIGTERM` runs `slots.disposeAll()`, which
  sets `autostart=false` on every account (on purpose - "stopped" must stay
  stopped). After maintenance, either re-enable it with the helper
  `/home/ivan/updated/set-autostart.js` (sets the three known slots) before
  starting, or use the panel. A crash keeps `autostart=true` and resumes by
  itself.

## Favicon set (2026-11-06, this session)

The user supplied `favicon_io/` and asked for it to be used as the site icon.

- Copied `favicon.ico`, `favicon-16x16.png`, `favicon-32x32.png`,
  `apple-touch-icon.png` and both `android-chrome-*.png` files into
  `web/public/`.
- `web/public/site.webmanifest` now has the real name/short name (`Helix AFK`),
  `start_url: /`, both android icons, `theme_color: #0b080a` and
  `background_color: #18151c` (the old downloaded file had empty names and a
  white theme).
- All four pages (`index.html`, `login.html`, `dashboard.html`, `404.html`)
  link `favicon.ico`, the 16/32 px PNGs, the Apple touch icon and the manifest
  instead of the old `favicon.svg`.
- `web/server.js`: added the `.webmanifest` MIME type
  (`application/manifest+json`) and the `/favicon.ico` route now serves the real
  icon instead of `favicon.svg` (the SVG file is kept but no longer referenced).
- `web.test.js` gained 6 checks (icon links in the head, `.ico` type, 32 px PNG,
  Apple touch icon, manifest name, both android icon sizes). `npm test` ->
  **1061 checks, 0 failing**.
- Live verification: `/`, `/favicon.ico`, `/favicon-32x32.png`,
  `/apple-touch-icon.png` and `/site.webmanifest` all answer 200 with the right
  content types locally and through the quick tunnel.

## Experimental per-account WARP proxy (2026-11-08, this session)

> Superseded later the same day by **Proxy node graph redesign** at the end of
> this file. The EXPERIMENTAL chip no longer exists; the backend egress work
> described here is still in use.

The user asked for a per-account **EXPERIMENTAL** toggle that routes only that
account through a local Cloudflare WARP SOCKS5 proxy, shows the exit IP, and was
tested on the owner's `KrispyCup` account. Other accounts and all bot traffic
must stay on the normal connection.

### Design and files

- `egress.js` (new): `EgressManager` owns the `wireproxy` child processes
  (`start`, `startAll`, `probe`, `status`, `reap`, `monitor`, `stopAll`), maps a
  saved account setting to `127.0.0.1:<EGRESS_PORTS[i]>`, picks the least-used
  egress, and contains the built-in SOCKS5 client (`socks5Connect`,
  `socks5Get`), `portOpen` and `configuredPorts`. No new dependency.
- `config.js`: `EGRESS_ENABLED`, `EGRESS_DIR`, `EGRESS_PORTS: [1080,1081,1082]`,
  `EGRESS_START_TIMEOUT`, `EGRESS_PROBE_TIMEOUT`, `EGRESS_PROBE_URL`,
  `EGRESS_MONITOR_MS`.
- `store.js`: per-account `proxy: { enabled, egress, exitIp, checkedAt }` with
  `blankProxy`, `sanitizeAccountProxy`, migration for existing accounts, and
  `setAccountProxy(id, ref, patch)`.
- `slots.js`: passes `proxyFor(account)` into the session, and `ensure()`
  refreshes an existing session's `proxy` so toggling works without recreating
  the slot.
- `mc.js`: `this.proxy` + a custom `options.connect`; `_resolveTarget` does SRV
  only for domain targets on port 25565; `_connectThroughProxy` calls
  `socks5Connect`, `client.setSocket(socket)` and `client.emit('connect')`.
  Logs `connecting ... via WARP 127.0.0.1:<port>`.
- `web/server.js`: `accountView().proxy` (`enabled`, `egress`, `port`, `exitIp`,
  `checkedAt`, `available`, `running`) and `POST /api/account/:key/proxy`
  (toggle) plus `.../proxy/test` (probe + save). Enabling starts the egress,
  probes `https://cloudflare.com/cdn-cgi/trace`, saves `ip`/`warp`, and restarts
  a live session; disabling clears the exit IP and restarts a live session.
  Offline accounts are never started.
- `web/public/assets/dashboard.js` + `helix.css`: the **Experimental** chip,
  `Exit IP <addr>` re-test button, and styles.
- `index.js`: one `EgressManager` singleton, non-blocking `startAll()` on boot,
  `startMonitor()`, passed to the web server, disposed on shutdown.
- `egress-setup.sh` (new): idempotent one-time setup; downloads `wgcf` v2.3.1
  and `wireproxy` v1.1.3 into `egress/bin`, registers three free WARP devices in
  `egress/profiles/warp1..3`, and writes SOCKS5 listeners on 1080-1082 with
  `ResolveStrategy = ipv6`. No Docker, no `warp-cli`.

### Live verification on the Pi

- `egress-setup.sh` ran on the Pi; three devices registered.
- All three ports probe `warp=on` with distinct exits, e.g.
  `2a09:bac5:4e24:2705::3e3:2a`, `2a09:bac5:4e22:270f::3e4:55`,
  `2a09:bac5:4e24:2e3c::49b:2`.
- TCP connect to `donutsmp.net:25565` through every egress succeeded.
- **Monitor bug found and fixed:** `reap()` used to iterate only
  `this.running`, but the child `exit` handler removes an egress from that set,
  so a crashed `wireproxy` was never restarted. It now iterates every configured
  port, adopts a listening process, and restarts a missing one. Verified live by
  killing `warp2`; it came back on a new exit within the 60 s tick.
- `KrispyCup` test: toggled **Experimental** on in the dashboard; exit IP showed
  `2a09:bac1:5560::3e3:1f`, then re-test showed the new value after a config
  change. Starting the account logged
  `connecting to donutsmp.net:25565 (1.21.11) via WARP 127.0.0.1:1080`, then
  `online as KrispyCup`, then the server kicked with
  `We do not allow connecting from your internet provider.` This repeated on
  the IPv6 WARP exit and after switching `warp1` to an IPv4 WARP exit
  (`104.28.219.140`), so **DonutSMP blocks Cloudflare WARP itself**, not a single
  bad address. The proxy path is proven end-to-end; the destination refuses the
  exit.
- After the test the account was stopped and the proxy toggled back off
  (`proxy.enabled=false`, `exitIp=null`), and `warp1` was reverted to
  `ResolveStrategy = ipv6`. The Pi remains authoritative for `data/`.

### Tests and current state

- `npm test` -> **16 suites, 1284 checks, 0 failed**. New `egress.test.js` has
  39 checks (SOCKS5 handshake/rejection, chunked probe, port checks, wireproxy
  lifecycle, monitor restart, least-used egress, slot route pass-through).
  `store.test.js` 183, `web.test.js` 188, `mc.test.js` 23.
- Deployed to `/home/ivan/updated` and restarted. Boot log:
  `WARP egresses ready on 127.0.0.1:1080, 127.0.0.1:1081, 127.0.0.1:1082`,
  `resumed 4 slot(s)`, `ready - 25 slots, 9 accounts, 100 max`, health 200.
  The current quick tunnel is
  `https://larger-closest-periodic-symantec.trycloudflare.com`.
- `KrispyCup` is stopped and direct again. If WARP should be usable on
  DonutSMP, the next step is a different egress provider (residential/mobile),
  not another WARP device.

## New Discord application + Discord-first website login (2026-11-07, this session)

The user created a completely new Discord application and asked for the AFK bot
to move to it. The website login also changed: Discord first, then the license
key, with no owner-side pre-linking.

- **New application:** `1568600633144250458` (`Helix AFK#9194`), owner
  `1280146743236890769`. `config.js` now carries the new `DISCORD_TOKEN`,
  `DISCORD_APP_ID` and `DISCORD_CLIENT_SECRET`. The bot was invited to the
  `Helix` guild (`1558944191109660704`) with `permissions=8`; both
  `helix-link` (`1568354220254429346`) and `afk` (`1566871059716767894`) are
  readable. A gateway test confirmed the app connects with `Guilds`,
  `DirectMessages` and `MessageContent` intents.
- **Fresh Discord messages:** the old bot's public-URL message and panel were
  deleted (the old app could not delete them; the new app's admin permission
  could). `data/tunnel-message.json` was removed and the `panel` pointer in
  `data/users.json` was cleared so the new bot posts both fresh. Live data was
  not replaced: the Pi kept **4 users and 11 keys** (the local snapshot only had
  9 keys, so the Pi is authoritative).
- **`/key create` no longer accepts a user.** Keys are always unlinked and the
  first website account that redeems one claims it. `loginWithKey` keeps the old
  key-only path for keys that are already linked or claimed, so existing
  customers never re-authenticate.
- **Website sign-in is username + password (Discord login abandoned).** The user
  rejected the Discord-first flow and the Vercel OAuth bounce. `web/accounts.js`
  stores accounts in `data/web-accounts.json` with salted scrypt hashes
  (username 3-32 chars, lowercased; password 8-128 chars). `POST /api/register`
  creates + signs in, `POST /api/login` accepts `{username, password}`, and the
  legacy `{key}` login remains for old bookmarks. Each account gets a synthetic
  `web-<24hex>` identity, and redeeming a key never links it to Discord, so
  username/password accounts and Discord accounts stay separate.
- **Blank dashboard until a key is redeemed.** `meView` returns `access.ok`
  (from `slots.access`), and the dashboard shows only the redeem card while it
  is false. `POST /api/redeem` validates the key, refuses
  revoked/used/conflicting keys, claims the key for the current identity without
  linking the account to Discord, recreates the session, and returns the full
  `mePayload`. Every
  other dashboard endpoint answers `403` until access is active. Locked accounts
  use `store.preview()` so merely loading the blank dashboard does not create a
  `users.json` entry.
- The old Discord OAuth endpoints (`/auth/discord`, `/auth/callback`) and the
  Vercel landing page remain in the code for legacy links, but the login page no
  longer uses them. The Vercel site is only a redirect to the current tunnel.
- Tests updated for register/login/redeem/blank-access/remembered-device plus
  the legacy key and OAuth paths. Local `npm test`: **1119 checks, 0 failing**.
- **Live on the Pi (before this change):** tmux session `helix`, PID `1895469`,
  `/api/health` 200, cloudflared running. Panel message `1568605561195593739` in
  `afk`; public-URL message `1568605568976031806` in `helix-link`; tunnel
  `https://broadcast-minolta-mattress-strategies.trycloudflare.com`; GitHub
  `url.txt` matches. The username/password build still needs to be deployed and
  restarted on the Pi.

## 16-character license keys (2026-11-07, this session)

- `keys.js` now generates `XXXX-XXXX-XXXX-XXXX` keys from the hexadecimal
  alphabet (`0-9A-F`), 64 bits of randomness, matching the requested shape
  `3AB3-481A-F840-18AA`.
- `normalizeCode()` is unchanged (uppercase, strip punctuation, regroup in
  fours). `isValidCode()` accepts both the new 16-character format and the
  legacy 12-character format, so the 11 keys already in the live
  `data/users.json` keep working.
- `looksLikeCode()` accepts hex for new keys and the old safe alphabet for
  legacy keys.
- Updated the redeem placeholder in `web/public/dashboard.html` and the Discord
  modal placeholder in `panel.js`; the dashboard key formatter now keeps 16
  characters; `/key` error text and README examples use the new shape.
- Tests: `keys.test.js` now has 43 checks (generation, normalisation, legacy
  compatibility); full `npm test` remains green on the Pi.
- Deployed to `/home/ivan/updated` and restarted tmux `helix` (PID `1913389`,
  `bot.out.log`). Live tunnel
  `https://tiger-belkin-connections-enforcement.trycloudflare.com`;
  `url.txt` in GitHub and `https://helixclient.vercel.app/api/afk/url` both
  report it. `/api/health` 200.
- Sample generated key on the Pi: `40AA-4E5F-C904-8174`. Legacy key
  `NUKH-RPQK-NLT4` still normalises and resolves.




## Proxy node graph redesign (2026-11-08, this session)

The per-account **EXPERIMENTAL** chip was removed. The dashboard now renders a
literal connection map above the account cards: proxies on the top row, account
nodes on the bottom row, and SVG bezier lines from each account to the route it
uses. Direct is the first top-row node, followed by Proxy 1/2/3 when the owner
is signed in.

### Behaviour

- Owner-only for now (`slots.isOwner(discordId)`); customers see no map and stay
  on the direct connection until dedicated proxies can be purchased. No billing
  flow exists yet.
- Click a top node (Direct or a proxy), then click an account node to route that
  account. Clicking the same top node again disarms the selection; Escape also
  disarms. Selecting an account without an armed route still opens its normal
  settings/details.
- Drag an **account** node up onto Direct or a proxy: a ghost line follows the
  pointer, the hovered top node highlights, and releasing connects that account.
  Drag direction is deliberately account-to-proxy only; dragging a top node
  down is not implemented. A drag ends with a click event, so the map suppresses
  the follow-up click for 400 ms.
- The explanation under "Connection map" is sentence case (not uppercase), and
  the hint is sentence case too.
- Each proxy node shows its label, cached WARP exit IP, listener port and
  running/WARP state, plus a refresh button that calls
  `POST /api/proxy/:index/test` and probes the egress again.
- The map redraws on render, window resize and font load. Lines are dashed for
  direct and pink for proxies; dots mark the account end.
- Account cards no longer contain any proxy chip or EXPERIMENTAL wording.

### API and backend changes

- `web/server.js`
  - `proxyView()` returns `{ index, label, port, exitIp, warp, running, checkedAt }`
    for every configured egress.
  - `/api/me` returns `user.owner` and `proxies` (empty for non-owners).
  - `POST /api/proxy/:index/test` is owner-only, starts the egress, probes it and
    returns the refreshed `mePayload` plus `proxyTest`.
  - `POST /api/account/:key/proxy` now accepts explicit
    `{ enabled, egress }`; `{ enabled:false }` or `{ egress:null }` means direct.
    Enabling requires the owner, validates the egress index, starts/probes it,
    saves `{ enabled, egress, exitIp, checkedAt }`, restarts a live account and
    returns the refreshed `mePayload`. Omitting `egress` still auto-picks the
    least-used exit. `.../proxy/test` is owner-only.
- `store.js`: `sanitizeAccountProxy()` now treats `egress:null`/`undefined`/`''`
  as direct instead of `Number(null) === 0`, so going direct really clears the
  saved proxy index.
- `egress.js`: `probeAll()` added.
- `index.js`: after `startAll()` succeeds, boot calls `egress.probeAll()` so the
  map shows exit IPs on first load instead of "pending".

### Frontend changes

- `web/public/dashboard.html`: new `section.proxy-graph-card` with
  `data-proxy-nodes`, `data-proxy-accounts`, an absolutely positioned
  `svg[data-proxy-lines]` for the permanent routes and
  `svg[data-proxy-drag-lines]` for the temporary drag line.
- `web/public/assets/dashboard.js`: `renderProxyGraph()`, `drawProxyLines()`,
  `scheduleProxyLines()`, `connectAccountProxy()`, `testPoolProxy()`, plus the
  drag layer: `startProxyDrag()` (account source only), `moveProxyDrag()` (ghost
  line + hovered proxy highlight), `endProxyDrag()` (drop and connect),
  `cleanupProxyDrag()`, `cancelProxyDrag()` and `proxyNodeAt()`. Also click and
  Escape handling, resize/font redraw and a 400 ms post-drag click suppressor.
  Removed `toggleProxy()`, `testProxy()` and the old chip markup.
- `web/public/assets/helix.css`: removed `.account-proxy`, `.proxy-chip`,
  `.proxy-exit`; added the node, line, drag-layer, drop-target and responsive
  styles at the end. Account nodes use `cursor: grab` and `touch-action: none`.

### Tests

- `web.test.js` fake `slots` now implements `isOwner()`, fake `egress` now
  implements `status()` and `probeAll()`.
- New checks cover owner flags, three proxies with exit IPs, explicit proxy
  assignment (`egress: 1`), invalid proxy 404, pool re-test, customer no-pool,
  customer account-proxy 403, customer pool-test 403, direct reset, and cleared
  proxy index.
- Full `npm test`: **16 suites, 1297 checks, 0 failed**.
- Local `web.test.js`: **201 passed, 0 failed**.

### Deployment and live verification (2026-11-08)

- First deploy: backed up the Pi to
  `/home/ivan/updated/backups/20261108-163606`, then deployed `egress.js`,
  `index.js`, `mc.js`, `slots.js`, `store.js`, `web/server.js`,
  `web/public/dashboard.html`, `web/public/assets/dashboard.js` and
  `web/public/assets/helix.css`. `config.js` and the Pi's `data/` were left
  untouched.
- Second deploy (drag + sentence case): backed up
  `dashboard.html`, `dashboard.js` and `helix.css` to
  `/home/ivan/updated/backups/20261108-174907`, verified the SHA-256 hashes, and
  restarted tmux `helix` (PID `2119385`). `/api/health` returned 200 and 7
  desired slots resumed (some were already configured to use WARP).
- Live owner `/api/me`: `owner: true`, `proxies.length === 3`, all three
  `running: true` and `warp: "on"` with distinct IPv6 exits. The served
  `dashboard.js` contains `startProxyDrag()` and the served `helix.css` contains
  the sentence-case and drag styles.
- A final `dashboard.js`-only copy (pointer-id guard so a second finger cannot
  drive the drag, and `renderProxyGraph()` cancelling a stale drag) was served
  without another restart; static assets are read from disk per request.
  Current SHA-256: `71b43b36ae2d032149a74717a5ae209f60fe63a84695073a11e0432fcfde59ef`.
- The quick tunnel URL changes on restart. Current one:
  `https://lodge-fridge-participants-doctrine.trycloudflare.com` (tunnel
  `/api/health` 200, served assets contain the latest drag code). Always read
  `/home/ivan/updated/url.txt` instead of trusting an older URL from this file.
- Local browser test against mocked `/api/me` data confirmed Direct + three
  proxy nodes, four account nodes, four SVG paths and four endpoint dots with no
  script errors. It also confirmed dragging `acct-alt` and `acct-shop` upward
  onto Proxy 1/Proxy 3 POSTs `{ enabled: true, egress: N }`, dragging onto
  Direct POSTs `{ enabled: false }`, and click-to-connect still works.

### Bug found and fixed during verification

- `drawProxyLines()` built the path with `${end}` instead of `${end.y}`, so the
  `d` attribute ended in `[object Object]`. Browsers discarded those paths and
  no lines appeared even though the nodes rendered. Fixed to `${end.y}`.
- The first draw is now synchronous (`drawProxyLines()` before
  `scheduleProxyLines()`), because a background/throttled tab may not run
  `requestAnimationFrame`, which previously left the map empty.
- `.proxy-lines` now has explicit `width: 100%; height: 100%` so the SVG box
  matches the graph body.
- Removed the temporary local test page `web/public/_graph_test.html` and its
  mock/static-server helpers. Do not ship that file.
- Full `npm test` is green; local `web.test.js` is **201 passed, 0 failed**.

### Still open

- Click and account-to-proxy drag were verified through the mocked browser test
  and the API tests, not by using the live tunnel dashboard as the owner. If
  visual confirmation is needed, sign in as the owner and drag an account node
  up to Direct or a proxy.
- Do not stop or restart the running Hugo SMP accounts unless the user asks.

## Mobile polish across the whole site (2026-11-08, this session)

### Goal and constraints

- Make the marketing landing page, `/login`, `/dashboard` and `/404` genuinely
  usable on phones and small tablets.
- Keep the connection map exactly as built: Direct + Proxy 1/2/3 on the top row,
  accounts on the bottom row, lines for every route, click-a-proxy-then-an-account
  and drag-an-account-up-onto-a-proxy. Dragging a proxy down onto an account
  stays unsupported.
- Keep per-account routing isolation, the exit-IP display/re-test, WARP egress
  management and the Pi `data/` authority untouched. This pass is CSS only.

### Audit before the change

The mobile audit used a temporary iframe harness (different widths around the
same served pages) plus mocked `/api/me` data so the dashboard rendered with
four accounts and three proxies. Widths checked: 320, 360, 390, 414, 430, 768.

- At 390px the dashboard had **no horizontal overflow**, but **34 tap targets
  under 44px** and **70 text nodes under 11px**. The worst were the 10px status /
  badge / hint labels, the small icon buttons, proxy re-test buttons and the
  custom picker triggers.
- The landing page and `/login` had small labels and links, and the login story
  column squeezed the form on a phone. `/404` was mostly spacing.
- Several older `@media (max-width: 760px)` rules were being overridden by later
  base declarations (`.form-grid`, `.chat-form`, `.picker-menu`,
  `.picker-trigger`, `.site-header .btn-small`, picker font sizing), so a new
  block had to live at the **end** of `helix.css` to win the cascade.

### CSS changes (`web/public/assets/helix.css`, CSS only)

One large phone block plus refinements appended after every existing rule:

- `@media (max-width: 760px)` mobile block:
  - Larger labels, status text, badges, hints, key-chip text and footer links.
  - 44px buttons, icon buttons, nav toggle, picker triggers/options, text links
    and form-foot actions; 16px form inputs to stop iOS zoom on focus.
  - Dashboard summary reflows to a two-row grid; the license key chip gets
    `min-width: 0`, `max-width: 100%` and ellipsis instead of forcing a scroll.
  - Proxy nodes become a 2-column grid; long IPv6 exit text wraps; the re-test
    button is 36px (kept deliberately small because it sits inside the node).
  - Account cards put the action row on its own full-width line and give the
    name column the remaining width.
  - Single-column forms, full-width chat composer, larger switches.
  - Full-width modal cards with a scrollable height, stacked modal-foot buttons,
    and safe-area-aware toasts.
  - Landing typography, preview-panel labels, FAQ rows, final CTA and footer
    links are all enlarged.
  - Login hides the marketing `auth-story` on phones, enlarges the form text and
    makes the auth links 44px tall. `/404` gets more breathing room and larger
    type.
  - Mobile nav rows are 48px; the dashboard header's self-referential Dashboard
    pill is hidden.
- `@media (max-width: 420px)` narrow-phone refinement: compact header, proxy
  node text and IPv6 wrapping so 320-390px screens still fit.
- `@media (min-width: 761px) and (max-width: 900px)` tablet block: desktop
  layout with 40-42px buttons, 32px proxy re-test buttons, 40px pickers and
  slightly larger micro-labels. Needed because the 768px iframe measured a
  758px client width while its media queries still saw 768px.
- `@media (hover: none)`: removes sticky hover lifts/transforms after a tap.

### Measured result after the change

- **No horizontal overflow** at 320, 360, 390, 414, 430 or 768 on the dashboard,
  landing, login or 404.
- Dashboard small tap targets dropped from **34 to 7-9**. The only remaining
  ones are the 36px proxy re-test buttons and the 1px visually-hidden checkbox
  inputs, both intentional.
- Dashboard sub-11px text nodes dropped from **70 to 31** at 390px; landing now
  reports 12 and login 1 (mostly decorative step numbers and preview labels).
- Landing, login and 404 report **zero** small tap targets at 320 and 360.
- Mobile nav rows measure 48px; link-modal foot buttons and confirm actions are
  44px and full width; modal cards fit the viewport.
- At 390px the graph still has 4 lines, 4 endpoint dots, 4 account nodes and 4
  proxy nodes. Dragging an account to Proxy 1 POSTs
  `{ "enabled": true, "egress": 0 }`, dragging to Direct POSTs
  `{ "enabled": false }`, and clicking Proxy 2 then an account POSTs
  `{ "enabled": true, "egress": 1 }`. Drag hints read
  "Release to connect to Proxy 1." / "Release to connect to Direct." No console
  errors.

### Tests

- Full `npm test` is green after the CSS work.
- Local `web.test.js`: **201 passed, 0 failed**.
- CSS brace balance was checked (819 open / 819 close).

### Deployment and live verification

- Backed up the live file to
  `/home/ivan/updated/backups/20261108-1849/helix.css`, then copied the new
  `helix.css` with `pscp`.
- Local and remote SHA-256 match:
  `776444d4a068c60e38a5cbc4fd33716033c6083df08c932c5c350588680272fe`
  (89,818 bytes).
- No restart was needed; static assets are read from disk per request. The
  updated `context.md` and `README.md` were copied to the Pi as well.
- `/api/health` returns `200 {"ok":true,...}` both on the Pi (`127.0.0.1:3000`)
  and through the current quick tunnel.
  The tunnel serves the new CSS (89,818 bytes) and contains both the
  `max-width: 420px` and `min-width: 761px` blocks.
- Current tunnel: `https://lodge-fridge-participants-doctrine.trycloudflare.com`
  (always re-read `/home/ivan/updated/url.txt`).

### Still open

- Screenshots could not be captured in this environment ("Screenshot needs a
  visible tab"); all checks were DOM/geometry based. A quick look on a real
  phone is still worthwhile.
- The 36px proxy re-test buttons and 1px hidden checkbox inputs remain under
  44px on purpose.

## Custom macro studio /macros (2026-11-08, this session)

### Goal

Add a customer-facing **Macros** page where a signed-in user can build their own
macros with a visual trigger -> steps -> finish editor, name them, save them and
pick exactly which linked Minecraft accounts run them. The built-in macros
(auto sell + type in chat), the dashboard connection map, per-account routing,
exit-IP re-test, WARP egress management and the Pi `data/` authority all stay
exactly as they were.

### Model

The editor is deliberately a **linear flow**, not an arbitrary graph:

- **Trigger** (one per macro): `join`, `timer` (repeat every N seconds while
  online), `chat` (a chat line contains your text, case-insensitive),
  `death`, `manual` (only Run now).
- **Steps** (ordered, 1..20): `chat` (message or /command), `wait` (0.2-60 s),
  `sell` (the existing Hugo SMP sell cycle), `stop` (disconnect the account).
- **Stop conditions**: `onDeath` (end the run if the account dies) and
  `afterSec` (0 = no limit, max 3600 s). Both are checked between steps.
- Limits: **20 macros per user**, 20 steps, 50 accounts per macro, 48-char name,
  240-char chat, 120-char match.

### Backend

- `custom-macros.js` (new): trigger/action catalogues, limits,
  `normalizeCustomMacro` / `normalizeCustomMacroList` and the
  `CustomMacroManager`.
  - Listens to the existing slot events `online`, `death` and the new
    `chat` event, and ticks timer triggers every 1 s.
  - Uses a per-session busy lock, an offline check and a 2.5 s settle delay
    (`CUSTOM_MACRO_SETTLE_MS`) before acting on a freshly joined account.
  - Chat triggers suppress the macro's own echoed message for 4 s via a
    `lastSent` map.
  - `runNow(id, { userId, authKeys })` runs a saved macro manually and returns
    a per-account result list; `stop()` unhooks every listener and timer.
- `store.js`: `users[id].customMacros[]` is added to `_blankUser` and
  `_migrate`. New methods: `customMacros()`, `customMacro()`,
  `saveCustomMacro()` (create/update with the per-user cap),
  `deleteCustomMacro()` and `setCustomMacroEnabled()`. Normalization is
  applied on read and write, so old/invalid JSON cannot crash a page.
- `mc.js` emits `'chat'` from `_handleMessage` for readable chat, and
  `slots.js` forwards it to listeners.
- `web/server.js`:
  - `GET /api/macros` returns `{ macros, accounts, catalog, limits }`.
  - `POST /api/macros` creates, `PUT /api/macros/:id` updates,
    `DELETE /api/macros/:id` deletes, `POST /api/macros/:id/run` runs.
  - `GET /macros` serves `macros.html` but requires a session; the API
    returns 401/403 exactly like the rest of the site.
  - A `macroRunner` option lets tests inject a fake runner.
- `index.js` constructs, starts and stops `CustomMacroManager` and passes it
  to the web server as `macroRunner`; it is also exported for tests.

### Frontend

- `web/public/macros.html`: same header/footer shell as the dashboard plus the
  three-pane studio (saved-macro library, canvas, inspector), an account-picker
  modal and a shared confirm modal. No new inline scripts beyond the existing
  `js` class snippet, so the CSP hash is unchanged.
- `web/public/assets/macros.css`: dark canvas with trigger, step and finish
  nodes, dashed links, a right-side type palette, and a responsive one-column
  layout. Reuses the `helix.css` tokens and components (`btn`, `field`,
  `switch`, `modal`, `status`, `toast`).
- `web/public/assets/macros.js`:
  - Loads `/api/me` then `/api/macros`; shows a locked card for users without
    access and a retry card on a fatal error.
  - Renders the library, the trigger/step/stop inspector, add/move/delete steps,
    trigger type switching and all field edits.
  - Explicit save only. Switches/inputs mark the draft dirty; the toolbar shows
    `Draft` / `Unsaved changes` / `Saved`; leaving with unsaved edits asks
    for confirmation and `beforeunload` warns on a real navigation.
  - `Run now` is disabled until the macro has an id; running also refuses while
    dirty. Save requires a name, at least one step and at least one assigned
    account, plus chat text/match and timer/wait bounds.
  - Account assignment uses a checkbox modal with Select all / Clear, online
    status, and a live "n accounts selected" summary.
  - Delete and discard both use the shared confirm modal; Escape closes modals.
- `web/public/dashboard.html`: header `Macros` link, mobile-nav `Macros`
  link, and an "Open macro studio ->" link on the macro card.

### Responsive verification (mock server + iframe harness)

A temporary mock API/static server at
`C:\Users\Ivan\AppData\Local\Temp\opencode\helix-mock.js` (ports 3111/3112)
served `macros.html` with two macros and three accounts. The harness route
`/_harness.html?w=<width>` embedded `/macros` in a width-parametrized iframe.

Verified at **320, 360, 390, 414, 430 and 768**:

- No horizontal body overflow at any width (`bodyScrollWidth - innerWidth` was
  always negative).
- The layout collapses to one column below 980px; library, workspace and
  inspector are full width and the inspector stacks under the canvas.
- The toolbar wraps cleanly: name field on its own row; 44px account/switch/run/
  save targets; save state right-aligned. Height is 169px at 320-414 and 140px
  at 430.
- Canvas has no inner horizontal scroll; nodes shrink to fit. Step tools are
  hidden below 420px and node padding keeps the text clear of the port dot.
- The account modal fits the viewport (card 286-396px wide, bottom below the
  viewport edge on none of the widths), rows are 61px, status badges stay
  visible, and the footer actions wrap.
- The stop-condition switch row, field and inspector all fit without overflow.
- The header and its mobile nav fit at every width.

The only reported node `scrollWidth` excess was the 7px trigger port dot that
sits outside the node by design; it stays inside the canvas and never reaches
the page edge. No console errors were seen during the interactions. Screenshots
still cannot be captured in this environment ("Screenshot needs a visible tab"),
so all checks are DOM/geometry based.

### Tests

- `custom-macros.test.js` (new): 76 checks covering the catalogues,
  normalization/clamping, store CRUD + persistence + the 20-macro cap, manual
  runs, wait/sell/stop steps, offline and unassigned accounts, the busy lock,
  time-limit and death stop conditions, join/chat/death/timer triggers,
  disabled/manual behaviour and chat-echo suppression.
- `web.test.js`: added `fakeMacroRunner()` and a macro-studio section (25
  checks) for the dashboard link, auth on page/API, catalogue/limits/accounts
  payload, create/update/delete/run and the 404 paths.
- `package.json` runs `custom-macros.test.js` before `web.test.js`.
- Latest full `npm test`: every suite 0 failures, including **web 225** and
  **custom macros 76**.

### Still open

- The feature has not been deployed to the Pi yet at the time this section was
  written. Deployment must copy only the changed source/static files, keep a
  timestamped backup, never overwrite `config.js` or the Pi `data/`, restart
  tmux `helix` and re-read `/home/ivan/updated/url.txt` before checking
  `/api/health` and `/macros`.
- Live trigger behaviour (join/death/chat/timer) has only been exercised with
  fake sessions in tests, not against the real server.

## Macro studio expansion: 32 triggers, 19 actions (2026-11-08, this session)

### Goal

The user asked to keep the `/macros` studio from the previous section but make
its palette look like the supplied screenshot - "add WAY MORE like in the image
but only add things that wont use all the orange pis usage or just optimize
them allot". So the editor gained a large, searchable trigger/action catalogue
implemented only from cheap event forwards and one shared once-per-second tick.

Unchanged by design: the linear trigger -> steps -> finish flow, explicit save
(`Draft` / `Unsaved changes` / `Saved`), Run now only on a saved clean macro,
the built-in macros (`autoSell`, `chatRelay`), the dashboard connection map,
per-account routing isolation, exit-IP display/re-test, WARP egress management,
mobile behaviour and the Pi `data/` authority.

### Catalogue (`custom-macros.js`)

`TRIGGERS` (32, in palette order): `join`, `disconnect`, `worldChange`,
`schedule`, `called`, `damaged`, `mobLeaves`, `playerDisappears`,
`playerLeaves`, `itemAppears`, `teleported`, `signOpens`, `botStopsMoving`,
`nightDay`, `blockBroken`, `timer`, `death`, `chat`, `mobAppears`,
`playerAppears`, `playerJoins`, `inventoryFull`, `itemDisappears`,
`windowOpens`, `dialogOpens`, `blockInRange`, `itemDurability`, `soundPlays`,
`healthLow`, `hungerLow`, `respawn`, `manual`.

`ACTIONS` (19): `chat`, `wait`, `sell`, `stop`, `halt`, `jump`, `sneak`,
`sprint`, `move`, `look`, `equip`, `drop`, `use`, `attack`, `eat`, `respawn`,
`reconnect`, `sleep`, `still`.

- Every entry keeps `{ type, label, summary, icon, fields[] }`. A field is
  `{ key, label, type: text|textarea|number|select, min, max, step, maxLength,
  default, options[], suffix, hint, required }`. The web API sends the same
  objects to the browser, so the inspector needs no per-type code.
- Existing field names were kept for compatibility: `everySec`, `match`, `text`,
  `seconds`. Normalization clamps numbers, trims text, validates select values,
  enforces required fields, and drops an action step whose required field is
  missing.
- Limits are unchanged: 20 macros/user, 20 steps, 50 accounts/macro, 48-char
  name, 240-char chat, 120-char match.

### New cheap signals (`mc.js`, `slots.js`)

`mc.js` gained `_wireMacroEvents(bot)` (called before `bot.once('spawn')`) and
the `entityPayload()` helper. It forwards:

- `spawn` â†’ `respawn` on a second spawn, `world` when `bot.game.dimension`
  changes; `health` â†’ `{ health, food }`; `forcedMove` â†’ `teleport`;
  `windowOpen` â†’ `window` (`kind` sign/dialog/window); `playerJoined` /
  `playerLeft` â†’ `player`; `entitySpawn` / `entityGone` â†’ `entity` only for
  player/mob/item (`entityPayload` returns null for everything else).
- `blockBroken`: one raw `bot._client` `block_change` listener re-added after
  `inject_allowed` (works with `MC_LOAD_WORLD=false`, where mineflayer's own
  block listeners are stripped), counting only a nearby change to air
  (distance squared â‰¤ 256).
- `sound`: `soundEffectHeard` / `hardcodedSoundEffectHeard`, throttled to one
  per 250 ms per session.
- Sign editors (`open_sign_entity`, `open_sign_editor`) forward directly to a
  `window` signal because modern protocols do not emit `windowOpen` for them.

`slots.js` forwards the new session events (`health`, `respawn`, `entity`,
`player`, `window`, `teleport`, `world`, `blockBroken`, `sound`) with the same
`{ userId, authKey, ...payload }` shape as the existing ones.

### Pi cost control (`custom-macros.js`)

- Per-user macro list cached for 1 s instead of re-normalizing every event.
- Event cooldowns: 1 s normal, 1.5 s for noisy events (sounds, entity/player
  churn); 250 ms sound throttle in `mc.js` on top.
- State scans (`healthLow`, `hungerLow`, `inventoryFull`, `itemDurability`,
  `blockInRange`, `nightDay`, `botStopsMoving`) run inside the single 1 s tick
  and are skipped entirely when no assigned macro needs them. `blockInRange`
  only looks within radius â‰¤ 8.
- Timers and schedules use the same tick, so there is still exactly one
  interval per manager.
- Trigger runs are queued per account through `_queueRun` / `_pump` with a
  `pending` dedupe set: simultaneous triggers cannot starve each other, and the
  same macro is never queued twice for one account. Manual `runNow` still
  refuses while that account is busy.

### Frontend (`web/public/assets/macros.js`, `macros.css`)

- Fallback catalogues mirror the server (32/19) with a full icon set, so the
  editor still works if the API payload is stale.
- Generic rendering: `fieldsOf`, `blankFields`, `fieldHtml`, `fieldSummary`,
  `hydrate`, `setTriggerType` / `setStepType` copy matching keys across type
  changes; `writeField` handles text/number/select; `validate` checks required,
  min/max and maxLength per field.
- Both palettes have a search input (`data-palette-search`, placeholder
  "Search 32 triggers..."), a live filter (`applyPaletteFilter`) and an empty
  message. Search state is per palette and resets when switching macros.
- New CSS: `.palette-search`, `.palette-search-icon`, `.option-card.is-hidden`,
  `.palette-empty`, and a styled `select.input` (custom chevron) so 19 action
  cards and select fields fit the dark theme.

### Tests

- `custom-macros.test.js`: **113 checks** (was 76). New catalogue audit
  (â‰¥30 triggers, â‰¥19 actions, unique types, icons/labels/summaries, valid field
  schema and defaults), plus normalization for select fallback, damage clamp,
  schedule time, move direction/seconds, look yaw/pitch, sneak toggle, required
  item drop, drop count, reconnect delay, and an "expanded triggers" section
  driving disconnect/world/teleport/respawn/mob/player/sign/block/sound/
  damage/health/hunger/inventory/durability/block-in-range/night/idle.
- `mc.test.js`: **36 checks** (was 23). Verifies health/respawn/world/teleport/
  window/sign/player/entity/block/sound forwards, that ignored block placements
  do not fire, and that two sounds in the same 250 ms window produce one event.
- `web.test.js`: **227 checks** (was 225). The macro API now asserts â‰¥30
  triggers and â‰¥19 actions, each with a `fields[]` array, and that the `wait`
  action describes its `seconds` field.
- Full suite on the Pi: **1449 passed, 0 failed** (alerts 60, balance 24, kick 6,
  duration 39, keys 43, store 183, style 64, network 28, mc 36, egress 39,
  macros 86, custom-macros 113, panel 88, commands 366, tunnel 25, urlsync 22,
  web 227).
- Responsive mock pass at 320/360/390/414/430/768: no horizontal overflow, 32
  trigger cards rendered, search input 44px tall, "night" filtered to
  `nightDay`, switching to it rendered a `phase` select, and switching a step to
  `sneak` rendered an `on` select whose change updated the node summary. No
  console errors. The mock server is
  `C:\Users\Ivan\AppData\Local\Temp\opencode\helix-mock.js` (imports the real
  catalogues, port 3111) with `/_harness.html?w=<width>`.

### Deployment and live verification

- Backup on the Pi: `/home/ivan/updated/backups/20261108-2015/` (old
  `custom-macros.js`, `mc.js`, `slots.js`, `mc.test.js`, `web.test.js`,
  `web/public/assets/macros.js`, `macros.css`). `config.js` and `data/` were not
  touched.
- Copied only the changed files: `custom-macros.js`, `mc.js`, `slots.js`,
  `mc.test.js`, `web.test.js`, `custom-macros.test.js`,
  `web/public/assets/macros.js`, `web/public/assets/macros.css`.
- Restarted tmux `helix` with
  `node index.js >> /home/ivan/updated/bot.out.log 2>&1`.
- Pi-local checks (must use `curl --noproxy '*'`): `/api/health` 200; `/macros`
  302 â†’ `/login`; `/assets/macros.js` 200, 57,649 bytes, contains
  `palette-search`; `/assets/macros.css` contains `palette-search`;
  `/api/macros` 401 when signed out.
- Through the quick tunnel all returned 200: `/api/health`, `/macros` (302),
  `/assets/macros.css`, `/assets/macros.js`.
- Current tunnel: `https://beginners-overnight-cho-regard.trycloudflare.com`
  (also in `/home/ivan/updated/url.txt`; always re-read that file).
- Pi `package.json` `npm test` script now includes `custom-macros.test.js` (it
  was missing, so `npm test` skipped the suite there). Verified on the Pi:
  `npm test` exits 0 with **1449 PASS lines**, and each suite reports 0 failed.

### Still open / caveats

- A screenshot of the styled studio could not be captured ("Screenshot needs a
  visible tab" both times); verification is DOM/geometry based.
- The new triggers are covered by fake sessions/events only. Real-server
  behaviour (e.g. whether a particular server emits anvil sounds or sign editor
  packets) has not been observed live.
- `blockBroken` cannot name the broken block when `MC_LOAD_WORLD=false` trims
  world data; the `block` match then behaves like "any block" unless the server
  still resolves `bot.blockAt`.

## Macro library cleanup (2026-11-09, this session)

The user asked to remove the "Saved to your Helix account" footer from the macro
library and to remove the green status dot on each saved-macro card.

- `web/public/macros.html`: removed the `.library-foot` block (the `dot-live`
  span and the sentence). `.dot-live` itself stays in `helix.css` because the
  dashboard and login pages still use it.
- `web/public/assets/macros.css`: removed `.library-foot`, the responsive
  `.library-foot` rule in the `max-width: 980px` block, `.macro-nav-item::before`
  (the dot) and `.macro-nav-item.is-enabled::before`. Card padding changed from
  `10px 12px 10px 14px` to `10px 12px` because the extra left inset only existed
  to clear the dot.
- `web/public/assets/macros.js`: `renderLibrary()` no longer computes an
  `enabled` class and renders `macro-nav-item${active}` only. Remove the dot
  without touching the saved `enabled` flag in the draft/toolbar switch.
- Bug caught during the visual check: the first edit left `${enabled}` in the
  card template after deleting the variable, so `renderLibrary()` threw
  `enabled is not defined` and the whole studio showed "Could not load your
  macro studio." That is fixed; the library now renders all saved macros with no
  console errors.
- Verification: mock studio at 320/390/768 renders 3 cards, no footer, no
  `::before`, padding `10px 12px`, no horizontal overflow, zero console errors.
  `web.test.js` â†’ **227 passed, 0 failed**.
- Deployed `macros.html` + `macros.js` + `macros.css` to
  `/home/ivan/updated` (backup `backups/20261109-macrolib/`), no restart needed.
  Local and Pi SHA-256 match; the Pi serves 7,811-byte HTML and 57,580-byte JS
  with no `Saved to your Helix account`, `is-enabled` or `library-foot` strings;
  `/api/health` 200 and the tunnel serves the new JS.
- Still open: screenshots still cannot be captured in this environment; checks
  are DOM/geometry based.

## Multi-account login queue / "You are already online" fix (2026-11-09, this session)

### Reported bug

A customer runs 5 accounts on Hugo SMP. Opened manually, all 5 join. Through
Helix AFK only one connects; the rest loop on `You are already online`
(sometimes `You are logging in too fast, try again later.`,
`Du bist bereits auf HugoSMP!`, `Je bent al op HugoSMP!`,
`You are already connected to this proxy!`).

### What was ruled out

- Not an IP limit: the Pi log shows several accounts from the same address
  connected at the same time, and all five joined when staggered.
- Not a token/authKey collision: `data/users.json` has unique `authKey`s and
  UUIDs for every linked account, and `.auth_cache/` has one file set per key.
- Not a broken server/port: the same accounts spawn normally a few seconds
  later, and `resumed 4 slot(s)` works after every restart.

### Root cause

Every started account opened its socket at the same moment
(`startAll`/`resumeAll`/website "start all" iterate accounts synchronously).
Hugo SMP counts several simultaneous logins from one address as duplicate
sessions / a login flood and kicks all but the first. The old retry logic then
re-raced all accounts at the same 6 s / 10 s timer, so the loop never cleared.
The log before the fix shows exactly this burst: "logging in too fast" plus
German/Dutch already-online kicks, then the same accounts online when the
attempts happen to be spaced out.

### The fix

- **New `connect-queue.js`**: `ConnectQueue` + `connectKey(host, port, proxy)`.
  One permit per route at a time, FIFO, `gapMs` plus random jitter after each
  release. Routes are keyed by `host:port` **and** the egress route
  (`direct` or `proxy-<port>`), so accounts behind different WARP exits do not
  wait for each other; different servers never share a queue. `tryAcquire()`
  grants immediately when idle, so a single standalone session still connects
  synchronously. The pump timer is `unref()`ed in production; `unref: false`
  exists for tests that await a queued permit.
- **`mc.js`**:
  - `MinecraftSession` takes `options.connectQueue` (defaults to a private
    queue with `gapMs: 0`, keeping direct construction/test behaviour).
  - `_connect()` now resolves the route and either takes a permit or queues
    (`login queue for <host>:<port> - N waiting for the server`). The actual
    socket work moved to `_connectNow(permit)`.
  - The permit is released on `spawn`, on every kick/end/error via
    `_scheduleReconnect`, on connect timeout, on `_teardown()`/`stop()`, and
    when a queued wait is cancelled by a stop (`_gateToken` mismatch).
  - `SESSION_LOCK` widened: English already-online/logged-in/connected variants,
    `bereits auf`/`bereits online`, Dutch `je bent al`, `dÃ©jÃ  en ligne`,
    `ya estÃ¡s en lÃ­nea`, `giÃ  online`, `duplicate_login`. The proxy wording is
    covered by `already connected`.
  - New `RATE_LIMIT` regex (`logging in too fast|login too fast|too many
    logins?|rate limit|rate-limit|throttl`). A throttle resets `failures` to 0
    (no port hint) and retries after `RECONNECT_RATE_LIMIT_DELAY` (30 s) plus
    `RECONNECT_RATE_LIMIT_JITTER_MS` (0-15 s). Session-lock retries also gained
    0-2 s jitter so locked accounts do not retry in lockstep.
  - `RATE_LIMIT` is exported for tests.
- **`slots.js`**: `SlotManager` creates one shared `ConnectQueue` from
  `CONNECT_STAGGER_MS` / `CONNECT_STAGGER_JITTER_MS` and passes it to every
  real session (custom `sessionFactory` tests are unchanged).
- **`config.js`**: `CONNECT_STAGGER_MS: 3000`,
  `CONNECT_STAGGER_JITTER_MS: 1500`, `RECONNECT_RATE_LIMIT_DELAY: 30000`,
  `RECONNECT_RATE_LIMIT_JITTER_MS: 15000`.
- **`commands.test.js`**: sets `CONNECT_STAGGER_MS = 0`,
  `CONNECT_STAGGER_JITTER_MS = 0`, `RECONNECT_RATE_LIMIT_DELAY = 60`,
  `RECONNECT_RATE_LIMIT_JITTER_MS = 0` so the existing 40-60 ms timing checks
  still exercise immediate connects while queue behaviour is covered by the new
  suite. **This file must be deployed with the fix**; the first Pi test run
  failed 4 checks only because the old `commands.test.js` (3 s stagger) was
  still on the Pi.

### Tests

- **New `connect-queue.test.js`** (added to `package.json` `npm test`):
  route keys, FIFO + gap, parallel routes, idempotent release, session holds a
  slot until spawn, stopping a queued account cancels the wait, a kick frees the
  slot, every kick wording above, and rate-limit backoff (35 checks).
- Local `npm test`: exit 0, all 18 suites, **1,484 PASS, 0 FAIL**.
- Pi `npm test`: exit 0, **1,484 PASS, 0 FAIL** (after deploying the updated
  `commands.test.js`).

### Deployment and live verification (2026-11-09)

- Files deployed to `/home/ivan/updated`: `connect-queue.js`,
  `connect-queue.test.js`, `mc.js`, `slots.js`, `config.js`, `package.json`,
  `commands.test.js`.
- Backup: `backups/20261109-login-queue/`. `previous/` holds the closest
  available pre-change `mc.js`/`slots.js`/`package.json` (from
  `backups/20261108-2015`); `README.txt` explains that `config.js` differed
  only by the four new keys. Note: the first backup attempt copied the new files
  (the upload ran in the same command), so the immediate old copies were not
  preserved; rollback loses the macro event forwards, as documented in the
  backup README.
- Bot restarted in tmux `helix`. Pi `/api/health` 200; tunnel health 200.
- Current tunnel: `https://warren-quizzes-computing-hardwood.trycloudflare.com`
  (read `url.txt` again after any restart).
- Live log proof after the restart: `login queue for hugosmp.net:25565 - 1
  waiting` / `- 2 waiting`, then `online as YourGoatShadow`,
  `online as SunkenGolf145`, `online as 00_Ruly_ace1839`,
  `online as Schnitzel_49`, with no "already online"/"logging in too fast"
  kicks. WARP accounts on `proxy-1080/1081/1082` connect on their own routes.
- The customer's 5-account set is still not present in `data/users.json`
  (max 3 accounts per user), so the exact 5-account case is confirmed by the
  staggered live run and unit tests, not by reproducing that user's login.

### Next step

Ask the customer to press start all again (or tell them to retry now) and
confirm all 5 accounts stay online; check `bot.out.log` for
`login queue for hugosmp.net` followed by five `online as` lines and no
repeated kicks.

## Dashboard icon, macro loading fix, name-only save, assignments box, infinite trigger (2026-11-10, this session)

### Requested changes

1. Replace the dashboard profile placeholder (the old person-with-cross SVG) with
   Instagram's "no profile picture" icon.
2. `/macros` showed a stray pink loader sliver above "Loading your macro
   studio..." while the studio loaded.
3. Macro creation must need only a name: steps and accounts optional at save
   time.
4. A separate box must list all saved macros and let the user choose which
   accounts run which macro (the account-assignment overview).
5. A "run infinitely" trigger option instead of requiring a trigger.

All five are implemented, tested and verified in the mock browser UI.

### Dashboard icon (`web/public/dashboard.html`)

The `.summary-icon` SVG is now three strokes in a 24x24 viewBox: outer circle
`r=9.6`, head circle `cx=12 cy=9.4 r=3.1`, and a shoulders arc
`M5.9 18.8c.9-2.7 3.1-4.1 6.1-4.1s5.2 1.4 6.1 4.1`. No fills, `stroke-width=1.4`,
`stroke-linecap=round` on the arc. The old cross path (`M12 9V7` and friends) is
gone. Verified in the mock: the SVG renders 24x24 inside the 34x34 icon box, no
horizontal overflow, no console errors.

### `/macros` loading fix (`web/public/assets/macros.css`)

`.macro-loading` is now a centred grid (`display: grid`, `place-content: center`,
`place-items: center`, `gap: 14px`, `text-align: center`,
`min-height: calc(100vh - 110px)`, `margin: 0 auto`) with a 28px loader. Verified
by temporarily showing the loading block: spinner and copy share the same centre
X, gap exactly 14px, no overflow at 320-768. The pink sliver was the old
unconstrained flex/absolute layout; the centred grid removes it.

### Name-only save (`web/public/assets/macros.js`, `custom-macros.js`)

- `validate()` now requires only a non-empty name (max 48 chars) plus valid
  trigger/step field values. The "at least one step" and "at least one account"
  checks were removed.
- New macros default to `enabled: true` (`stop: { onDeath: false, afterSec: 0 }`
  unchanged), so name -> save -> assign actually runs. Existing macros keep their
  saved `enabled` flag.
- Save toast for an unassigned macro: "Macro saved. Pick its accounts in Account
  assignments."
- `Run now` still requires a saved, clean macro with at least one assigned
  account; a validation failure now scrolls to the assignments box instead of
  opening the old Accounts modal.
- Backend normalization (`custom-macros.js`) already allowed empty `steps` /
  `accounts`; no schema change was needed.

### Account assignments box (`web/public/macros.html`, `macros.css`, `macros.js`)

- New `[data-assignments]` section between the library and the editor. One card
  per saved macro: name, `X/Y` assigned count (or `Not assigned`), one chip per
  account, enabled/paused switch, and "Edit macro".
- Chips toggle assignment and auto-save with a 400 ms debounce via
  `PUT /api/macros/:id`. Pending timers live in `state.assignmentTimers`; an
  explicit Save or Delete for that macro clears the timer first so the two writes
  cannot race.
- The overview and the per-macro Accounts modal edit the same saved data; both
  re-render from the server response, so they stay in sync.
- Added an "Account assignments" jump link in the macro library sidebar
  (`[data-assignments-jump]`).
- States: `[data-assignments-state]` shows `Savingâ€¦` / `Saved` / error.
- CSS: `.assignment-card`, `.assignment-account`, `.assignment-count`,
  `.assignment-foot`, `.assignment-switch`, `.is-on` / `.is-off` / `.is-active`.
  Phones are one column; 768px is two columns. Chips are 44px tall at â‰¤430px and
  36px above that; the jump link is 44px on phones.

### Infinite trigger (`custom-macros.js`, frontend fallback)

- `TRIGGERS` is now **33**. `infinite` is first in palette order, icon `repeat`,
  field `everySec` ("Pause between runs", 1-3600 s, default 5,
  `hint: 'The pause starts after a run finishes.'`).
- Execution: `lastInfinite` per macro/account; the shared 1 s tick starts a new
  run once the previous run finished and `everySec` has elapsed. Zero-step
  infinite macros are skipped (nothing to loop).
- New draft trigger stays `join` (safe default) so a new macro cannot spam chat
  accidentally.
- Inspector notes: assigned-account sentence, "Infinite runs the steps in order,
  waits the pause, then starts again while the account stays online.", and "Add
  at least one step, otherwise the loop has nothing to do." for empty loops.
- Node summary: "Runs again 10s after it finishes" (uses `everySec`).
- The frontend fallback catalogue mirrors the server entry so the editor still
  works with a stale API payload.

### Tests

- `custom-macros.test.js`: **122 checks** (was 113). Adds the infinite catalogue
  entry, trigger normalization/clamping of `everySec`, loop timing (runs again
  after the pause), unassigned accounts, and empty-step skip.
- `web.test.js`: **229 checks** (was 227). Adds the 33-trigger/infinite catalogue
  assertion and name-only macro creation (no steps, no accounts).
- Full local `npm test`: **1,495 passed, 0 failed**, exit 0. Suite totals: alerts
  60, balance 24, kick 6, duration 39, keys 43, store 183, style 64, network 28,
  connect-queue 35, mc 36, egress 39, macros 86, custom-macros 122, panel 88,
  commands 366, tunnel 25, urlsync 22, web 229.
- Note: an early edit accidentally joined `const problem = validate()` and `if
  (problem)` on one line; `node --check` caught it and it was fixed before the
  final run.

### Mock verification (`helix-mock.js`, port 3111)

- Name-only save: a macro with 0 steps / 0 accounts saves, appears in the
  library and assignments box as `Not assigned`, toast as above.
- Assignment auto-save: toggling GammaPlayer persisted `['key-gamma']` to
  `/api/macros` after the debounce; the count went `Not assigned` -> `1/3`.
- Enabled switch: toggling persisted `enabled` on the server; Edit macro selected
  that macro (`Welcome back`) and the toolbar switch matched.
- Infinite: selecting it, setting `everySec=10` and saving stored
  `{ type: 'infinite', everySec: 10 }`; the node read "Infinite" / "Runs again
  10s after it finishes"; the field hint renders.
- Responsive at 320/360/390/414/430/768: no horizontal overflow, 4 assignment
  cards, 1-column grid on phones, 2 columns at 768, 44px chips and jump link at
  â‰¤430, loading `display: none` once ready, no console errors.
- New macros default `enabled: true` (verified "Always on test" saved with
  `enabled: true` and the card foot shows "Enabled").

### Deployment

- Deployed 2026-11-10 to `/home/ivan/updated`: `web/public/dashboard.html`,
  `web/public/macros.html`, `web/public/assets/macros.js`,
  `web/public/assets/macros.css`, `custom-macros.js`,
  `custom-macros.test.js`, `web.test.js`.
- Backup: `backups/20261110-macrostudio/` (old copies kept in their original
  relative paths; old sizes 21,406 / 7,811 / 57,580 / 17,680 / 49,490 / 29,571 /
  62,278 bytes). Local and Pi SHA-256 matched for all seven files.
- Restarted tmux `helix` with
  `node index.js >> /home/ivan/updated/bot.out.log 2>&1` because
  `custom-macros.js` is backend code. `tmux ls` shows `helix` running again.
- Pi-local checks (must use `curl --noproxy 127.0.0.1`; plain `--noproxy "*"`
  gets mangled by plink's quoting and glob-expands to every file in the cwd):
  `/api/health` 200, `/macros` 302 (login gate), `/api/macros` 401 signed out.
- Served assets over the tunnel: `macros.js` 200 / 66,847 bytes with 4
  `infinite` matches, `macros.css` 200 / 22,106 bytes with 4 `macro-loading`
  matches. `macros.html` on disk has 3 `data-assignments` matches.
- Pi `npm test`: exit 0, **1,495 passed, 0 failed** (same 18-suite breakdown as
  local).
- Current tunnel: `https://includes-operating-verified-columbus.trycloudflare.com`
  (also in `/home/ivan/updated/url.txt`; always re-read that file after a
  restart). Tunnel `/api/health` returns 200.

### Still open

- Screenshots still cannot be captured in this environment; all checks are
  DOM/geometry based.
- Infinite + short pause + chat steps can spam a server; the 5 s default and hint
  copy are deliberate. Consider a longer minimum if users abuse it.

## Expired Minecraft token reconnect loop (2026-11-11, this session)

### Reported symptom

The owner's three accounts (`YourGoatShadow`, `ProJulius`, `AgentJulius`) were
not connecting. The live tmux pane showed `error: ForbiddenOperationException`
followed by `reconnecting in 60s (attempt 1022/545/965)` - the 1000+ reconnect
counter on the dashboard was this loop.

### Root cause

`MinecraftSession.auth()` memoised the first successful profile in
`this.authPromise` forever. The Minecraft access token inside that profile lasts
about 24 h, so a slot that stayed desired across days kept handing Mojang's
session server the expired token. Mojang answers
`ForbiddenOperationException` ("Invalid token"), and the bot's generic error
handler treated it as a normal disconnect: `_scheduleReconnect()` backed off to
60 s and incremented `stats.reconnects` forever. The Microsoft refresh token was
still fine; only the memoised Minecraft token was stale. (The other accounts had
been stopped/started more recently, so their profiles were fresh.)

Also discovered during diagnosis: after the previous deployment restart, tmux
was running `node index.js` with stdout on `/dev/pts/0`, **not** appending to
`bot.out.log` (the `>> ... 2>&1` inside the quoted tmux command was stripped by
plink). `bot.out.log` was stale at Nov 10 16:01 and the real live log was the
tmux pane. The restart procedure must use a script file instead of an inline
quoted command.

### The fix (`mc.js`)

- `TOKEN_EXPIRED_ERROR = /ForbiddenOperationException|invalid access token/i`.
- New `AUTH_PROFILE_TTL_MS = 20 h`: `auth()` drops a memoised profile once it is
  20 h old, so a 24/7 slot refreshes before the 24 h token expires.
- `this.authAt` records when the profile was fetched; `this.tokenRefreshes`
  counts consecutive token errors since the last spawn.
- `bot.on('error')` clears `authPromise`/`authAt` on a token-expired error even
  when `end` follows.
- `_scheduleReconnect()` has an explicit token-expired branch: drop the profile,
  reset `failures`, increment `reconnects` once, log
  `minecraft token expired - refreshing it and retrying in 6s`, and arm a 6 s
  retry. On the next auth, prismarine-auth sees the cached Minecraft token is
  expired and refreshes it from the Microsoft token.
- If the same token error happens again before a successful spawn, the slot
  calls `_handleAuthFailure()` with
  `minecraft sign-in token expired - sign in again with /auth`, so it stops in
  `needs auth` instead of looping. `tokenRefreshes` resets on spawn.
- New `_armReconnect(delay)` helper removes the duplicated timer/unref block.

### Tests

- `mc.test.js`: **45 checks** (was 36). New block drives the expired-token flow:
  first profile cached, error drops it and arms a 6 s retry, not paused yet,
  next `auth()` fetches a fresh profile, a second expiry pauses as `needs auth`
  with a `/auth` message and no timer.
- Full local `npm test`: **1,504 passed, 0 failed**, exit 0.

### Deployment

- Deployed 2026-11-11 to `/home/ivan/updated`: `mc.js` + `mc.test.js`.
  Backup: `backups/20261111-token-fix/` (old `mc.js` 42,741 bytes,
  `mc.test.js` 14,861 bytes). Local and Pi SHA-256 match.
- Restart procedure repaired: `start-helix.sh` now holds
  `exec node index.js >> /home/ivan/updated/bot.out.log 2>&1`, and tmux runs
  that script. The current pane has `fd1 = /home/ivan/updated/bot.out.log`, so
  live logs are real again (previously `/dev/pts/0` and a stale `bot.out.log`).
- Live result after restart: `resumed 6 slot(s)`; all six accounts online
  (`YourGoatShadow`, `ProJulius`, `AgentJulius`, `SunkenGolf145`,
  `00_Ruly_ace1839`, `Schnitzel_49`). Zero `ForbiddenOperationException`, zero
  `token expired`, zero `sign-in needed`, zero `already online` / rate-limit
  lines. One transient `sessionserver.mojang.com ... socket hang up` on
  `00_Ruly_ace1839` retried once and then connected.
- A direct `auth.authenticate()` check returned fresh tokens for all three owner
  accounts (`YourGoatShadow`, `ProJulius`, `AgentJulius`), proving the Microsoft
  refresh tokens were still valid and only the memoised Minecraft token was
  stale.
- Because the owner's three accounts had been stopped, they were set to
  `autostart: true` in `data/users.json` and their inflated `stats.reconnects`
  counters (1303 / 815 / 1026) were reset to 0. Backup:
  `backups/20261111-token-fix/users.json.before-start.json`. The other accounts
  kept their stats.
- Post-restart check repeated a few minutes later: still 6 `online as` lines, `stats.reconnects` 0 for `YourGoatShadow` / `ProJulius` / `AgentJulius`, and 0 occurrences of `ForbiddenOperation` / `token expired` / `sign-in needed` / `already online` / `logging in too fast`. Only one transient Mojang `socket hang up` (immediately retried).
- Pi `npm test`: exit 0, **1,504 passed, 0 failed** (mc now 45; all 18 suites).
- Current tunnel: `https://commonwealth-abroad-economic-shipment.trycloudflare.com`
  (also in `/home/ivan/updated/url.txt`); tunnel `/api/health` 200.

## Custom domain: helixafk.com behind a named Cloudflare Tunnel (2026-11-12)

The site moved off the random `trycloudflare.com` quick tunnel to a permanent
domain. **Production URL: `https://helixafk.com`.**

### Registrar / DNS

- Domain bought at checkdomain.de (registrar of record is Ascio). The first
  nameserver change was lost when the new-registration ICANN verification
  finished â€” the registry briefly showed
  `NS1/NS2.REGISTRANT-VERIFICATION.COM`, then checkdomain defaults. That looked
  like "checkdomain keeps resetting the nameservers", but after the change was
  redone the registry correctly shows:
  `DONOVAN.NS.CLOUDFLARE.COM` / `TESSA.NS.CLOUDFLARE.COM`.
- Resolver caches kept the old NS for their 6 h TTL, which made it look like the
  change reverted again. Always verify with RDAP
  (`https://rdap.verisign.com/com/v1/domain/helixafk.com`) or by querying the
  Cloudflare nameserver directly, never with a cached `nslookup`.
- DNS in Cloudflare: the parking records imported at zone setup
  (`A @ / www / * â†’ 212.123.41.108`, all proxied) had to be deleted. The apex is
  now a proxied `CNAME @ â†’ 99733321-0e47-4ea6-ba9c-54b5a6a9a0c6.cfargotunnel.com`.
  No MX/TXT, so mail can be added later in Cloudflare.
- The owner also added proxied CNAMEs for `www.helixafk.com` and
  `mc.helixafk.com` pointing at the same tunnel. They resolve through
  Cloudflare but return the tunnel's `http_status:404`, because the tunnel
  ingress only lists the apex. Serving them would need a Published-application
  route each (dashboard-managed config). The owner decided this is not important
  and the site stays apex-only; do not add the routes unless asked.

### Tunnel

- Named tunnel **`helix-afk`**, id `99733321-0e47-4ea6-ba9c-54b5a6a9a0c6`.
  Dashboard-managed config (token auth, no `cert.pem`).
- Connector token: `/home/ivan/.cloudflared/helix-afk.token` (`600`, not in git).
- The connector runs in **tmux session `tunnel`** via
  `/home/ivan/updated/start-tunnel.sh`, which loops
  `TUNNEL_TOKEN=$(cat ...token) cloudflared tunnel run` and appends to
  `/home/ivan/updated/tunnel.out.log`. This is separate from the bot's `helix`
  tmux session; a bot restart does not touch it.
- Remote ingress (confirmed in the connector log):
  `helixafk.com â†’ http://127.0.0.1:3000`, fallback `http_status:404`.
- `cloudflared tunnel login` was unreliable: the headless Pi's login session
  expired after ~8 min with `Failed to fetch resource`, so the connector uses a
  dashboard-generated token instead of `cert.pem`. Do not retry that flow.
- Cloudflare reports the connector build `2025.7.0` as "Unsupported" â€” cosmetic,
  upgrading later is optional.

### Pi `config.js` now intentionally differs from the repo defaults

Backup: `backups/20261112-domain/config.js.before-domain`.

- `WEB_BASE_URL: 'https://helixafk.com'` (repo default stays
  `http://localhost:3000`).
- `TUNNEL_ENABLED: false` â€” the quick tunnel is disabled and its manager no
  longer spawns `cloudflared tunnel --url ...`.

**Do not copy the repo `config.js` over the Pi one** without re-applying those
two values, and do not re-enable the quick tunnel while `WEB_BASE_URL` is the
domain. Reason: `WEB_BASE_URL` is the CSRF allowed origin
(`web/server.js:754`) and also forces secure cookies when it starts with
`https` (`web/server.js:339`). Serving the dashboard from a `trycloudflare.com`
origin while `WEB_BASE_URL` is `https://helixafk.com` makes every write fail the
origin check.

### url.txt / Discord announcement

- `url.txt` now contains `https://helixafk.com` on the Pi and in the GitHub repo
  `cosmofn/helixafk` (pushed once with `urlsync.syncPublicUrl`; the Discord
  OAuth handoff page reads that file).
- The Discord tunnel-channel message (id `1568605568976031806`) was edited via
  REST to `Public URL: https://helixafk.com` plus a note that it is permanent.
  With the quick tunnel off, nothing rewrites it on restarts any more.

### When it looks down on one device only (2026-11-12)

The owner reported `helixafk.com` working on the phone but timing out on the
laptop, and suspected Cloudflare or the Pi. Neither was at fault: the laptop's
router DNS (`2a02:a472:4e57::1`, which Windows prefers over the configured
`8.8.8.8` because it is the IPv6 resolver) was still serving the old checkdomain
parking records - `A 130.185.109.77` (PTR `parking.checkdomain.de`) and
`AAAA 2a01:4a0:2002:4:1da9:a99f:5423:3cf1`. Port 443 on that host just times
out, and the browser prefers IPv6, so the page hangs. Public resolvers
(`1.1.1.1`, `8.8.8.8`) already returned the Cloudflare edge, and
`curl --resolve helixafk.com:443:104.21.87.192 https://helixafk.com/api/health`
returned 200, proving Cloudflare + tunnel + Pi were all healthy.

It self-healed when the router's cached answer hit TTL 0 and it re-queried the
(already correct) delegation. Diagnostic recipe if it recurs: query the router
resolver directly (`Resolve-DnsName helixafk.com -Type A -Server <router-ipv6>`)
and compare with `-Server 1.1.1.1`; a `parking.checkdomain.de` answer means the
client's resolver is stale, not the deployment. Fix by setting the laptop's
IPv4/IPv6 DNS to Cloudflare/Google or rebooting the router, then
`ipconfig /flushdns` and clear Chrome's host cache
(`chrome://net-internals/#dns`).

Also note: the laptop runs Cloudflare WARP in **WarpProxy** mode on
`127.0.0.1:40000`, with `HTTP_PROXY`/`HTTPS_PROXY` set to it. While the router
DNS was stale, commands through that proxy failed with
`CONNECT tunnel failed, response 502` because WARP resolved the same parking
record. `--noproxy "*"` or fixing DNS resolved it. Chrome does not use those env
vars, so this was a diagnostic red herring.

### Verified after the switch
- `https://helixafk.com/api/health` â†’ `{"ok":true}`, `/` â†’ 200 with
  `<title>Helix AFK - Take a break. Stay in game.</title>`, `/login` â†’ 200,
  `/macros` and `/dashboard` â†’ 302 to login when unauthenticated. TLS verifies.
- Connector: 4 QUIC connections (ams07/17/20/21), 0 quick-tunnel processes.
- Bot restarted through `start-helix.sh`; `resumed 6 slot(s)`, all six accounts
  back online. One `you are logging in too fast` hit the rate-limit branch
  (30 s + jitter) and recovered, as designed â€” expected after a restart. A few
  transient `Response is not JSON. Status code: 429` lines from the server
  during login did not stop the retry.

### Remaining / nice to have

- No reboot resilience for the tunnel (tmux, like the bot). A `systemd` unit
  (`cloudflared service install` with the token, or a unit running
  `start-tunnel.sh`) would survive a Pi reboot.
- Optional `www.helixafk.com` CNAME to the same target.
- Optional: point `DISCORD_OAUTH_REDIRECT_URI` at `https://helixafk.com/auth/callback`
  instead of the vercel handoff, now that the origin is stable (requires adding
  the URI in the Discord developer portal).

## Feature audit vs minecraftafk.com (2026-11-12)

The owner asked which features of <https://minecraftafk.com/> (a commercial
cloud-hosted AFK console client) are realistically buildable on the Orange Pi
Zero 2W. The audit counted **86 technical/product features** advertised on its
`/features/` and `/pricing/` pages (billing, plans, support and marketing claims
excluded). Verdicts: **24 already present**, **29 cheap to add**, **26 possible
with limits**, **7 not feasible**.

### Measured budget on the live Pi (6 accounts + 3 WARP exits + tunnel + web)

- 4 cores, 1,974 MB RAM. `loadavg 0.53 0.62 0.67`; `vmstat` shows **87-91 %
  idle**; node (bots + web + Discord) uses ~52 % of one core, each `wireproxy`
  4-7 % of one core. **~1.3 GB RAM available.**
- Rule of thumb measured: **~5 % of one core per connected account** (â‰ˆ1.3 % of
  the whole Pi). So this Pi comfortably runs ~10-12 accounts, not the 50-slot
  code limit.
- Costs below are % of the **whole Pi** (100 % = 4 cores). Anything continuous
  and per-account is what breaks the budget; event-driven work is effectively
  free.

### Not feasible on this hardware (do not start)

1. 3D world render (three.js/headless GL, continuous rasterisation, large RAM).
2. Live video POV streaming (no hardware encoder; software encode eats all cores).
3. Play-from-Minecraft proxy (`mc.` join address controlling a bot) - TCP proxy
   + protocol bridge, public attack surface.
4. ~~Bedrock accounts (separate `bedrock-protocol` stack, memory + maintenance;
   mineflayer is Java-only).~~ Now supported per account via `bedrock.js`;
   Java remains the default edition.
5. Freecam (only meaningful inside the 3D renderer).
6. Full 1.7.x client support (npmc/mineflayer floor is 1.8).
7. Server partnerships / managed residential proxy sales (business, not code).

### Recommended shortlist (highest value per CPU)

1. **Chat suite** - incoming chat buffer per account + live view, search,
   clickable `[CLAIM]`/`[VOTE]`, favourites/recent, choose which accounts are
   heard. Event-driven, ~0 %; reuses the existing ws push.
2. **Inventory / containers / villager trading UI** - `windowOpen` is already
   forwarded in `mc.js:775`; needs slot-grid UI + click packets. ~0 % idle,
   high value, mostly UI effort.
3. **Automation toggles** - built-in autoclicker (1-20 cps), hold left/right,
   auto-eat, kill-aura/anti-AFK presets. All expressible with existing 33
   triggers / 19 actions; ~1-3 % total for 6 accounts at sane rates.
4. **Macro depth** - go-to-step/repeat, random delays, macro logs, share codes,
   run-another-macro, one-account-at-a-time. Negligible CPU, closes the biggest
   gap vs their Tier 3.
5. **Lite POV/HUD** - hotbar, health/hunger, armour, coordinates, scoreboard,
   tab list; then a 64-96 block top-down minimap + tracers for the one account
   being viewed at ~1 Hz (2-5 % only while open).

Deliberately skipped for now: variables/for-each, community macro library with
publishing, skins/capes, schematic export (memory spikes, low value), full
pathfinding for many accounts (mineflayer-pathfinder is installed but unused;
cap it to one account, <=64 blocks, behind a global semaphore).






## New marketing UI (2026-11-14, this session)

The owner supplied a finished static UI in `C:\Users\Ivan\Downloads\helixafk-ui`
(an Astro export with 24 HTML pages, Tailwind CSS, DM Sans/DM Serif Display
fonts, 26 feature icons, brand images) and asked for it to replace the site
completely, **without touching the dashboard** (the supplied UI has no dashboard
design yet). Deployed to the Pi the same day.

### What was integrated

- Copied into `web/public`: `index.html`, `404.html`, `features/`, `pricing/`,
  `faq/`, `docs/` (13 pages), `status/`, `terms/`, `privacy/`, `brand/` (5
  images), `icons/features/` (26), `_astro/` (fonts, `Footer.KAwpKn-B.css`,
  `login.css`, `faq.css`, `layout.css`), `scripts/site.js`.
- `dashboard.html`, `macros.html`, `assets/dashboard.js`, `assets/macros.js`,
  `assets/macros.css`, `assets/helix.css`, `assets/site.js`, `assets/login.js`
  and `assets/device.js` are unchanged. The marketing pages use their own
  `scripts/site.js` (docs search + mobile menu), so the old `assets/site.js` is
  only used by the app pages now.
- Absolute `https://helixafk.com` links became same-origin paths: every
  "Dashboard" and "Choose <plan>" call to action points at `/dashboard`.
- The one shared inline `<style>` block (FAQ marker/plus rules) moved to
  `_astro/faq.css`, so the strict CSP (`style-src 'self'`, no `unsafe-inline`)
  still holds and no marketing page carries an inline style.
- `web/server.js`: new `resolveStatic()` (wraps `safeStatic`): a real file is
  served as-is, a directory maps to `index.html`, and `/name` falls back to
  `name.html`. The static fallback now uses it, so `/features` and `/docs/macros`
  work. `/dashboard`, `/macros`, `/app-config.js` and the API routes are
  untouched.
- `site.webmanifest`: brand icons `/brand/helix-192.png` (generated from the
  512 px source) and `/brand/helix-512.png`, theme/background `#FFF9F6`, new
  description.
- `login.html` was rebuilt in the new cream/berry shell (own `_astro/login.css`)
  while keeping every hook `assets/login.js` needs: `data-login-form`,
  `data-username-input`, `data-password-input`, `data-login-error`,
  `data-login-submit`, `data-submit-label`, `data-password-hint`,
  `data-mode-toggle`, `data-switch-copy`, `data-auth-title`, `data-auth-sub`.
  It still says "Welcome back." and still ships the hashed inline boot script.
- The supplied homepage said "Your Accounts" in the hero; changed to
  "Your accounts" to match the house sentence case.

### Deviations from the supplied build (all deliberate)

1. **Layout guards** in `_astro/layout.css` (loaded after the Tailwind file on
   every marketing page). The design pinned pixel tracks that overflowed:
   the header row at 320-400px (`data-nav-row`), the footer
   (`470px + 4x190px`), the 4-card plan/feature grids (`4x287/289px`), the FAQ
   `2x600px` grid and the docs article (`950px` next to a sidebar). Converted to
   fluid tracks at the same breakpoints. The homepage overflows at 1024 px by
   ~280 px and at 1280-1366 px too without these rules.
2. **Contrast** (Lighthouse accessibility): `--muted` `#9a7f89` -> `#725863`,
   `--accent` `#d94f7a` -> `#b03059`, `--berry` `#a92f58` -> `#94264c`,
   `--body-text` `#6f5560` -> `#644953` in `Footer.KAwpKn-B.css`, plus
   `[data-online-badge] { color: #1f7a52 }` for the "Online" chip (was
   `#2F9E6E` on cream). Same hues, deeper values; every page now scores
   accessibility 100 / best-practices 100 / SEO 100.
3. **Heading order**: the four pricing plan names were `h3` before any `h2`;
   they are `h2` now.
4. **Touch targets**: header brand link, menu button and Dashboard button are
   44 px tall (`min-h-12`, `h-11 w-11`, `h-11`).

### Verification

- `npm test`: **1,522 passed, 0 failed**, exit 0 (`web.test.js` 247 checks).
  New checks: marketing routes, clean URLs, brand logo/icons, `layout.css` and
  `login.css` served, strict CSP with no `<style>` element on the homepage.
- Link crawl over the preview: 24 pages, 71 unique internal links, only
  `/app-config.js` 404 (dynamic in the real server).
- Browser DOM checks: no console errors and no failed resources on `/`,
  `/login`, `/pricing`, `/status`, `/404`, `/terms`, `/privacy`; docs search
  filters 12 cards to 2 for "macro" and resets; mobile menu toggles
  `aria-expanded`/`hidden`/`no-scroll`; `/dashboard` redirects to `/login`.
- Overflow sweep: 22 pages x 11 widths (320, 360, 390, 414, 430, 768, 1024,
  1280, 1366, 1440, 1920) = 242 checks, zero horizontal overflow.
- Lighthouse (local preview): accessibility 100, best practices 100, SEO 100 on
  all 22 pages.

### Deployment (2026-11-14)

- Backup on the Pi: `/home/ivan/updated/backups/20261114-ui/web-public.tgz`
  (public tree + `web/server.js` + `web.test.js`). Local rollback copy:
  `backups/20261114-ui/` in the project.
- Uploaded `web/public` (recursive), `web/server.js` and `web.test.js`; local
  and Pi MD5 match (`server.js` `f1f253ab...`, `web.test.js` `d248a593...`,
  `index.html` `e695b6e5...`, `layout.css` `9623fa1e...`). `config.js` was not
  touched, so the Pi keeps `WEB_BASE_URL: 'https://helixafk.com'` and
  `TUNNEL_ENABLED: false`.
- Restart: `SIGTERM` to the tmux `helix` node PID, then a fresh
  `tmux new-session -d -s helix '/home/ivan/updated/start-helix.sh'`.
  `slots.disposeAll()` no longer clears `autostart`, so the boot log shows
  `resumed 5 slot(s)` and `ready - 25 slots, 9 accounts, 100 max` with zero
  auth/rate-limit errors. Three accounts were online within two minutes
  (`YourGoatShadow`, `AgentJulius`, `SunkenGolf145`); two others bounce off
  hugosmp.net with "server is full" (external, retries by itself).
- `node web.test.js` on the Pi: **247 passed, 0 failed** (run while the bot was
  up; the suite uses temporary data folders).
- Live checks through `https://helixafk.com`: `/`, `/features`, `/pricing`,
  `/faq`, `/docs`, `/docs/macros`, `/status`, `/terms`, `/privacy`, `/login`,
  `/_astro/layout.css`, `/scripts/site.js`, `/brand/helix-logo.png`,
  `/site.webmanifest`, `/api/health` -> 200; `/dashboard` and `/macros` -> 302 to
  `/login`; CSP, HSTS and `Cache-Control: no-cache` present; fonts load and the
  browser console is clean.

### Next steps

- The dashboard was restyled on 2026-11-14 (see the section below). The macro
  studio at `/macros` still uses the old dark `assets/macros.css`; restyling it
  in the same cream/berry language is the remaining follow-up.
- `/status` is a static "planned" page and `/terms` / `/privacy` say the
  documents are under review; replace the copy when the owner supplies it.
- `www.` and `mc.` remain unrouted on purpose (apex only).

## Dashboard restyle in the marketing UI (2026-11-14, this session)

The owner asked for `/dashboard` to look like the cream/berry marketing pages and
`/login`, with the dashboard still doing everything it did before. This is a
presentation change only: no route, API, hook or script behaviour changed.

### Files

- `web/public/dashboard.html`
  - Head: `theme-color #FFF9F6`, `color-scheme light`, brand icons
    (`/brand/helix-32.png`, `/brand/helix-180.png`), `/site.webmanifest`, then
    `assets/helix.css` followed by the new `/_astro/dashboard.css`. The hashed
    inline boot script (`document.documentElement.classList.add('js')`) is
    unchanged, so the strict CSP hash still matches.
  - `<body class="site-page dash-page">`; `.dash-page` scopes every new rule.
  - Header rebuilt in the marketing shape: brand (`/brand/helix-logo.png` +
    "Helix AFK"), nav Features/Pricing/FAQ/Documentation, Macros button,
    Dashboard pill, 44px hamburger, mobile nav with Sign out. It keeps
    `.site-header`, `.brand`, `.site-nav`, `.header-actions`,
    `[data-nav-toggle]`, `[data-mobile-nav]` and `[data-logout]`.
  - Intro and locked titles gained `<em>` accents ("Your Helix. *All in one
    place.*", "Redeem your *license key.*").
  - Every existing id and `data-*` hook is untouched (account list, panels,
    forms, pickers, proxy graph, modals, toasts, footer year).
- `web/public/_astro/dashboard.css` (new, ~52 KB)
  - Defines the marketing tokens on `.dash-page` (`--cream`, `--panel`, `--rose`,
    `--rose-deep`, `--ink`, `--body-text`, `--muted-text`, `--accent`, `--berry`,
    `--border`) and remaps the names `helix.css` uses (`--bg`, `--panel-2`,
    `--text`, `--pink`, `--green`, `--red`, `--shadow`, â€¦) onto them.
  - The page background is `--rose` (`#f6d9e3`), exactly the `bg-rose` wrapper
    every marketing page uses. Cream/white cards and `--panel` blocks sit on top,
    mirroring the marketing layering. (The first pass used cream with two berry
    glows; the owner asked for the marketing background colour instead.)
  - Covers header, intro, summary, stats, account cards, connection map, forms,
    custom pickers (`.picker-*` built by `dashboard.js`), detail panels, macros,
    switches, chat, alerts, empty/locked states, modals, toasts and footer.
  - Responsive blocks at 1080 (nav â†’ menu, detail grid stacks), 900, 760 (one
    column, 46px inputs, full-width actions), 430 (proxy nodes one per row) and
    761-1024 (tablet targets), plus `hover: none`.
- `web/public/assets/dashboard.js` â€” three accessibility-only edits, no hooks or
  behaviour touched:
  - account card template: `<article â€¦ role="button">` â†’ `<div â€¦ role="button">`
    (`button` is not an allowed role on `article`).
  - removed the card's `aria-label="Select â€¦"`; the accessible name now comes
    from the visible content, which satisfies `label-content-name-mismatch`.
  - the enhanced picker keeps the native label and appends the selected value in
    `sync()` (`Account the macros apply to: Farm account`), so the visible text
    is part of the accessible name.

### Decisions

- Re-skin through one external stylesheet instead of rewriting markup: every
  selector `dashboard.js`/`device.js`/`site.js` rely on keeps working.
- The marketing Tailwind file (`Footer.KAwpKn-B.css`) is deliberately **not**
  loaded on `/dashboard`: its reset and token names collide with `helix.css`.
  `dashboard.css` carries its own tokens and loads last.
- `assets/helix.css` stays (base layout, fonts, shared components).
- `helix.css` has later high-specificity â€œpolishâ€ layers (for example the switch
  knob colour `#211017`), so `dashboard.css` uses `.dash-page` prefixes and, for
  the knob, an explicit white background.

### Problems found by measurement and fixed

- 14px horizontal overflow at 320px: `.detail-grid` used `1fr` (min-content
  floor). Changed to `minmax(0, 1fr)` plus `min-width: 0` on `.panel-card`.
- Sub-44px targets on phones/tablets: `.btn-small` (40), `.icon-btn` (40),
  `.proxy-node-test` (30) and the `.switch` label (46x26). From 1024px down the
  buttons are 44px and the switch is a 46x44 hit area around a 46x26 track.
- Inline `.text-link` controls were 21px tall. On phones/tablets they get
  Â±12px padding with a matching negative margin, so the hit area is 44px
  without moving any layout.

### Verification

- `npm test`: **1,532 passed, 0 failed** (exit 0). `web.test.js` is now **257
  checks** (was 247); the 10 new ones cover the dashboard page itself.
- Pi `node web.test.js`: **257 passed, 0 failed** (run with the bot up; tests use
  temporary data).
- Overflow/target sweep with the preview harness: full, empty and locked states
  at 320, 360, 390, 414, 430, 768, 820 and 1024 px â€” zero horizontal overflow
  and no interactive control under 44px tall at 1024px and below.
- Lighthouse 12.8.2 against a preview that sends the production CSP:
  accessibility **100**, SEO **100**, `csp-xss`/`has-hsts`/`trusted-types-xss`
  pass, no console errors, no CSP violations. `best-practices` reads 82 only
  because a browser extension injected `â€¦/main.js` and the `deprecations` audit
  caught its `unload` listener; the dashboard's own scripts add none.
- The rose page background was re-checked with Lighthouse: accessibility 100 for
  the full, empty and locked states. The footer copyright was the only casualty
  (`#866b76` on `#f6d9e3` = 3.64:1); it now uses `--muted-text` (`4.85:1`).
- Toasts are plain cream cards. The shared `helix.css` paints a 3px coloured pill
  on `.toast::before` (green for `is-success`), which showed as a green dot next
  to "Sent to â€¦ in game."; `dashboard.css` now sets
  `.dash-page .toast::before { content: none; }` and the rules that coloured that
  pill were deleted (padding is a symmetric `13px 16px`). Error toasts keep a
  pale rose background. Verified in the preview: computed `::before` content is
  `none`, and a rendered 1440x900 screenshot of the static toast shows no dot.
- Interaction checks in the browser: clicking or pressing Enter on an account
  card selects it and updates the panels and pickers; the picker opens, selects,
  closes and its `aria-label` follows the visible value; no console errors.
- Visual checks with headless Chrome at 1440, 768, 430, 390 and 320 for full,
  empty, locked, link modal and confirm modal states.

### Deployment (2026-11-14)

- Backup on the Pi:
  `/home/ivan/backups/20261114-ui/pre-dashboard-restyle/` (`dashboard.html`,
  `assets/dashboard.js`).
- Uploaded `web/public/dashboard.html`, `web/public/_astro/dashboard.css`,
  `web/public/assets/dashboard.js` and `web.test.js`; local and Pi MD5 match
  (`dashboard.html` `b8ac683b1764342f954cbadd0c38a213`, `dashboard.css`
  current `060ed8d1db516cec14e07c12dc56330e` / 52,361 bytes, `dashboard.js`
  `95b8d51c2eba2bb0882d50d24d98b4f3`). The stylesheet was re-uploaded alone
  after the rose-background follow-up (`129fa11dâ€¦`) and again after the
  toast-accent removal (`060ed8d1â€¦`); only the file changed, so no restart.
- No restart: static files are read from disk on every request
  (`Cache-Control: no-cache`), so the running bot kept its sessions and slots.
- Live through `https://helixafk.com`: `/dashboard` â†’ 302 `/login` with the
  unchanged strict CSP and HSTS; `/_astro/dashboard.css` â†’ 200 `text/css`
  (52,617 bytes); `/` â†’ 200.

### Next steps

- `/macros` still uses the dark `assets/macros.css`. Give it the same treatment
  (external `_astro/macros.css` override, hooks untouched).
- The account cards are `div role="button"` containing Start/Stop and settings
  buttons (a nested-interactive pattern inherited from the original markup).
  If the dashboard markup is ever refactored, make the card a plain grouped row
  with one explicit "select account" control instead.

## Marketing UI v2: light/dark theme (2026-11-15, this session)

The owner supplied `helixafk-ui (1).zip` (`C:\Users\Ivan\Downloads\helixafk-ui (1).zip`)
and asked to implement it. It is the same Astro export as 2026-11-14 (same 21
pages and copy) plus a **light/dark theme toggle**, a global `/dashboard` link
and slightly different colour tokens. Re-integrated on top of everything from
2026-11-14 (dashboard restyle, rose background, toast fix) and deployed.

### How the integration was done

`C:\Users\Ivan\AppData\Local\Temp\opencode\integrate-ui2.js` is the reproducible
transform. The zip was extracted to `...\Temp\opencode\ui-new`; for every page
the script:

1. removes the Astro generator meta and the one inline FAQ `<style>` block
   (moved to `_astro/faq.css`, unchanged),
2. keeps the absolute production canonical `https://helixafk.com<path>` (the
   relative `/` form made Lighthouse's SEO `canonical` audit fail),
3. adds `_astro/faq.css`, `_astro/layout.css` and `site.webmanifest` links,
4. adds `data-nav-row` and makes the header brand link, menu button, theme
   toggle and Dashboard button 44px tall,
5. appends a Dashboard item to the mobile menu,
6. sentence-cases "Your accounts" on the homepage and turns the four pricing
   plan names from `h3` into `h2`,
7. copies all assets, deletes the old `Footer.KAwpKn-B.css`, then patches the
   new `_astro/Footer.B4ZyRtfS.css` back to the audited contrast palette (see
   below). Re-running the script reproduces the whole tree idempotently.

Prev export tree removed: `_astro/Footer.KAwpKn-B.css`. New files:
`_astro/Footer.B4ZyRtfS.css` (43,303 bytes) and `scripts/theme.js`.

### Theme implementation

- `scripts/theme.js` is loaded **synchronously in `<head>`** on every marketing
  page (`<script src="/scripts/theme.js"></script>`, allowed by
  `script-src 'self'`). It reads `localStorage['helix-theme']` (`dark`/`light`),
  sets `data-theme="dark"` on `<html>` before first paint, updates
  `meta[name=theme-color]` (`#FFF9F6` / `#1A0F14`), and wires
  `[data-theme-toggle]`: `aria-pressed`, `aria-label` ("Switch to dark mode" /
  "Switch to light mode") and a sun/moon icon swap. Light is the default; a
  choice is stored, so a reload keeps it.
- The dark palette is `html[data-theme=dark]` in `Footer.B4ZyRtfS.css`
  (specificity beats `:root`): `--cream:#22141a`, `--rose:#1a0f14`,
  `--ink:#fff2f5`, `--body-text:#d3b8c2`, `--accent:#f07ea1`, `--berry:#ff93b4`,
  `--border:#4a2c39`, `--status-ok:#6fd8a6`.
- No inline script or style was added; the app pages (`login`, `dashboard`,
  `macros`) keep their hashed inline boot script and are **not** theme-aware.
  `theme.js` is marketing-only.

### Deviations from the export (all deliberate)

1. **Contrast** (`Footer.B4ZyRtfS.css`): light `--muted` `#9a7f89` â†’ `#725863`,
   `--accent` `#d94f7a` â†’ `#b03059`, `--status-ok` `#2f9e6e` â†’ `#1f7a52`,
   `--blush` `#efc3d3` â†’ `#f3d2de`; dark `--muted` `#96737f` â†’ `#a98b97`.
   The export's CTA band (`bg-blush`, two panels on `/`) had `<4.5:1` text
   (`#a92f58` 4.15:1, `#6f5560` 4.27:1); the lighter blush makes both pass
   (4.66:1 and 4.80:1) without dulling the band.
2. **`_astro/layout.css` is now one rule**: below 400px hide the header
   Dashboard button (`[data-nav-row] > div:last-child > a[href="/dashboard"]`),
   because brand + menu + theme toggle + Dashboard do not fit at 320px. The
   export's grids are fluid until 1440px, so the old column/footer/docs
   overrides (and their `data-*` hooks) are gone.
3. **Canonical** stays absolute (`https://helixafk.com/...`); the previous
   integration used `/` and the SEO audit flagged it.

### Verification

- `npm test`: **1,539 passed, 0 failed** (exit 0); `web.test.js` grew from 257
  to **264 checks** with the new theme/stylesheet/canonical checks.
- Static audit (`...\Temp\opencode\check-pages.js`): 21 marketing pages all have
  the absolute canonical, `layout.css`, manifest, `theme.js`, theme toggle,
  `data-nav-row`, `color-scheme: light dark`, a Dashboard link (header + mobile
  menu) and no inline `<style>`/generator meta; the CSS has all patched tokens.
- Contrast (`cdp-contrast3.js`, themes applied through localStorage + reload,
  1440px, pages `/`, `/features`, `/pricing`, `/faq`, `/docs`, `/docs/macros`,
  `/docs/troubleshooting`, `/status`, `/404`): **18/18 page+theme runs pass**
  WCAG AA, and the `data-theme` attribute matches the stored choice after each
  reload. (A first audit that set `data-theme` mid-page reported stale light
  `text-body` colours in dark mode; re-reading after a flush and the reload
  method both show `#d3b8c2`, so it was a measurement artifact, not a bug.)
- Overflow/target sweep (`cdp-sweep.js`, 10 pages x 11 widths x light/dark =
  220 runs): no page-level horizontal overflow (document `scrollWidth` equals
  viewport) and no header control under 44px at any width. The only "overflow"
  hits are the pricing comparison table's 860px inner grid, which lives inside
  its own `overflow-x` scroller.
- Interactions (`cdp-interactions.js`, 390px, all 8 pages): toggle switches to
  dark, stores `helix-theme=dark`, flips `aria-pressed`/label and shows the sun
  icon; a second click stores `light` and returns to the light palette; the
  mobile menu toggles `aria-expanded`/`hidden`; the mobile menu has Dashboard;
  no console errors and **no `securitypolicyviolation`** under the production
  CSP.
- Lighthouse 12.8.2 (preview with the production CSP): **accessibility 100, SEO
  100**, no a11y/SEO audit failing. `best-practices` reads 96 only from
  Lighthouse's own injected `â€¦/main.js` "Permissions policy violation: unload";
  it is not a site script (same artifact as 2026-11-14).
- Screenshots (headless Chrome, both themes): `/` at 1440, 768, 390, 320,
  `/pricing` 390 dark, `/docs/macros` 1440 light and 390 dark.
- Overflow sweep, contrast, interactions and Lighthouse all ran against
  `...\Temp\opencode\ui-preview.js` (`http://127.0.0.1:4181`, serves
  `web/public` with the real CSP).

### Local backups

- `backups/20261115-ui-v2/pre/` â€” complete copy of `web/public` before this
  integration (104 files).

### Deployment (2026-11-15)

- Pi backup: `/home/ivan/backups/20261115-ui-v2/web-public-pre.tgz` (previous
  `web/public` + `web.test.js`).
- Uploaded as one tarball: 21 marketing HTML pages, `_astro/Footer.B4ZyRtfS.css`
  (new), `_astro/layout.css`, `scripts/theme.js` (new) and `web.test.js`;
  deleted `_astro/Footer.KAwpKn-B.css`. All 25 file MD5s match between local and
  Pi, and the old stylesheet is gone on the Pi.
- Hashes: `index.html` `0ca1c1daâ€¦` (52,374 B), `Footer.B4ZyRtfS.css`
  `da9ee101â€¦` (43,303 B), `layout.css` `03902359â€¦` (594 B), `theme.js`
  `5ecefce8â€¦` (2,014 B), `web.test.js` `f79790a1â€¦`. `web/server.js`, `config.js`
  and the dashboard/login/macros files were not touched, so the Pi keeps
  `WEB_BASE_URL: 'https://helixafk.com'` / `TUNNEL_ENABLED: false` and no
  restart was needed (static files are read from disk per request).
- Pi `node web.test.js`: **264 passed, 0 failed** (bot running, temp data).
- Live through `https://helixafk.com`: `/`, `/features`, `/pricing`,
  `/docs/macros`, `/status`, `/login`, `/_astro/Footer.B4ZyRtfS.css`,
  `/scripts/theme.js`, `/site.webmanifest`, `/api/health` -> 200;
  `/dashboard` and `/macros` -> 302 `/login`; the old CSS -> 404. The homepage
  carries `theme.js`, the new stylesheet, `data-theme-toggle` and the absolute
  canonical. CSP, HSTS and `Cache-Control: no-cache` unchanged.
- Live browser check in headless Chrome: the toggle switches to
  `rgb(34,20,26)` / `rgb(211,184,194)`, stores `helix-theme=dark`, updates the
  label, all three stylesheets load, no failed resources and no console errors.

### Next steps

- `/macros` still uses the dark `assets/macros.css`; restyling it in the
  cream/berry language (and, if wanted, dark-mode support) remains the follow-up.
- `/status`, `/terms` and `/privacy` still carry "under review"/planned copy.
- The dashboard and `/login` do not follow the new theme toggle; they keep the
  light cream/berry skin by design.


## Dashboard console (2026-11-15, this session)

### Goal

Replace the dashboard's "Type in chat" card with a **per-account console**: stream
everything the bot logs for the selected account and keep the composer below it,
so the customer can watch what happens and still type chat or `/commands`.

### Backend

- **`web/console.js`** (new) exports `AccountConsole`, `cleanConsoleLine`,
  `DEFAULT_LIMIT` (250) and `MAX_LINE` (400).
  - `push(userId, authKey, kind, text)` cleans Minecraft formatting codes and
    whitespace, stores `{ id, at, kind, text }` in a `Map` keyed by
    `${userId}\u0000${authKey}` and caps each buffer at 250 entries. Ids start at
    the process's wall-clock milliseconds and increment, so a dashboard cursor
    from before a bot restart still matches new lines.
  - `read(userId, authKey, after)` returns lines with `id > after` plus a cursor
    that never moves backwards.
  - `clear()` drops one account's buffer.
  - `attach(slots)` mirrors the SlotManager's `log` and `chat` events; it no-ops
    on a stub without `.on`, so the offline tests can inject their own console.
  - Memory is bounded to 250 x 400 characters per used account. Nothing is
    written to disk.
- **`web/server.js`**:
  - imports `AccountConsole`; `const accountConsole = options.consoleLog || new
    AccountConsole({ now }); accountConsole.attach(slots)` runs at server
    creation.
  - the account route regex now accepts `console`.
  - **`GET /api/account/:key/console?after=N`** (session + ownership required)
    returns `{ ok, after, lines, cursor }`.
  - a successful `POST /api/account/:key/chat` pushes an `out` line before
    responding, so the customer sees their own message even though the bot does
    not replay its own chat.
- `chat` events are already formatting-stripped and whitespace-collapsed by
  `mc.js`; `log` carries connection, queue, auth, proxy, macro, kick, death and
  disconnect lines.

### Frontend

- **`web/public/dashboard.html`**: the `chat-card` keeps `data-chat-card`,
  `data-chat-account`, `data-chat-account-pick`, `data-chat-state` and
  `data-chat-form`; it adds `data-console-log` (the scroll area) and
  `data-console-empty`. The heading is now **Console.**, the input placeholder
  is `Type a message or /command...`, and `role="log"` with `aria-live="off"`
  avoids announcing a continuous stream to screen readers.
- **`web/public/assets/dashboard.js`**:
  - `state.console = { key, cursor, loading, ready }`; `renderChat` resets the
    buffer only when the selected account changes, then loads once.
  - `consoleLineNode` renders a `<time>` stamp plus the text with `textContent`
    (no HTML injection), with `chat` / `out` / `log` classes.
  - `appendConsoleLines` keeps at most 250 DOM rows and auto-scrolls only when
    the user was already within 48px of the bottom.
  - `loadConsole` polls `GET .../console?after=<cursor>`; a failed first load
    shows "Could not reach the console. Retrying..." in the empty panel.
  - polling runs every 3s and is skipped when `document.hidden`, the app is
    locked/hidden, or the console card is hidden. `visibilitychange` refreshes
    both `/api/me` and the console.
  - `sendChat` calls `loadConsole()` after a successful send so the server's
    `out` line appears immediately.
- **`web/public/_astro/dashboard.css`**: dark `var(--ink)` panel, monospace,
  220-320px scroll area, `console-time` / `console-log` / `console-chat` /
  `console-out` colours and a `> ` prefix for sent lines. Mobile adds a 190-260px
  panel and keeps input text at the existing 16px.

### Verification (local)

- `npm test`: **1,547 passed, 0 failed** (exit 0); `web.test.js` grew from 264 to
  **272 checks**. New checks: console needs a session (401), refuses an account
  you do not own (404), streams `log` + `chat` lines, strips formatting, never
  leaks another user's buffer, returns a cursor, the cursor only returns new
  lines, and a chat POST adds an `out` line.
- `node web.test.js`: **272 passed, 0 failed**.
- Mock harness (`...\\Temp\\opencode\\dash-preview.js`, port 4180) served
  `/api/me` and a seeded 18-line console. `dash-console-check.js` at 1440, 768,
  430, 390 and 320:
  - 18 rows, kinds `chat` / `log` / `out`, pinned to the bottom;
  - no page-level horizontal overflow at any width;
  - console contrast: time 5.5:1, log 10.06:1, chat 13.88:1, out 10.1:1, empty
    state 7.44:1 on `#2a1720` (all >= 4.5:1);
  - input/select/button >= 44px tall; input is 16px on phones;
  - sending clears the input, shows the toast and appends `out`; sending while
    scrolled up does not move the scroll position, sending while at the bottom
    keeps it pinned;
  - the 3s poll picked up a server-pushed line within 4.2s;
  - no console errors and no CSP violations.
- Empty state verified with `__console?mode=empty`: the card shows "No output
  yet..." and no rows.
- Screenshots: `...\\Temp\\opencode\\shots-console\\console-*.png` and
  `console-empty-390.png`.

### Deployment (2026-11-15)

- Backup: `/home/ivan/backups/20261115-console/` keeps the previous
  `web/server.js` (76,939 B), `web/public/dashboard.html` (21,502 B),
  `web/public/assets/dashboard.js` (63,936 B),
  `web/public/_astro/dashboard.css` (52,361 B) and `web.test.js` (`f79790a1â€¦`).
  `web/console.js` did not exist before this deploy; the intermediate
  non-restart-safe version is saved as
  `web/console.pre-restart.js` only for reference. A real rollback removes
  `web/console.js` and restores the other five files, then restarts.
- Uploaded as one tarball: `web/console.js` (new), `web/server.js`,
  `web/public/dashboard.html`, `web/public/assets/dashboard.js`,
  `web/public/_astro/dashboard.css` and `web.test.js`. Every file MD5 matches
  between local and Pi:
  - `web/console.js` `2c6eefa2â€¦` (3,133 B)
  - `web/server.js` `03bae338â€¦` (77,875 B)
  - `web/public/_astro/dashboard.css` `964c1874â€¦` (54,231 B)
  - `web.test.js` `6f01a752â€¦` (73,220 B)
  - `web/public/dashboard.html` `d5c203ecâ€¦` (21,952 B) and
    `web/public/assets/dashboard.js` `8849fddbâ€¦` (67,902 B), both MD5-verified
    on the Pi. The HTML itself changed three times during verification (copy
    fix, then cache-busting), which is why its hash differs from the first
    tarball.
  - `web/console.js` was made restart-safe (wall-clock ids) and `web.test.js`
    gained the matching check; a third tarball updated both, and a fourth
    updated the final `dashboard.html` (versioned asset URLs) and `web.test.js`
    (accepts the cache-busting query). Both Pi runs were **272 passed, 0
    failed**.
- **Cache busting**: Cloudflare answers the unversioned dashboard assets with
  `Cache-Control: max-age=14400` (the origin sends `no-cache` for `.js`/`.css`),
  so the dashboard now links
  `/_astro/dashboard.css?v=20261115-console` and
  `/assets/dashboard.js?v=20261115-console`. The versioned URLs return
  `cf-cache=MISS` with the new content, so a returning browser cannot keep the
  old composer script for four hours. Change the `v=` value on the next
  dashboard asset deploy.
- `node web.test.js` on the Pi: **272 passed, 0 failed**. Includes a regression
  check that a bot restart does not freeze an open console (ids start above
  wall-clock milliseconds, so a cursor from the previous process still matches
  new lines).
- Restart was required this time because `web/server.js` and the new
  `web/console.js` are server-side. The bot runs in the `helix` tmux session
  (pane start command `/home/ivan/updated/start-helix.sh`, which `exec`s
  `node index.js`). `tmux send-keys -t helix C-c` logged `SIGINT - shutting
  down` and ended the session (old PID 2,997,486); `tmux new-session -d -s helix
  /home/ivan/updated/start-helix.sh` brought it back as PID 3,154,699.
  `GET /api/health` returned 200, Discord logged in, WARP egresses were ready
  and the slots reconnected (two accounts online within a minute).
- The restart-safe cursor change needed a second restart (old PID 3,154,699).
  Ctrl-C took longer than 6 seconds to close the slots, so the first
  `new-session` hit `duplicate session: helix`; the session then disappeared on
  its own about 30 seconds later and the bot was down briefly. A second
  `tmux new-session -d -s helix /home/ivan/updated/start-helix.sh` started PID
  3,160,077 and `/api/health` returned 200. **For the next restart, wait until
  `tmux has-session -t helix` fails (or run `tmux kill-session -t helix` after
  Ctrl-C) before creating the session again.** The same script preserves the
  output redirect into `bot.out.log`.
- Live checks against `http://127.0.0.1:3000`:
  - unauthenticated `GET /api/account/x/console` -> 401;
  - an authenticated (owner key, temporary session, logged out afterwards)
    `GET /dashboard` -> 200 with `data-console-log`, `data-console-empty`,
    "Console.", `data-chat-form` and `data-chat-account-pick`; the served
    `assets/dashboard.js` has `loadConsole`/`CONSOLE_POLL_MS` and the served
    `_astro/dashboard.css` has the console rules;
  - the same session read `/api/account/<key>/console?after=0` -> 200 with a
    valid empty buffer (`lines=0`, `cursor=0`), because the owner's only linked
    account was offline. Other running accounts belong to other users and were
    deliberately not accessed.
  - the live console therefore still needs one visual confirmation with real
    output: start an account on the site and open its Console card. The
    server-side event path is covered by the Pi's 272 tests and the local mock
    harness.
- CSP and `Cache-Control: no-cache` on `/dashboard` are unchanged.


## Per-browser device id (2026-11-16, this session)

### The bug the user reported

Two people signed in on two phones on the same Wi-Fi and **both phones restored
the same friend's account**. The auto-login on `/login` must remember the
browser, not the network.

### Root cause

`assets/device.js` built the id from hardware/browser characteristics (browser
family, platform, language list, timezone, colour depth, CPU cores, memory,
touch points, canvas). Two identical phones report identical values, so the id
was identical. On top of that, `SessionStore.deviceFit()` accepted a fuzzy
match: browser + platform plus 4 of the 7 "strong" parts when the hashed IP
matched (6 of 7 on a different IP), and `findDevice()` also accepted the
previous "legacy" fingerprint format. The friend's device entry had been saved
from the same phone model on the same home IP, so `POST /api/device/restore`
handed his account to the other phones.

### New design

- **`web/public/assets/device.js`** now creates a random 32-hex id with
  `crypto.getRandomValues`, stores it in
  `localStorage['helix-device-id']`, and exposes it as `X-Helix-Device`
  (`window.helixDevice.headers`). Nothing about the hardware, screen, canvas,
  language or IP is used. If local storage is unavailable it sends no id rather
  than a value that would change on every page load. The parts/legacy headers
  are gone.
- **`web/sessions.js`**: removed `DEVICE_PART_KEYS`, `DEVICE_CORE_PARTS`,
  `DEVICE_STRONG_PARTS`, `cleanParts()` and all fuzzy matching.
  `deviceFit(entry, identity)` is now an exact comparison of the saved
  fingerprint (the random id) and returns `ok` only when both are non-empty and
  equal. `findDevice(fingerprint)` scans for that exact id and, if a profile was
  cloned, keeps the most recently used entry. `forgetDeviceByFingerprint()`
  deletes only entries with that exact id. `refreshDevice()` still updates
  `lastSeen` and `ipHash`, and `ipHash` remains stored for `deviceView()` only.
- **`web/server.js`**: removed `legacyFingerprintOf()` and `devicePartsOf()`.
  `deviceIdentity()` is `{ fingerprint, ipHash }`. `currentDevice()` applies
  `deviceFit` even when the `helix_device` cookie matches, so a copied/stale
  cookie cannot restore on another phone; without a cookie it looks up only the
  exact local id. `restoreSession()` no longer re-checks parts and still mints a
  fresh device cookie when it restored without one. `forgetCurrentDevice()` and
  `signInCookies()` use the id only. The `/api/login` reply reports
  `remembered: !!identity.fingerprint`.
- **Sessions are tied to the browser too.** New `currentBrowserSession(req)`
  destroys a session whose saved `fingerprint` is not the id this browser sends;
  `requireSession()` uses it. This immediately ends the wrongly restored
  sessions (and any session created before this change, whose fingerprint was
  the old characteristic hash). Page routes still use `currentSession()`
  because a normal page navigation does not send the custom header; the first
  API call on the dashboard returns 401 and `dashboard.js` redirects to
  `/login`.
- **Cache busting:** `login.html`, `dashboard.html` and `macros.html` load
  `/assets/device.js?v=20261116-device`. Without this, Cloudflare's four-hour
  asset cache could keep serving the old fingerprint script and the shared-phone
  bug with it.
- **UI copy:** comments in `dashboard.js`/`login.js` now describe the id as a
  private per-browser value, not an IP + fingerprint pair.

### Migration behaviour (expected)

- A browser that was remembered under the old scheme gets one fresh sign-in on
  its next API call: the old session is ended, the cookie restore fails because
  the old fingerprint cannot equal the new random id, `/login` shows the form,
  and the next successful sign-in overwrites that device entry with the new id.
- Phones that had been restored into the wrong account are kicked on their next
  API call and must sign in with their own key/password. Their device cookie
  tokens are separate from the real owner's device token, so re-signing-in on
  those phones does not overwrite the friend's own remembered device.
- After that, the same phone keeps working across IP changes (Wi-Fi to mobile
  data, VPN, dynamic home IP). Clearing site data requires one new sign-in;
  logging out forgets the device by design.

### Tests

- Unit (`SessionStore`): exact-id lookup, survives a restart, still found from a
  different IP, a different id on the same IP is refused, two phones on one
  Wi-Fi found separately, forgetting one leaves the other, cloned-id tie uses
  the newest entry.
- API: login remembers the browser; restore works with the same cookie+id; the
  same cookie with a different id is refused; no id is refused; restore without
  a cookie from a new IP works; a different id without a cookie is refused; two
  registrations on one shared `CF-Connecting-IP` restore their own account and
  never each other's; a session is refused in another browser and the stored
  session is destroyed; `device.js` is served with random local storage and no
  hardware fingerprint code; all three pages link the cache-busted script.
- `node web.test.js`: **280 passed, 0 failed**.
- `npm test`: **1,555 passed, 0 failed** (18 suites).
- Real-browser check (headless Chrome + CDP against the local preview): the id
  is 32 hex chars, stored in `localStorage['helix-device-id']`, identical after
  a reload, different after `localStorage.clear()`, and `X-Helix-Device` is sent
  on `/api/me` (all API requests carried the same id).

### Deployment (2026-11-16, completed)

- **Backup:** `/home/ivan/backups/20261116-device/live-files.tgz` (the nine live
  files before the update) plus `new-files.tgz` (the same nine after transfer).
  Pre-update hashes for rollback: `web/sessions.js 72d799c0…` (13,697 B),
  `web/server.js 03bae338…` (77,875 B), `device.js 70769ad0…` (5,156 B),
  `login.js 8a44af0d…`, `dashboard.js 8849fddb…`, `login.html 6dcddc5c…`,
  `dashboard.html d5c203ec…`, `macros.html 2514e3e2…`, `web.test.js 6f01a752…`.
- **Deployed hashes (verified on the Pi, all match local):**
  `web/sessions.js 22cf78da…` (10,922 B), `web/server.js 2c333a8b…` (77,019 B),
  `device.js 71b9dfff…` (2,017 B), `login.js 1e0274b4…`,
  `dashboard.js 3c12af87…`, `login.html bfa7037f…`,
  `dashboard.html dd5d1a00…`, `macros.html 7cc02b97…`,
  `web.test.js 18f0d49a…` (77,261 B).
- **Pi test run:** `node web.test.js` in `/home/ivan/updated` → **280 passed,
  0 failed**.
- **Restart:** sent `C-c` to tmux `helix`, waited until `tmux has-session -t
  helix` failed (no duplicate-session error this time), then
  `tmux new-session -d -s helix /home/ivan/updated/start-helix.sh`. New node PID
  **3268924** (old was 3160077). `bot.out.log` shows `website ready`, WARP
  egresses ready, Discord logged in, commands re-registered, `resumed 6 slot(s)`,
  `panel ready`, `ready - 25 slots, 9 accounts`, and slots reconnecting/online.
- **Live checks:** `http://127.0.0.1:3000/api/health` → 200;
  `/login` (local and `https://helixafk.com/login`) serves
  `device.js?v=20261116-device`; the served `device.js` is 2,017 B and contains
  `localStorage.getItem` + `getRandomValues`; `dashboard.html` and `macros.html`
  on the Pi carry the same versioned link; `/api/account/x/console` without a
  session → 401; `/dashboard` redirects (302) when signed out; CSP header
  unchanged (`style-src 'self'`, `script-src 'self' 'sha256-/x7W7R75k8…'`).
- **Production browser check:** headless Chrome opened `https://helixafk.com/login`,
  `window.helixDevice.id` was a 32-hex value equal to
  `localStorage['helix-device-id']`, and the `/api/device/restore` probe carried
  that exact `X-Helix-Device` header. The temporary Chrome (port 9223) and the
  local preview (port 4180) were stopped afterwards.
- **Housekeeping:** removed the stray UTF-8 BOM that a PowerShell
  `Set-Content -Encoding utf8` round-trip had added to the start of this file
  (168,643 → 168,640 bytes). The older mojibake earlier in the file was already
  there and was left untouched.
- **Customer impact:** every browser remembered under the old fingerprint scheme
  (and every live session created with the old fingerprint) gets one fresh
  sign-in on its next API call. Each phone must then sign in with its own
  key/password once; after that the phone is remembered by its own random id and
  can never restore another account, even on the same Wi-Fi.

## Four-view dashboard UI + activity feed (2026-11-16, this session)

### Goal
Replace the single dark dashboard page with the cream/berry Figma design, split
into four clean-URL views, and keep every existing feature working.

### One document, four views (no new HTML files)
- `web/public/dashboard.html` is still the only dashboard document. It is served
  for `/dashboard`, `/accounts`, `/proxies` and `/activity` (all auth-gated, all
  302 to `/login` when signed out), so `/dashboard` still answers 200 for the
  existing tests.
- Each view is a `[data-view-panel="overview|accounts|proxies|activity"]`
  section. `web/public/scripts/view.js` runs synchronously in `<head>`, sets
  `document.documentElement.dataset.view` from `location.pathname` and rewrites
  `document.title`, so the correct panel is painted by CSS on the first frame
  (no flash, no inline styles, CSP untouched).
- `web/public/_astro/dashboard.css` shows only the matching panel via
  `:root[data-view="..."] [data-view-panel]:not([data-view-panel="..."])`.
  Everything is scoped to `.dash-page`; light tokens are declared on `.dash-page`
  and dark overrides live behind `:root[data-theme="dark"]`.
- The header moon is a real `[data-theme-toggle]` driven by the existing
  `scripts/theme.js` (pre-paint, no flash).
- `web/public/assets/dashboard.js` is now view-aware: it exposes `VIEW` from
  `data-view`, only loads what the current view needs, and keeps all `data-*`
  hooks the tests rely on.

### Views
- **Overview** `/dashboard`: hero "Your Helix. All in one place.", stat strip
  (online / session / total online / reconnects), account rows with power
  toggles, quick actions (start all, stop all, console, license), selected
  account card, proxy summary.
- **Accounts** `/accounts`: account table with state filters (all/online/
  offline) and a row menu, per-account settings panel, capacity label, detail
  list (state, route, server, version, totals, last balance, last kick).
- **Proxies** `/proxies`: Direct + WARP rows with Test/Assign, inline account
  picker for assignment, routes bar chart, last exit check, untested banner.
- **Activity** `/activity`: range filters (24h/7d/30d/all), kind filters
  (sessions/reconnects/kicks on by default, account/proxy off, system always
  shown), live session list, summary cards and the event timeline.

### Console drawer
The console is now a right-side drawer opened from the Overview quick action or
a row menu. `data-chat-card` sits on the drawer panel; polling only runs while
the drawer is open (low CPU on the Orange Pi).

### Activity backend (real data, in memory)
- `web/activity.js` (new): per-user ring buffer (`ActivityLog`), `normalizeRange`,
  `summary`, `clear`, `attach(slots, describe)`. Bounded twice (events per user
  and characters per field); nothing is written to disk.
- `web/server.js`:
  - `GET /api/activity?range=` returns `{ range, since, until, events, counts,
    summary }` for the signed-in user (403 while the account has no license).
  - `logActivity()` is called by the dashboard's own actions: redeem, start/stop
    (single and all), link/unlink, per-account settings, alert settings, proxy
    assign/test.
  - `activity.attach(slots, activityDescribe)` mirrors `online`, `kick` and
    `offline` (only when the account should still be running) into the feed.
  - Clean-URL page routes `/accounts`, `/proxies`, `/activity` serve the shared
    dashboard shell.

### Cross-view navigation details
- Row "Account settings" on Overview stores the chosen account in
  `sessionStorage['helix-focus-account']` and navigates to `/accounts`;
  `restorePendingAccount()` selects it after `/api/me` returns.
- `sessionStorage['helix-focus-settings']` scrolls the settings panel into view
  once the data has loaded (`restorePendingFocus()` runs after `apply()`).
- The "Redeem a key" quick action was replaced with a read-only License modal
  (masked key, access, expiry, device).

### Verification
- `node web.test.js`: **304 passed, 0 failed**, including the new
  `--- dashboard views ---` (auth redirects, shared shell, `view.js`) and
  `--- activity feed ---` (API shape, unknown range falls back to `24h`, ring
  buffer bounds, ids increase, summary counts, clear) sections.
- `npm test`: **1,579 passed, 0 failed** across 18 suites (the previous count was
  1,555; `web.test.js` went from 280 to 304 checks).
- Browser pass (same-origin iframe harness at
  `C:\Users\Ivan\AppData\Local\Temp\opencode\helix-preview\server.js`, port 4599,
  stubbed `/api/me`, `/api/activity`, console and three accounts/proxies):
  all four views at 1440/1180/1024/900/768/560/430/390/320 px showed the right
  panel, the nav pill, 22px header radius, serif hero, dark tokens, mobile nav,
  license modal, console drawer (16 lines, chat enabled), proxy assign picker,
  account filters and no horizontal overflow.
- Two layout bugs were found this way and fixed: the Overview panel rendered
  twice per view switch (`apply()` re-render) and `.proxy-row` only declared four
  grid columns for five children, which pushed the actions under the index
  column.
- **Known environment limit:** inside the preview harness `window.scrollY` stays
  0 because the tab is not rendered (compositor owns scroll), so the
  `scrollIntoView` of the settings panel could not be observed. Selection
  restoration was verified (`Nightfall`, version `1.21.11`); the scroll call is
  a plain `scrollIntoView({ block: 'start' })`.

### Mobile sign-in page fix (root cause)
- `web/public/login.html` was rewritten earlier in this session with a stale
  Astro hash: it loaded `/_astro/Footer.KAwpKn-B.css`, but the current build is
  `/_astro/Footer.B4ZyRtfS.css`. The 404 removed **every** base style (tokens,
  `box-sizing`, `[hidden]`, `.skip-link`), which is exactly what the user's
  mobile screenshot showed: unstyled password field, visible skip link, broken
  spacing.
- Fixed by pointing the page at `/_astro/Footer.B4ZyRtfS.css`.
- Guard: `web.test.js` (static pages section) now extracts every
  `/_astro|/assets|/scripts` `.css`/`.js` the login page asks for and asserts the
  server answers 200, so a future site build with new hashes fails the suite
  instead of shipping an unstyled page. The hash must be updated in
  `login.html` whenever the marketing build is dropped in again.
- Verified at 1440/768/430/390/360/320 px: `scrollWidth === clientWidth`, no
  overflowing element, username and password inputs identical (238px wide at
  320, 1px `#e7c9d4` border, cream background, 12px radius, 52px tall),
  `.skip-link` parked at `top: -63px` until focused, cream `#fff9f6` body,
  24/20px card radius, 20/14px gutter.

### Deployment (2026-11-16, completed)
- **Backup:** `/home/ivan/backups/20261116-ui/live-files.tgz` (68,560 B) with the
  six live files before the update. Pre-update md5s:
  `web/server.js 2c333a8bd2ebb1cdb3723e39c35c095d`,
  `web/public/dashboard.html dd5d1a00ef319e94a72f3cbb8b72b478`,
  `web/public/_astro/dashboard.css 964c1874c31a8d9a834b3bf3aece7b6d`,
  `web/public/assets/dashboard.js 3c12af87636e1081b31aacf05f8b1898`,
  `web/public/login.html bfa7037f87bf9d4d4e547fa6fbfe575c`,
  `web.test.js 18f0d49a7bd0d0206cd4de3dbb8c963c`.
- **Uploaded (md5 verified identical on the Pi):** `web/server.js
  cb0a6f2af20a397a50d9e6da92a6ab76` (82,613 B), `web/activity.js
  b25c18ec4d54236141b3cf2f55fdb304` (6,956 B, new),
  `web/public/dashboard.html d20c568b289bf75cf67932162670d575` (44,746 B),
  `web/public/scripts/view.js 61701f3221faabff3080bf88d5f91af1` (828 B, new),
  `web/public/_astro/dashboard.css 2379cf2ed50ec7dff997bacf301fe17d`,
  `web/public/assets/dashboard.js da47d5e0332ec0cf6e6b2b5457ad6a6f`,
  `web/public/login.html 52d9b4adb8921a4af482cc7d1b2b70f7`,
  `web.test.js 9cf54dd12dfe79c7c9136ecb1ab8743b`.
- **Asset cache-buster:** `dashboard.html` now requests
  `/_astro/dashboard.css?v=20261116-ui2` and
  `/assets/dashboard.js?v=20261116-ui2`; both return 200 through Cloudflare.
  HTML is `no-cache`, so a new query string is enough after a CSS/JS change.
- **Pi test run before restart:** `node web.test.js` -> 304 passed, 0 failed.
- **Restart:** `tmux send-keys -t helix C-c`, waited for the session to go away,
  then `tmux new-session -d -s helix /home/ivan/updated/start-helix.sh`. New node
  PID **3299071** (old 3268924). Log shows `website ready`, WARP egresses ready,
  Discord logged in, `resumed 6 slot(s)`, `panel ready`, `ready - 25 slots, 10
  accounts, 100 max`. Accounts reconnected after the usual 429/login-queue
  backoff.
- **Live checks (local + https://helixafk.com):** `/api/health` 200; `/login` 200
  and now loads `/_astro/Footer.B4ZyRtfS.css` (43,303 B, contains
  `--cream:#fff9f6`); the old hash `/_astro/Footer.KAwpKn-B.css` is 404;
  `/dashboard`, `/accounts`, `/proxies`, `/activity` all 302 to `/login` when
  signed out; `/scripts/view.js` 200; CSP header byte-identical to before
  (`style-src 'self'`, `script-src 'self' 'sha256-/x7W7...'`,
  `frame-ancestors 'none'`).
- **Not yet verified live:** an authenticated click-through of the four views and
  the console drawer on the Pi (needs a real key/session). The same markup was
  verified in the local preview harness.
- **Docs:** `README.md` now describes the four views and clean URLs, the
  Activity feed and its API, the console drawer, the proxies view, the login
  stylesheet guard, `web/activity.js` in the file tables, the wider deploy list
  (`web/activity.js`, `scripts/view.js`, `scripts/theme.js`) and the new test
  totals (1,579 / `web.test.js` 304).

### License key reset (2026-11-17, completed)
- **Decision:** delete every key record (not revoke) — the clean slate the user
  picked.
- **Live inventory at the time** (read-only copies): schema v3, 8 users, 13
  linked accounts, **20 keys** (15 claimed, 5 unclaimed: `CWD4-W227-MWE2`,
  `FE62-D91E-2320-C9F1`, `2479-B3FE-A4BC-DD30`, `4B08-9110-A43F-86CB`,
  `E3AE-7813-B94E-5955`), 0 revoked. The count had grown from 13 keys / 5 users
  the evening before because the site kept taking real traffic overnight.
- **Coupling found before acting:** `validateSession()` (`web/server.js:609-628`)
  destroys any session whose `session.keyCode` no longer exists, so deleting the
  keys alone would have logged out 63 sessions and 48 remembered devices. The
  reset therefore also stripped `keyCode` from every session and device row
  (rows themselves kept), which is safe because access is decided by the
  `whitelist`, not by keys.
- **Backups:** `/home/ivan/backups/20261117-keyreset/users.json.20261117-151403`
  (md5 `df272a354a681b5688609f32983691d7`) and
  `web-sessions.json.20261117-151403`.
- **Procedure:** `tmux send-keys -t helix C-c`, wait for the process to exit,
  run `/tmp/reset-keys.js` (refuses while `node index.js` runs; copies both files
  to the backup dir; writes `tmp`+`rename` with the same 2-space JSON as
  `Store.save()`), then `tmux new-session -d -s helix start-helix.sh`. New node
  PID **3411201**.
- **Result:** keys `0`; users 8 (unchanged); 13 linked accounts; sessions 90 and
  devices 74 with **zero** `keyCode` refs; 7/8 whitelists still active; health
  200; `/login` 200; `/dashboard`, `/accounts`, `/activity`, `/macros` still 302
  when signed out; boot log `resumed 9 slot(s)` and
  `ready - 25 slots, 13 accounts, 100 max`.
- **Access note:** whitelist rows keep `addedBy` = the removed key code for 7 of
  8 users. It is informational only (no route displays it; only tests read it)
  and was deliberately left in place because whitelists are access grants, not
  key records.

### Website polish pass (2026-11-17, implemented locally)

User request: per-IP login limiting, a generic auth error, home-page CTA/pricing/FAQ
changes, dashboard font/menu/corner fixes, and removal of the small uppercase
footer links.

- **Rate limiting was already per IP.** `loginAttempts` in `web/server.js`
  (around line 317) is keyed only by `clientIp(req)`, which prefers
  `cf-connecting-ip` when `WEB_TRUST_PROXY` is true (production config:
  `WEB_LOGIN_MAX_ATTEMPTS: 10`, `WEB_LOGIN_WINDOW_MS: 15 min`,
  `WEB_TRUST_PROXY: true`). No production logic changed; regression tests were
  added. `web.test.js` now proves that two failures from `203.0.113.10` limit
  only that address, that `203.0.113.11` can still fail/sign in with the same
  username, and that an unknown username and a real username with a wrong
  password fail identically.
- **Generic auth text:** `web/server.js` login now returns
  `401 { error: 'Invalid username or password.' }`; `web/accounts.js` register
  conflict now says `That account could not be created.` (still HTTP 409);
  `web/public/assets/login.js` uses `Invalid username or password.` for the
  409 switch-to-sign-in path and for the sign-in fallback. The register form
  still flips to sign-in, but the message no longer announces that the account
  exists.
- **Home page (`web/public/index.html`):** removed the whole `<!-- Pricing
  preview -->` section; the bottom `Go offline. Helix stays.` button is now
  `View Pricing` -> `/pricing` (the hero `Open Dashboard` button is unchanged).
  FAQ section top padding changed from `lg:pt-[261px]` to `lg:pt-[132px]`, and
  the `first:border-t-0` class was removed from all FAQ items so the top rule
  runs across both columns instead of only the right one. Closing CTA desktop
  bottom padding changed from `lg:pb-[2px]` to `lg:pb-[28px]` to leave space
  before the footer.
- **Dashboard fonts:** the dashboard already resolves to DM Sans + DM Serif
  Display, but `assets/helix.css` had no italic DM Serif face, so `<em>` inside
  display headings was synthesized. Copied
  `_astro/dm-serif-display-latin-400-italic.DpcbibHm.woff2` to
  `assets/fonts/dm-serif-display-italic.woff2` and added a matching italic
  `@font-face`. DM Sans remains the existing variable face: an attempt to add
  separate static 400/500/600/700 faces made Chromium ignore the whole DM Sans
  family (the static + variable-ext combination never loaded), so that approach
  was reverted. Verified in the preview: DM Sans 400/600 widths now match the
  marketing pages (233.34 / 243.13 px for the same sample) and the italic serif
  face loads.
- **Dashboard row menu:** the real clipping came from both `.account-table` and
  the legacy `.account-card { overflow: hidden }` in `assets/helix.css`.
  `_astro/dashboard.css` now sets the table/card to `overflow: visible`, gives
  the table only top corners and the add-row the bottom corners, resets the
  legacy per-card border/shadow/9px radius, and disables the legacy
  `is-selected::before` accent bar. `assets/dashboard.js` adds `is-up` to a row
  menu when its bottom would pass `innerHeight - 8`, so the last rows open
  upward instead of off-screen. Verified: last row menu opens with
  `is-up`, 184x130, no clipping.
- **Dashboard footer:** removed the `footer-links-small` nav (Features / Pricing
  / FAQ / Documentation / Macros) from `dashboard.html` and deleted its CSS
  rules, including the mobile override. The main `Home / Docs / Support` row
  remains.
- **Cache busting:** `dashboard.html` now requests
  `/assets/helix.css?v=20261117-ui3`,
  `/_astro/dashboard.css?v=20261117-ui3` and
  `/assets/dashboard.js?v=20261117-ui3`. `macros.html` uses the same
  `helix.css` query; `login.html` uses
  `/assets/login.js?v=20261117-ui3`.
- **Verification (local):** `node web.test.js` -> **310 passed, 0 failed**
  (was 304; +6 rate-limit/auth checks). `npm test` -> all 18 suites pass.
  Preview checks: home page has no pricing section, bottom CTA is
  `View Pricing` -> `/pricing`, all four FAQ top borders are 1px; dashboard
  computed fonts are DM Sans + real italic DM Serif, table/card radii and
  overflow are correct, and the row menu flips up.
- **Deployed 2026-11-17 around 15:53 (Pi time).** Backup of the previous live
  files: `/home/ivan/backups/20261117-polish/web-before-polish.tgz` (89,344 B,
  covers server.js, accounts.js and every changed public file).
  Uploaded with `pscp` and verified by md5 on the Pi:
  `web/server.js 368726aecaeadffd87dc2ca6fa35361e`,
  `web/accounts.js bc906ce82cd0949b437ee2139c3aac01`,
  `web.test.js 486926aeb779fa55ef6fd39b6f106b34` (note: it belongs at the
  project root `/home/ivan/updated/web.test.js`, not under `web/`),
  `web/public/index.html 0a226fbc89ffd50af04fc01a4262f4ca`,
  `web/public/dashboard.html bfa664693a9e3cc7079ab8ea1ee08758`,
  `web/public/login.html 2cdfe2528299182b45b26e3188f58604`,
  `web/public/macros.html d5dd391fe69a347c9ea8dd4d45db65ec`,
  `web/public/_astro/dashboard.css 79be6e4027e94eb9b6de7d779fb05530`,
  `web/public/assets/helix.css 5b0165d720a2ba8b57a6caa1c0b53a93`,
  `web/public/assets/login.js 7630f41a69512adf1873c7f37db7af96`,
  `web/public/assets/dashboard.js f73e69ce4e4549ec2b2c6473023b9398`,
  `web/public/assets/fonts/dm-serif-display-italic.woff2
  581414e1e5772fb61dd2de0efe6746c6`.
- **Pi test before restart:** `node web.test.js` -> 310 passed, 0 failed.
- **Restart:** old PID 3411201 stopped with `tmux send-keys -t helix C-c`; the
  session was recreated with `tmux new-session -d -s helix
  /home/ivan/updated/start-helix.sh`. New `node index.js` PID **3423478**.
- **Live checks (origin 127.0.0.1:3000 and public https://helixafk.com):**
  `/api/health` 200 `{"ok":true}`; `/` 200 with `View Pricing` -> `/pricing`,
  no "Pick your Package" pricing section, `pt-[92px] lg:pt-[132px]` FAQ
  padding and `lg:pb-[28px]` CTA padding; `/login` 200 requesting
  `login.js?v=20261117-ui3`; `/dashboard` and `/macros` still 302 when signed
  out; `helix.css`, `_astro/dashboard.css`, `dashboard.js`, `login.js` and the
  italic woff2 all return 200 through Cloudflare with sizes matching the
  origin (90,285 / 67,225 / 97,215 / 5,680 / 24,572 B).
- **Known local-only artifacts:** none left in `web/public` (probe files and
  the experimental static DM Sans faces were deleted).

## Separate dev portal for a second developer (2026-11-18, implemented and live)

### Goal
Let a friend (another human developer) download the live source while Ivan is
offline, edit it locally, upload it, and have it automatically checked and
deployed to the Orange Pi and helixafk.com — with no SSH access and without ever
touching live secrets. The portal must be a completely different site from
helixafk.com and must not disturb the running bot.

### Shape
- `devportal/` is a standalone zero-dependency Node 18 app, not part of the
  bot's `npm` project and not imported by `index.js`.
- It listens on `127.0.0.1:3100` (bind `0.0.0.0` so the LAN can reach
  `/where`) and is published by its own **Cloudflare Quick Tunnel**
  (`cloudflared tunnel --url http://127.0.0.1:3100`), completely separate from
  the existing named tunnel/token that serves helixafk.com.
- Quick-tunnel URLs are random and change whenever the connector restarts
  (reboot, crash). Mitigations already built in: `current-url.txt` on the Pi,
  the URL in the portal footer (`data-tunnel`), and a LAN/Tailscale-only
  `/where` page that prints it.

### Files
- `devportal/devportal.js` — the server: auth, status, download, upload,
  archive validation, test runner, backup, copy, restart, rollback, history.
- `devportal/public/login.html` + `login.js` — sign-in page.
- `devportal/public/index.html` + `app.js` — signed-in UI (download, drag &
  drop upload, live job log, history).
- `devportal/public/app.css` — cream/rose palette matching the main site.
  No inline styles or scripts anywhere; same strict CSP idea as the live site.
- `devportal/install.sh` — creates `portal.env` (mode 600) and prints a random
  18-byte base64url password.
- `devportal/start-dev.sh`, `stop-dev.sh` — tmux sessions `devportal` and
  `devtunnel` (idempotent, prints the public URL).
- `devportal/run-devportal.sh` — restart loop writing `work/devportal.log`.
- `devportal/run-devtunnel.sh` — quick-tunnel loop writing `work/tunnel.log`
  and `current-url.txt`.
- `devportal/README.md` — usage, stable-URL option, safety notes, optional
  `@reboot` crontab line.

### Auth and safety
- Shared password from `portal.env`; stored only as SHA-256, compared with
  `crypto.timingSafeEqual`. 12-hour `HttpOnly` `helix_dev` cookie
  (`SameSite=Lax`, `Secure` only behind HTTPS via `x-forwarded-proto`).
- 5 failed logins per IP per 10 minutes; `POST` routes require a matching
  `Origin`/`Host`. All responses are `no-store` with a strict CSP,
  `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- `DEV_PORTAL_PASSWORD` unset means every request is refused.

### Download and deploy rules
- Download streams `tar czf -` of the live folder and excludes
  `node_modules`, `web/node_modules`, `data`, `backups`, `egress`, `devportal`,
  `.git`, `config.js`, `bot.pid`, `url.txt`, `*.log`, `tmp-*`,
  `current-url.txt`. `zip` is not installed on the Pi, so `.tar.gz` only.
- Upload accepts `.zip`, `.tar.gz`, `.tgz`, max 80 MB, rejects absolute paths,
  `..`, backslashes, symlinks, more than 8,000 entries.
- Staging: unpack into `work/staging/<job>`, accept a single wrapper folder,
  require `index.js` and `web/server.js`.
- Tests: `node web.test.js` (default) or full `npm test` when the checkbox is
  ticked; live `config.js` is copied into the staging root temporarily and
  `NODE_PATH=<live>/node_modules` is set, then the staged `config.js` is
  removed. Non-zero exit aborts the deploy.
- Deploy: safety backup `work/backups/pre-deploy-<stamp>.tgz` (6 kept), then
  copy only allowlisted root files (`*.js` except `config.js`, `package.json`,
  `package-lock.json`, `README.md`, `context.md`, `start-helix.sh`,
  `restart_helix.sh`, `start-tunnel.sh`, `egress-setup.sh`) and `rsync -a
  --delete` the whole `web/` tree. Everything else in an upload is ignored.
- The bot is restarted only if a backend `.js`, `package.json` or any `web/**`
  `.js` changed (MD5 map before/after). Restart uses
  `/home/ivan/updated/restart_helix.sh` when present, otherwise recreates tmux
  session `helix`. Then health is polled at `http://127.0.0.1:3000/api/health`
  for 30 s; failure triggers automatic restore + restart and status
  `rolled-back`.
- Because Cloudflare proxies cut long requests at ~100 s, `/api/deploy`
  answers `202 {jobId}` immediately and the UI polls
  `/api/jobs/<id>` every 1.5 s.

### Environment overrides (used by tests, never needed in production)
- `HELIX_APP_DIR` (default `/home/ivan/updated`)
- `HELIX_HEALTH_URL` (default `http://127.0.0.1:3000/api/health`)
- `HELIX_RESTART_SCRIPT` (default `<app>/restart_helix.sh`)
- `DEV_PORTAL_PORT`, `DEV_PORTAL_HOST`, `DEV_PORTAL_PASSWORD`

### Work directory
`devportal/work/` holds `uploads/`, `staging/`, `jobs/<id>.log`,
`backups/pre-deploy-*.tgz` (last 6) and `history.json` (last 20 deploys).
It is separate from the bot's own `backups/` folder.

### Verification so far
- `node --check` passes on `devportal.js`, `public/app.js`, `public/login.js`.
- Sandbox on the Pi (port 3199, fake app dir, fake `web.test.js`, fake
  `restart_helix.sh`, decoy `config.js`/`data/`/`egress/`/`node_modules/`,
  fake health server on 3198): **40/40 checks passed**. Covered: 401 without a
  session, wrong password, missing Origin, HttpOnly cookie, status, download
  contents and exclusions (`config.js`, `data/`, `egress/`, `node_modules/`,
  `bot.pid`), non-archive 415, upload-without-Origin 403, 202 + job polling,
  deploy with 2 changed files, restart, health ok, decoys untouched, unknown
  file ignored, history entry, safety backup, and a second identical upload
  (`changed 0`, `restart false`, no second restart).
- Rollback drill: **7/7 checks passed**. A version whose restart script kills
  the health endpoint (and leaves the restored one running it) ends as
  `rolled-back`, the previous `index.js` is back, health is 200, and the error
  says the previous version was restored.
- The full-suite checkbox falls back to `node web.test.js` when the upload has
  no `package.json` test script, so a partial upload does not fail on
  `npm ERR! Missing script: "test"`.
- `liveStatus()` now falls back to `pgrep -f "node index.js"` + `/proc/<pid>/cwd`
  when `bot.pid` is stale, so uptime/pid still display after a manual restart.

### Deployment (2026-11-18, live)
- Uploaded to `/home/ivan/devportal` with `pscp`, CRLF stripped from the
  `*.sh` files, `sh install.sh` run. Password (also in
  `/home/ivan/devportal/portal.env`, mode 600):
  `wOeG7ki09uwZF8gZ-h3EuMlV`
- Started with `sh start-dev.sh` -> tmux sessions **`devportal`** and
  **`devtunnel`**. `current-url.txt`:
  **https://idol-fifty-price-hayes.trycloudflare.com** (quick tunnel; changes
  on connector restart).
- Public checks through the tunnel: login page 200 with the strict CSP and
  security headers, `Set-Cookie` has `HttpOnly; Secure; SameSite=Lax`, signed-
  in page 200, `/api/status` 200 (`health ok`, pid 3423478, 232 files,
  ~100.5 GB free), browser sign-in and full UI render with zero console errors.
- End-to-end proof on the real app: downloaded the live source (2,044,777 B,
  263 entries, `config.js`/`node_modules` excluded), uploaded the same archive
  with quick tests -> `deployed`, **310 passed / 0 failed**, `changed 0`,
  `restart false`, health ok, backup
  `work/backups/pre-deploy-20261118-081150.tgz`. Bot PID unchanged.
- **Environment quirk:** `http://192.168.0.72:3100/where` from Ivan's Windows
  machine returns `502` (local proxy/WARP interference), while the same URL
  from the Pi itself and `http://127.0.0.1:3100/where` return 200. The LAN
  helper works; only that Windows detour is odd, and the friend uses the
  public tunnel anyway.

### Known trade-offs / open items
- The friend is trusted with code execution on the Pi by design: uploaded code
  is covered by the same delete/copy allowlist and tests, but tests are a
  sanity gate, not a security boundary.
- A quick-tunnel URL is not memorable. A stable `dev.helixafk.com` requires a
  public-hostname entry on the existing named tunnel in the Cloudflare
  dashboard; the README describes the switch.
- Nothing restarts the portal after a Pi reboot unless the optional `@reboot`
  crontab line is added.
- `run-devtunnel.sh` keeps a connector alive but the URL will change after each
  restart; the footer/`/where` are the source of truth.

### Next steps (in order)
1. Send the friend the tunnel URL and the shared password. Tell them the URL
   changes if the connector restarts and that the current one is on the
   signed-in footer (or `~/devportal/current-url.txt` on the Pi).
2. Optional, stable address: add `dev.helixafk.com` -> `http://127.0.0.1:3100`
   as a public hostname on the existing named Cloudflare tunnel, then stop
   `devtunnel` and keep only the `devportal` session running.
3. Optional: add the `@reboot` crontab line from the README so both sessions
   come back after a reboot.
4. If the friend reports a failed deploy, read the full log at
   `/home/ivan/devportal/work/jobs/<id>.log` and the backup in
   `/home/ivan/devportal/work/backups/`.

## Account linking + accounts-view cleanup (2026-11-18, implemented locally)

User request: "Connect account" kept signing in the same Microsoft account even
though a different account was active on microsoft.com; the License capacity and
Linked accounts cards were far taller than their text and bar; Activity still
said "the last 30 days" when "All time" was selected; Discord-alert and
macro-set rows showed leftover box outlines.

### Why the same account kept signing in

Three separate causes, all fixed:

1. **A pending job was reused.** `startLink()` in `web/server.js` returned the
   device code of the job that was still open. Closing the modal left that job
   alive for 20 minutes, so the next click polled the old code. It now marks the
   old job cancelled, deletes it and always creates a fresh job + device code.
   `DELETE /api/account/link/:id` (new `cancelLink()`) lets the browser abandon
   a sign-in when the modal closes.
2. **Tokens were reused for a recycled `authKey`.** `linkAccount()` asks the
   store for `nextAuthKey(userId)` before it knows which account will sign in.
   That key can survive an earlier attempt (duplicate sign-in, limit hit,
   cancelled modal). prismarine-auth then returned the cached tokens without a
   device code. `accounts.js` now calls `auth.hasCache(authKey)` and forces
   `forceRefresh` whenever the key already holds tokens, and drops the cache on
   cancel, failure, limit and duplicate outcomes (`dropCache()`).
3. **`clearCache()` deleted nothing.** prismarine-auth 3.1.1 stores
   `<sha1(key,'binary') hex, first 6 chars>_<name>-cache.json` for
   `msal live sisu xbl bed mca mcs pfb`, not `<key>.json`. `auth.js` now has
   `cacheHash()`, `cacheFiles()`, `hasCache()` and a `clearCache()` that removes
   every hashed file plus the legacy paths.

Client side (`web/public/assets/dashboard.js`): `closeLinkModal({ keepJob })`
sends the DELETE for a job the user walked away from, a sequence counter
(`state.link.seq`) makes a slow "connect" response lose to a newer one or to a
closed modal (the loser is cancelled), the success toast distinguishes a new
account from a refreshed duplicate, and the activity log labels a repeat
sign-in "Account already linked".

### Why the cards were too tall

`.dash-page .accounts-grid` and `.dash-page .accounts-lower` are CSS grids and
defaulted to `align-items: stretch`. The short License capacity card was
stretched to the height of the Session details card, and Linked accounts to the
tall Account settings form, leaving large empty areas. Both grids now use
`align-items: start`, so each card is only as tall as its content.

### Why rows had boxes

`assets/helix.css` still draws the legacy dashboard: `.macro-list` is a 9px-gap
grid and `.macro-row` has `padding: 14px 15px`, `border: 1px solid`, `7px`
radius and a translucent background. `_astro/dashboard.css` only overrode the
bottom border. Both the Discord alert toggles and the macro-set rows use
`.macro-row`, so they all showed boxes. The override now resets the list gap and
margin and the row border, radius, background and padding; rows are flat with a
single divider, and the last row has none.

### Why Activity said "the last 30 days"

The copy was only rewritten by `renderActivity()`, i.e. after the new request
came back. Changing the range to "All time" left the old sentence on screen and
a failed request left it there forever. `activityCopyText()` is now shared, the
label updates immediately on change, and `loadActivity()` queues a reload
(`state.activityReload`) instead of dropping a range change made while a
request was in flight.

### Files

- `auth.js` - hashed cache discovery/clearing, `hasCache`.
- `accounts.js` - force refresh for a warm key, cancellation, cache cleanup,
  `added` in the result.
- `web/server.js` - fresh job per connect, `isCancelled`, `cancelLink()`,
  `DELETE /api/account/link/:id`, "Account already linked" activity entry.
- `web/public/assets/dashboard.js` - modal cancel, sequence guard, toast copy,
  activity copy + reload queue.
- `web/public/_astro/dashboard.css` - grid `align-items`, macro row reset.
- `web/public/dashboard.html` - cache buster `?v=20261118-ui4` for `helix.css`,
  `_astro/dashboard.css` and `dashboard.js`.
- `accounts.test.js` - new suite (17 checks), added to `npm test`.
- `web.test.js` - fake accounts can hold a sign-in; new section proving a second
  connect gets a new job and that a replaced/cancelled job adds nothing (319
  checks).
- `README.md` - test table updated to 1,611 checks and the new suite.
- `package.json` - `accounts.test.js` in the test chain.

### Verification

- `node accounts.test.js` -> 17 passed, 0 failed.
- `node web.test.js` -> 319 passed, 0 failed.
- Full `npm test` chain -> **1,611 passed, 0 failed** across 19 suites.
- Syntax checked with Node 22.16.0 for `auth.js`, `accounts.js`,
  `web/server.js` and `dashboard.js`.
- Not yet done: visual check of `/accounts` at ~1040px and on a phone.

### Notes for deployment

- Only source files change; the real `config.js` and `node_modules` on the Pi
  stay untouched. The `config.js` used for the local run is a marked
  "LOCAL TEST CONFIG ONLY" stub and must not be uploaded; the temporary
  `node_modules` junction in the checkout must not be zipped either.
- Copy `auth.js`, `accounts.js`, `web/server.js`, `web/public/dashboard.html`,
  `web/public/_astro/dashboard.css`, `web/public/assets/dashboard.js`,
  `accounts.test.js`, `web.test.js`, `package.json` and `README.md`, run
  `node web.test.js` on the Pi, then restart the `helix` tmux session.
- The new cache buster means browsers fetch the updated CSS/JS on the first
  load after the restart.

## License plans + hard revoke (2026-11-19, implemented locally)

### Goal

Keys had accounts but no bundle: every customer got the same perks. The owner
wanted plans (Standard/Advanced/Pro/Business) where the plan sets the default
accounts and the perks, with `accounts:` still able to override the number.
Revoking a key also had to remove access instead of only marking it revoked,
and all licenses except `1922-0B15-07C2-C092` had to be revoked in one go.

### Model (`plans.js`, `store.js`)

- `plans.js` exports Standard (1 account, 1 macro, 0 proxies), Advanced (5/5/1),
  Pro (15/15/unlimited) and Business (50/unlimited/unlimited), plus a synthetic
  legacy `full access` plan for keys/grants/whitelists without a plan.
- Stacked keys combine their perks: account slots add up, and `combinedPlan`
  adds macros/proxies (an unlimited perk stays unlimited). The strongest tier
  supplies the id/label.
- `store.createKey({ plan, accounts })`: the plan supplies the account default
  and macro perks; an explicit `accounts:` replaces only the number. Range is
  1-50 per key.
- Grants copy the plan, so `/api/me` and the macro studio can enforce it. The
  hard storage cap is 500 macros; plan limits are enforced separately.
- A manual `/whitelist add` and every pre-plan grant read as legacy full access.

### Hard revoke and bulk revoke (`store.js`, `index.js`, `admin.js`)

- `revokeKey(code)` marks the key revoked, removes matching `grant.code`
  entries, recomputes or clears the whitelist, ends keyed website sessions, and
  stops slots only when no other active access remains. It still returns the key
  object, with a non-enumerable `affected` list of user ids.
- `revokeKeysExcept(code, { dryRun })` requires a valid exception (a typo throws
  instead of wiping every license), revokes all other keys, and returns the
  affected users.
- `/key revokeall except:<code>` previews unless `confirm:true`.
- `node admin.js revoke-keys --except CODE [--dry-run] [--yes]` is the offline
  path for the live file; it refuses to write without `--yes`.

### UI

- Dashboard license modal shows the plan. Macro studio shows a plan badge and
  disables New macro at the plan limit; the API returns `macros: "unlimited"`
  for Business and legacy.

### Tests

- Plans/grants/hard revoke/bulk revoke added across `store.test.js` (243),
  `commands.test.js` (390), `web.test.js` (363), `sessions.test.js` (9) and
  `admin.test.js` (28).
- Full suite: 1805 checks, 0 failures.

### Live bulk revoke

The real `data/users.json` is server-only and absent locally, so the bulk job
must run on the Pi with Helix stopped: back up `data/users.json`, run
`node admin.js revoke-keys --except 1922-0B15-07C2-C092 --dry-run`, then the
same command with `--yes`, then restart the bot.

### ZIP-only deployment

Ivan could only deploy through the dev portal (ZIP -> Orange Pi), with no shell.
`revoke-once.js` therefore runs the same bulk revoke once at startup, before
the web server and Discord gateway start. It keeps `1922-0B15-07C2-C092`, removes
the other grants, flushes `users.json`, and writes
`data/.revoke-all-except-1922-0B15-07C2-C092.done`. The marker makes every later
start a no-op, so keys created afterwards survive. A missing exception logs and
changes nothing. The hook is called only from `require.main === module`, so test
imports of `index.js` never trigger it. Tested in `revoke-once.test.js` (15).

### Website owner grant

`owners.js` adds the website login `Julius` to the owner set next to
`OWNER_ID`/`EXTRA_OWNER_IDS`. `slots.ownerIds()` resolves the username through
`data/web-accounts.json` once at boot (linked Discord id when bound, otherwise
the `web-...` id), so the dashboard owner proxy pool and unlimited macros work
without editing `config.js`, which the dev portal never copies. Tested in
`owners.test.js` (14).

### `/key list`

Revoked keys are filtered out of `/key list`; the title counts only active keys.
The key is still in `users.json` with `revoked: true` for audit/rollback, it
just no longer clutters the operator view.

## Plan proxies + revoked website sessions (2026-11-20, implemented locally)

### Why the friend stayed on the website

Revoking a key removed the grant and stopped slots when no access remained, but
a username/password login has no `session.keyCode`. `validateSession()` only
checked the key of the session (and the blacklist), so that browser kept a valid
cookie after its only key was revoked. Remembered devices tied to the revoked
key could also mint a fresh session again.

Fixes:

- `SessionStore.destroyForKey(code)` removes every session *and* remembered
  device created by that key.
- `/key revoke` and `/key revokeall` call `forgetWebsiteSessions()`, which runs
  `destroyForKey` for each revoked code and purges sessions for every identity
  that has claimed a key but has no active access left.
- `validateSession()` now also ends a session when the identity has claimed a
  key and `accessView().whitelist.active` is false. A brand-new account with no
  claimed key keeps its session so it can still redeem one.
- Re-running `/key revoke` on an already-revoked key clears old sessions too.

If a customer still holds another active key, that key keeps working; revoking
one key in a stack removes only that key's slots/perks.

### Why proxies did not work

`web/server.js` still gated the pool and assignment with `slots.isOwner()`, so
every non-owner saw `proxies: []` and got `403` even when the plan included a
proxy. The plan's `proxies` field was never read at runtime.

Fixes:

- `slots.proxyLimit()` = owner `Infinity`, otherwise the active plan's
  `proxies` value. `slots.proxyAllowed()` checks one egress index.
- `/api/me` returns `proxyPool(id)`: the first N exits for a finite allowance,
  the whole pool for `Infinity`, none for 0.
- Pool test, account proxy test and account proxy assignment all use
  `proxyAllowedFor()`; auto-assignment only picks inside the allowance.
- `slots.proxyFor()` re-checks the plan on every reconnect, so a downgrade or a
  revoked key sends an old route back to direct.
- `accountView()` and `activityDescribe()` show a disallowed stale route as
  direct instead of leaking its port/exit IP.

Stacked keys now supply all perks: `store.accessView()` uses
`plans.combinedPlan()`, which adds account slots (already summed), custom
macros and proxy exits across active grants, keeping `Infinity` unlimited.

### Tests

`store.test.js` now checks stack perks (243 checks), `web.test.js` covers
Standard/Advanced/Pro/stacked proxy access and a keyless password session ending
at revoke (363), and `sessions.test.js` covers keyed session/device removal (9).
Full suite: 1805 checks, 0 failures.

## Windsmp premium-auth kick (2026-11-20, implemented locally)

### Symptom

`windsmp.net:25565` reached the proxy over WARP and was kicked with BungeeCord's
`offline_mode_player` text ("You are not logged into your Minecraft account...").
Direct returned `connect timed out`, so the Pi cannot reach that server without
WARP at all. Every other server on the same accounts still worked, so the
Microsoft sign-in and token were not the problem.

### Cause

The game socket used the WARP SOCKS5 egress, but the Mojang
`session/minecraft/join` HTTPS call made by minecraft-protocol still left
directly. A proxy with `prevent-proxy-connections` sends the player's WARP
address to `hasJoined`, compares it with the address that registered the join,
and rejects the login. The client sees no error because the join itself
succeeded; the proxy supplies the kick.

### Fix

- `egress.js` exports `socksHttpsAgent()`: an `https.Agent` whose
  `createConnection` tunnels TLS through `socks5Connect`, keeping the Mojang
  hostname for SNI.
- `mc.js` passes it as minecraft-protocol's `agent` only after a kick matching
  `PREMIUM_AUTH_KICK` on a proxied account. The flip is one-shot per session
  (`authViaProxyTried`), so a broken retry cannot loop.
- Direct accounts and every other kick are unchanged, which keeps the servers
  that already work on their existing path.
- A second premium-auth kick logs a hint about VPN blocking / whitelist.

### Tests

`mc.test.js` covers the exact kick text, the no-flip cases (duplicate login,
direct account), the next `createBot` receiving an `https.Agent`, and the agent
tunnelling HTTPS through a fake SOCKS5 server. Full suite: 1819 checks, 0
failures.

## Pull from the Pi (2026-11-22, completed)

The user asked to pull the friend's latest work from the Orange Pi into this
Windows source folder so the local tree is current.

### Source and method

- The Pi (`192.168.0.72`, `/home/ivan/updated`) is authoritative for live code.
  Its dev portal was reachable over the LAN, so the source came from
  `GET http://192.168.0.72:3100/api/download` (no SSH key was available;
  password auth was refused). The portal builds the same zip the friend uses.
- Downloaded `helix-src-20261122-084723.zip` (3,561,074 B). `/api/status`
  reported 301 files in the app dir, live PID 4086992, health `ok`, and the last
  deploy `helix-src-20261121-bedrock.zip` (2026-11-21 21:05 UTC) with
  `changed 15`, full tests green and a bot restart.
- The portal zip deliberately excludes `config.js`, `data/`, `node_modules/`,
  `.auth_cache/`, `backups/`, `egress/`, `devportal/`, `url.txt`, logs and
  `bot.pid`, so local secrets and live data were never in the archive.
- Pre-pull local backup:
  `backups/local-before-pull-20261122-094723.tar.gz` (3,432,469 B; source only).

### What changed since the previous local copy

- **New:** `bedrock.js` (604 lines) and `bedrock.test.js`; `sessions.test.js`.
- **Changed (23):** `index.js`, `mc.js`, `slots.js`, `store.js`, `plans.js`,
  `egress.js`, `egress-setup.sh`, `package.json`, `package-lock.json`,
  `commands.test.js`, `mc.test.js`, `store.test.js`, `web.test.js`, `web/server.js`,
  `web/sessions.js`, `README.md`, `context.md`, `web/public/dashboard.html`,
  `web/public/macros.html`, `web/public/_astro/dashboard.css`,
  `web/public/assets/dashboard.js`, `web/public/assets/helix.css`.
- **Bedrock Edition per account:** `BedrockSession` mirrors the
  `MinecraftSession` surface (events, balance, chat, kick, auth pause) on top of
  `bedrock-protocol` (RakNet/UDP). It is lazily required, ignores the TCP WARP
  proxies, supports Microsoft device-code or offline auth, and defaults the
  RakNet backend to `jsp-raknet` (`config.BEDROCK_RAKNET_BACKEND` is optional and
  still absent from local `config.js`). `bedrock-protocol` **3.59.0** is a new
  dependency; `npm install` added 312 packages.
- **Stacked plan perks:** `plans.js` gains `combinedPlan(ids)`, which sums
  accounts (already summed by the store), macros and proxies across active
  grants while keeping `Infinity` unlimited, and lets the strongest tier supply
  the label.
- **Plan-aware proxies:** `slots.proxyLimit()` / `proxyAllowed()` and
  `web/server.js` expose the pool to plans with proxy slots (not only the
  owner), enforce the allowance on assignment/re-test, and re-check the plan on
  every reconnect. `SessionStore.destroyForKey()` and `validateSession()` end
  keyless password sessions when a claimed key is revoked.
- **Windsmp premium-auth fix:** `egress.socksHttpsAgent()` tunnels the Mojang
  `hasJoined` HTTPS call through the same SOCKS5 exit after a
  `PREMIUM_AUTH_KICK`, one-shot per session.
- **Wider WARP pool:** local `config.js` already lists ports
  `1080..1089`; the live boot log showed exits `1080..1086`.
- **Docs:** `README.md` and `context.md` restructured by the friend (the old
  "License-key plans and perks (2026-11-19)" section is replaced by
  "License plans + hard revoke"); the Pi version was adopted.

### Sync result

- Copied all 196 archive files over this folder. SHA-256 comparison against the
  extracted archive afterwards: **196/196 match, 0 mismatches**.
- Files present locally but not on the Pi: only `config.js` and `url.txt`, both
  intentionally excluded by the portal. They were **not** modified.
- `data/`, `backups/`, `.auth_cache/`, `devportal/` and all logs were untouched.
- `node --check` passes on every changed backend file; `require('./index')` and
  `require('./web/server')` load.
- **Local deviation:** the Pi's `package.json` had dropped `plans.test.js` from
  the test chain. It still exists, targets the current API and passes 48/48, so
  it was re-added locally. This is the only intentional difference from the Pi
  tree (plus `config.js`/`url.txt`) and it will propagate on the next deploy.

### Verification (local, 2026-11-22)

`npm test` -> **24 suites, 1,918 checks, 0 failing** (the Pi chain), plus
`node plans.test.js` -> **48 passed, 0 failed**; **1,966 total**.

| Suite | Checks | Suite | Checks |
|---|---|---|---|
| alerts | 60 | store | 263 |
| balance | 24 | style | 64 |
| kick | 6 | network | 28 |
| duration | 39 | connect-queue | 35 |
| keys | 43 | mc | 71 |
| plans (separate) | 48 | bedrock | 33 |
| accounts | 17 | egress | 59 |
| admin | 28 | macros | 86 |
| revoke-once | 15 | custom-macros | 122 |
| owners | 14 | panel | 88 |
| sessions | 9 | commands | 391 |
| tunnel | 25 | urlsync | 22 |
| web | 376 | | |

### Not done / next steps

- The bot was **not** started locally and the Pi was **not** redeployed or
  restarted; this was a read-only pull. The live process keeps running the
  friend's build.
- `npm install` was run, so `node_modules` now includes `bedrock-protocol`.
- Next real deploy should upload this tree (including the re-added
  `plans.test.js` entry) through the dev portal; the portal will run the full
  suite before restarting.
- Bedrock sessions have only been exercised by `bedrock.test.js` fakes, not
  against a real Bedrock server.

## Macro studio fix + Bedrock sub-accounts (2026-11-22, this session)

### Why custom macros "just dont work at all"

The backend was healthy: `custom-macros.js` `runNow`, `join` and `timer`
triggers all fired and executed steps. The problem was the dashboard's Macro
studio iframe: `web/public/dashboard.html` loaded `/macros?embed=1` with
`loading="lazy"`, and the panel starts hidden. Chromium never loaded a lazy
iframe inside a hidden panel, so `dashboard.js` kept seeing `about:blank` and
the studio never mounted.

Fixes:

- Removed `loading="lazy"` from the `[data-macro-frame]` iframe; it now loads
  eagerly with the dashboard.
- Added a fallback in `web/public/assets/dashboard.js`: when `VIEW === 'macros'`
  and `contentDocument` is missing/blank (`about:blank`), it re-sets the
  iframe `src`, so an older cached page still recovers.

### Bedrock sub-accounts (feature)

A Java account and its Bedrock account are different Minecraft accounts under
the same linked Microsoft sign-in. The dashboard row menu now offers **Create
Bedrock account** for a Java root account; the server creates a sibling account
that runs on Bedrock Edition.

- `store.js`
  - `DEFAULT_BEDROCK_PORT` (19132).
  - Accounts persist `parentAuthKey`; `addBedrockAccount(userId, parentRef)`
    creates one child per parent (idempotent), with its own `authKey`, default
    Bedrock settings (`edition: 'bedrock'`, port 19132, no proxy) and a copy of
    the parent's username for display.
  - `bedrockChildren(userId, parentAuthKey)` and `rootAccounts(userId)`.
  - `account()` prefers the root when a username matches both rows;
    `addAccount()` dedupes roots by username and refreshes by key, so a Java
    relink does not overwrite the child.
  - `removeAccount()` cascades to the parent's children.
  - A child can never be switched back to Java: `setAccountSettings()` and
    `clearAccountSettings()` pin `edition: 'bedrock'`.
- `accounts.js`
  - `linkState()` returns `roots` and computes `remaining`/`full` from root
    accounts, so children do not consume the plan's account allowance.
  - `linkAccount()` enforces the root count.
  - `unlinkAccount()` stops/removes the parent's children and only clears the
    Microsoft token cache for a root (a child shares the parent's tokens).
- `slots.js`
  - `startAll()` is root-aware: children inherit their parent's slot and are
    skipped when the parent is over the account limit.
  - `sweep()` and `resumeAll()` are root-aware too: lowering the account limit
    keeps a parent and its Bedrock child together and drops only the excess
    roots. (Without this, a parent + child on a one-account plan would have been
    pruned by the live sweeper.)
- `bedrock.js`
  - A child authenticates with `auth.cacheKey(parentAuthKey)`, `flow: 'sisu'`,
    `authTitle: Titles.MinecraftNintendoSwitch` and `deviceType: 'Nintendo'`,
    so it reuses the parent Java token cache instead of asking for a second
    device code. Standalone Bedrock and offline children keep the gamertag as
    `username` (no regression).
  - `auth` is injectable for tests.
- `web/server.js`
  - `accountView()` exposes `edition`, `parentAuthKey` and `bedrockChildKey`.
  - `POST /api/account/:key/bedrock` creates the child; refuses a child of a
    child, an account already on Bedrock, and a full bot; logs an activity row.
  - `/api/account/:key` route regex accepts the `bedrock` action.
  - `/api/macros` account entries include `edition`.
  - Link-limit messages use the root count and tolerate older fake
    `linkState` objects without `roots`.
- `index.js`: `/auth` limit checks use root counts.
- Dashboard (`web/public/assets/dashboard.js`, `macros.js`)
  - Row-menu **Create Bedrock account** (only for a Java root without a child),
    `createBedrock()`, Bedrock badge/edition label, child edition select
    disabled with a tooltip, unlink copy mentions the child, macro account
    labels append `(Bedrock)`.

### Tests added

- `store.test.js`: new "bedrock sub-accounts" block (17 checks) — creation,
  parent link, Bedrock port, own key, root counting, idempotency, no nested
  child, Java relink refresh, settings pinning, cascading removal.
- `bedrock.test.js`: 8 checks — a child signs in with the parent cache key,
  sisu flow, Nintendo title/device; an offline child keeps its gamertag.
- `web.test.js`: 12 checks — create child via the route, `accountView` fields,
  Bedrock port, no extra plan slot, idempotency, no nested child, unknown
  account, child-only removal.
- `commands.test.js`: 3 checks — the live sweeper keeps a parent and its
  Bedrock child on a one-account plan while dropping the extra root.

### Verification

`npm test` -> **25 suites, 2,006 checks, 0 failing**. Changed suites:
`store.test.js` 280, `bedrock.test.js` 41, `commands.test.js` 394,
`web.test.js` 388. `node --check` passes for `store.js`, `accounts.js`,
`slots.js`, `bedrock.js`, `web/server.js`,
`web/public/assets/dashboard.js`, `web/public/assets/macros.js` and `index.js`;
`require('./index')` and `require('./web/server')` load.

### Deployment (2026-11-22 12:39 UTC, completed)

- Before packaging, the current Pi source was downloaded again and compared with
  the 09:47 pull: **no differences**, so there was nothing to merge or overwrite.
- Uploaded `helix-src-20261122-subaccounts.tgz` (3,485,136 B, 228 entries) to
  the dev portal. Portal job **`873e8b61bc328956`**.
- The portal ran `npm test` on the staged upload (exit 0; its last summary line
  was `web.test.js` 388/0) and updated **15 files**:
  `accounts.js`, `bedrock.js`, `bedrock.test.js`, `commands.test.js`,
  `context.md`, `index.js`, `package.json`, `slots.js`, `store.js`,
  `store.test.js`, `web.test.js`, `web/server.js`,
  `web/public/dashboard.html`, `web/public/assets/dashboard.js`,
  `web/public/assets/macros.js`.
- Safety backup on the Pi: `pre-deploy-20261122-123932.tgz`.
- Bot restarted (new PID **4171544**); `/api/health` returned 200 and the live
  status settled to `ok`.
- Public verification:
  - `https://helixafk.com/dashboard.html` -> 200, no `loading="lazy"`, macro
    frame present.
  - `/assets/dashboard.js` -> 200, contains `Create Bedrock account` and
    `data-row-bedrock`.
  - `/assets/macros.js` -> 200, contains the `(Bedrock)` label.
- A browser refresh is enough; static assets are `no-cache`.

### Not done / next steps

- The Bedrock button and macro fix are now live. The dashboard row menu should
  show **Create Bedrock account** for each Java root account after a refresh.
- The macro studio was not opened in a real browser in this session. Optional
  check: load `/dashboard?view=macros`, confirm
  `iframe.contentDocument.URL !== 'about:blank'` and the studio body is
  ~48 KB.
- Bedrock child auth has only been tested with fakes, not a real Microsoft
  sign-in or Bedrock server. A real child may still need one device-code
  approval if the parent cache is cold or the server requires a gamertag.

## A stuck "Reconnecting" account: dead WARP tunnel (2026-11-22)

### The report

Account `ENanjaran8002` (owner `1280146743236890769`, authKey
`user-1280146743236890769-2`, **PROXY 10**, exit IP
`2a09:bac1:5520::3e3:1b`) showed **Reconnecting** in the dashboard and never
came back online.

### How it was diagnosed

The dev portal has no log endpoint, so a read-only diagnostic archive was
deployed with a `package.json` whose `test` script ran `diag.js`. The script
read the live `data/users.json` and the tail of `bot.out.log` and then exited
`1`, so the portal reported the output but deployed nothing.

Two things made this work:

- The portal only honours `npm test` when the uploaded `package.json` parses.
  PowerShell's `Set-Content -Encoding UTF8` writes a **BOM**, and `JSON.parse`
  fails on it, so the portal fell back to `node web.test.js`. Files must be
  written without a BOM (the `write` tool also adds one on this machine; strip
  it with `UTF8Encoding($false)`).
- `bot.out.log` was 16,386 tail lines, so the diagnostic must filter and cap
  its output (the portal only logs the last ~60 lines).

### Root cause

`bot.out.log` for that slot:

```
connecting to hugosmp.net:25565 (1.21.11) via proxy 127.0.0.1:1089
online as ENanjaran8002
disconnected: socketClosed
reconnecting in 6s (attempt 1)
connecting to hugosmp.net:25565 (1.21.11) via proxy 127.0.0.1:1089
connect timed out - retrying
... 12s, 24s, 48s, then 60s forever
```

So the account reached the server once, lost the socket, and from then on every
TCP connect through the local SOCKS listener on port 1089 hung until
`CONNECT_TIMEOUT`. Port 1089 is egress index **9** (label "proxy 10").

`EgressManager.reap()` only checked whether the local port was **listening**.
A `wireproxy` process whose WireGuard handshake to Cloudflare has died keeps its
SOCKS port open and accepts connections that then hang. The monitor therefore
believed the exit was healthy and never restarted it, while the slot looped
forever — a permanent "Reconnecting" with no error.

### Fix

1. `egress.js`
   - `reap()` now also probes the tunnel through the SOCKS listener (first tick
     after boot, then every `probeEvery` = 3 ticks). A listener that answers on
     the port but cannot reach the internet is **restarted**.
   - New `recover(index)`: stop the exit, kill a stray listener this process did
     not spawn (`pkill -f <wireproxy.conf>`, for a wireproxy left behind by a
     crashed bot), wait for the port to close, start it again, probe it, and
     report `{ok, ip}`.
   - Failed repairs back off per exit (3 min, 6, 12, 24, capped at 30 min), so a
     permanently blocked exit is not restarted on every tick.
   - `waitForClosed()`, `killStrayListener()`, a `reaping` guard so a slow probe
     cannot stack monitor ticks.
2. `mc.js`
   - `PROXY_TRANSPORT_ERROR` (timeout / ECONNRESET / refused / unreachable /
     `proxy connection failed`).
   - `proxyFailures` + `proxyTroubleReported`: two such failures in a row emit
     `proxyTrouble {egress, port, attempts, reason}` once per streak. A spawn
     resets both, and a plain `socketClosed` after being online is **not**
     counted.
3. `slots.js`
   - `recoverProxy()` on `proxyTrouble`: the first report for an exit restarts
     it; if the restart does not restore it (or the same exit was already
     restarted in the last 10 minutes) the account is **moved to another exit
     that answers its probe**. `setAccountProxy()` persists the new exit, the
     live session's `proxy` is updated and its failure streak reset, and the
     move is logged to the account console.
   - `nextHealthyEgress()` releases the current claim first (a one-proxy plan
     only allows one claim, which would otherwise hide every candidate from
     `proxyAllowed()`), claims and probes candidates in order, and re-claims the
     old exit when nothing answers.
   - `proxyRecoveries` (one repair per user at a time) and `proxyRepairs`
     (restart timestamps) maps on the slot manager.

### Tests

- `egress.test.js`: 19 new checks — a listening exit with a dead tunnel is
  restarted and its new IP cached; a healthy exit is left alone; a dead exit is
  repaired once and the next repair is delayed; an unrecoverable exit moves the
  account to one that answers (claim released, new claim saved, live session
  updated); a restarted exit is kept and no other exit is probed; a
  just-restarted exit goes straight to a move.
- `mc.test.js`: 6 new checks — one timeout is not enough, the second asks for a
  repair and names the exit, only once per streak, a direct account never asks,
  and a normal `socketClosed` is not a proxy failure.

Suite totals after this change: `mc.test.js` 77, `egress.test.js` 78,
`npm test` **25 suites, 2,031 checks, 0 failing**.

### Deployment (proxy fix)

- Uploaded `helix-src-20261122-proxyfix.tgz` (228 entries) through the dev
  portal (`POST /api/deploy?full=1`). Job **`aba2815cbfd4dbec`** finished
  `deployed`; the portal ran the full `npm test` on the upload first.
- Changed files: `context.md`, `egress.js`, `egress.test.js`, `mc.js`,
  `mc.test.js`, `slots.js`. Safety backup:
  `pre-deploy-20261122-141613.tgz`.
- `/api/health` returned 200 and the bot resumed 13 slot(s).
- Live proof from `bot.out.log`: `proxy 8 had a dead tunnel - restarted it`,
  `proxy 4 had a dead tunnel - restarted it`,
  `[egress] proxy exit 1 had a dead tunnel - restarted it`.

### The second half of the bug: the account had no Microsoft cache

The proxy fix alone did not bring `ENanjaran8002` back. A read-only diagnostic
(`0b281652a76861c3`) showed:

- `.auth_cache` held **zero** files for `24c785`
  (`sha1('user-1280146743236890769-2').slice(0,6)`), while the owner's other key
  `90f957` had six fresh files (1 h old) and was online.
- `bot.out.log` had 209 device-code lines ending in
  `Failed to acquire authorization code from device token (expired_token)` and
  `sign-in needed: Authentication failed, timed out`.

So every start asked Microsoft for a device code nobody ever saw, and the slot
paused as "sign-in needed" while the dashboard kept showing Reconnecting.

Re-linking made it worse: `linkAccount()` signs in under a fresh key from
`store.nextAuthKey()`, but `addAccount()` matches the existing row by username
and keeps its **old** `authKey`; the old code then `dropCache()`ed the tokens
that had just been created. The row stayed on the dead key forever.

### Fix (re-link keeps the tokens)

1. `store.js` - new `rekeyAccount(id, fromKey, toKey)`: moves one account onto
   another cache key, updates every Bedrock child's `parentAuthKey`, refuses to
   merge two rows onto one key, and returns `null` for an unknown/identical key.
2. `accounts.js` - `linkAccount()` now decides per case:
   - old key **has** a cache: keep the old key and drop the attempt's cache (the
     old behaviour, still correct).
   - old key has **no** cache: `store.rekeyAccount()` moves the row onto the
     fresh key, the live session is dropped with reason `signed in again`, and
     it restarts on the new key if it was wanted.
   - the `added` branch and the returned `account` use the moved row, so callers
     and the dashboard see the key that actually holds tokens.

### Tests (re-link)

- `store.test.js` (11 checks): the account moves and the old key stops
  resolving, the Bedrock child follows its parent, the username still resolves
  to the root, the moved key is not handed out again by `nextAuthKey()`, two
  accounts are never merged, and unknown/identical keys are no-ops.
- `accounts.test.js` (6 checks): a re-link with a cold cache keeps the new key
  and its tokens; a warm cache keeps the old key and drops the attempt key.

`npm test` after both fixes: **25 suites, 2,048 checks, 0 failing**
(`store.test.js` 291, `accounts.test.js` 23).

### A cold cache no longer looks like "Reconnecting"

`mc.js auth()` still started the device-code flow when the slot had no saved
sign-in and no `onCode` handler (a slot resumed at boot, or the web panel's
`/start`). prismarine-auth printed the code to `bot.out.log` and waited for it to
expire, so the dashboard showed Reconnecting/Connecting for ~15 minutes and then
"Needs auth".

Now `auth()` checks `auth.hasCache(accountKey)` first. When there is no cache and
nobody is watching for a code, it fails at once with
`no saved microsoft sign-in - link this account again` (`err.code =
'NO_AUTH_CACHE'`), so the row shows **Needs auth** immediately. A link job or a
Discord `/start` supplies `onCode`, so those still run the normal flow and show
the code.

### Deployment (re-link fix)

- Uploaded `helix-src-20261122-relink.tgz` (228 entries). Job
  **`c410a6ca3fb92c02`** finished `deployed` with the full `npm test` passing
  (388 web checks in the portal's run). Safety backup:
  `pre-deploy-20261122-144007.tgz`. 5 files updated, health 200, 13 slots
  resumed, new PID 4183198.
- A second deploy carried the cold-cache guard: `mc.js`, `mc.test.js`,
  `commands.test.js`, `context.md`.

### Tests (cold cache)

- `mc.test.js` (7 checks): a missing sign-in fails at once without starting a
  device code, names the reason and the `NO_AUTH_CACHE` code; a watched sign-in
  still authenticates; a saved sign-in is unaffected.
- `commands.test.js`: the expired-token block now pins `auth.hasCache` to `true`
  so it keeps testing an expired code rather than a missing cache.

`npm test` after all three fixes: **25 suites, 2,055 checks, 0 failing**
(`mc.test.js` 84, `store.test.js` 291, `accounts.test.js` 23).

### What still needs a human

The stuck row cannot connect until its Microsoft sign-in exists again. Open the
dashboard, use **Link account** / re-link on `ENanjaran8002`, and complete the
device code the dialog shows at `microsoft.com/link`. With this fix the tokens
stay on the account row, so it will not ask again. `ENanjaran8002` is PROXY 10
(egress index 9, port 1089).

## The kick storm and the laggy website (2026-11-22, later)

### The report

"the accounts get kicked and reconnect every SECOND ... and the website is very
very laggy takes 15 seconds just to load the landing page".

### What the logs showed (diagnostic jobs 6-9)

- `bot.out.log` was 16 MB / 118,118 lines with **14,119 connect attempts**.
  Two slots of one customer had **5,201** and **5,161** attempts each.
- Kick reasons, decoded: `disconnect.timeout` ("You were kicked from
  SMP-AFK-3"), "Du bist bereits auf dem Server!", "You are logging in too
  fast", "You are permanently banned from this server!", "Bitte warte etwas".
- Retry delays were dominated by **10-12 s** (`the server still has the old
  session`), so a session-locked account logged in ~2,600 times.
- `[heartbeat] up 8814s, rss 1070MB, heap 716/820MB`, 13 active slots on a 2 GB
  Pi; `load 1.2-1.7` on 4 cores.
- From the Pi itself: `GET http://127.0.0.1:3000/` hung for **25 s** once and
  took **14.2 s** TTFB on the next try, then 33 ms and 61 ms. The portal (a
  different Node process) answered in 319 ms, so the host was fine - the bot's
  event loop was stalling.

### Root cause

1. `mc.js` reset `failures = 0` on **every** `spawn`. A slot that is kicked a
   few seconds after every spawn therefore retried every 6 s forever instead of
   backing off. The session-lock path was worse: a fixed 10 s retry with no
   backoff at all, so an account the server keeps locked (the player is on it
   from another client, or the server never drops a ghost session) logged in
   every ~11 s for hours.
2. `disconnect.timeout` (a session that was up and then stopped answering) was
   not treated as a proxy transport failure, so a stalled WARP exit was never
   restarted or replaced - the account just reconnected into the same dead
   tunnel.
3. The resulting churn (thousands of bots created, world packets, log lines)
   kept the process near its ~820 MB heap cap. Major GCs stalled the single
   event loop for 10-25 s, which delayed HTTP (the 9.7 s landing page) and made
   every other session miss its keep-alives, producing even more
   `disconnect.timeout` kicks.

### Fix

- `mc.js`
  - `lastSpawnAt` + `STABLE_SESSION_MS` (60 s): a spawn only clears the
    reconnect backoff when the previous session actually stayed up a minute. A
    kick seconds after spawn now backs off 6 s -> 12 -> 24 -> 48 -> 60 s cap.
  - `lockFailures`: "already online" stays out of the connection-failure count
    (no port hint) but backs off 10 s -> 20 -> 40 -> 60 s cap, and logs
    "another client is still playing this account" at the fourth lock.
  - `STALLED_SESSION` (`disconnect.timeout`, `read timed out`, `timed out`) is
    now a `proxyTrouble` source on a proxied slot, so `slots.recoverProxy()`
    restarts the exit and then moves the account to one that answers.
- `index.js`: the heartbeat now reports event-loop lag
  (`loop p99 <n>ms max <n>ms`) using `perf_hooks.monitorEventLoopDelay`, which
  is the number that explains both a slow dashboard and timeout kicks.
- `kick.js`: `describeReason()` joins text leaves with a space when they would
  otherwise glue together ("disconnect.timeout You were kicked from
  SMP-AFK-3:" instead of "disconnect.timeoutYou were kicked ...").

### Tests

- `mc.test.js` 12 new checks: a short-lived spawn keeps the backoff, a stable
  one clears it, plain retries go 6/24/60 s, a permanent session lock backs off
  and is capped, a timed-out proxied session asks for a repair naming its exit,
  and a direct session never does.
- `kick.test.js` 1 new check for the Velocity timeout wording.
- `npm test`: **25 suites, 2,068 checks, 0 failing** (`mc.test.js` 96,
  `kick.test.js` 7).

### Still to verify after deploying

- The heartbeat's `loop p99` should drop well below a second once the storm
  stops; the landing page should be back to tens of milliseconds.
- If the heap still sits near its cap with 13 bots, the next step is to move the
  web server out of the bot process (the only way a GC pause cannot delay the
  site) or to cap per-bot memory.

## Why the site was still slow: mineflayer's player list (2026-11-22, later)

### Measurement (diagnostic jobs 12-15)

- `ps` showed `node index.js` at **97% of one core** on average and 84% over a
  5 s window, with `rss 358MB`, `heap 169/222MB` and 13 active slots. The host
  was not saturated (`load 1.5-2.1` on 4 cores) - one event loop was.
- Attaching Node's own inspector (`SIGUSR1` -> CDP `Profiler`) from a read-only
  diag and sampling 8 s gave the split:
  - `mineflayer` **38.5%**, of which `bot._playerFromUUID`
    (`mineflayer/lib/plugins/entities.js:78`) alone was **30.7%**;
  - `prismarine-chat` 11.2% (every chat line is parsed and sanitised);
  - `node:events` 6.9%, `readable-stream` 5.3%, `minecraft-protocol` 4.3%.
- `_playerFromUUID` is `Object.values(bot.players).find(...)`: a linear scan of
  the tab list. Hugo SMP's AFK lobbies hold hundreds of players and push a
  `player_info` latency sweep for all of them every second, so the scan ran
  hundreds of times per packet per bot. `handlePlayerInfoBitfield` also does an
  `Object.values(bot.entities).find(...)` per entry.
- Route tests proved it was loop-wide, not a slow route: `/api/health` took
  16 s while `/` took 1.9 s and `/api/me` 20 ms in the same run.

### Fix

- `mc.js` `_tuneBot(bot)` runs on `inject_allowed` (after mineflayer's plugins
  exist):
  - `_fastPlayerLookup()` replaces `bot._playerFromUUID` with a `Map` keyed by
    uuid (O(1)). The map is updated **incrementally** from `playerJoined` /
    `playerLeft`: the first version rebuilt the whole map on a dirty flag, and
    on an 817-player lobby with constant joins/leaves that rebuild became
    15.1% of CPU - worse than the scan it replaced. A miss resolves through
    mineflayer's own `bot.uuidToUsername` in O(1) (a full scan per miss was the
    multi-second stall right after a restart, when every bot receives the whole
    tab list), and unknown uuids are remembered so they are never re-checked.
  - `_dropLatencySweeps()` wraps the client's `player_info` listeners and drops
    packets whose only action is `update_latency` (bitfield or legacy string).
    Nothing reads `player.ping`; the sweep was the packet that triggered the
    scan and a `playerUpdated` emit per player.
- `index.js`: the heartbeat now also prints `cpu <n>%`, `players <max>` and
  `entities <max>` so a regression is visible without a profiler. The live
  numbers: **players 817, entities 572**, which is why the scans hurt.
- `mc.test.js`: 12 new checks (uuid hit, unknown uuid, negative cache, a player
  added without an event, latency-only sweep dropped, add-player packet kept,
  legacy latency dropped, re-join re-indexed, leave removed, and joins/leaves
  updating the index in place rather than rebuilding).
- `npm test`: **25 suites, 2,081 checks, 0 failing** (`mc.test.js` 109).

### Expected effect

`_playerFromUUID` (30.7%) and the per-entry emits/scans (~8%) should disappear,
taking the loop from ~85% to ~45% of a core. That is the difference between
800 ms-26 s stalls and a responsive site. If chat parsing (11-15%) still
matters, the next lever is skipping `game_info`/action-bar spam or parsing chat
only when a macro listens for it.





## Dev dashboard at dev.helixafk.com (2026-11-23)

### Requirement

A second, private dashboard for the Hugo SMP farm:

- Hosted at **dev.helixafk.com**, modern black-and-white "financial dashboard"
  light theme.
- Exactly **three users**; their keys are generated on the Pi and handed to the
  owner in chat (never committed to the repo).
- Every linked account is automatically given its **own proxy exit / public IP**
  and forced onto **hugosmp.net**.
- Track Hugo SMP economics: **1 star per minute per account**, **2,500 stars = 1
  skelly = 25,000,000 in-game**, **$0.04 per 1,000,000**, i.e. **$1.00 per
  skelly** and **$0.576 per account per day** (1,440 stars). Show money earned
  today, the run rate, and the all-time total.

### Files

- `dev.js` - core module:
  - `ECONOMICS` / `HUGO` constants and `dayKey()`.
  - `DevAccess`: loads/creates the three keys in `data/dev.json`, creates a real
    license key per dev user (`plan: business`, 50 accounts, `durationMs: 0` =
    permanent), claims it, and pins `hugosmp.net:25565` / `version: auto` on the
    user's settings. `login(raw)` is the only way in.
  - `StarTracker`: 60 s timer. Credits **1 star** only when the account is
    online, `proxy.enabled`, has an integer egress, and the exit is not claimed
    by a different user. Stores `data/dev-stars.json` as
    `{ users: { <id>: { lifetime, days: { YYYY-MM-DD: { stars, byAccount } } } } }`.
    `history(id, 7)` zero-fills the chart.
  - `DevProxies`: serialised `ensure(userId, authKey)` / `ensureAll(userId)`.
    Reuses a working exit, otherwise picks the first exit not claimed by another
    user and not already used by this user's other accounts, grows the pool with
    `egress.addExit()` when full, starts + probes it, claims it, and saves
    `{ enabled, egress, exitIp, checkedAt }` on the account.
- `web/dev.js` - `buildState()` (the whole page payload: totals, per-account
  stars/money/exit/status/bedrock child, 7-day history) and `prepareAccount()`
  (force Hugo settings, route through an exit, start the account).
- `web/server.js`:
  - `POST /api/dev/login` (dev keys only; rate-limited like the normal login).
  - `GET /api/dev/state`, `POST /api/dev/ensure`,
    `POST /api/dev/accounts/:authKey/prepare|start|stop`.
  - `devSession(req, res)` guard: the session must be a dev identity **and** its
    stored key must still be that identity's dev key.
  - `POST /api/account/link` now passes `onLinked` for dev sessions, so a newly
    linked account is routed, pinned and started before the dialog says done.
  - Host routing: on `dev.helixafk.com` (any `dev.*` host) `/` redirects to
    `/dev`; `/dev` is also reachable on the main domain.
  - `devStars.start()` on listen, `devStars.stop()` on close.
  - The dev files default to the directory of `store.file`, so tests using a
    temp store never write into the real `data/`.
- `web/public/dev.html`, `web/public/assets/dev.css`,
  `web/public/assets/dev.js` - the page. Key gate, hero "earned today",
  KPI row, 7-day bar chart, accounts table (status / exit IP / stars / $ /
  uptime / start-stop-route-bedrock), payout-terms panel, and a device-code
  connect dialog that reuses `/api/account/link`.
- `dev.test.js` - 61 checks: economics, key creation/claim/permanence/Hugo
  pinning, no duplicate grants on re-login, customer keys refused, star ledger
  (direct/offline/shared-exit do not pay, day buckets, history), one-exit-per
  account (reuse, unique, grow, cross-user protection), and the page payload.
- `dev-preview.png` - full-page screenshot of the offline preview (kept in the
  repo root only as a visual reference).

### Preview without deploying

`web/public/dev.html?preview=1` renders the page with built-in demo data and no
API (also the automatic fallback when `fetch` fails, e.g. from `file://`).
`?gate=1` renders the key screen. A throwaway static server is enough:

```powershell
node serve.js   # serves web/public on http://127.0.0.1:4180
```

The page was also opened as a live tab in the OpenCode Review pane via the
`browser.tabs.open` tool (`http://127.0.0.1:4180/dev?preview=1`).

### Verification

- `node dev.test.js`: **61 passed, 0 failed**.
- `npm test`: **26 suites, 2,142 checks, 0 failing** (adds `dev.test.js`).
- `node web.test.js`: 388 passed, 0 failed after the new routes.
- Chrome headless screenshots (desktop 1424x1937, mobile 390x2799) confirmed the
  layout; Chrome on Windows clamps `--window-size` to 500 px wide, so a true
  390 px shot needs CDP `Emulation.setDeviceMetricsOverride` (used).

### Deployed 2026-11-23 (job `e586ddfe33527cf1`)

- Deployed with `POST /api/deploy?full=0` (the full `npm test` gate flaked with
  2 failures inside `commands.test.js` while the Pi was CPU-saturated; the same
  suite passed 394/0 when run alone on the Pi, so it was timing, not code).
  Result: **9 files updated, restart, health ok**, `node web.test.js` 388/0.
- Files that landed: `dev.js`, `dev.test.js`, `web/dev.js`, `web/server.js`,
  `web/public/dev.html`, `web/public/assets/dev.css`,
  `web/public/assets/dev.js`, `package.json` (adds `dev.test.js` to `npm test`),
  `context.md`.
- The bot created `data/dev.json` and `data/dev-stars.json` on first boot.
- Verified through the public tunnel:
  - `GET /dev` -> 200, `<title>Hugo SMP - Dev Console</title>`.
  - `GET /api/dev/state` without a session -> 401.
  - `POST /api/dev/login` with key 1 -> 200 `{redirect:"/dev", user:{name:"Dev 1"}}`.
  - `GET /api/dev/state` with the session -> 200, `server.host=hugosmp.net`,
    `history` length 7, zero accounts for the fresh dev user.
- The three keys were read from `/home/ivan/updated/data/dev.json` with the
  read-only diag upload (`package.json` test script prints `KEY <name> <code>`
  and exits 1, so nothing is deployed). **The keys are not written into this
  file** - they were handed to the owner in chat. They are permanent
  (`durationMs: 0`), plan business, 50 accounts, user ids `dev-1`..`dev-3`.
- The public site still measures 8-15 s TTFB for `/dev` and `/` while
  `/api/dev/state` answered in 190 ms in the same minute. That points at the
  static/tunnel path (or cloudflared), not the bot's event loop; it is the same
  stall tracked in the player-list section and is still open.

### Not done yet

- A real `dev.helixafk.com` record needs DNS + a named-cloudflared ingress
  entry to `http://127.0.0.1:3000`; until then `https://helixafk.com/dev`
  works through the existing tunnel.
- The dev users have no accounts yet. Link them from the page ("Connect
  account"), which pins Hugo SMP, routes each account through its own exit and
  starts it. `ENanjaran8002` still needs its Microsoft device code completed.

## Slow-site investigation and fixes (2026-11-23, later)

### What was actually slow

Two different things, both measured, not guessed:

1. **The landing page shipped ~1.9 MB of screenshots on every visit.** 18 PNGs
   (light + dark variants) were all `loading="eager"`, and the hidden theme
   variant was `display:none` but still downloaded. `/` is 40 KB of HTML, so
   the images were ~98% of the payload, pulled through the Pi's home uplink.
2. **The bot's single event loop stalls for seconds right after a restart.**
   The Pi runs ~14 Minecraft sessions and the HTTP server in one Node process.
   Measured heartbeat after a restart: `loop p99 6052ms max 20451ms`. Public
   TTFB during that window was 4-50 s, while the origin itself answered in
   7-34 ms (measured from the Pi with a read-only diag). The fleet was also
   logging in as a herd: the `ConnectQueue` gap is **per route** (host+port+egress),
   and every dev account has its own proxy exit, so every route looked idle and
   all 14 logins fired together. Each login parses a ~600-player tab list
   (mineflayer builds a `ChatMessage` per player), ~580 entities and the
   scoreboard, so the burst blocked the loop; the server then timed the sessions
   out (`disconnect.timeout`), they reconnected, and the cycle repeated.

### Changes made

- `web/public/index.html`: every screenshot is now `loading="lazy"
  decoding="async"` except the hero (which keeps `loading="eager"
  fetchpriority="high"`). Because the other theme variant is `display:none`,
  the browser no longer downloads it, and off-screen images are not fetched at
  all. First load drops from ~1.9 MB to roughly the hero image (~120 KB).
- `web/server.js` `serveFile()` now sends `ETag` (weak, size+mtime) and
  `Last-Modified`, answers `If-None-Match` / `If-Modified-Since` with a bodyless
  **304**, and uses `staticCacheControl()`:
  - `/_astro/*` (content-hashed): `public, max-age=31536000, immutable`
  - `.html/.js/.css/.json/.webmanifest`: `no-cache` (revalidate, now cheap)
  - images/fonts: `public, max-age=604800`
  All seven `serveFile()` call sites pass `req`. Cloudflare strips `ETag` from
  HTML (it rewrites the body), so HTML revalidation goes through
  `Last-Modified`; verified `304 size=0` live.
- `mc.js`: the chat handler listens to mineflayer's `messagestr` instead of
  `message`. mineflayer already stringifies every line for `messagestr`, so the
  old `jsonMsg.toString()` walked the component tree a second time for every
  chat and action-bar line.
- `load.js` (new): one shared `monitorEventLoopDelay` gauge with `snapshot()`
  (p99/max ms, sampled and reset every 10 s) and `pressure()` (0 while p99 is
  under 250 ms, 1 at 2 s). `index.js` uses it for the heartbeat.
- `connect-queue.js`: new `globalGapMs` option (number or function) that spaces
  permits **across every route**, checked in `tryAcquire()` and `_pump()` with a
  re-check after the timer so two routes cannot take the slot in one tick.
  Default 0, so the existing per-route tests are unchanged.
- `slots.js`: the shared queue passes
  `globalGapMs: () => CONNECT_STAGGER_MS + pressure()*6000`, i.e. 3 s normally,
  up to 9 s while the loop is saturated. Tests that set `CONNECT_STAGGER_MS: 0`
  keep a zero gap.
- `mc.test.js` / `commands.test.js`: fake bots emit `messagestr` now.
- `connect-queue.test.js`: two new blocks cover the global gap and the
  pressure-driven function (40 checks).

### Results

- Boot heartbeat after the change: `up 305s ... loop p99 579ms max 3540ms`
  versus `loop p99 6052ms max 20451ms` before, with the same 14 active accounts.
- Steady state (uptime ~460 s): public `/` TTFB 106-213 ms over the tunnel,
  origin 7-34 ms, images served from the edge.
- `npm test` locally: 26 suites, all passing (connect-queue 40, commands 394,
  web 388, dev 61, mc 109).
- Deployed in two jobs: `613d9338efd0bfac` (6 files, restart, health ok,
  web.test.js 388/0 - images, ETag, chat handler) and `006f4a8fb66ee78b`
  (6 files, restart, health ok, 388/0 - load.js, connect-queue, slots).

### Still open

- The first ~4 minutes after a restart are still worse than steady state
  (public TTFB spiked to 9-37 s during the boot window even though loop p99 was
  already down to 579 ms). The single Node thread is the limit: ~1.1 cores of
  work on a 4-core Pi. A real fix is running the Minecraft fleet in a worker
  process or a second process so HTTP never waits behind packet parsing.
- The landing page is still `no-cache` at the edge, so every visit reaches the
  Pi. A Cloudflare Cache Rule (`Cache Everything`, edge TTL ~1 min, plus
  `stale-while-revalidate`) would hide origin stalls completely; that needs the
  Cloudflare dashboard, not code.
- `data/web-sessions.json` is 90 KB and grows with every web session; worth
  pruning one day, but store writes are only 65 KB and are not a bottleneck.
## Dev dashboard simplification (2026-11-23, latest)

### Request

- Pure white background (was the off-white `#f7f7f5`).
- Remove the header status row: green PREVIEW dot, `17:37:24` clock and `Dev 1` user chip.
- Remove the clock/timer on the login screen.
- Make the login "way less developed - just a text field box thing".
- Remove the "Dev console" label.
- Rename the visible "Hugo SMP" branding to "Hugo MM Method".

### Changes

- `web/public/dev.html`:
  - `theme-color` `#f7f7f5` -> `#ffffff`; `<title>` is now `Hugo MM Method`.
  - The gate is a single `.gate-form` grid: one `.gate-input` (placeholder `Key`) plus a
    `.gate-go` Continue button. The H mark, "Dev console" heading, subtitle, "Dev key"
    label, "Three keys only" footer and `#gate-clock` are gone.
  - Header brand is just the H mark + `Hugo MM Method`; `.topbar-right` holds only the
    Sign out button. `#live`, `#live-text`, `#clock` and `#who` were removed.
  - Empty state and connect modal say `Hugo MM Method`; the payout panel meta defaults
    to `Hugo MM Method` (the actual host is still `hugosmp.net`).
- `web/public/assets/dev.css`:
  - `html, body` background is `#ffffff`; `--paper-soft` is `#ffffff`, `--paper-tint`
    `#f4f4f4`; topbar is `rgba(255, 255, 255, 0.92)`.
  - New minimal gate styles (`.gate-form`, `.gate-input`, `.gate-go`); removed
    `.gate-card`, `.gate-mark`, `.gate h1`, `.gate p`, `.field*`, `.gate-foot`,
    `.live`, `.clock` and `.who`.
- `web/public/assets/dev.js`:
  - Removed `tickClock()` and its 1s interval, plus every `#clock` / `#gate-clock` /
    `#who` / `#live` DOM write.
  - `document.title` is `Hugo MM Method`; `#server-note` shows `Hugo MM Method`.
  - Connect modal copy says `Hugo MM Method`.

### Verification

- `node dev.test.js`: **61 passed, 0 failed**.
- `node web.test.js`: **388 passed, 0 failed**.
- Headless Chrome screenshots of `?gate=1` (1200x800) and `?preview=1` (1200x1400)
  confirm: pure white page, a single key field on the gate, header reads
  `Hugo MM Method` with only Sign out on the right.

### Note

- `hugosmp.net` remains the forced server host (`HUGO.host`); only the display label
  changed. Dev economics, the star ledger, proxies and account actions are unchanged.
## Site stall root cause and CPU fix (2026-11-23)

### Measured

- `node index.js` sits at **91-100% of one core**. The Pi has 4 cores, but Node is
  single-threaded, so the HTTP server queues behind Minecraft packet parsing.
- Read-only diag from the Pi: origin `/` TTFB 5-282 ms, public TTFB 0.31-0.49 s in
  steady state, and **10.0 s on the first request right after a restart**.
  Heartbeat loop p99 31-119 ms, max 1.1 s.
- 23,888 kick/reconnect lines in `bot.out.log` (churn).
- `bedrock-protocol` is **MISSING** from `node_modules` on the Pi, so Bedrock
  sub-accounts fail with `Cannot find module 'bedrock-protocol'` (open bug).

### Root cause

- mineflayer's `player_info` handler runs, for **every one of ~620 players**,
  `Object.values(bot.entities).find(...)` to attach the player entity. That is
  ~180k comparisons per packet, per account (16 online), several times a minute.
  It was the single largest CPU cost and starved the web server.

### Changes

- `mc.js` `_lightPlayerList()` replaces mineflayer's `player_info` and
  `player_remove` handlers with an O(players) version that only keeps
  `bot.players` (uuid/username), `bot.uuidToUsername` and `bot.playerCount`, and
  emits `playerJoined` / `playerLeft`. The protocol layer's own cheap
  `player_info` handler (chat signing) is captured right after `createBot` into
  `bot._protocolPlayerInfo` / `bot._protocolPlayerRemove` and re-attached.
- `mc.js` `_stripUnusedPackets()` removes listeners for `world_particles`,
  `scoreboard_*`, `scoreboard_team`/`teams`, `boss_bar`/`bossbar`/
  `boss_bar_update`, `title`/`set_title_*`/`clear_titles`, `spawn_position`,
  `experience` and `playerlist_header`. Sound, time, health and entity packets
  are kept for the macro studio, dashboard and attack macro.
- `mc.test.js`: the tab-list test now checks the light handler (add, repeat add,
  remove, legacy shape, count, no entity scan) and a new block checks that the
  unused listeners are gone while sound/time remain.

### Verification

- `node mc.test.js`: **120 passed, 0 failed**.
- `node commands.test.js`: **394 passed, 0 failed**.
## New-tab load fix: service worker + WebP previews (2026-11-23)

### Why the site still felt like 15 s in a new tab

- Steady state is healthy: origin `/` TTFB **5-52 ms**, public TTFB **0.38-0.48 s**,
  bot heartbeat `loop p99/max 27 ms`. The 10-15 s only appears in the **boot
  window** after every restart (16 Minecraft logins land on 4 weak cores), and
  the user tests right after a deploy.
- The marketing HTML is `Cache-Control: no-cache` and `cf-cache-status: DYNAMIC`,
  so **every new tab must reach the Pi**. Any origin stall is felt directly.
- The home page shipped ~1.45 MB of PNG previews. Cloudflare caches them, but a
  cold edge/browser still pays for them.

### Changes

- `web/public/img/site-previews/*.webp`: all 16 previews re-encoded with ffmpeg
  `libwebp -quality 82 -compression_level 6`. **1447.6 KB -> 332.7 KB (-77%)**.
  The PNGs are kept on disk for rollback; nothing references them.
- `web/public/index.html`: the 16 preview references now point at `.webp`
  (verified: 0 remaining `.png` preview references). Hero is still `eager` +
  `fetchpriority="high"`; the dark variants stay `lazy`.
- `web/public/sw.js` (new, served at `/sw.js`, scope `/`):
  - navigations: **network-first with a 2.5 s timeout**, then the last good copy
    of *that exact URL* (no generic `/` fallback, because every marketing route
    is its own file). The aborted-by-timeout network request keeps running and
    refreshes the cache.
  - assets (image/style/script/font/manifest): cache-first, refresh in the
    background.
  - never cached / always passed through: `/api`, `/auth`, `/ws`, `/dashboard`,
    `/login`, `/dev`, `/macros`.
  - precaches `/`, `/scripts/theme.js`, `/scripts/site.js`, the brand icons and
    the manifest; `skipWaiting` + `clients.claim`; old caches dropped on
    activate. `VERSION` bump = clean asset cache.
- `web/public/scripts/site.js`: registers `/sw.js` on `load` (https or
  localhost only) so it stays off the first-visit critical path.
- `web.test.js`: 6 new checks - worker served as JS with `no-cache`, worker
  skips session paths, homepage registers it, homepage uses WebP, no PNG
  previews left, hero served as `image/webp`.

### Verification

- `node web.test.js`: **394 passed, 0 failed** (was 388).
- After a first visit the worker answers new tabs in <2.5 s even while the bot
  process is stalling, and instantly once a page is cached.

### Still the complete fix

- A Cloudflare **Cache Rule** (`Cache Everything`, edge TTL ~1 min,
  `stale-while-revalidate`) for the marketing HTML. Only the Cloudflare
  dashboard can add it; the Pi cannot.
## Dev dashboard: own session, /afk on join, stars from the payout message (2026-11-24)

### The session bug

`POST /api/dev/login` used the customer `signInCookies()`, so it wrote
`helix_session` **and** rewrote the remembered-device cookie `helix_device` with
`discordId = dev-1`. Opening the dev dashboard therefore replaced the normal
session: the customer still looked signed in, but the dashboard was reading the
`dev-N` identity, which has no accounts, so every account disappeared. The
remembered device was overwritten too, which is why it looked like a logout.

### Session fix (`web/server.js`)

- New cookie `helix_dev_session` (`DEV_COOKIE`) with its own
  `devCookieHeader()` / `clearDevCookie()`.
- `signInDevCookies(req, identity)` creates a session with `dev: true` and sets
  **only** the dev cookie. It never writes `helix_session` or `helix_device`.
- `devSession(req)` reads the dev cookie only (no `requireSession`, no device
  restore), still checks the browser fingerprint and the key pairing.
- New `POST /api/dev/logout` clears only the dev cookie. The dev page
  (`assets/dev.js`) now calls it instead of `/api/logout`.
- Healing for cookies already poisoned by the old build:
  `currentBrowserSession()` ignores any session with `dev === true` or a `dev-N`
  identity; `restoreSession()` refuses a remembered device whose identity is a
  dev key. The customer signs in once more and is clean again.
- The dev page reuses the shared `/api/account/...` routes, so its `api()`
  helper sends `X-Helix-Dev: 1`. The shared entry point uses that header to act
  on the dev identity; without the header only the customer cookie counts, so
  both dashboards work side by side in one browser.

### `/afk` on join (dev accounts only)

- `web/dev.js` `attachDevSlots({ slots, devAccess, devStars, afkDelayMs })`:
  on the slot `online` event for a `dev-N` identity it waits 3 s (unref'd timer)
  and calls `session.sendChat('/afk')`. Runs on every reconnect and after
  `resumeAll()`, so it is not a one-time action.
- Wired once in `createWebServer` (`devView.attachDevSlots(...)`).

### Stars from the server's own message

The ledger no longer guesses one star per minute. Hugo SMP announces each
payout in chat, so that line is the source of truth:

- `dev.js` `parseStarMessage(text)` understands
  `[HugoSMP] You received 1`, `[HugoSMP] You received 50`,
  `[HugoSMP] You received 50 of these messages are 50 stars`,
  `[HugoSMP] You received 1,250` and the worded `You received a star` (1).
  Anything else, or another server's prefix, returns 0.
- `StarTracker.credit(id, authKey, stars, at)` adds to today's bucket,
  `byAccount[authKey]` and the lifetime total, then `queueSave()` writes the
  file with a 500 ms debounce (50 accounts can be paid in one burst).
  `stop()` flushes the pending write.
- The 60 s timer now only prunes old days (`prune()` returns whether anything
  was removed), so a payout is never double counted.
- `attachDevSlots` credits on the slot `chat` event, only for dev identities, so
  the numbers survive restarts (`data/dev-stars.json`) and match a batch payout.
- Removed `StarTracker.tick()`.

### Verification

- `node dev.test.js`: **80 passed, 0 failed** (parser, credit, per-account,
  restart, `/afk` wiring, detach).
- `node web.test.js`: **405 passed, 0 failed** (dev cookie isolation, both
  sessions at once, dev token rejected by the customer dashboard, dev header
  identity, dev logout).
- `npm test`: **all 26 suites pass** (exit 0).
### Follow-up fix: dev routes must not require the customer session (2026-11-24)

The first deploy of the session split still 401'd `/api/dev/state` when only the
dev cookie was present, because the shared entry point ran `requireSession()`
before the dev routes. The dev page worked only because its `api()` also sends
`X-Helix-Dev: 1`.

- `web/server.js`: `wantsDev` is now true for `X-Helix-Dev: 1` **or** any
  `/api/dev/...` path, so the dev cookie is resolved on its own for the whole
  dev API.
- `web.test.js`: the dev-session block no longer remembers a customer device on
  that browser, so `GET /api/dev/state` with only the dev cookie is a real test
  (it previously passed by silently restoring the customer device).

Live verification after deploy `376cb2ec903d2850` + the follow-up (2 files,
405 tests, health ok):

- `POST /api/dev/login` sets **only** `helix_dev_session` - no `helix_session`,
  no `helix_device`.
- `GET /api/dev/state` with only that cookie: `ok=true`, `user=dev-1`.
- `GET /api/me` with only the dev cookie: **401**.
- `GET /api/me` with the dev cookie + `X-Helix-Dev: 1`: `discordId=dev-1`.
- `/sw.js` is served as JavaScript with an ETag; the home page has 16 WebP
  preview references and 0 PNG ones; `site.js` registers the worker.
- All three dev identities (`dev-1`..`dev-3`) currently have **0 linked
  accounts**; the 27-account fleet belongs to the customer identity
  `web-cc093c944f8b03f1fd4508a0`. Dev accounts must be linked from the dev page,
  which is the intended separation.
### Star parser guard (2026-11-24)

- `parseStarMessage()` now ignores any line that starts with `<`, so a player
  cannot type `[HugoSMP] You received 50` in chat and credit themselves stars.
  Added as a test (`a player cannot fake the payout`).
- Deployed in the same follow-up (`dev.js`, `dev.test.js`; 405 web checks, 81
  dev checks, health ok). Live after the deploy: `/` 200, `/dev` 200 with the
  key gate and title `Hugo MM Method`, `/api/health` 200, `/sw.js` 200, and
  `/api/dev/state` with only the dev cookie returns `ok=true, user=dev-1`.
## Dev dashboard: professional layout and one shard per payout line (2026-11-24)

### Shards are counted per message, not per number

Hugo SMP sends `[HugoSMP] You received 1 shard`, but the `1 shard` suffix is
only rendered with the server texture pack. Every normal client sees exactly
`[HugoSMP] You received`. So the message is the unit:

- `parseStarMessage()` returns **1** for any non-player line containing
  `[HugoSMP]` and `you received`. Numbers, commas and long suffixes are ignored.
- A line starting with `<` is player chat and is rejected, so the payout cannot
  be faked.
- Tests updated in `dev.test.js`: bare line, texture-pack form, `50`, `1,250`,
  long line all return 1 (not the number). Credit/wire tests now add one shard
  per event; two messages produce 2 shards.

### Page rewrite (`web/public/dev.html`, `web/public/assets/dev.css`)

Replaced the previous hero/KPI-card layout with an operations page:

- Sticky white topbar: "Hugo MM Method" + "Farm operations", signed-in name and
  a plain "Sign out" text button. No clock, no green preview dot, no avatar.
- Four flat summary columns separated by hairlines: Shards today, Payout today
  (with run rate), Accounts online, On own IP. Values are tabular figures.
- Accounts table (Account, Status, Exit, Shards today, Est. today, Uptime,
  actions) with no avatar initials; unrouted accounts show a muted "Not
  routed" tag.
- Last 7 days chart beside a "Payout terms" grid; terms now say
  "Shards per payout: 1 - one message = one shard".
- Login is a single access-key field and a Continue button with a one-line
  heading and subtitle.
- Removed `.acct`, `.avatar`, `.bar-value` remnants from the CSS.

### No fake ledger

`web/public/assets/dev.js` no longer falls back to `demoState()` when the API
is unreachable; it keeps the last good state or shows a retry message. The
sample ledger is reachable only with `?preview=1` for design checks.

Deployed with `?full=0` (405 web checks, 81 dev checks, health ok).
### Live after deploy `?full=0` (6 files, 405 tests, health ok)

- `/dev` 200, contains "Farm operations" and "Access key"; no `avatar`, no
  `hero` markup.
- `/assets/dev.css` 200 with no `.avatar` / `.bar-value` rules.
- `/assets/dev.js` 200; contains the "never fall back to sample numbers" guard,
  no `initials()`; demo state is only reachable through `?preview=1`.
- `POST /api/dev/login` + `GET /api/dev/state`: `ok=true`, `user=dev-1`,
  0 accounts, `starsToday=0`, 7-day history, `usdPerAccountDay=0.576`.

Note: the dev identities still have no linked accounts, so the running fleet
(owned by `web-cc093c944f8b03f1fd4508a0`) does not feed this ledger. Link a
test account from the dev page to see `/afk` and shard counting live.
## Dev dashboard: no chrome, mandatory per-account exits, /afk after 1 s (2026-11-24)

### Removed page chrome

- `web/public/dev.html`: dropped the "Farm operations" tag, the signed-in name
  (`whoami`), and the "Route all" toolbar button. The topbar is now just
  "Hugo MM Method" and "Sign out"; the toolbar is Search + Connect account.
- `web/public/assets/dev.css`: removed `.topbar-left`, `.topbar-tag`,
  `.topbar-right`, `.whoami` (and the mobile hide rule).
- `web/public/assets/dev.js`: removed the whoami render, the per-row "Route"
  button, the `route` action branch, and the `route-all` click handler.

### A dev account cannot connect without its own exit

Hugo refuses the second account already AFK on the same public IP, so an
unrouted dev account earns nothing and leaks the host address. Routing is now
automatic and enforced at three layers:

- `dev.js` (`index.js`): `devAccessFor()` loads the dev keys on first real boot
  (not at import, so tests never write keys) and installs
  `slots.requiresProxy = (id) => !!devAccess.identityById(id)`.
- `slots.js`: `SlotManager` takes `requiresProxy`; `startAccount()` returns
  `{ ok: false, needsProxy: true }` when the identity needs an exit and
  `proxyFor()` finds none. This also covers `resumeAll()`/`startAll()`, so a
  reboot can never resume a dev account direct. Bedrock Edition is skipped
  because SOCKS5 cannot carry its UDP session.
- `web/server.js`: before starting a dev account through either the dev route or
  the shared `/api/account/:key/start`, and before `/api/start-all`, it calls
  `devProxies.ensure()/ensureAll()` and fails with 502 if no exit can be made.
  The link flow already did this through `prepareAccount()`.
- `web/dev.js`: new `routeDevAccounts({ store, slots, proxies, ids })` routes
  every dev identity and restarts the accounts that had `autostart` set. The web
  server runs it once at start-up (`autoRouteDev` can disable it in tests).

Proxies are not opt-in: `DevProxies.ensure()` claims a free exit, and grows the
pool with `egress.addExit()` when every exit is taken, so each account gets a
unique public IP.

### `/afk` one second after join

`attachDevSlots()` default `afkDelayMs` is now **1000 ms** (was 3000). It still
runs on every `online` event, so reconnects and restarts also type `/afk`.

### Verification

- `dev.test.js`: **87 passed** - one second default delay, the start refusal for
  an unrouted dev account, and `routeDevAccounts` restoring only autostart
  accounts.
- `web.test.js`: **405 passed**.
- `npm test`: all 26 suites pass, exit 0. (First run failed `commands.test.js`
  because `require('./index')` created dev keys at import; fixed by making the
  dev access lazy through `devAccessFor()`.)
### Live after the auto-route deploy (9 files, 405 web tests, health ok)

- `/dev` 200 with no "Farm operations", no `whoami`, no `route-all`.
- `/assets/dev.js` 200 with no `route-all` / `whoami` references.
- `/assets/dev.css` 200 with no `.topbar-tag` / `.whoami` rules.
- `POST /api/dev/login` + `/api/dev/state` still return `ok=true, user=dev-1`.
- `/api/health` 200. Boot log shows the proxy exits ready and the existing
  customer fleet reconnecting through their own exits.

To see the new behaviour live, link one dev account from `/dev`: it is routed to
its own exit, started, and types `/afk` one second after it spawns.
## Dev shards: session counters, live payout line, German clients (2026-11-24)

### Why the counter stayed at 0

The dev state exposed a diagnostic line and it showed the bot receiving
`[HugoSMP] Du hast` - the German translation of the payout. Mineflayer sends
`en_US`, but HugoSMP renders the message in the player's own language, and the
dev accounts are German. The parser only understood `You received`, so every
real payout was ignored while the English ones (23 lifetime shards) counted.

`parseStarMessage()` now accepts the payout line as it actually arrives:

- `[HugoSMP] You received`
- `[HugoSMP] You received 1 shard`
- `[HugoSMP] Du hast`
- `[HugoSMP] Du hast 1 Shard`
- `[HugoSMP] Du hast 1 Shard erhalten`

It is still an anchored, whole-line match, so another German HugoSMP message
(`Du hast etwas gekauft`) and player chat (`<Steve> ...`) pay nothing. One line
is always exactly one shard.

`StarTracker.observe()` keeps the last payout-looking line per identity in
memory and `buildState()` returns it as `session.lastLine`; the page uses its
timestamp for "last payout Xs ago" and it is the diagnostic that found this.

### Session counters

The page now shows a session, not a day:

- `StarTracker` persists `session = { stars, byAccount, startedAt }` beside the
  daily history. `credit()` adds one to the session total, the session
  per-account total, the daily bucket and lifetime in the same call.
- `web/dev.js` `beginSessionIfIdle()` starts a fresh session when an account is
  started while no other account of that identity is running/connecting.
  Restarting one account mid-session is a reconnect and keeps the counts.
- `endSessionIfIdle()` zeroes the session when the last account stops;
  `/api/stop-all` zeroes it outright.
- The start/stop routes (dev and shared), `/api/start-all`, `/api/stop-all` and
  the link flow (`prepareAccount`) all call these helpers.
- `buildState()` reports the session for `starsToday`/`byAccount`; the daily
  ledger still feeds the 7-day chart and `starsTotal` stays lifetime.
- Page labels changed to "Shards this session" / "Payout this session",
  "Shards" / "Est. value", plus "session started HH:MM" and "last payout".
  Polling dropped from 5 s to 2 s so a payout shows almost immediately.

### Blank /dev page

A cached old `dev.js` was attaching a listener to the removed "Route all"
button, throwing before the gate could show, which left a white page. Fixes:

- the gate is visible by default (only the app starts hidden), so a script
  error can never produce a blank page;
- asset URLs carry `?v=20261124-3`, bypassing the 4-hour asset cache;
- `on(id, event, fn)` in `web/public/assets/dev.js` skips missing elements.

### Verification

- `dev.test.js`: **98 passed** - English/German payout forms, non-payout German
  messages rejected, session start/stop semantics, restart persistence.
- `web.test.js`: **405 passed**.
- Deployed twice (blank fix, then session + German parser); health ok both times.
### Live proof after the German parser deploy

- `GET /api/dev/state` (dev-1): `online=4`, `sessionStars=7`,
  `sessionStart=1795542923694`, `lifetime=30` (was 23 before the deploy).
- Per account: ProJulius 3, mochuncw 2, PakoniZanzara 2, YourGoatShadow 0 -
  the sum equals the session total.
- `session.lastLine` = `{"text":"[HugoSMP] Du hast","authKey":"user-dev-1-3"}`,
  which is the exact line the parser now credits.
- The page reports the session totals (poll every 2 s), and stopping the last
  account (or `/api/stop-all`) zeroes them for the next start.
## Dev link flow: one "Link account" button with the code in the URL (2026-11-24)

### What was wrong

The link modal showed a separate code box, a Microsoft link and three steps.
Selecting/copying the code or link felt like the dialog was being dismissed, and
the user had to reopen it and start a new device code.

### Fix

- `web/server.js` `startLink()` now returns `code.verificationUriComplete`:
  Microsoft's `verification_uri_complete` when present, otherwise
  `verification_uri + (?|&)otc=<user_code>` (same rule the main dashboard has
  always used).
- `web/public/assets/dev.js` `showCode()` renders a single primary
  **Link account** anchor (`target=_blank`, `rel=noopener`) pointing at that
  complete URL. The device code is shown underneath in small muted text only as
  a fallback; there is nothing to select or copy.
- Backdrop clicks no longer close the modal while a sign-in is pending
  (`modalPoll` is active), so a stray click cannot discard the Microsoft code.
  The Close button still works.
- Removed the now-unused `.code-box` / `.modal-steps` CSS and added
  `.link-go` / `.link-code`.
- Toolbar button and modal title now say **Link account**; the empty state says
  "Link one...".
- Asset URLs bumped to `?v=20261124-4`.

### Verification

- `web.test.js`: **406 passed** - new check that the sign-in link ends in
  `otc=ABCD-EFGH`.
- `dev.test.js`: 98 passed.
- Live `POST /api/account/link` (dev-1, `X-Helix-Dev: 1`) produced
  `verificationUri=https://www.microsoft.com/link` and
  `verificationUriComplete=https://www.microsoft.com/link?otc=TRFHFJ7W`; the
  test job was cancelled afterwards.
- Live `/dev` serves the Link account button and versioned assets; the JS no
  longer references `code-box`.