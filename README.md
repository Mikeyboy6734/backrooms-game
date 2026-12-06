# BACKROOMS: LOST SIGNAL 🟨

A multiplayer Backrooms horror game that runs in your web browser.
You noclipped out of reality. Work with your friends to find the glowing **fuses**,
power the **EXIT**, and get out before the tall black thing with the glowing eyes finds you.

- 1–8 players per room (co-op), or play **SOLO**
- **4 different levels**, made fresh every round — escape one and the whole team goes deeper
- **Hyper-realistic lighting** (real light pools from every ceiling light, wet shiny floors, reflections)
- **Found-footage VHS look** — color bleed, light trails, tracking lines, tape noise, camcorder date stamp
- **Realistic people** — your friends are real-looking people (faces, hair, hoodies, jeans, sneakers, backpacks) that walk,
  run, crouch, aim their flashlights and collapse when they're taken. Everyone's look is made from their name + color.
- **A much scarier entity** — 2.6 m tall, starved, wet black skin with ribs, long clawed fingers, a jaw that opens way too wide,
  glowing eyes and twitchy movement. It hunts by sight and sound — and if it gets you, it **jumps at your face**.
- **Your own hand + flashlight** in first person (the light really comes out of it and sways as you walk), with a real
  beam pattern, plus a drinking animation for almond water
- **Props** in every level: parked cars in painted stalls, office chairs, boxes, fallen ceiling tiles, rusty drums,
  valves, pool chairs, life rings... (you bump into them)
- **Difficulty**: EASY · NORMAL · HARD · NIGHTMARE
- Sanity, stamina, flashlight battery, almond water
- Text chat, player list, spectating after you escape
- **Works on almost any device** — PC, Mac, Linux, Chromebook, phones, tablets, and game controllers
  (Xbox, PlayStation, Switch Pro, Steam Deck…). Phones + PCs can play in the same room!
- **🥽 VR support (WebXR)** — play in a VR headset (Quest, Pico, Vive, Index, Windows MR…): walk around for real,
  hold the flashlight in your hand, read your fuses + battery on your wrist. VR players and PC/phone players can be in the same room!
- **Settings for Quality AND Optimization** (presets from POTATO to ULTRA)
- No downloads inside the game — every model, texture and sound is made with code (no model or image files at all!)

---

## ▶️ How to start it

You need **Node.js** (free) — get it from https://nodejs.org (pick "LTS").
No `npm install` is needed. The server has zero dependencies.

| Computer | What to do |
|---|---|
| Windows | Double-click **`start.bat`** |
| Mac | Double-click **`start-mac.command`** (first time: right-click → Open) |
| Linux | Run **`./start.sh`** |
| Any | Open a terminal in this folder and type `node server.js` |

Then open **http://localhost:3000** in Chrome, Edge, Firefox or Safari.

Browser needs to be fairly new: Chrome/Edge 89+, Firefox 108+, Safari 16.4+ (iPhone/iPad: iOS 16.4+).

### 👥 Playing with friends

- **Same Wi-Fi:** the server window prints a link like `http://192.168.1.23:3000`.
  Your friends open that link (on a PC, phone or tablet). Everyone types the **same room code** and clicks **PLAY MULTIPLAYER**.
- **Over the internet:** the person hosting must make port **3000** reachable
  (router port-forwarding, or a tunnel tool). Friends then open `http://YOUR-ADDRESS:3000`.
  You can also put the address in the **Server** box on the menu.
- Different room codes = different games on the same server.
- Want another port? `PORT=8080 node server.js` (Windows: `set PORT=8080 && node server.js`).

### 👤 Solo

Click **PLAY SOLO**. The whole game runs inside your browser, no server talk needed.

### 😨 Difficulty

Pick it on the menu (whoever creates a room picks it for everyone in that room):

| | Lives | The entity |
|---|---|---|
| 😌 EASY | 6 + 2 per player | slower, worse eyesight, comes later, only 1 |
| 😐 NORMAL | 3 + 2 per player | normal |
| 😨 HARD | 2 + 1 per player | faster, sees farther, comes sooner |
| 💀 NIGHTMARE | 1 + 1 per player | fast, sharp-eyed, one extra entity |

### 🥽 VR headsets (Quest, Pico, Vive, Index, Windows Mixed Reality…)

Browsers only allow VR on **secure** pages, so the server also runs an `https://` copy of the game on **port 3001**
(the server window prints the link, like `https://192.168.1.23:3001`).

1. Start the server on your computer (see above).
2. In the headset's browser, open the **https** link. It will say *"Your connection is not private"* —
   that's normal for a game running on your own computer: tap **Advanced → Proceed**.
3. On the menu, make sure **🥽 VR MODE: ON** (it's on by itself on headsets), then press **PLAY SOLO** or **PLAY MULTIPLAYER**.
4. Hold **Y** (left controller) for 1 second to leave VR — you get the pause menu. **🥽 ENTER VR** goes back in.

- PC VR (SteamVR / Oculus Link / Windows MR): open **http://localhost:3000** in Chrome or Edge on the PC, turn on VR MODE and play.
- Your friends on PCs and phones can keep using the normal `http://…:3000` link — everyone shares the same rooms.
- Different https port? `HTTPS_PORT=4001 node server.js`. Turn https off: `HTTPS_PORT=0 node server.js`.
- The certificate is made by the server itself (saved in the `.cert` folder) — delete that folder any time to make a new one.

---

## 🎮 Controls

The game switches by itself to whatever you use last (mouse, touch screen or controller).

| Action | ⌨️ Keyboard + mouse | 📱 Touch screen | 🎮 Controller |
|---|---|---|---|
| Move | W A S D / arrows | stick on the left side | left stick |
| Look | mouse | drag on the right side | right stick |
| Run (uses stamina) | Shift | RUN, or push the stick far | RT / RB, or click the left stick |
| Crouch (quieter, harder to see) | C (toggle) / Ctrl (hold) | DUCK | B (toggle) / hold LT |
| Flashlight (uses battery) | F | LIGHT | X |
| Use the exit | E | USE | A |
| Drink almond water (+sanity) | Q | DRINK | Y |
| Chat | T or Enter | 💬 | — |
| Player list | Tab | 👥 | hold Back / View |
| Pause menu / settings | Esc | II | Start / Menu |
| Switch who you spectate | Space / click | tap | A |

- **Phones:** turn your phone sideways. The game tries to go fullscreen when you press PLAY.
  Settings → Controls → **Touch Button Size** makes the buttons bigger or smaller.
- **Controllers:** press any button to wake it up. In menus: D-pad / left stick = move, A = press,
  B = back, LB / RB = switch settings tabs. Some browsers only allow controllers on `https://` or `localhost` pages.
- If your browser won't lock the mouse (some embedded pages), hold a mouse button and drag to look.

**🥽 VR controls** (flashlight in your right hand — swap hands in Settings → VR)

| Action | VR |
|---|---|
| Move | left stick, or just **walk around your room** (walls still stop you) |
| Look | your head! Right stick turns (snap or smooth) |
| Run | hold the left trigger, or click the left stick |
| Crouch | **duck down for real**, or press B |
| Flashlight | right trigger — **aim it with your hand** |
| Use the exit / next spectator | A |
| Drink almond water | X |
| Leave VR (pause menu) | hold Y |

Look at your **left wrist**: a little screen shows the level, fuses, lives, signal, battery, sanity and stamina.
Messages float in front of you. When the entity gets close, the edges of your view go dark.

## 🗺️ The levels

Escape a level and everyone drops one level deeper. After Level 3 you loop back to Level 0,
but each lap the entity comes sooner and moves faster.

| Level | Name | What it's like |
|---|---|---|
| 0 | **The Lobby** | Mono-yellow wallpaper, moist carpet, buzzing panel lights. The classic. |
| 1 | **The Parking Levels** | Huge concrete garage, pillars everywhere, puddles, hanging tube lights, drips in the dark. |
| 2 | **The Maintenance Tunnels** | Narrow, hot, low ceilings, pipes on the walls, caged bulbs, steam hisses and clanks. |
| 3 | **The Poolrooms** | White tiles and warm shallow water. Bright, echoey and calm… too calm. |

Pick where to start with **Start at** on the main menu. In multiplayer the room uses the level of whoever
created it; anyone who joins later drops into that same level.

Every level has its own textures, ceiling height, light fixtures, fog, color, echo (reverb), footstep sounds
(carpet, concrete, metal, splashing water) and background noises.

---

## 🔌 The fuse box

Next to the EXIT door there's a fuse box with one slot per fuse your team needs. Every fuse anyone picks up
appears in the box and its light turns green. When all the lights are green, the exit opens.

## 🧠 Tips

- The **SIGNAL** meter in the top-left gets stronger when you're near a fuse (or the open exit).
- The entity sees farther if you run, use the flashlight, or have low sanity. Crouch in the dark to hide.
- Break line of sight by turning corners. It loses you after a moment.
- Lights flicker and dim when it's close… listen for heavy footsteps.
- The team shares lives. Out of lives = the Backrooms win and a new level starts.

---

## ⚙️ Settings (Quality + Optimization)

Open **SETTINGS** from the menu or the pause menu (Esc). Changes apply instantly and are saved.

**Presets:** POTATO · LOW · MEDIUM · HIGH · ULTRA · 🔍 AUTO DETECT (guesses from your graphics card).

**✨ Quality tab**
- Texture Quality (256 / 512 / 1024)
- Lighting: **Fast** (baked, for weak devices) or **Hyper-Realistic** (per-pixel light from the 9 nearest ceiling
  lights, walls block light, shiny wet floors + puddles, reflections, flickering lights really go dark)
- Surface Detail (normal-map bumps on carpet + wallpaper)
- Flashlight Shadows (Off / Low / High)
- Bloom (glowing lights)
- **VHS Tape Effect**: Off / Light / Full / Heavy (worn tape). Blurry late color, edge halos, light trails,
  tracking lines, head-switching noise at the bottom, tape dropouts, curved TV picture, washed-out blacks
- Camcorder Date + Time stamp
- 4:3 Old TV Screen (black bars on the sides)
- Camera Auto-Exposure (dark rooms slowly brighten with more noise, like a real camcorder)
- Anti-Aliasing (MSAA)
- Texture Filtering (anisotropic 1x–16x)
- Dust Particles
- **Props & Clutter** (cars, chairs, boxes, drums... turn off for more FPS — POTATO has them off)
- Teammate Flashlights (how many friends' flashlights cast real light)

**⚡ Optimization tab**
- Render Resolution (35%–150%, above 100% = super-sampling)
- Dynamic Resolution + target FPS (auto-lowers resolution when the game lags)
- FPS Limit (30 / 60 / 90 / 144 / unlimited)
- View Distance (fog + far areas are not drawn at all)
- Dynamic Lights (how many flickering lights really light the room)
- 3D Audio (simple or HRTF)
- Live stats: FPS, resolution, draw calls, triangles

**🎮 Controls tab:** look sensitivity (mouse, touch + controller), invert Y, FOV, head bob, handheld camera sway, screen shake, touch button size, **Jumpscares** (turn off if it's too scary), **Reduce Flashing Lights** (photosensitivity safety).

Phones + tablets get the POTATO or LOW preset automatically the first time.

**🥽 VR tab:** snap or smooth turning, snap angle, turn speed, **Comfort Tunnel** (darker edges while you move — helps
with motion sickness), stick walks toward your head or your hand, flashlight hand (left/right), **Seated Mode**,
and **VR Speed Boost** (for standalone headsets: fast lighting, shorter view distance and no shadows while in VR — your
normal settings come back when you take the headset off). VR always skips the VHS screen effect (it can't work in 3D stereo).

**🔊 Audio tab:** master, ambience, effects.

### How it stays fast
- Lighting from the ~1,000 ceiling lights is **baked** into the level when it loads, so they cost almost nothing.
  In Hyper-Realistic mode only the 9 closest lights are worked out per pixel (from a tiny texture of light + wall
  data), and the rest stay baked.
- The level is split into chunks; chunks beyond your view distance are skipped.
- Light panels are drawn with instancing (one draw call per chunk).
- Only a few "real" dynamic lights move around to the flickering lights nearest to you.

---

## 📁 What's inside

```
server.js            ← the multiplayer server (static files + WebSocket, no dependencies; http :3000 + https :3001 for VR)
selfcert.js          ← makes the https certificate for VR headsets (plain Node.js, no OpenSSL)
public/index.html    ← the game page
public/css/style.css
public/js/           ← game code (3D world, player, audio, settings, effects, network, vr.js = VR headsets)
                       people.js = realistic people + the entity · gear.js = flashlight + items
                       props.js = cars, chairs, drums... · viewmodel.js = your hand · kit.js = 3D shape toolkit
public/shared/       ← code used by BOTH server and browser (levels, level generator, game rules, AI)
public/lib/          ← three.js 3D engine (MIT license)
start.bat / start.sh / start-mac.command
```

Have fun… and don't look behind you. 👁️


## Deploying on Railway (GitHub)

This project is configured to run as a single Node.js service on Railway. Railway terminates HTTPS at its edge and forwards requests to the Node server, so the app must listen on Railway's `PORT` over HTTP. The server automatically skips its local self-signed HTTPS listener when Railway environment variables are present.

1. Push the project root (the folder containing `package.json`, `server.js`, and `railway.json`) to your GitHub repository.
2. In Railway, create or open a project and choose **Deploy from GitHub repo**. Select that repository.
3. If the game is inside a subfolder in the repository, set the service **Root Directory** to that folder. Otherwise leave it as `/`.
4. In the service settings, generate a public domain under **Networking**.
5. Keep Railway's automatically provided `PORT`; do not set `HTTPS_PORT` and do not add a second HTTPS listener.
6. The included `railway.json` sets `npm start` and uses `/status` as the health-check endpoint.
7. Push future changes to the connected branch to trigger a redeploy.

The multiplayer client automatically connects to `wss://<your-railway-domain>/ws` when the game is loaded over HTTPS. Saved custom server addresses beginning with `ws://` are upgraded to `wss://` on HTTPS pages to prevent mixed-content errors. Railway supports WebSocket upgrades on the same public HTTP service; no separate WebSocket port is needed.

### Railway environment

- `PORT`: provided automatically by Railway.
- `NODE_ENV`: optional; set to `production` if desired.
- Do not manually set `PORT` unless you also configure the Railway domain's target port to match.
- Do not configure `HTTPS_PORT` for Railway. Local development can still use the optional self-signed HTTPS listener for headset testing.
