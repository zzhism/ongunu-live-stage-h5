import { CARDS, getReward } from './cards-config.js';
import { isDuetTrack, isDrumTrack } from './leaderboard.js';

export { getReward };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function attachCardTilt(element) {
  element.dataset.rarity = element.querySelector('header b')?.textContent.trim() || 'R';
  let frame = null;
  let activePointer = null;
  let reference = null;
  let motionEnabled = false;
  let disposed = false;

  function paint(horizontal, vertical) {
    const x = clamp(horizontal, -1, 1);
    const y = clamp(vertical, -1, 1);
    element.style.setProperty('--tilt-x', `${(-y * 13).toFixed(2)}deg`);
    element.style.setProperty('--tilt-y', `${(x * 17).toFixed(2)}deg`);
    element.style.setProperty('--foil-x', `${50 + x * 45}%`);
    element.style.setProperty('--foil-y', `${50 + y * 45}%`);
    element.style.setProperty('--foil-angle', `${Math.round(114 + 25 * x - 12 * y)}deg`);
  }

  function move(event) {
    if (activePointer !== null && event.pointerId !== activePointer) return;
    if (activePointer === null && event.pointerType !== 'mouse') return;
    const bounds = frame || element.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    paint((event.clientX - bounds.left) * 2 / bounds.width - 1,
      (event.clientY - bounds.top) * 2 / bounds.height - 1);
  }

  function press(event) {
    if (activePointer !== null) return;
    activePointer = event.pointerId;
    frame = element.getBoundingClientRect();
    element.setPointerCapture?.(event.pointerId);
    move(event);
  }

  function release(event) {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    frame = null;
    reference = null;
    paint(0, 0);
  }

  function leave() {
    if (activePointer === null) paint(0, 0);
  }

  function orient(event) {
    if (activePointer !== null || !Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
    if (!reference) reference = { beta: event.beta, gamma: event.gamma };
    paint((event.gamma - reference.gamma) / 24, (event.beta - reference.beta) / 28);
  }

  element.addEventListener('pointerdown', press);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', release);
  element.addEventListener('pointercancel', release);
  element.addEventListener('lostpointercapture', release);
  element.addEventListener('pointerleave', leave);

  return {
    async enableMotion() {
      if (disposed || !window.DeviceOrientationEvent) return false;
      if (motionEnabled) return true;
      try {
        const sensor = window.DeviceOrientationEvent;
        if (sensor.requestPermission && await sensor.requestPermission() !== 'granted') return false;
        if (disposed) return false;
        window.addEventListener('deviceorientation', orient);
        motionEnabled = true;
        return true;
      } catch { return false; }
    },
    destroy() {
      disposed = true;
      window.removeEventListener('deviceorientation', orient);
      element.removeEventListener('pointerdown', press);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', release);
      element.removeEventListener('pointercancel', release);
      element.removeEventListener('lostpointercapture', release);
      element.removeEventListener('pointerleave', leave);
      for (const property of ['--tilt-x', '--tilt-y', '--foil-x', '--foil-y', '--foil-angle']) {
        element.style.removeProperty(property);
      }
    },
  };
}

const DISPLAY = '"ONG Poster Syne", "Arial Black", "PingFang SC", sans-serif';
const MONO = '"ONG Poster Mono", "Courier New", "PingFang SC", monospace';
const SANS = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
let fontLoad;

function posterFonts() {
  if (!fontLoad && typeof FontFace !== 'undefined' && document.fonts) {
    const faces = [
      ['ONG Poster Syne', 'Syne-Variable.ttf', { weight: '400 800' }],
      ['ONG Poster Mono', 'SpaceMono-Regular.ttf', {}],
    ];
    fontLoad = Promise.all(faces.map(async ([family, file, options]) => {
      const url = new URL(`../assets/fonts/${file}`, import.meta.url);
      try {
        const font = await new FontFace(family, `url("${url.href}")`, options).load();
        document.fonts.add(font);
      } catch { /* System fonts also support the offline poster layout. */ }
    }));
  }
  return fontLoad;
}

function loadCardImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('小卡图片加载失败，请重试'));
    image.src = url;
  });
}

function fittedText(ctx, text, x, y, width, size, family, weight = 400) {
  ctx.font = `${weight} ${size}px ${family}`;
  const measured = ctx.measureText(text).width;
  if (measured > width) ctx.font = `${weight} ${size * width / measured}px ${family}`;
  ctx.fillText(text, x, y);
}

function cornerMarks(ctx, x, y, size) {
  const line = 22;
  ctx.lineWidth = 3;
  for (const [left, top, dx, dy] of [
    [x, y, 1, 1], [x + size, y, -1, 1], [x, y + size, 1, -1], [x + size, y + size, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(left + dx * line, top);
    ctx.lineTo(left, top);
    ctx.lineTo(left, top + dy * line);
    ctx.stroke();
  }
}

function cardOutline(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function drawCardPanel(ctx, image, card, entry) {
  const paper = '#f4f4f0';
  ctx.fillStyle = '#141415';
  ctx.fillRect(0, 266, 1080, 977);
  ctx.fillStyle = '#59595b';
  ctx.fillRect(54, 278, 972, 2);
  ctx.fillStyle = '#bebec2';
  fittedText(ctx, '收藏版次', 57, 387, 236, 30, SANS, 600);
  fittedText(ctx, 'EDITION', 58, 429, 232, 23, MONO);
  ctx.fillStyle = paper;
  fittedText(ctx, card.rarity, 51, 545, 257, 97, DISPLAY, 800);
  fittedText(ctx, card.title, 56, 618, 270, 48, SANS, 650);
  ctx.fillStyle = '#717175';
  ctx.fillRect(55, 669, 237, 2);
  ctx.fillStyle = '#bebec2';
  fittedText(ctx, '本场评级', 57, 743, 230, 30, SANS, 600);
  fittedText(ctx, 'LIVE GRADE', 58, 782, 235, 23, MONO);
  ctx.fillStyle = paper;
  fittedText(ctx, entry.grade, 50, 894, 255, 110, DISPLAY, 800);
  ctx.fillStyle = '#bebec2';
  fittedText(ctx, '收藏编号', 56, 1111, 280, 28, SANS);
  ctx.fillStyle = paper;
  fittedText(ctx, entry.serial, 55, 1165, 300, 40, MONO);

  // The collectible is printed at its own 5:7 proportions, with a die-cut
  // rim and a personal serial in the same location as the interactive card.
  const height = 848, width = 606;
  ctx.save();
  ctx.translate(677, 751);
  ctx.rotate(4.5 * Math.PI / 180);
  ctx.translate(-width / 2, -height / 2);
  ctx.shadowColor = '#000b';
  ctx.shadowBlur = 29;
  ctx.shadowOffsetX = 15;
  ctx.shadowOffsetY = 23;
  cardOutline(ctx, 1, 3, width, height, 19);
  ctx.fillStyle = '#939391';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  cardOutline(ctx, 0, 0, width, height, 19);
  ctx.save();
  ctx.clip();
  ctx.drawImage(image, 0, 0, width, height);
  ctx.fillStyle = ['SR', 'SSR'].includes(card.rarity) ? '#eeeeed' : '#101013';
  ctx.textAlign = 'right';
  fittedText(ctx, entry.serial, width * 0.934, height * 0.969, width * 0.286, 15, MONO);
  ctx.restore();
  ctx.strokeStyle = '#dcdbd8';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = '#c4c4c2';
  ctx.lineWidth = 2;
  ctx.setLineDash([11, 11]);
  ctx.beginPath();
  ctx.moveTo(51, 1225);
  ctx.lineTo(1029, 1225);
  ctx.stroke();
  ctx.setLineDash([]);
}

function stat(ctx, label, value, x, y, width) {
  ctx.fillStyle = '#51514d';
  fittedText(ctx, label, x, y, width, 25, MONO);
  ctx.fillStyle = '#131312';
  fittedText(ctx, String(value), x - 2, y + 69, width, 62, MONO);
}

export async function createResultPoster({ entry, rank = entry.rank, projected = false }) {
  const card = CARDS[entry.rarity] ?? getReward(entry);
  const [image] = await Promise.all([loadCardImage(card.image), posterFonts()]);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法绘制海报');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(0, 0, 1080, 1920);
  ctx.fillStyle = '#141415';
  ctx.fillRect(0, 0, 1080, 280);
  ctx.fillStyle = '#f4f4f0';
  ctx.beginPath();
  ctx.arc(65, 57, 10, 0, Math.PI * 2);
  ctx.fill();
  fittedText(ctx, 'LIVE STAGE  /  FAN EDITION', 88, 67, 650, 27, MONO);
  ctx.textAlign = 'right';
  fittedText(ctx, '现场应援记录', 1028, 67, 260, 30, SANS, 650);
  ctx.textAlign = 'left';
  ctx.fillRect(52, 87, 976, 3);
  fittedText(ctx, 'RESULT', 48, 251, 986, 183, DISPLAY, 800);

  drawCardPanel(ctx, image, card, entry);

  ctx.fillStyle = '#131312';
  fittedText(ctx, entry.nickname, 52, 1340, 638, 59, SANS, 700);
  const difficulty = isDuetTrack(entry) ? 'F / J' : isDrumTrack(entry) ? 'F SOLO' :
    { easy: 'LOW', normal: 'MID', hard: 'HIGH' }[entry.difficulty];
  const mode = entry.mode === 'full' ? 'FULL STAGE' : '60 SEC';
  ctx.textAlign = 'right';
  fittedText(ctx, `${difficulty}  /  ${mode}`, 1028, 1338, 303, 28, MONO);
  ctx.textAlign = 'left';
  ctx.fillRect(52, 1370, 976, 2);

  ctx.fillStyle = '#51514d';
  fittedText(ctx, '最终得分  /  SCORE', 52, 1426, 658, 27, MONO);
  ctx.fillStyle = '#131312';
  fittedText(ctx, entry.score.toLocaleString('en-US'), 47, 1557, 973, 132, MONO);

  stat(ctx, '最高连击  /  MAX COMBO', entry.maxCombo, 52, 1637, 480);
  stat(ctx, projected ? '本机预估名次  /  RANK' : '本机应援榜  /  RANK', `#${rank}`, 579, 1637, 448);

  ctx.fillStyle = '#151514';
  ctx.fillRect(0, 1750, 1080, 170);
  ctx.fillStyle = '#f1f0eb';
  fittedText(ctx, 'ONGUNU  //  龙韵竹', 52, 1831, 792, 60, DISPLAY, 750);
  fittedText(ctx, 'LET IT GROW', 54, 1880, 725, 27, MONO);
  ctx.strokeStyle = '#f1f0eb';
  cornerMarks(ctx, 912, 1777, 116);
  ctx.textAlign = 'center';
  fittedText(ctx, 'QR', 970, 1832, 85, 36, MONO);
  fittedText(ctx, '预留区', 970, 1867, 92, 21, SANS);

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('海报导出失败，请重试')), 'image/png');
  });
}
