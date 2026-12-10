import { CARDS, RARITIES } from './cards-config.js';
import { setupCalibration } from './tap-calibration.js';
import { attachCardTilt, createResultPoster } from './cards.js';
import { leaderboard, isDuetTrack, isCurrentChart, isDrumTrack } from './leaderboard.js';

const $ = id => document.getElementById(id);
const LEVEL = { easy:'LOW', normal:'MID', hard:'HIGH' };
const rules = { R:'完成演出', SR:'准确率 80%', SSR:'准确率 92%', UR:'全连' };
export function read(key, fallback = '') {
  try { return localStorage.getItem('ongunu.live.' + key) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem('ongunu.live.' + key, value); } catch { /* In-memory UI still works. */ }
}
const OFFSET_KEY = 'user-offset-v4';
export function loadUserOffset() {
  const saved = read(OFFSET_KEY);
  if (saved !== '') return Math.max(-150,Math.min(150,Number(saved)||0));
  const historical = read('offset');
  if (historical === '') return 0;
  // Earlier versions subtracted the saved adjustment from the clock.
  const migrated=Math.max(-150,Math.min(150,-Number(historical)||0));
  write(OFFSET_KEY,migrated);
  return migrated;
}
const savedCards = new Map();
for (const rarity of RARITIES) {
  const value = read('card.' + rarity);
  if (value) savedCards.set(rarity, value);
}

function tag(name, text, className) {
  const element = document.createElement(name);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function action(label, handler, style = 'modal-action') {
  const button = tag('button', label, style);
  button.type = 'button'; button.addEventListener('click', handler);
  return button;
}

const backdrop = $('sheet-backdrop'), body = $('sheet-body');
let onDismiss, onCleanup, returnFocus;
export function sheet(title, { dismiss, cleanup } = {}) {
  const wasOpen = !backdrop.hidden;
  if (wasOpen) onCleanup?.();
  else returnFocus = document.activeElement;
  onDismiss = dismiss; onCleanup = cleanup;
  $('sheet-title').textContent = title; body.replaceChildren(); backdrop.hidden = false;
  for (const screen of document.querySelectorAll('.screen')) screen.inert = true;
  $('close-sheet').focus({preventScroll:true});
  return body;
}
export function closeSheet() {
  if (backdrop.hidden) return;
  onCleanup?.(); onCleanup = null; onDismiss = null;
  backdrop.hidden = true; body.replaceChildren();
  for (const screen of document.querySelectorAll('.screen')) screen.inert = false;
  if (returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({preventScroll:true});
}
function dismissSheet() { if (onDismiss) onDismiss(); else closeSheet(); }
$('close-sheet').onclick = dismissSheet;
backdrop.addEventListener('click', event => { if (event.target === backdrop) dismissSheet(); });
document.addEventListener('keydown', event => {
  if (backdrop.hidden) return;
  if (event.key === 'Escape') { event.preventDefault(); dismissSheet(); return; }
  if (event.key !== 'Tab') return;
  const focusable = Array.from(backdrop.querySelectorAll('button:not(:disabled),a[href],input')).filter(el => el.getClientRects().length);
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
});

let toastTimer;
export function notify(message) {
  clearTimeout(toastTimer); $('notice').textContent = message; $('notice').hidden = false;
  toastTimer = setTimeout(() => { $('notice').hidden = true; }, 3000);
}

function hitSoundToggle(initial, onHitSound) {
  const toggle = tag('button',undefined,'hit-sound-toggle');
  toggle.type='button';toggle.id='hit-sound';toggle.setAttribute('role','switch');
  toggle.setAttribute('aria-label','按键音效');
  const state=tag('span',undefined,'toggle-state');
  toggle.append(tag('span','按键音效'),state);
  function paint(enabled) {
    toggle.setAttribute('aria-checked',String(enabled));state.textContent=enabled?'开启':'静音';
  }
  paint(initial);
  toggle.onclick=()=>{
    const enabled=toggle.getAttribute('aria-checked')!=='true';
    write('hit-sound',enabled?'on':'off');onHitSound(enabled);paint(enabled);
  };
  return toggle;
}
export function settings({offset, speed, hitSoundEnabled, onOffset, onSpeed, onHitSound}) {
  let disposeCalibration;
  const panel = sheet('设置与玩法', {cleanup:()=>disposeCalibration?.()});
  panel.innerHTML = `
    <label class="setting-value" for="offset">音画延迟微调 <output id="offset-value"></output></label>
    <input id="offset" type="range" min="-150" max="150" step="5">
    <div class="scale"><span>−150 ms</span><span>0</span><span>+150 ms</span></div>
    <p>常被判晚就往左调，常被判早就往右调。换耳机后可再测一次。</p>
    <div class="tap-calibration"><button type="button" class="modal-action cal-start">一键听拍校准</button><button type="button" class="cal-pad" hidden>跟拍点这里</button><p role="status"></p></div>
    <label class="setting-value" for="travel-speed">音符下落速度 <select id="travel-speed"><option value="0.85">舒缓 ×0.85</option><option value="1">标准 ×1.0</option><option value="1.15">快速 ×1.15</option></select></label>
    <h3>跟着原曲演奏</h3><p>白块到达圆盘时点左侧打鼓，紫块到达圆盘时点右侧接人声。遇到紫色长条，右手按住到尾端，左手可以继续打鼓。按住会推高这一句人声，松手回到原曲音量。</p>
    <p>30 连击开启双倍 FEVER。点舞台右上角可暂停。<span class="key-copy">键盘用 F / J 演奏，空格暂停或继续。</span></p>
    <h3>如何解锁小卡</h3><p>完赛获 R，准确率达到 80% 获 SR，达到 92% 获 SSR，全连获 UR。</p>`;
  const travel = $('travel-speed'); travel.value = String(speed);
  travel.onchange = () => {const n=Number(travel.value);write('travel',n);onSpeed(n);};
  const slider = $('offset'), value = $('offset-value');
  const paint = n => {slider.value=n;value.textContent=(n>0?'+':'')+n+' ms';};
  const saveOffset = n => {paint(n);write(OFFSET_KEY,n);onOffset(n);};
  paint(offset);
  panel.querySelector('.tap-calibration').after(hitSoundToggle(hitSoundEnabled,onHitSound));
  disposeCalibration=setupCalibration(panel.querySelector('.tap-calibration'),saveOffset);
  slider.oninput = () => saveOffset(Number(slider.value));
  panel.append(action('恢复 0 ms',()=>saveOffset(0)));
}

export function showBoard(currentId) {
  const panel = sheet('应援排行榜');
  const entries = leaderboard.list();
  panel.append(tag('p','高潮精华 · 本机应援榜 · 含 ' + entries.filter(entry => entry.isDemo).length + ' 条示范成绩。'));
  const wrap = tag('div',undefined,'board-wrap'), table = tag('table',undefined,'board');
  const heading = table.createTHead().insertRow();
  for (const name of ['排名','应援代号','舞台','得分']) heading.append(tag('th',name));
  const rows = table.createTBody();
  for (const entry of entries) {
    const row = rows.insertRow();
    if (entry.id === currentId) row.className = 'own';
    row.insertCell().textContent = String(entry.rank).padStart(2,'0');
    const fan = row.insertCell(); fan.append(tag('b',entry.nickname),tag('small', entry.badge + (isCurrentChart(entry) ? '' : ' · 旧谱') + (entry.id === currentId ? ' · 本场' : '')));
    const label = isDuetTrack(entry) ? 'F / J 双键' :
      isDrumTrack(entry) ? 'F 单轨' : LEVEL[entry.difficulty];
    const mode = row.insertCell(); mode.append(tag('span',label),tag('small','60s'));
    const stats = row.insertCell(); stats.append(tag('b',entry.score.toLocaleString()),tag('small','COMBO ' + entry.maxCombo));
  }
  wrap.append(table); panel.append(wrap);
  const own = rows.querySelector('.own');
  if (own) requestAnimationFrame(() => own.scrollIntoView({block:'nearest'}));
}

let resultData, resultTilt, posterVersion = 0;
function cardContent(rarity, serial) {
  const card = tag('div',undefined,'holo-card');
  card.innerHTML = '<img alt=""><div class="foil"></div><header><b></b><span>ONGUNU</span></header><footer><b></b><span></span></footer>';
  card.dataset.rarity = rarity;
  card.querySelector('img').src = CARDS[rarity].image;
  card.querySelector('img').alt = CARDS[rarity].title;
  card.querySelector('header b').textContent = rarity;
  card.querySelector('footer b').textContent = CARDS[rarity].title;
  card.querySelector('footer span').textContent = serial;
  return card;
}
export function refreshCollection() { $('collection-count').textContent = savedCards.size + '/4'; }
export function showCollection() {
  const panel = sheet('限定小卡图鉴');
  panel.append(tag('p','已收藏 ' + savedCards.size + ' / 4 · 点选卡面可查看工艺与解锁条件。'));
  const grid = tag('div',undefined,'collection');
  for (const rarity of RARITIES) {
    const serial = savedCards.get(rarity), design = CARDS[rarity];
    const tile = tag('button',undefined,'collect'); tile.type = 'button';
    const image = tag('img'); image.src = design.image; image.alt = rarity + ' ' + design.title;
    tile.append(image, tag('span', serial ? '已收藏' : rules[rarity], 'collect-state'));
    tile.onclick = () => {
      let tilt;
      const panel = sheet(design.title, {cleanup: () => tilt?.destroy()});
      const container = tag('div',undefined,'collection-view');
      const card = cardContent(rarity, serial || 'PREVIEW');
      container.append(card,tag('p',serial ? '已收藏 · ' + serial : '解锁条件 · ' + rules[rarity],'card-rule'),action('返回图鉴',showCollection));
      panel.append(container); tilt = attachCardTilt(card);
    };
    grid.append(tile);
  }
  panel.append(grid);
}
function resultEntry() {
  return leaderboard.preview({...resultData, nickname:$('nickname').value});
}

function renderStandings(placement) {
  const rows = $('result-standings'), own = placement.entry;
  rows.replaceChildren();
  const leaders = leaderboard.list().filter(row => row.id !== own.id).slice(0,4);
  const lineup = [own, ...leaders].sort((a,b) => b.score - a.score || b.accuracy - a.accuracy);
  for (const entry of lineup) {
    const mine = entry.id === own.id;
    const rank = mine ? placement.rank : (placement.projected && entry.rank >= placement.rank ? entry.rank+1 : entry.rank);
    const row = tag('li',undefined,mine ? 'mine' : '');
    const label = isCurrentChart(entry) ? entry.nickname : entry.nickname + ' · 旧谱';
    row.append(tag('span',String(rank).padStart(2,'0'),'place'),tag('span',mine && placement.projected ? '本场 · 待登榜' : label,'name'),tag('span',String(entry.score).padStart(6,'0')));
    rows.append(row);
  }
}
export function renderResult(result, id) {
  resultData = {...result, id, mode:result.mode === 'clip' ? '60s':'full', accuracy:result.accuracy / 100};
  $('nickname').value = read('fan'); $('nickname').disabled = false;
  $('submit-score').disabled = false; $('submit-score').firstChild.textContent = '登榜 ';
  const placement = resultEntry(), {entry,rank} = placement;
  renderStandings(placement);
  const card = CARDS[entry.rarity];
  if (!savedCards.has(entry.rarity)) {
    savedCards.set(entry.rarity,entry.serial); write('card.' + entry.rarity,entry.serial); refreshCollection();
  }
  $('grade').textContent = entry.grade; $('final-score').textContent = String(entry.score).padStart(6,'0');
  $('num-perfect').textContent = result.counts.PERFECT; $('num-great-good').textContent = result.counts.GREAT + ' / ' + result.counts.GOOD;
  $('num-miss').textContent = result.counts.MISS; $('won-card').dataset.rarity = entry.rarity;
  $('max-combo').textContent = entry.maxCombo; $('accuracy').textContent = result.accuracy.toFixed(1) + '%';
  $('result-mode').textContent = result.mode === 'clip'
    ? '60s · 双手合奏 ' + result.duets.completed + ' / ' + result.duets.total
    : LEVEL[result.difficulty] + ' / FULL';
  $('card-art').src = card.image; $('card-art').alt = card.title;
  $('rarity').textContent = entry.rarity; $('card-name').textContent = card.title; $('serial').textContent = entry.serial;
  $('rank-info').textContent = '本场预计第 ' + rank + ' 名，登榜后保存战绩。';
  resultTilt?.destroy(); resultTilt = attachCardTilt($('won-card'));
  $('motion').textContent = '开启体感';
  $('motion').hidden = !window.DeviceOrientationEvent || !matchMedia('(pointer: coarse)').matches;
  $('motion').onclick = async () => {
    const ok = await resultTilt.enableMotion();
    $('motion').textContent = ok ? '体感已开启':'可用手指拖动';
  };
  $('result').querySelector('.result-body').scrollTop = 0;
}
export function clearResult() {
  posterVersion++; resultTilt?.destroy(); resultTilt = null; resultData = null;
  $('make-poster').disabled = false;
}
$('fan-form').addEventListener('submit', event => {
  event.preventDefault();
  const nickname = $('nickname').value.trim();
  if (!nickname) { $('nickname').focus(); notify('请输入应援代号'); return; }
  const {entry,rank} = leaderboard.submit({...resultData,nickname});
  write('fan',entry.nickname); $('nickname').value = entry.nickname; $('nickname').disabled = true;
  $('submit-score').disabled = true; $('submit-score').firstChild.textContent = '已登榜 ';
  $('rank-info').textContent = entry.nickname + ' · 本机应援榜第 ' + rank + ' 名';
  renderStandings({entry,rank,projected:false});
  showBoard(entry.id);
});
$('result-board').onclick = () => showBoard(resultData?.id);
$('make-poster').onclick = async () => {
  const version = ++posterVersion, button = $('make-poster'); button.disabled = true;
  try {
    const placement = resultEntry();
    const { entry } = placement;
    const blob = await createResultPoster(placement);
    if (version !== posterVersion) return;
    const url = URL.createObjectURL(blob);
    const panel = sheet('战绩海报', {cleanup:() => URL.revokeObjectURL(url)});
    const container = tag('div',undefined,'photo-download'), img = tag('img'), link = tag('a','下载 PNG','primary');
    img.src = url; img.alt = entry.nickname + ' 的 ONGUNU 战绩海报';
    link.href = url; link.download = 'ONGUNU-' + entry.serial + '.png';
    container.append(img,tag('p','1080 × 1920 · 手机可长按图片保存'),link); panel.append(container);
  } catch { notify('海报生成失败，请重试'); }
  finally { if (version === posterVersion) button.disabled = false; }
};
export function pauseSheet(resume, restart, exit, sound, onHitSound) {
  const panel = sheet('演出已暂停', {dismiss:resume});
  panel.append(hitSoundToggle(sound,onHitSound));
  const actions = tag('div',undefined,'sheet-actions');
  actions.append(action('继续打歌',resume,'primary'),action('从头开始',restart),action('返回首页',exit)); panel.append(actions);
}
