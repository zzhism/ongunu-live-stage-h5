const card = (rarity, title, filename) => Object.freeze({
  rarity,
  title,
  image: new URL(`../assets/cards/${filename}`, import.meta.url).href,
});

export const CARDS = Object.freeze({
  R: card('R', '黑胶初刻', 'card_r.jpg'),
  SR: card('SR', '声纹蚀刻', 'card_sr.jpg'),
  SSR: card('SSR', '银盐现场', 'card_ssr.jpg'),
  UR: card('UR', '镭射通行', 'card_ur.jpg'),
});

export const RARITIES = Object.freeze(['R', 'SR', 'SSR', 'UR']);

export function getReward({ accuracy = 0, fullCombo = false, difficulty } = {}) {
  if (fullCombo) return { ...CARDS.UR, grade: 'FC' };
  if (difficulty === 'hard' && accuracy >= 0.98) return { ...CARDS.UR, grade: 'S+' };
  if (accuracy >= 0.92) return { ...CARDS.SSR, grade: 'S' };
  if (accuracy >= 0.80) return { ...CARDS.SR, grade: 'A' };
  return { ...CARDS.R, grade: 'B' };
}
