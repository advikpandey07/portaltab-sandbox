# PortalTab (2-Window Edition)

A Vanilla HTML, CSS, and JavaScript two-window physics sandbox where a moving ball seamlessly travels horizontally between two separate browser windows placed side-by-side on the screen.

## Features

- **Cross-Window Discovery:** Automatically discovers a second open window using the `BroadcastChannel` API (`portaltab-sync`).
- **Frame-Rate-Independent Physics:** Smooth `requestAnimationFrame` loop with clamped delta-time (`dt`) velocity integration.
- **Click-and-Flick Launching:** Drag anywhere on the canvas to aim and launch the ball with custom direction and speed.
- **Desktop Coordinate Mapping:** Accounts for browser window position and chrome offsets (`window.outerHeight - window.innerHeight`) to align vertical handoffs accurately.
- **Active Portal Glow:** Highlights the connected left/right edge visually when windows overlap side-by-side.
- **Heartbeat & Cleanup:** Periodic heartbeats every `250ms` with a `1200ms` timeout (plus `beforeunload` teardown) revert the portal edge to a solid wall if a peer window closes unexpectedly.
- **Reset / Spawn Ball:** Convenient HUD button to respawn the ball if windows are separated.

## How to Run Locally

1. Clone or extract this repository.
2. Open `index.html` in a browser window (or serve the folder with a local server such as `npx serve .` or VS Code Live Server).
3. Open a **second separate browser window** (not just a tab) pointing to the same URL/file.
4. Place the two windows side-by-side. Both HUDs will switch from **Solo** to **Peer Connected** and glow along their shared edge.
5. Click and drag on the canvas to flick the ball through the portal!

## Screenshots

| Solo Mode (No Peer) | Side-by-Side Portal Handoff |
| :---: | :---: |
# Solo Mode<img width="960" height="540" alt="solo-mode" src="https://github.com/user-attachments/assets/278627ae-13df-44d3-a1a0-7c4c49e554f5" />
# Portal Handoff<img width="1280" height="620" alt="side-by-side-portal" src="https://github.com/user-attachments/assets/7b389b20-162a-4f33-9de9-d10651a6af94" />

## Technical Questions

### Question 01
**What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A on my screen, show me where you adjust the ball's y position so it lines up.**

When the ball crosses a portal edge, `sendBallHandoff(exitSide)` in `app.js` sends a `BALL_HANDOFF` message with:
```js
channel.postMessage({
  type: 'BALL_HANDOFF',
  targetId: peer.id,
  payload: {
    screenY,        // selfBounds.y + ball.y (shared desktop Y coordinate)
    vx: ball.vx,    // horizontal velocity in px/s
    vy: ball.vy,    // vertical velocity in px/s
    radius: ball.radius,
    fromSide: exitSide // 'left' or 'right'
  }
});
```
To align the ball when Window B is placed slightly lower than Window A, we convert Window A's local `ball.y` into shared desktop space using `getWindowBounds()` (which adds `chromeOffsetY = window.outerHeight - window.innerHeight` to `window.screenY`), send `screenY`, and then subtract Window B's own `selfBounds.y` upon receipt:
```js
const selfBounds = getWindowBounds();
// Convert shared desktop screenY into this window's local viewport Y
let localY = payload.screenY - selfBounds.y;
localY = Math.max(payload.radius, Math.min(localY, canvas.height - payload.radius));
```

### Question 02
**Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?**

On the frame where `ball.x + ball.radius > canvas.width` (or `ball.x - ball.radius < 0`) and `portalSide` matches the exit edge with velocity moving toward it:
1. `updatePhysics(dt)` calls `sendBallHandoff('right')` (or `'left'`) and immediately `return`s out of the physics step.
2. Inside `sendBallHandoff(exitSide)`, the very first check is `if (!peer || !ball || ball.inTransit) return;`.
3. It immediately sets `ball.inTransit = true` before posting the message, preventing any re-entrant or subsequent frame from firing another handoff.
4. Immediately after `channel.postMessage(...)`, it sets `ball = null`, removing the ball from the sending window entirely until a peer sends it back or the user clicks **Reset / Spawn Ball**.

## Tech Stack

- HTML5 `<canvas>`
- CSS3 (Full-viewport zero-overflow layout + portal edge glow transitions)
- Vanilla JavaScript (ES6+): `BroadcastChannel`, `requestAnimationFrame`, Window geometry APIs, `crypto.randomUUID()`

## Author
**Advik Pandey**
