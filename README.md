# Prismbreak

A luminous glass brick-buster built with **TypeScript**, **Vite**, and **Phaser 3 (WebGL)** — packaged as an installable, offline-capable **PWA** and structured for **Capacitor** (iOS/Android).

## How to Play

- **Recolor & Match:** Your ball carries a color and shifts to the next color from the queue (next 2 shown in the HUD, next color shown on the paddle) on every paddle hit.
- **Prime & Shatter:** Hitting a brick checks its 4-way connected same-color group *before* recoloring:
  - **3+ matching bricks** shatter regardless of ball color (hitting with a **matching ball color** awards a **+50% MATCH** bonus).
  - **1–2 bricks** recolor to the ball's color (or cycle to the next palette color if already matching) and **never auto-shatter** — merging into 3+ primes the group with glowing bridges for the next hit.
  - **7+ epic clears** trigger slow motion, an explosive glass shower, and an escalating bonus tally.
- **Stranded Bricks:** Clusters smaller than 3 become cracked and break in 1 hit for 100 pts. If only cracked, stranded blocks remain in a level, they shatter automatically (`-500` pts each) and end the level.
- **10-Level Campaign & Endless Mode:**
  - Start with 3 balls and earn **+1 free ball** for every level beaten (max 3).
  - Total score persists across all 10 levels with a local **Top 5 Campaign Leaderboard** and a fireworks victory celebration upon clearing Level 10.
  - **10-second Slow Motion** (`LT/RT`, `L2/R2`, `Shift`, or on-screen `SLOW` button) that you can spend at once or conserve in bursts and refill by smashing blocks.
  - **Save & Continue** with automatic saves after each level and whenever a ball is lost.

## Development

```bash
npm install
npm run test       # Run Vitest unit tests
npm run dev        # Local dev server
npm run build      # Production PWA build into dist/
npm run preview    # Preview production build
```

## Install on Phone (PWA)

Open your live HTTPS link (e.g., GitHub Pages):
- **Android (Chrome / Samsung Internet):** Tap **Install App** on the title screen, or browser menu → **Add to Home screen**.
- **iPhone / iPad (Safari):** Tap **Share** → **Add to Home Screen**.

## Native Packaging (Capacitor)

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npm run build
npx cap add android   # or ios
npx cap sync
npx cap open android  # or ios
```
