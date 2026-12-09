# Karata multiplayer

The online version of Karata: a Node.js game server plus the web game screen.

The server holds the deck and every hand, checks every move, and sends each player only their own cards. Phones never see other players' hands, so nobody can cheat by inspecting the app.

## What it does

- **Play with friends:** start a table and get a 4-letter code (no I or O, so it's easy to read out). Friends join with the code or an invite link. The host can add Novice, Regular or Expert bots and set the cards dealt and the turn timer.
- **Quick match:** pairs strangers into a table of 4. If fewer than 4 people arrive within 20 seconds, bots fill the empty seats.
- **Drop-outs:** if a player's connection drops, the AI plays their turns after 4 seconds so the table keeps moving. If they come back, they get their seat and hand back. A player who taps Leave is played by the AI until that game ends.
- **Turn timer:** every online game has one (20, 30, 45 or 60 seconds, default 45), so one idle player can't stall the table. When time runs out, the player draws a card.
- **Rules:** the same as the practice table. All card powers, multi-card plays, Cardy, and going out only on 4, 5, 6, 7, 9 or 10.

## Run it on your computer

You need Node.js 20 or newer.

```
npm install
npm start
```

Open http://localhost:3000 in two browser windows (one of them private/incognito, so they count as different players) and play against yourself.

Run the tests with `npm test`. They play hundreds of bot games and simulate real players connecting, dropping out and reconnecting.

## Put it online

Any host that runs Node or Docker works. `railway.json` sets it up for Railway:

1. Push this folder to a GitHub repository.
2. Create a new web service from that repository. It uses `npm start` or the `Dockerfile`.
3. The host sets `PORT` itself. Share the URL it gives you.

The service must allow WebSockets (all three do by default). Run **one** instance only: game state lives in memory, so a restart ends games in progress. That's fine at launch, and it's the first thing to change once you have many players (a Redis adapter for Socket.IO).

## Android app

The `android/` folder is a Capacitor project that packages `public/` as a native app. The app loads the game screen from its own files and connects to the hosted server.

Builds run on GitHub, not on your computer. The **Android app bundle** workflow (Actions tab, then "Run workflow") produces a signed `.aab` for the Play Console and an `.apk` you can install on a phone to test. Before the first run, set these in the repository's Settings > Secrets and variables > Actions:

| Name | Kind | Value |
|---|---|---|
| `KARATA_SERVER_URL` | Variable (optional) | Overrides the server URL in `public/config.js` (`https://karata-server-production.up.railway.app`) |
| `ANDROID_KEYSTORE_BASE64` | Secret | The upload key file, base64-encoded |
| `ANDROID_KEYSTORE_PASSWORD` | Secret | Keystore password |
| `ANDROID_KEY_ALIAS` | Secret | `karata-upload` |
| `ANDROID_KEY_PASSWORD` | Secret | Same as the keystore password |

The app ID is `com.karatagame.app` in `capacitor.config.json` and `android/app/build.gradle`. It can't be changed after the first upload to Play, so change it before then if you want your company's domain in it.

To work on the app locally you need Node 24, Android Studio, then `npx cap sync android` and `npx cap open android`.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Port to listen on |
| `CORS_ORIGIN` | `*` | Lock this to your app's origin before launch |

## Files

- `src/engine.js`: the rules and the AI. No networking.
- `src/rooms.js`: tables, codes, quick match, bots, timers, stand-ins.
- `src/server.js`: web server and Socket.IO events.
- `public/`: the game screen (lobby, table).
- `test/`: engine tests and full client/server tests.

## Not done yet

- **Accounts:** players are identified by a random token stored on their device. Phone-number login with Supabase comes next, with profiles, wins and friends.
- **Sound, push notifications, chat and emotes.**
