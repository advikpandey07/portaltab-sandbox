(() => {
  // --- Constants & Setup ---
  const CHANNEL_NAME = 'portaltab-sync';
  const HEARTBEAT_INTERVAL_MS = 250;
  const PEER_TIMEOUT_MS = 1200; // Reverts to solid wall within 1-2s
  const BALL_RADIUS = 22;
  const RESTITUTION = 0.98;
  const DRAG_LAUNCH_SCALE = 4.5;

  const windowId = crypto.randomUUID().slice(0, 8);
  const channel = new BroadcastChannel(CHANNEL_NAME);

  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const portalLeftEl = document.getElementById('portalLeft');
  const portalRightEl = document.getElementById('portalRight');
  const statusBadgeEl = document.getElementById('statusBadge');
  const statusTextEl = document.getElementById('statusText');
  const winIdEl = document.getElementById('winId');
  const portalSideEl = document.getElementById('portalSide');
  const ballStateEl = document.getElementById('ballState');
  const resetBtn = document.getElementById('resetBtn');

  winIdEl.textContent = windowId;

  // --- State ---
  let peer = null; // { id, x, y, width, height, timestamp }
  let portalSide = null; // 'left' | 'right' | null
  let lastFrameTime = performance.now();
  let rafId = null;

  // Ball state (null when the ball is currently in the peer window)
  let ball = {
    x: 0,
    y: 0,
    vx: 340,
    vy: 180,
    radius: BALL_RADIUS,
    inTransit: false // Guard flag to prevent duplicate handoffs
  };

  // Drag/flick interaction state
  let isDragging = false;
  let dragStart = { x: 0, y: 0 };
  let dragCurrent = { x: 0, y: 0 };

  // --- Window Geometry Helpers ---
  function getWindowBounds() {
    const chromeOffsetY = window.outerHeight - window.innerHeight;
    return {
      id: windowId,
      x: window.screenX,
      y: window.screenY + chromeOffsetY,
      width: window.innerWidth,
      height: window.innerHeight,
      timestamp: Date.now()
    };
  }

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    if (ball) {
      ball.x = Math.min(Math.max(ball.x, ball.radius), canvas.width - ball.radius);
      ball.y = Math.min(Math.max(ball.y, ball.radius), canvas.height - ball.radius);
    }
    broadcastHeartbeat();
  }

  function spawnBall() {
    ball = {
      x: canvas.width / 2,
      y: canvas.height / 2,
      vx: (Math.random() > 0.5 ? 1 : -1) * (280 + Math.random() * 140),
      vy: (Math.random() > 0.5 ? 1 : -1) * (140 + Math.random() * 140),
      radius: BALL_RADIUS,
      inTransit: false
    };
    updateHUD();
  }

  // --- Peer Discovery & Portal Edge Detection ---
  function updatePortalTopology() {
    if (!peer) {
      portalSide = null;
      updateHUD();
      return;
    }

    const self = getWindowBounds();
    const selfCenterX = self.x + self.width / 2;
    const peerCenterX = peer.x + peer.width / 2;

    // Check vertical overlap so windows must be somewhat side-by-side
    const overlapTop = Math.max(self.y, peer.y);
    const overlapBottom = Math.min(self.y + self.height, peer.y + peer.height);
    const hasVerticalOverlap = overlapBottom - overlapTop > BALL_RADIUS * 2;

    if (!hasVerticalOverlap) {
      portalSide = null;
    } else if (peerCenterX > selfCenterX) {
      portalSide = 'right';
    } else {
      portalSide = 'left';
    }

    updateHUD();
  }

  function updateHUD() {
    const connected = Boolean(peer);
    statusBadgeEl.classList.toggle('connected', connected);
    statusTextEl.textContent = connected ? `Peer ${peer.id.slice(0, 4)}` : 'Solo';

    portalLeftEl.classList.toggle('active', portalSide === 'left');
    portalRightEl.classList.toggle('active', portalSide === 'right');

    portalSideEl.textContent = portalSide ? portalSide.toUpperCase() : 'None';
    ballStateEl.textContent = ball ? 'In This Window' : 'In Peer Window';
  }

  // --- BroadcastChannel Communication ---
  function broadcastHeartbeat() {
    channel.postMessage({
      type: 'HEARTBEAT',
      payload: getWindowBounds()
    });
  }

  function sendBallHandoff(exitSide) {
    if (!peer || !ball || ball.inTransit) return;

    // Lock immediately so the next frame cannot emit a duplicate handoff
    ball.inTransit = true;

    const selfBounds = getWindowBounds();
    const screenY = selfBounds.y + ball.y;

    channel.postMessage({
      type: 'BALL_HANDOFF',
      targetId: peer.id,
      payload: {
        screenY,
        vx: ball.vx,
        vy: ball.vy,
        radius: ball.radius,
        fromSide: exitSide
      }
    });

    // Remove ball from this window after sending
    ball = null;
    updateHUD();
  }

  channel.addEventListener('message', (event) => {
    const { type, targetId, payload } = event.data || {};
    if (!payload || payload.id === windowId) return;

    if (type === 'HEARTBEAT') {
      peer = payload;
      updatePortalTopology();
    } else if (type === 'BYE') {
      if (peer && peer.id === payload.id) {
        peer = null;
        updatePortalTopology();
      }
    } else if (type === 'CLEAR_BALL') {
      ball = null;
      updateHUD();
    } else if (type === 'BALL_HANDOFF' && targetId === windowId) {
      const selfBounds = getWindowBounds();
      // Convert shared desktop screenY into this window's local viewport Y
      let localY = payload.screenY - selfBounds.y;
      localY = Math.max(payload.radius, Math.min(localY, canvas.height - payload.radius));

      // Enter from the opposite edge of where it exited the peer
      const entryX =
        payload.fromSide === 'right'
          ? payload.radius + 1
          : canvas.width - payload.radius - 1;

      ball = {
        x: entryX,
        y: localY,
        vx: payload.vx,
        vy: payload.vy,
        radius: payload.radius,
        inTransit: false
      };
      updateHUD();
    }
  });

  // Heartbeat & stale peer cleanup
  const heartbeatTimer = setInterval(() => {
    broadcastHeartbeat();
    if (peer && Date.now() - peer.timestamp > PEER_TIMEOUT_MS) {
      peer = null;
      updatePortalTopology();
    }
  }, HEARTBEAT_INTERVAL_MS);

  // --- Physics & Rendering Loop ---
  function updatePhysics(dt) {
    if (!ball || isDragging || ball.inTransit) return;

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Top & bottom walls (always solid)
    if (ball.y - ball.radius < 0) {
      ball.y = ball.radius;
      ball.vy = Math.abs(ball.vy) * RESTITUTION;
    } else if (ball.y + ball.radius > canvas.height) {
      ball.y = canvas.height - ball.radius;
      ball.vy = -Math.abs(ball.vy) * RESTITUTION;
    }

    // Left edge: portal handoff or solid bounce
    if (ball.x - ball.radius < 0) {
      if (portalSide === 'left' && peer && ball.vx < 0) {
        sendBallHandoff('left');
        return;
      }
      ball.x = ball.radius;
      ball.vx = Math.abs(ball.vx) * RESTITUTION;
    }

    // Right edge: portal handoff or solid bounce
    if (ball.x + ball.radius > canvas.width) {
      if (portalSide === 'right' && peer && ball.vx > 0) {
        sendBallHandoff('right');
        return;
      }
      ball.x = canvas.width - ball.radius;
      ball.vx = -Math.abs(ball.vx) * RESTITUTION;
    }
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle background grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    const step = 48;
    ctx.beginPath();
    for (let x = 0; x < canvas.width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
    }
    for (let y = 0; y < canvas.height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
    }
    ctx.stroke();

    // Draw flick aim vector if dragging
    if (isDragging && ball) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(ball.x, ball.y);
      ctx.lineTo(
        ball.x + (dragStart.x - dragCurrent.x),
        ball.y + (dragStart.y - dragCurrent.y)
      );
      ctx.stroke();
      ctx.restore();
    }

    // Draw ball
    if (ball) {
      const grad = ctx.createRadialGradient(
        ball.x - ball.radius * 0.3,
        ball.y - ball.radius * 0.3,
        ball.radius * 0.1,
        ball.x,
        ball.y,
        ball.radius
      );
      grad.addColorStop(0, '#e0f2fe');
      grad.addColorStop(0.4, '#38bdf8');
      grad.addColorStop(1, '#0284c7');

      ctx.save();
      ctx.shadowColor = 'rgba(56, 189, 248, 0.6)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function loop(now) {
    const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
    lastFrameTime = now;

    updatePhysics(dt);
    render();
    rafId = requestAnimationFrame(loop);
  }

  // --- Pointer Interactions (Click & Flick) ---
  canvas.addEventListener('pointerdown', (e) => {
    if (!ball) return;
    isDragging = true;
    dragStart = { x: e.clientX, y: e.clientY };
    dragCurrent = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    dragCurrent = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('pointerup', () => {
    if (!isDragging || !ball) return;
    const dx = dragStart.x - dragCurrent.x;
    const dy = dragStart.y - dragCurrent.y;
    if (Math.hypot(dx, dy) > 8) {
      ball.vx = dx * DRAG_LAUNCH_SCALE;
      ball.vy = dy * DRAG_LAUNCH_SCALE;
    }
    isDragging = false;
  });

  resetBtn.addEventListener('click', () => {
    channel.postMessage({ type: 'CLEAR_BALL', payload: { id: windowId } });
    spawnBall();
  });

  window.addEventListener('resize', resizeCanvas);

  window.addEventListener('beforeunload', () => {
    clearInterval(heartbeatTimer);
    cancelAnimationFrame(rafId);
    channel.postMessage({ type: 'BYE', payload: { id: windowId } });
    channel.close();
  });

  // --- Boot ---
  resizeCanvas();
  spawnBall();
  broadcastHeartbeat();
  rafId = requestAnimationFrame(loop);
})();
