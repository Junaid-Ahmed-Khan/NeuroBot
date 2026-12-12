// ============================================================
// NeuroBot 3D mascot (Three.js)
// ============================================================
// One hidden WebGL renderer draws the robot, and the picture is copied into
// every big/medium <canvas class="bot3d"> on the page. (Browsers allow only a
// few WebGL contexts, so we never make one per robot.)
//
// If Three.js fails to load (offline) or WebGL is unavailable, this file does
// nothing and the flat SVG robot is used instead.
//
// Public API: Bot3D.mount(container) -> renders the shared robot into a wrapper

(function () {
  if (!window.THREE) {
    return;
  }
  const THREE = window.THREE;

  // ---------- Renderer (one for the whole page) ----------
  const W = 380;
  const H = 418;
  let renderer;
  try {
    // Preserve the WebGL frame because it is copied into the page's 2D icon canvases.
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch (error) {
    return; // no WebGL: keep the SVG robot
  }
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- Scene, camera, lights ----------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
  camera.position.set(0, -0.35, 11.5);
  camera.lookAt(0, -0.35, 0);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a3426, 0.75));

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
  keyLight.position.set(3, 5, 7);
  scene.add(keyLight);

  const neutralRim = new THREE.DirectionalLight(0x9eabc2, 1.0);
  neutralRim.position.set(-6, 2, -4);
  scene.add(neutralRim);

  const blueRim = new THREE.DirectionalLight(0x9bd7e2, 0.65);
  blueRim.position.set(6, 1, -3);
  scene.add(blueRim);

  const bounce = new THREE.PointLight(0x42d5e5, 0.25, 12);
  bounce.position.set(0, -3, 4);
  scene.add(bounce);

  // ---------- Materials ----------
  const whiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xf3f5f9, roughness: 0.28, metalness: 0.05,
    clearcoat: 1, clearcoatRoughness: 0.15
  });
  const greyMat = new THREE.MeshPhysicalMaterial({
    color: 0xc3cad6, roughness: 0.35, metalness: 0.2, clearcoat: 0.6
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x07101f, roughness: 0.08, metalness: 0.4,
    clearcoat: 1, clearcoatRoughness: 0.03
  });
  const cyanMat = new THREE.MeshBasicMaterial({ color: 0x4fdcff });
  cyanMat.toneMapped = false;
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x45d5e3, emissive: 0x45d5e3, emissiveIntensity: 0.22, roughness: 0.4
  });
  const reflectMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false
  });

  // ---------- Geometry helpers ----------
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  // A box with smooth rounded edges and corners
  function roundedBox(w, h, d, r, seg) {
    const geo = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const hx = w / 2 - r;
    const hy = h / 2 - r;
    const hz = d / 2 - r;
    const v = new THREE.Vector3();
    const inner = new THREE.Vector3();
    const dir = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      inner.set(clamp(v.x, -hx, hx), clamp(v.y, -hy, hy), clamp(v.z, -hz, hz));
      dir.subVectors(v, inner);
      if (dir.lengthSq() === 0) {
        continue;
      }
      dir.normalize();
      pos.setXYZ(i, inner.x + dir.x * r, inner.y + dir.y * r, inner.z + dir.z * r);
      nor.setXYZ(i, dir.x, dir.y, dir.z);
    }
    return geo;
  }

  function roundedRectShape(w, h, r) {
    const s = new THREE.Shape();
    const x = -w / 2;
    const y = -h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r);
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h);
    s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r);
    s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }

  // An arch (used for the happy eyes): flat bottom, curved top
  function archShape(w, h) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.quadraticCurveTo(0, h * 2, w / 2, 0);
    s.lineTo(-w / 2, 0);
    return s;
  }

  // A bowl (used for the smile): flat top, curved bottom
  function bowlShape(w, h) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.quadraticCurveTo(0, -h * 2, w / 2, 0);
    s.lineTo(-w / 2, 0);
    return s;
  }

  function extrude(shape, depth, bevel) {
    return new THREE.ExtrudeGeometry(shape, {
      depth: depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
      curveSegments: 18
    });
  }

  // Soft cyan glow picture (a sprite) that sits behind the eyes
  function makeGlowTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "rgba(79,220,255,0.45)");
    grad.addColorStop(0.4, "rgba(79,220,255,0.18)");
    grad.addColorStop(1, "rgba(79,220,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // ---------- Build the robot ----------
  const root = new THREE.Group();
  scene.add(root);

  // body
  const body = new THREE.Mesh(new THREE.SphereGeometry(1.05, 56, 40), whiteMat);
  body.position.set(0, -1.3, 0);
  root.add(body);

  // Small cyan chest indicator
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.09, 20, 14), coreMat);
  core.position.set(0, -1.08, 1.03);
  core.scale.set(1.4, 1, 0.5);
  root.add(core);

  // arms: groups that pivot at the shoulder
  function makeArm(side) {
    const arm = new THREE.Group();
    arm.position.set(side * 1.12, -0.75, 0);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), whiteMat);
    mesh.scale.set(0.27, 0.8, 0.27);
    mesh.position.set(0, -0.7, 0);
    arm.add(mesh);
    root.add(arm);
    return arm;
  }
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // head
  const head = new THREE.Group();
  head.position.set(0, 0.55, 0);
  root.add(head);

  const shell = new THREE.Mesh(roundedBox(2.8, 2.1, 2.2, 0.85, 28), whiteMat);
  head.add(shell);

  // ear pods
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), greyMat);
    ear.scale.set(0.2, 0.55, 0.45);
    ear.position.set(side * 1.46, 0, 0);
    head.add(ear);
  }

  // glass screen
  const visor = new THREE.Mesh(extrude(roundedRectShape(2.3, 1.55, 0.55), 0.02, 0.04), glassMat);
  visor.position.set(0, 0.02, 1.08);
  head.add(visor);

  // glossy reflection streak on the screen
  const streak = new THREE.Mesh(new THREE.CircleGeometry(1, 32), reflectMat);
  streak.scale.set(0.8, 0.1, 1);
  streak.rotation.z = 0.25;
  streak.position.set(-0.45, 0.55, 1.2);
  head.add(streak);

  // face: eyes + smile + glow
  const face = new THREE.Group();
  face.position.set(0, 0.02, 1.17);
  head.add(face);

  const eyeGeo = extrude(archShape(0.5, 0.34), 0.02, 0.012);
  const eyeL = new THREE.Group();
  const eyeR = new THREE.Group();
  eyeL.position.set(-0.45, -0.08, 0);
  eyeR.position.set(0.45, -0.08, 0);
  eyeL.add(new THREE.Mesh(eyeGeo, cyanMat));
  eyeR.add(new THREE.Mesh(eyeGeo, cyanMat));
  face.add(eyeL, eyeR);

  const smile = new THREE.Mesh(extrude(bowlShape(0.42, 0.14), 0.02, 0.012), cyanMat);
  smile.position.set(0, -0.3, 0);
  face.add(smile);

  const glowMat = new THREE.SpriteMaterial({
    map: makeGlowTexture(),
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    opacity: 0.18
  });
  glowMat.toneMapped = false;
  const glow = new THREE.Sprite(glowMat);
  glow.scale.set(2.6, 1.7, 1);
  glow.position.set(0, -0.1, -0.05);
  face.add(glow);


  // ---------- Animation state ----------
  const bots = [];
  const mouse = { x: 0, y: 0, active: false };

  if (!reduceMotion) {
    window.addEventListener("pointermove", function (event) {
      mouse.x = event.clientX;
      mouse.y = event.clientY;
      mouse.active = true;
    });
  }

  // A springy number: it chases "target" and wobbles a little before settling
  function spring(s, target, dt) {
    s.v += ((target - s.x) * 180 - s.v * 14) * dt;
    s.x += s.v * dt;
  }

  function hasVisibleRobot(context, canvas) {
    try {
      const { width, height } = canvas;
      const image = context.getImageData(0, 0, width, height).data;
      const alphaAt = (x, y) => image[(y * width + x) * 4 + 3];
      const inset = Math.max(1, Math.floor(Math.min(width, height) * 0.02));
      const cornersAreClear = [
        alphaAt(inset, inset), alphaAt(width - inset - 1, inset),
        alphaAt(inset, height - inset - 1), alphaAt(width - inset - 1, height - inset - 1),
      ].every((alpha) => alpha < 16);

      let visible = 0;
      let samples = 0;
      const stepX = Math.max(1, Math.floor(width / 32));
      const stepY = Math.max(1, Math.floor(height / 32));
      for (let y = 0; y < height; y += stepY) {
        for (let x = 0; x < width; x += stepX) {
          samples += 1;
          if (alphaAt(x, y) > 24) visible += 1;
        }
      }
      const coverage = visible / samples;
      return cornersAreClear && coverage > 0.025 && coverage < 0.9;
    } catch (error) {
      return false;
    }
  }

  function register(canvas, fallback, context) {
    const bot = {
      canvas: canvas,
      ctx: context,
      fallback: fallback,
      hover: { x: 0, v: 0 },
      yaw: { x: 0, v: 0 },
      pitch: { x: 0, v: 0 },
      jump: { x: 0, v: 0 },
      hovering: false,
      hoverUntil: 0,
      spinT: -1,
      phase: Math.random() * 6,
      nextBlink: 1.5 + Math.random() * 2,
      blinkStart: -1,
      drawn: false
    };

    if (!reduceMotion) {
      canvas.addEventListener("pointerenter", function () { bot.hovering = true; });
      canvas.addEventListener("pointerleave", function () { bot.hovering = false; });
      canvas.addEventListener("click", function () {
        bot.spinT = 0;                       // spin around
        bot.jump.v = 7;                      // and hop
        bot.hoverUntil = performance.now() / 1000 + 1.6;   // (also works for touch screens)
      });
    }

    bots.push(bot);
    return bot;
  }

  // Puts the robot into the pose for this moment, for this particular canvas
  function pose(bot, t, dt) {
    const hoverTarget = (bot.hovering || t < bot.hoverUntil) ? 1 : 0;
    spring(bot.hover, hoverTarget, dt);
    const h = bot.hover.x;

    // the head follows the cursor
    let lookYaw = 0;
    let lookPitch = 0;
    if (mouse.active) {
      const rect = bot.canvas.getBoundingClientRect();
      const dx = (mouse.x - (rect.left + rect.width / 2)) / 360;
      const dy = (mouse.y - (rect.top + rect.height / 2)) / 360;
      lookYaw = clamp(dx, -1, 1) * 0.6;
      lookPitch = clamp(dy, -1, 1) * 0.35;
    }
    spring(bot.yaw, lookYaw, dt);
    spring(bot.pitch, lookPitch, dt);
    spring(bot.jump, 0, dt);

    // click: one full spin
    let spinAngle = 0;
    if (bot.spinT >= 0) {
      bot.spinT += dt;
      const p = Math.min(bot.spinT / 0.9, 1);
      spinAngle = (1 - Math.pow(1 - p, 3)) * Math.PI * 2;
      if (p >= 1) {
        bot.spinT = -1;
        spinAngle = 0;
      }
    }

    const tt = t + bot.phase;

    // whole body: float, sway, grow a little on hover
    root.position.y = Math.sin(tt * 2.1) * 0.1 + h * 0.06 + bot.jump.x * 0.9;
    root.rotation.y = Math.sin(tt * 0.9) * 0.22 + bot.yaw.x * 0.35 + spinAngle;
    root.rotation.z = Math.sin(tt * 1.3) * 0.015 - h * 0.04;
    root.scale.setScalar(1 + h * 0.09);

    // head
    head.rotation.y = bot.yaw.x * 0.9;
    head.rotation.x = bot.pitch.x;
    head.rotation.z = -0.12 * h + Math.sin(tt * 1.7) * 0.02;
    head.position.y = 0.55 + h * 0.08 + Math.sin(tt * 7) * 0.025 * h;

    // arms: idle sway; on hover the right arm waves hello
    armL.rotation.z = -0.28 - h * 0.35 + Math.sin(tt * 1.5) * 0.04;
    armR.rotation.z = (0.28 + Math.sin(tt * 1.6 + 1) * 0.04) * (1 - h) +
                      (2.15 + Math.sin(t * 11) * 0.38) * h;

    // eyes: blink now and then, get bigger and happier on hover
    if (t >= bot.nextBlink) {
      bot.blinkStart = t;
      bot.nextBlink = t + 2.5 + Math.random() * 3;
    }
    let blink = 0;
    if (bot.blinkStart >= 0) {
      const p = (t - bot.blinkStart) / 0.18;
      if (p >= 1) {
        bot.blinkStart = -1;
      } else {
        blink = 1 - Math.abs(p * 2 - 1);
      }
    }
    const eyeSize = 1 + h * 0.18;
    eyeL.scale.set(eyeSize, eyeSize * (1 - 0.9 * blink), 1);
    eyeR.scale.copy(eyeL.scale);
    smile.scale.set(1 + h * 0.4, 1 + h * 0.6, 1);
    glowMat.opacity = 0.18 + h * 0.12;

    // chest core pulses (faster on hover)
    coreMat.emissiveIntensity = 0.22 + Math.sin(t * (3 + h * 4)) * 0.04 + h * 0.08;
  }

  // ---------- Main loop ----------
  let last = performance.now() / 1000;

  function frame() {
    requestAnimationFrame(frame);

    const now = performance.now() / 1000;
    const dt = Math.min(now - last, 0.033);
    last = now;
    const t = reduceMotion ? 0 : now;

    for (const bot of bots) {
      const canvas = bot.canvas;
      // skip robots on hidden pages or scrolled out of view
      if (!canvas.isConnected || canvas.offsetParent === null || bot.disabled) {
        continue;
      }
      if (reduceMotion && bot.drawn) {
        continue;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        continue;
      }

      try {
        pose(bot, t, reduceMotion ? 0 : dt);
        renderer.render(scene, camera);
        bot.ctx.clearRect(0, 0, canvas.width, canvas.height);
        bot.ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
        if (!hasVisibleRobot(bot.ctx, canvas)) {
          canvas.style.visibility = "hidden";
          bot.disabled = true;
          continue;
        }
        bot.fallback?.remove();
        bot.drawn = true;
      } catch (error) {
        // Keep the SVG under the canvas if WebGL fails during rendering.
        canvas.remove();
        bot.disabled = true;
      }
    }
  }
  requestAnimationFrame(frame);


  // ---------- Public API ----------
  window.Bot3D = {
    // Mounts the shared 3D render into a mascot wrapper. Returns false if unavailable.
    mount: function (container) {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const canvas = document.createElement("canvas");
      canvas.className = "robot-3d-canvas";
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const context = canvas.getContext("2d");
      if (!context) return false;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "NeuroBot");

      const fallback = container.querySelector(".robot-art");
      container.append(canvas);
      container.classList.add("is-3d");
      register(canvas, fallback, context);
      return true;
    }
  };
})();
