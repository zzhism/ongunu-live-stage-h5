import { getReward, RARITIES } from './cards-config.js';

const STORAGE_PREFIX = 'ongunu.live-stage.score.v1/';
const ANONYMOUS = '匿名应援';
export const CURRENT_CHART_EDITION = 'specialist-stems-v3';
export const CLIP_DUET_EDITION = 'vocal-drum-duet-v4';

export function isDuetTrack({edition}) {
  return [CLIP_DUET_EDITION, 'recording-guided-v3', 'recorded-duet-v2', 'recorded-duet-v1'].includes(edition);
}

export function isDrumTrack({edition}) {
  return edition === 'recorded-drums-v1' || edition === 'recorded-drums-v2';
}

export function isCurrentChart({mode,edition}) {
  return edition === (mode === '60s' ? CLIP_DUET_EDITION : CURRENT_CHART_EDITION);
}

// These demo scores belong to the original instrument-stem charts.
const SEEDS = [
  ['竹影在逃', 737400, 359, 'hard', 'full', 0.98415301, false],
  ['Faye在前排', 681500, 164, 'hard', 'full', 0.98114754, false],
  ['白色应援棒', 465500, 101, 'normal', 'full', 0.96866197, false],
  ['没错是阿竹', 604400, 86, 'hard', 'full', 0.93661202, false],
  ['第七码头', 429100, 75, 'normal', 'full', 0.95281690, false],
  ['小野不掉拍', 178400, 98, 'hard', '60s', 0.98673469, true],
  ['南风过境', 140400, 67, 'hard', '60s', 0.94897959, false],
  ['今晚看台见', 257100, 56, 'easy', 'full', 0.94631579, false],
  ['竹节汽水', 90200, 45, 'normal', '60s', 0.96578947, false],
  ['前排留个座', 85900, 40, 'normal', '60s', 0.92236842, false],
  ['Lumi', 208300, 36, 'easy', 'full', 0.91947368, false],
  ['阿月听现场', 94300, 26, 'hard', '60s', 0.87857143, false],
  ['一颗小竹笋', 49500, 25, 'easy', '60s', 0.91666667, false],
  ['耳机借我', 46000, 16, 'easy', '60s', 0.85185185, false],
  ['压轴的猫', 44500, 10, 'easy', '60s', 0.82407407, false],
];

const demos = SEEDS.map(([nickname, score, maxCombo, difficulty, mode, accuracy, fullCombo], index) => {
  const { grade, rarity } = getReward({ difficulty, accuracy, fullCombo });
  return {
    id: `demo/${index + 1}`, nickname, score, maxCombo, difficulty, mode, accuracy, fullCombo,
    grade, rarity, serial: serialNumber(index + 1), edition: 'instrument-stems-v1', isDemo: true,
  };
});

function serialNumber(number) {
  return `NO.${String(number).padStart(5, '0')}`;
}

function serialForRun(id, entries) {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  let number = 16 + ((hash >>> 0) % 99984);
  const taken = new Set(Array.from(entries, entry => entry.serial));
  while (taken.has(serialNumber(number))) number++;
  return serialNumber(number);
}

function nicknameOf(value) {
  if (typeof value !== 'string') return ANONYMOUS;
  const clean = value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(clean).slice(0, 16).join('') || ANONYMOUS;
}

function normalizeRun(input, serial, edition) {
  if (!input || typeof input.id !== 'string' || !input.id.trim() || input.id.startsWith('demo/')) {
    throw new TypeError('缺少有效的本局编号');
  }
  if (!['easy', 'normal', 'hard'].includes(input.difficulty) || !['60s', 'full'].includes(input.mode)) {
    throw new TypeError('无法识别本局难度或时长');
  }
  if (![input.accuracy, input.score, input.maxCombo].every(Number.isFinite)) {
    throw new TypeError('无法读取本局成绩');
  }
  const accuracy = Math.max(0, Math.min(1, input.accuracy));
  const fullCombo = input.fullCombo === true;
  const reward = getReward({ difficulty: input.difficulty, accuracy, fullCombo });
  // Old results keep the rewards printed on their cards, even if award rules change.
  const historical = !isCurrentChart({mode:input.mode,edition});
  const grade = historical && ['B', 'A', 'S', 'S+', 'FC'].includes(input.grade) ? input.grade : reward.grade;
  const rarity = historical && RARITIES.includes(input.rarity) ? input.rarity : reward.rarity;
  return {
    id: input.id, nickname: nicknameOf(input.nickname), difficulty: input.difficulty, mode: input.mode,
    score: Math.max(0, Math.round(input.score)), maxCombo: Math.max(0, Math.floor(input.maxCombo)),
    accuracy, fullCombo, serial, grade, rarity, edition, isDemo: false,
  };
}

function groupKey(entry) {
  if (entry.nickname === ANONYMOUS || entry.isDemo) return `run/${entry.id}`;
  return entry.nickname.normalize('NFKC').toLowerCase();
}

function rankEntries(entries, mode) {
  const runs = entries.filter(entry => entry.mode === mode);
  const topBadges = new Map();
  for (const entry of runs) {
    const key = groupKey(entry);
    const index = RARITIES.indexOf(entry.rarity);
    topBadges.set(key, Math.max(topBadges.get(key) ?? 0, index));
  }
  return runs.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy ||
    b.maxCombo - a.maxCombo || a.id.localeCompare(b.id)).map((entry, index) => ({
    ...entry, badge: RARITIES[topBadges.get(groupKey(entry))], rank: index + 1,
  }));
}

function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

// The local adapter stores runs under independent keys so simultaneous new runs
// in separate tabs don't overwrite the whole board. A server adapter can expose
// GET /api/leaderboard and POST /api/score with run id as its idempotency key.
export class LeaderboardService {
  constructor(storage = browserStorage()) {
    this.storage = storage;
    this.unsaved = new Map();
  }

  records() {
    const records = new Map(this.unsaved);
    try {
      for (let index = 0; index < (this.storage?.length ?? 0); index++) {
        const key = this.storage.key(index);
        if (!key?.startsWith(STORAGE_PREFIX)) continue;
        try {
          const value = JSON.parse(this.storage.getItem(key));
          if (key !== STORAGE_PREFIX + value.id || !/^NO\.\d{5,}$/.test(value.serial)) continue;
          records.set(value.id, normalizeRun(value, value.serial, value.edition || 'legacy'));
        } catch { /* Ignore a single damaged record without losing the board. */ }
      }
    } catch { /* Private browsing may deny storage access. */ }
    return records;
  }

  list(mode = '60s') {
    return rankEntries([...demos, ...this.records().values()], mode);
  }

  get(id, mode) {
    return this.list(mode).find(entry => entry.id === id) ?? null;
  }

  preview(input) {
    const records = this.records();
    const projected = !records.has(input.id);
    if (projected) {
      const serial = serialForRun(input.id, records.values());
      const edition = input.edition ?? (input.mode === '60s' ? CLIP_DUET_EDITION : CURRENT_CHART_EDITION);
      records.set(input.id, normalizeRun(input, serial, edition));
    }
    const entry = rankEntries([...demos, ...records.values()], input.mode).find(item => item.id === input.id);
    return { entry, rank: entry.rank, projected };
  }

  submit(input) {
    const existing = this.get(input.id, input.mode);
    if (existing) return { entry: existing, rank: existing.rank };
    const { entry } = this.preview(input);
    try {
      this.storage.setItem(STORAGE_PREFIX + entry.id, JSON.stringify(entry));
    } catch {
      this.unsaved.set(entry.id, entry);
    }
    const submitted = this.get(entry.id, entry.mode);
    return { entry: submitted, rank: submitted.rank };
  }
}

export const leaderboard = new LeaderboardService();
