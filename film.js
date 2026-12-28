// The scroll film: one camera move through a dark room where the photos hang as prints, drawn live from the photo list.
// The camera opens on the first photo, stops at the next few, and ends inside the last of them. More hang in the background.
const STOPS = 6;
const EXTRAS = 10;
const EYE = 1.8; // metres above the floor, for the camera and the middle of each print
const RIM = 0.07; // paper around a photo
const LENS_WIDTH = 0.078; // how strongly things out of focus blur
const HOLD = 0.4; // how long the camera rests at a print, next to 1 for a move
const EDGE = 0.12; // rest before the first move and after the last

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 size, turn, eye2, look, zoom;
uniform vec3 at;
uniform float flip;
out vec2 p; out float depth, high;
void main() {
  p = corner * size;
  vec3 w = at + vec3(p.x * turn.x, p.y, p.x * turn.y);
  high = w.y;
  w.y = w.y * flip - ${EYE.toFixed(1)} - eye2.y;
  float x = w.x - eye2.x;
  depth = -x * look.y + w.z * look.x;
  gl_Position = vec4(vec2(x * look.x + w.z * look.y, w.y) * zoom, depth - 0.04, depth);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 p; in float depth, high;
uniform sampler2D photo;
uniform vec2 half_, texels;
uniform float focus, flip, kind;
out vec4 color;
float inside(vec2 q, vec2 h, float soft) {
  vec2 d = smoothstep(vec2(soft), vec2(-soft), abs(q) - h);
  return d.x * d.y;
}
void main() {
  float blur = ${LENS_WIDTH} * abs(depth - focus) / focus * 0.5;
  if (flip < 0.0) blur += 0.1 + 0.13 * high;          // the floor is only a little glossy
  float soft = max(blur, fwidth(p.y) + fwidth(p.x) * 0.5);
  if (kind > 0.5) {                                    // a wire
    float a = min(0.6, 0.006 / soft) * smoothstep(soft, 0.0, abs(p.x));
    color = vec4(vec3(0.36, 0.3, 0.24), 1.0) * a * 1.6;
    return;
  }
  float a = inside(p, half_ + ${RIM}, soft);
  float clip = inside(vec2(abs(p.x) - half_.x * 0.72, p.y - half_.y - ${RIM}), vec2(0.025, 0.045), soft);
  a = max(a, clip);
  if (flip < 0.0) a *= 0.55 * exp(-0.35 * high);
  vec2 uv = p / (2.0 * half_) + 0.5;
  vec2 spread = blur / (2.0 * half_);
  float lod = log2(max(1.0, blur * texels.x / half_.x * 0.35));
  vec3 plain = texture(photo, uv).rgb, c = vec3(0.0);
  if (a < 0.004) { color = vec4(0.0); return; }  // nothing to see, so no need to look up the photo
  if (lod > 0.0) {
    int taps = flip < 0.0 ? 6 : 12;
    if (flip < 0.0) lod += 0.7;
    for (int i = 0; i < taps; i++) {
      float turn = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / float(taps));
      c += textureLod(photo, uv + vec2(cos(turn), sin(turn)) * r * spread, lod).rgb;
    }
    c /= float(taps);
  } else c = plain;
  vec3 paper = mix(vec3(0.60, 0.55, 0.48), vec3(0.90, 0.83, 0.70), smoothstep(-half_.y, half_.y, p.y));
  c = mix(paper, c, inside(p, half_, soft));
  c = mix(c, vec3(0.06, 0.045, 0.035), clip);
  color = vec4(c * a, a);
}`;
const ROOM_VERTEX = `#version 300 es
in vec2 corner; out vec2 p;
void main() { p = corner; gl_Position = vec4(corner, 0, 1); }`;
const ROOM_FRAGMENT = `#version 300 es
precision highp float;
in vec2 p; uniform float horizon; out vec4 color;
void main() {
  float y = p.y - horizon;
  vec3 c = mix(vec3(0.052, 0.034, 0.026), vec3(0.108, 0.072, 0.054), smoothstep(-0.12, 0.16, y));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0; // hides banding
  color = vec4(c, 1);
}`;

function loadImage(src) {
  return new Promise((done, fail) => {
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = fail;
    image.src = src;
  });
}

// photos: [{ full, small, title }], in the editor's order.
async function startFilm(photos) {
  const film = document.querySelector('.film');
  const pin = film.querySelector('.pin');
  const title = film.querySelector('.title');
  const caption = film.querySelector('.caption');
  const canvas = film.querySelector('canvas');
  if (!photos.length) return;

  // The first photo as a plain picture: seen while the film loads, and instead of it where it can't run.
  pin.style.backgroundImage = `url("${photos[0].full}")`;
  loadImage(photos[0].small).catch(() => loadImage(photos[0].full)).then((image) => {
    // Dark lettering on a bright photo, light on a dark one. Only the part behind the name counts.
    const probe = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d');
    probe.drawImage(image, image.naturalWidth * 0.2, image.naturalHeight * 0.12, image.naturalWidth * 0.6, image.naturalHeight * 0.33, 0, 0, 8, 8);
    const { data } = probe.getImageData(0, 0, 8, 8);
    let light = 0;
    for (let i = 0; i < data.length; i += 4) light += (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) / 64;
    pin.classList.toggle('is-bright', light > 115);
  }).catch(() => {});

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) return;

  const loaded = await Promise.all(photos.slice(0, STOPS + EXTRAS).map(async (photo) => {
    const image = await loadImage(photo.small).catch(() => loadImage(photo.full)).catch(() => null);
    return image && { ...photo, image, shape: image.naturalWidth / image.naturalHeight };
  }));
  const prints = loaded.filter(Boolean);
  if (!prints.length) return;
  const stops = prints.slice(0, STOPS), extras = stops.length > 1 ? prints.slice(STOPS) : [];
  const parts = stops.length + 1; // pull back, go print to print, then go into the last one
  const length = 2 * EDGE + parts + (parts - 1) * HOLD;

  const mix = (a, b, t) => a + (b - a) * t;
  const between = (v, a, b) => Math.min(1, Math.max(0, (v - a) / (b - a)));
  const ease = (v) => { const t = between(v, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };

  // Drawing
  let show, room;
  function program(vertex, fragment) {
    const made = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader);
    }
    gl.bindAttribLocation(made, 0, 'corner');
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error('Film:', gl.getProgramInfoLog(made), gl.getAttachedShaders(made).map((s) => gl.getShaderInfoLog(s)).join(' '));
      return null;
    }
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(made, i); at[name] = gl.getUniformLocation(made, name); }
    return { made, at };
  }
  function upload(print, image) {
    // Phones have less memory, and a smaller screen to fill.
    const scale = Math.min(1, (Math.min(screen.width, screen.height) < 700 ? 1400 : 2200) / Math.max(image.naturalWidth, image.naturalHeight));
    const copy = Object.assign(document.createElement('canvas'), { width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) });
    copy.getContext('2d').drawImage(image, 0, 0, copy.width, copy.height);
    print.texture ??= gl.createTexture();
    print.texels = [copy.width / 2, copy.height / 2];
    gl.bindTexture(gl.TEXTURE_2D, print.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, copy);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function setup() {
    show = program(VERTEX, FRAGMENT); room = program(ROOM_VERTEX, ROOM_FRAGMENT);
    if (!show || !room) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const print of prints) { print.texture = null; upload(print, print.image); }
    return true;
  }
  async function sharpen() {
    for (const print of stops) {
      const image = await loadImage(print.full).catch(() => null);
      if (!image) continue;
      print.image = image;
      if (!gl.isContextLost()) { upload(print, image); drawn = -1; wake(); }
    }
  }

  // Where everything hangs, for this window's shape
  let ratio, wide;
  function hang(print, x, z, yaw) {
    print.h = Math.min(2.35, 2.75 / print.shape); print.w = print.h * print.shape;
    Object.assign(print, { x, z, yaw: yaw * Math.PI / 180 });
  }
  const front = (print, d, up = 0) => ({ x: print.x + Math.sin(print.yaw) * d, y: up, z: print.z - Math.cos(print.yaw) * d });
  const restAt = (print) => Math.max(print.w / (ratio > 1 ? 0.84 : 0.6), print.h / (0.76 * ratio)) / wide;
  function fill(print) { // so close that the photo covers the view
    const d = Math.min(print.w, print.h / ratio) * 0.97 / wide;
    return front(print, d, Math.min(print.h * 0.035, (print.h - d * wide * ratio) / 2));
  }
  function arrange() {
    ratio = canvas.clientHeight / canvas.clientWidth;
    wide = 36 / (ratio > 1 ? 60 : 35); // width of the view one metre away: a longer lens for upright screens
    prints.forEach((print) => hang(print, 0, 0, 0));
    const gap = Math.max(6.5, 1.32 * Math.max(...stops.map(restAt)));
    stops.forEach((print, i) => {
      const side = i % 2 ? 1 : -1, last = i === stops.length - 1;
      if (i) hang(print, side * (last ? 0.8 : 2.4), i * gap, side * (last ? 4 : 12));
    });
    extras.forEach((print, i) => {
      const k = 1 + (i % (stops.length - 1)), side = k % 2 ? -1 : 1, row = Math.floor(i / (stops.length - 1));
      hang(print, side * (6 + row * 3.4), k * gap - 0.8 + row * 3, side * 24);
    });
  }

  const away = (from, print) => Math.hypot(print.x - from.x, print.z - from.z);
  // Camera place, heading and focus. k: 0-1 pulls back, whole numbers are the stops, the last part goes in.
  function camera(k) {
    const n = Math.min(Math.floor(k), stops.length), t = k - n;
    if (n === 0 || n === stops.length) {
      const print = stops[n ? n - 1 : 0], rest = front(print, restAt(print)), close = fill(print);
      const s = n ? ease(t) : 1 - ease(t);
      const eye = { x: mix(rest.x, close.x, s), y: mix(rest.y, close.y, s), z: mix(rest.z, close.z, s) };
      return { eye, yaw: print.yaw, focus: away(eye, print) };
    }
    const a = stops[n - 1], b = stops[n], A = front(a, restAt(a)), B = front(b, restAt(b));
    const eye = { x: mix(A.x, B.x, ease(t * 1.35)), y: 0.12 * Math.sin(Math.PI * ease(t)), z: mix(A.z, B.z, ease(t)) };
    return {
      eye,
      yaw: mix(a.yaw, Math.atan2(-(b.x - eye.x), b.z - eye.z), ease(t / 0.55)),
      focus: mix(away(eye, a), away(eye, b), ease(t / 0.6)),
    };
  }

  function paint(k) {
    const { eye, yaw, focus } = camera(k);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(room.made); gl.uniform1f(room.at.horizon, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const u = show.at;
    gl.useProgram(show.made);
    gl.uniform2f(u.eye2, eye.x, eye.y); gl.uniform2f(u.look, cos, sin);
    gl.uniform2f(u.zoom, 2 / wide, 2 / (wide * ratio)); gl.uniform1f(u.focus, Math.max(0.3, focus));
    const seen = prints.map((print) => ({ print, depth: -(print.x - eye.x) * sin + (print.z - eye.z) * cos }))
      .filter(({ print, depth }) => depth > -print.w).sort((a, b) => b.depth - a.depth);
    const put = (print, dx, dy, w, h) => {
      const c = Math.cos(print.yaw), s = Math.sin(print.yaw);
      gl.uniform3f(u.at, print.x + dx * c, EYE + dy, print.z + dx * s - eye.z);
      gl.uniform2f(u.turn, c, s); gl.uniform2f(u.size, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    for (const flip of [-1, 1]) {
      gl.uniform1f(u.flip, flip);
      for (const { print } of seen) {
        const w = print.w / 2, h = print.h / 2, room = flip < 0 ? 0.75 : 0.4; // space around it for the blur
        gl.bindTexture(gl.TEXTURE_2D, print.texture);
        gl.uniform2f(u.half_, w, h); gl.uniform2f(u.texels, ...print.texels);
        if (flip > 0) {
          gl.uniform1f(u.kind, 1);
          for (const side of [-1, 1]) put(print, side * w * 0.72, h + 4.1, 0.2, 4);
        }
        gl.uniform1f(u.kind, 0); put(print, 0, 0, w + room, h + room);
      }
    }
  }

  // Scrolling
  let now = null, drawn = -1, last = 0, running = false, quality = 1;
  function travel(p) { // how far the camera has come; whole numbers are the stops
    const v = p * length - EDGE;
    const part = Math.min(parts - 1, Math.max(0, Math.floor(v / (1 + HOLD))));
    return part + between(v - part * (1 + HOLD), 0, 1);
  }
  function draw(p) {
    const k = travel(p);
    if (k !== drawn && !gl.isContextLost()) { paint(k); drawn = k; }
    title.style.opacity = 1 - between(k, 0.12, 0.34);
    title.inert = k > 0.3;
    const stop = Math.min(stops.length, Math.max(1, Math.round(k)));
    if (caption.textContent !== stops[stop - 1].title) caption.textContent = stops[stop - 1].title;
    caption.style.opacity = 1 - between(Math.abs(k - stop), 0.12, 0.26);
  }
  function tick(time) {
    const goal = between(scrollY, 0, film.offsetHeight - pin.offsetHeight);
    now ??= goal;
    now += (goal - now) * (1 - Math.exp(-Math.min(64, time - last) / 110)); // the camera has a little weight
    if (Math.abs(goal - now) < 0.00005) now = goal;
    last = time;
    draw(now);
    running = now !== goal;
    if (running) requestAnimationFrame(tick);
  }
  function wake() {
    if (running) return;
    running = true; last = performance.now();
    requestAnimationFrame(tick);
  }
  function size() {
    const sharp = Math.min(devicePixelRatio, 2) * quality;
    canvas.width = Math.round(canvas.clientWidth * sharp); canvas.height = Math.round(canvas.clientHeight * sharp);
    drawn = -1;
  }
  // Times a busy frame, and lowers the resolution on devices that can't draw it quickly.
  function pace() {
    const pixel = new Uint8Array(4), k = Math.min(1.5, parts - 0.5);
    const time = (frames) => {
      const start = performance.now();
      for (let i = 0; i < frames; i++) paint(k);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits for the drawing to finish
      return (performance.now() - start) / frames;
    };
    time(1);
    while (time(3) > 9 && quality > 0.5) { quality *= 0.8; size(); }
    drawn = -1;
  }
  function fit() {
    size(); arrange(); wake();
  }

  if (!setup()) return;
  film.style.height = `${Math.round(100 + 78 * length)}vh`;
  document.documentElement.classList.add('has-film');
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => { if (setup()) { drawn = -1; wake(); } });
  addEventListener('scroll', wake, { passive: true });
  new ResizeObserver(fit).observe(canvas);
  fit();
  pace();
  sharpen();
}
