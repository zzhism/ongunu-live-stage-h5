// The V8 VJ is timed to the original master. Each delivery file starts at frame zero
// of its own audio version; gameplay latency calibration must never shift the wall.
const CLIP_IN = 83.49;
const INK_WIDTH = 484, INK_HEIGHT = 365;
const TAU = Math.PI * 2;
const src = name => new URL('../assets/stage/' + name, import.meta.url).href;
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const norm = value => Number.isFinite(value) ? clamp(value) : 0;

function image(name) {
  const plate = new Image();
  plate.src = src(name + '.webp');
  return plate;
}

function plate(ctx, img, box, dx = 0, dy = 0, opacity = 1) {
  if (!img.complete || !img.naturalWidth || opacity <= 0) return;
  ctx.globalAlpha = clamp(opacity);
  ctx.drawImage(img, box.x + dx, box.y + dy, box.w, box.h);
  ctx.globalAlpha = 1;
}

function spotlight(ctx, lamp, from, to, w, h, intensity, width) {
  if (intensity < .015 || !lamp.complete || !lamp.naturalWidth) return;
  const top = from*w, bottom = to*w, reach = h*.96, spread = w*width*1.65;
  ctx.save();
  ctx.globalAlpha = clamp(intensity);
  ctx.translate(top, 0);
  ctx.transform(1, 0, (bottom-top)/reach, 1, 0, 0);
  ctx.drawImage(lamp,-spread,0,spread*2,reach);
  ctx.restore();
}

// This strip is a low/mid/high level display: its groups use measured band energy.
// Tiny staggered tops echo a physical stage strip without obscuring the projection.
function spectrum(ctx, w, h, music, heat) {
  const values = [norm(music.low), norm(music.mid), norm(music.high)];
  const base = h * .842, columns = 36, step = w / columns;
  ctx.fillStyle = 'rgba(244,244,232,' + (.36 + heat*.24) + ')';
  for (let i = 0; i < columns; i++) {
    const bin = i % 12;
    const weight = .36 + .64 * Math.sin((bin + 1) * Math.PI / 14);
    const peak = values[Math.floor(i / 12)] * weight * h * (.072 + heat*.033);
    if (peak > 1.3) ctx.fillRect(i * step + step * .29, base - peak, step * .38, peak);
  }
}

export class StageVJ {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', {alpha: true});
    this.media = document.createElement('video');
    this.media.muted = true;
    this.media.defaultMuted = true;
    this.media.playsInline = true;
    this.media.setAttribute('muted', '');
    this.media.setAttribute('playsinline', '');
    this.media.setAttribute('webkit-playsinline', '');
    this.media.setAttribute('aria-hidden', 'true');
    this.media.disablePictureInPicture = true;
    this.media.preload = 'none';
    this.media.className = 'stage-film';
    // A visible inline video stays on the browser's normal compositing path on iOS.
    // The transparent foreground canvas sits above it in the same stage viewport.
    this.media.addEventListener('playing', () => {
      if (!this.media.paused) this.media.classList.add('presenting');
    });
    this.media.addEventListener('error', () => this.media.classList.remove('presenting'));
    this.visual = document.createElement('div');
    this.visual.className = 'stage-visual';
    canvas.before(this.visual);
    this.visual.append(this.media, canvas);
    canvas.style.position = 'relative';
    this.lamp = image('light-cone');
    this.sources = new Map();
    this.loadGeneration = 0;
    this.artist = new Image();
    this.artist.src = new URL('../assets/performer.webp', import.meta.url).href;
    this.backline = image('backline-ink');
    this.crowd = image('crowd-ink');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.mode = null;
    this.playRequest = 0;
    this.reset();
  }

  reset() {
    this.pause();
    this.shots = [];
    this.held = new Set();
    this.nextPlayAttempt = 0;
    this.lastSeek = -Infinity;
    this.lastDraw = null;
    this.lightLevel = 0;
    this.accent = 0;
    this.lanes = 4;
  }

  prepare(mode = 'clip') {
    const next = mode === 'full' ? 'full' : 'clip';
    this.pause();
    this.media.classList.remove('presenting');
    this.nextPlayAttempt = 0;
    this.lastSeek = -Infinity;
    if (next !== this.mode) {
      this.mode = next;
      this.media.preload = 'auto';
      this.loader?.abort();
      const version = ++this.loadGeneration;
      this.loader = new AbortController();
      this.media.removeAttribute('src');
      this.media.load();
      this.loadFilm(next, version, this.loader.signal);
    } else if (this.media.readyState >= 1) {
      this.media.currentTime = 0;
    }
  }

  async loadFilm(mode, version, signal) {
    const url = src('vj-' + mode + '.mp4?v=2');
    let playable = this.sources.get(mode);
    if (!playable) {
      try {
        // On basic static preview servers, assigning currentTime can silently jump
        // to zero when MP4 byte ranges are unsupported. Reuse that same 200 body
        // as a seekable Blob. A range-enabled deployment streams the native URL.
        const r = await fetch(url, {headers:{Range:'bytes=0-0'}, signal});
        if (r.status === 206) {
          await r.body?.cancel();
          playable = url;
        } else if (r.ok) {
          const blob = await r.blob();
          if (signal.aborted) return;
          playable = URL.createObjectURL(blob);
        }
      } catch {
        if (signal.aborted) return;
      }
      playable ||= url;
      if (version !== this.loadGeneration) return;
      this.sources.set(mode, playable);
    }
    if (version !== this.loadGeneration) return;
    this.media.src = playable;
    this.media.load();
  }

  pause() {
    this.playRequest++;
    this.pendingPlay = false;
    this.media.pause();
    this.held?.clear();
  }

  sync(time, running, now) {
    const video = this.media;
    if (video.readyState < 1) return;
    const target = clamp(time, 0, Math.max(0, video.duration - .04));
    const drift = target - video.currentTime;
    if (!video.seeking && Math.abs(drift) > .17 && now - this.lastSeek > 300) {
      video.currentTime = target;
      this.lastSeek = now;
    }
    if (!running || document.hidden) {
      if (!video.paused || this.pendingPlay) this.pause();
      return;
    }
    // Small rate adjustments avoid a visible seek for bounded decoder jitter.
    if (!video.seeking) {
      const rate = Math.abs(drift) < .032 ? 1 : clamp(1 + drift * .4, .96, 1.04);
      if (Math.abs(rate - video.playbackRate) > .003) video.playbackRate = rate;
    }
    if (video.paused && !video.ended && !this.pendingPlay && video.readyState >= 2 && now >= this.nextPlayAttempt) {
      const request = ++this.playRequest;
      this.pendingPlay = true;
      this.nextPlayAttempt = now + 700;
      const promise = video.play();
      Promise.resolve(promise).catch(() => {}).finally(() => {
        if (request === this.playRequest) this.pendingPlay = false;
      });
    }
  }

  gesture({kind = 'down', lane, fromLane, lanes} = {}) {
    if (!Number.isInteger(lane)) return;
    if ([1,2,4].includes(lanes)) this.lanes = lanes;
    if (kind === 'up') {
      this.held.delete(lane);
      return;
    }
    const moved = kind === 'move' && Number.isInteger(fromLane) && fromLane !== lane;
    if (moved) this.held.delete(fromLane);
    this.held.add(lane);
    this.shot(lane, moved ? fromLane : lane, moved ? 'slide' : 'touch', moved ? .77 : .38);
  }

  shot(lane, from, type, strength) {
    const count = this.lanes;
    const position = n => clamp((n + .5) / count, .06, .94);
    this.shots.push({start: performance.now(), to: position(lane), from: position(from),
      duration: type === 'slide' ? 420 : type === 'spiral' ? 360 : 235, type, strength});
    if (this.shots.length > 24) this.shots.shift();
  }

  react(value) {
    const e = typeof value === 'string' ? {judgment: value} : (value || {});
    const judge = String(e.judgment || '').toLowerCase();
    if ([1,2,4].includes(e.lanes)) this.lanes = e.lanes;
    if (judge === 'miss') return;
    const lane = Number.isInteger(e.lane) ? e.lane : Math.floor(this.lanes / 2);
    const type = e.type || (judge === 'spiral' ? 'spiral' : 'tap');
    const end = type === 'slide' && Number.isInteger(e.endLane) ? e.endLane : lane;
    const strength = (judge === 'perfect' || type === 'spiral' ? .95 : .76) * (.8 + norm(e.strength) * .2);
    this.shot(end, lane, type, strength);
  }

  draw({time = 0, sourceTime, mode, beat = 0, music = {}, combo = 0, fever = false,
    playing = true, lanes} = {}) {
    const now = performance.now();
    // The stage film runs at 24 fps. Keep note motion and input at display rate.
    if (this.lastDraw !== null &&
        Math.floor(now * .024) === Math.floor(this.lastDraw * .024)) return;
    const canvas = this.canvas, ctx = this.ctx;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!ctx || !w || !h) return;
    if (mode && mode !== this.mode || !this.mode) this.prepare(mode || 'clip');
    if ([1,2,4].includes(lanes)) this.lanes = lanes;
    const t = Math.max(0, Number.isFinite(sourceTime) ? sourceTime - (this.mode === 'clip' ? CLIP_IN : 0) : time);
    this.sync(t, playing, now);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const pw = Math.round(w * ratio), ph = Math.round(h * ratio);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    ctx.setTransform(pw/w, 0, 0, ph/h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const reduce = this.reduced.matches;
    const targetLevel = fever || combo >= 30 ? 2 : combo >= 15 ? 1 : 0;
    const blend = 1 - Math.exp(-Math.min(48, now - (this.lastDraw ?? now)) / 155);
    this.lastDraw = now;
    this.lightLevel += (targetLevel - this.lightLevel) * blend;
    this.accent += (norm(music.accent) - this.accent) * blend;
    const level = this.lightLevel, heat = clamp(level-1);
    const low = norm(music.low), mid = norm(music.mid), high = norm(music.high);
    const accent = this.accent;
    const phase = norm(beat), jump = Math.sin(Math.PI * phase);
    const motion = reduce ? 0 : Math.max(0,time);
    this.shots = this.shots.filter(s => now-s.start < s.duration);
    let impact = 0;
    for (const shot of this.shots) {
      const age = now-shot.start, p = clamp(age/shot.duration);
      const light = Math.min(1, age/80) * (1-p) * shot.strength * .55;
      impact = Math.max(impact, light);
      const x = shot.from+(shot.to-shot.from)*(1-(1-p)**2);
      spotlight(ctx,this.lamp,1-shot.from,x,w,h,light*(reduce ? .4 : 1),.08);
    }

    // The black-and-white film fills the back wall. Stage print, performer and
    // crowd have independent mattes so the moving VJ stays visible around them.
    const iw = Math.max(w, h*INK_WIDTH/INK_HEIGHT);
    const ih = iw*INK_HEIGHT/INK_WIDTH;
    const box = {x:(w-iw)/2, y:(h-ih)*.48, w:iw, h:ih};
    const topLight = ctx.createLinearGradient(0, 0, 0, h * .72);
    topLight.addColorStop(0, 'rgba(244,244,240,' + (.065 + high * .08) + ')');
    topLight.addColorStop(1, 'rgba(244,244,240,0)');
    ctx.fillStyle = topLight;
    ctx.fillRect(0, 0, w, h * .72);
    // Light pools preserve a silhouette across the V8 signal/void sections.
    const fog = ctx.createRadialGradient(w*.49,h*.43,h*.03,w*.49,h*.46,h*.49);
    fog.addColorStop(0,'rgba(246,244,230,'+(.22+low*.12)+')');
    fog.addColorStop(1,'rgba(246,244,230,0)');
    ctx.fillStyle = fog;
    ctx.fillRect(0,0,w,h);
    const phrase = Number.isFinite(music.phrase) ? music.phrase : 0;
    const swing = Math.sin(motion*.62 + phrase*.36) * (reduce ? 0 : .1);
    const intensity = .20 + high*.21 + accent*.16 + level*.045;
    spotlight(ctx,this.lamp,.12,.35+swing,w,h,intensity,.105);
    spotlight(ctx,this.lamp,.88,.62-swing,w,h,intensity,.105);
    const addedLights = intensity*.86*clamp(level);
    spotlight(ctx,this.lamp,.32,.59+swing,w,h,addedLights,.085);
    spotlight(ctx,this.lamp,.67,.36-swing,w,h,addedLights,.085);
    spotlight(ctx,this.lamp,.04,.75-swing,w,h,intensity*.79*heat,.078);
    spotlight(ctx,this.lamp,.96,.23+swing,w,h,intensity*.79*heat,.078);
    for (const lane of this.held) {
      const x = (lane+.5)/this.lanes;
      spotlight(ctx,this.lamp,1-x,x,w,h,.18+mid*.15,.055);
    }
    spectrum(ctx,w,h,music,heat);
    plate(ctx,this.backline,box,0,0,.91);
    // A portrait LED panel projects the original single artwork in front of the VJ wall.
    // Its edges frame the cover's photographic/illustrated split and the original crop.
    const panelHeight = h * .83;
    const panelWidth = Math.min(w * .52, panelHeight * 468 / 720);
    const panelLeft = (w - panelWidth) / 2, panelTop = h * .115;
    const panel = {x:panelLeft, y:panelTop, w:panelWidth, h:panelHeight};
    ctx.fillStyle = 'rgba(9,10,10,.67)';
    ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
    plate(ctx, this.artist, panel);
    const wash = ctx.createLinearGradient(0, panel.y + panel.h * .6, 0, panel.y + panel.h);
    wash.addColorStop(0, 'rgba(5,5,5,0)');
    wash.addColorStop(1, 'rgba(5,5,5,.88)');
    ctx.fillStyle = wash;
    ctx.fillRect(panel.x, panel.y + panel.h * .6, panel.w, panel.h * .4);
    ctx.strokeStyle = 'rgba(244,244,240,' + (.28 + accent * .25 + impact * .22) + ')';
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(panel.x) + .5, Math.round(panel.y) + .5, Math.round(panel.w), Math.round(panel.h));
    const bounce = reduce ? 0 : h*jump*(.005+low*.009+level*.006) + h*impact*.004;
    // Only the foremost fan row bobs; ink strikes the bottom edge to join the lanes.
    plate(ctx,this.crowd,box,0,-bounce);
    ctx.fillStyle = '#070708';
    ctx.fillRect(0,h-Math.max(2,bounce+1),w,Math.max(2,bounce+1));
  }
}
