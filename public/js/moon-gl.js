import { moonInfo, moonLabel, moonPosition } from "./moon-phase.js";

// The library is requested only on the first WebGL moon activation.
let library;
let sceneState = null;
const loadThree = () => library ||= import("../vendor/three-r160/three.module.min.js");

function moonTexture(T) {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 256;
  const c = canvas.getContext("2d");
  c.fillStyle = "#d8d2bc"; c.fillRect(0, 0, 512, 256);
  let seed = 27017;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 9; i++) {
    c.fillStyle = "rgba(70,74,80,.18)";
    c.beginPath(); c.ellipse(random() * 512, random() * 256, 14 + random() * 42,
      7 + random() * 25, random() * Math.PI, 0, Math.PI * 2); c.fill();
  }
  for (let i = 0; i < 260; i++) {
    const x = random() * 512, y = random() * 256, r = 1 + random() * 6;
    c.fillStyle = "rgba(74,72,67,.21)";
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "rgba(255,255,246,.36)"; c.lineWidth = Math.max(.6, r * .2);
    c.beginPath(); c.arc(x - r * .16, y - r * .16, r, Math.PI * .95, Math.PI * 1.85); c.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

function glowTexture(T) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const c = canvas.getContext("2d");
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(233,226,200,.55)");
  g.addColorStop(.35, "rgba(233,226,200,.12)");
  g.addColorStop(1, "rgba(233,226,200,0)");
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(canvas);
}

export async function startMoon3D() {
  if (sceneState) return;
  const canvas = document.getElementById("moon-gl-canvas");
  const gl = canvas?.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl) throw new Error("WebGL2 unavailable");
  const T = await loadThree();
  if (sceneState) return;
  // The context outlives each renderer; a prior run's flipY canvas upload would
  // otherwise make the new renderer's empty 3D textures fail with INVALID_OPERATION.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  try {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.autoClear = false;
  const camera = new T.PerspectiveCamera(50, 1, .1, 200);
  camera.position.z = 10;
  const scene = new T.Scene();
  const sky = new T.Scene();
  const skyCamera = new T.Camera();
  const skyMaterial = new T.ShaderMaterial({
    depthWrite: false,
    vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `varying vec2 vUv;
      void main(){float y=1.-vUv.y;
        vec3 a=vec3(.031,.047,.094), b=vec3(.051,.071,.125), c=vec3(.078,.106,.188);
        vec3 col=y<.6?mix(a,b,y/.6):mix(b,c,(y-.6)/.4);
        col=mix(col,vec3(.914,.886,.784),.05*smoothstep(.6,1.,y));
        gl_FragColor=vec4(col,1.);}`,
  });
  const skyMesh = new T.Mesh(new T.PlaneGeometry(2, 2), skyMaterial);
  sky.add(skyMesh);

  const n = 1600, coords = new Float32Array(n * 3), sizes = new Float32Array(n),
    alphas = new Float32Array(n), speeds = new Float32Array(n), phases = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const depth = 40 + Math.random() * 80;
    const h = 2 * (10 + depth) * Math.tan(Math.PI * 25 / 180);
    coords[i * 3] = (Math.random() - .5) * h * 2.5;
    coords[i * 3 + 1] = (Math.random() - .5) * h * 1.3;
    coords[i * 3 + 2] = -depth;
    sizes[i] = Math.random() < .12 ? 2.2 : 1.2;
    alphas[i] = .25 + Math.random() * .65;
    speeds[i] = .4 + Math.random() * 1.2;
    phases[i] = Math.random() * Math.PI * 2;
  }
  const starGeometry = new T.BufferGeometry();
  starGeometry.setAttribute("position", new T.BufferAttribute(coords, 3));
  for (const [name, values] of [["size", sizes], ["alpha", alphas], ["speed", speeds], ["phase", phases]])
    starGeometry.setAttribute(name, new T.BufferAttribute(values, 1));
  const starMaterial = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { time: { value: 0 }, pixelRatio: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float size,alpha,speed,phase; varying float vAlpha;
      uniform float time,pixelRatio;
      void main(){vAlpha=alpha*(.55+.45*sin(time*speed+phase));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=size*pixelRatio;}`,
    fragmentShader: `varying float vAlpha;
      void main(){gl_FragColor=vec4(.925,.91,.855,vAlpha);}`,
  });
  scene.add(new T.Points(starGeometry, starMaterial));

  const texture = moonTexture(T);
  const sphereGeometry = new T.SphereGeometry(1, 96, 64);
  const sphereMaterial = new T.MeshStandardMaterial({ map: texture, bumpMap: texture,
    bumpScale: .025, roughness: 1 });
  const moon = new T.Mesh(sphereGeometry, sphereMaterial);
  scene.add(moon);
  const light = new T.DirectionalLight(0xfff2d8, 3.2);
  const earthshine = new T.AmbientLight(0x4a5880, .12);
  scene.add(light, earthshine);
  const glowMap = glowTexture(T);
  const glowMaterial = new T.SpriteMaterial({ map: glowMap, transparent: true,
    blending: T.AdditiveBlending, depthWrite: false });
  const glow = new T.Sprite(glowMaterial);
  scene.add(glow);
  const streakGeometry = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]);
  const streakMaterial = new T.LineBasicMaterial({ color: 0xede8d9, transparent: true,
    blending: T.AdditiveBlending, depthWrite: false });
  const streak = new T.Line(streakGeometry, streakMaterial);
  streak.visible = false; scene.add(streak);
  const state = { T, canvas, renderer, camera, scene, sky, skyMesh, skyMaterial,
    starGeometry, starMaterial, sphereGeometry, sphereMaterial, texture, moon,
    light, glowMap, glowMaterial, glow, streakGeometry, streakMaterial, streak,
    shot: null, raf: 0, pointerX: 0, pointerY: 0, camX: 0, camY: 0, disposed: false };
  sceneState = state;
  canvas.style.display = "block";
  const hud = document.getElementById("moon-hud");
  hud.style.display = "inline-flex";
  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    starMaterial.uniforms.pixelRatio.value = renderer.getPixelRatio();
  }
  function move(event) {
    state.pointerX = event.clientX / window.innerWidth * 2 - 1;
    state.pointerY = event.clientY / window.innerHeight * 2 - 1;
  }
  function lost(event) {
    event.preventDefault();
    stopMoon3D();
    document.dispatchEvent(new Event("sanctum:moon-gl-failed"));
  }
  state.resize = resize; state.move = move; state.lost = lost;
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", move, { passive: true });
  canvas.addEventListener("webglcontextlost", lost);
  resize();
  function frame(ms) {
    if (state.disposed) return;
    state.raf = requestAnimationFrame(frame);
    const seconds = ms / 1000;
    starMaterial.uniforms.time.value = seconds;
    state.camX += (state.pointerX * .35 - state.camX) * .03;
    state.camY += (-state.pointerY * .2 - state.camY) * .03;
    camera.position.x = state.camX;
    camera.position.y = state.camY;
    camera.lookAt(state.camX * .6, state.camY * .6, 0);
    const W = window.innerWidth, H = window.innerHeight;
    const info = moonInfo(new Date());
    const pos = moonPosition(new Date(), W, H);
    const viewHeight = 20 * Math.tan(Math.PI * 25 / 180), units = viewHeight / H;
    const x = (pos.x - W / 2) * units, y = (H / 2 - pos.y) * units;
    moon.position.set(x, y + Math.sin(seconds * .25) * .03, 0);
    moon.scale.setScalar(pos.R * units);
    moon.rotation.y = -Math.PI / 2 + Math.sin(seconds * .05) * .12;
    moon.rotation.x = .04;
    const angle = 2 * Math.PI * info.phase;
    light.position.set(x + Math.sin(angle) * 10, y + 1.5, -Math.cos(angle) * 10);
    light.target.position.copy(moon.position);
    scene.add(light.target);
    glow.position.copy(moon.position); glow.position.z = -.3;
    glow.scale.setScalar(pos.R * units * (4 + 2 * info.lit));
    glowMaterial.opacity = .25 + .75 * info.lit;
    hud.querySelector(".label").textContent = moonLabel(info);
    if (!state.shot && Math.random() < .0025) state.shot = { x: -viewHeight * camera.aspect / 2 + Math.random() * viewHeight * camera.aspect * .8,
      y: viewHeight * (.2 + Math.random() * .3), life: 1 };
    if (state.shot) {
      const s = state.shot; s.x += units * 7; s.y -= units * 2.6; s.life -= 1 / 45;
      streakGeometry.attributes.position.setXYZ(0, s.x - units * 70, s.y + units * 26, -5);
      streakGeometry.attributes.position.setXYZ(1, s.x, s.y, -5);
      streakGeometry.attributes.position.needsUpdate = true;
      streakMaterial.opacity = Math.max(0, s.life * .85);
      streak.visible = s.life > 0;
      if (s.life <= 0) state.shot = null;
    }
    try {
      renderer.clear(); renderer.render(sky, skyCamera); renderer.clearDepth(); renderer.render(scene, camera);
    } catch (error) {
      console.warn("Moon WebGL render failed", error);
      stopMoon3D();
      document.dispatchEvent(new Event("sanctum:moon-gl-failed"));
    }
  }
  state.raf = requestAnimationFrame(frame);
  } catch (error) {
    if (sceneState) stopMoon3D();
    else renderer.dispose();
    throw error;
  }
}

export function stopMoon3D() {
  const s = sceneState;
  if (!s) return;
  sceneState = null; s.disposed = true;
  cancelAnimationFrame(s.raf);
  window.removeEventListener("resize", s.resize);
  window.removeEventListener("pointermove", s.move);
  s.canvas.removeEventListener("webglcontextlost", s.lost);
  s.canvas.style.display = "none";
  document.getElementById("moon-hud").style.display = "none";
  for (const item of [s.skyMesh.geometry, s.skyMaterial, s.starGeometry, s.starMaterial,
    s.sphereGeometry, s.sphereMaterial, s.texture, s.glowMap, s.glowMaterial,
    s.streakGeometry, s.streakMaterial]) item.dispose();
  s.renderer.dispose();
}
