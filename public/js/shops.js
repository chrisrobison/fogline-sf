// The kinds of storefront, indexed by the kind number in data/shops.json: [sign, fascia colour, has an awning].
// What shows through the window follows from the sign: tables, a service counter, a car, or else shelves.
const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
export const SHOPS = [['EATS', 0xa8362c, 1], ['CAFE', 0x4f6b46, 1], ['BAR', 0x4a2f52, 0], ['MARKET', 0x2f7a4d, 1], ['BAKERY', 0xb5782e, 1], ['LIQUOR', 0x7d2430, 0],
  ['PHARMACY', 0x2a5f9e, 0], ['BOUTIQUE', 0xb04d72, 1], ['BOOKS', 0x2c3e66, 0], ['SALON', 0x7a3f73, 0], ['LAUNDRY', 0x2b7c86, 0], ['BANK', 0x1f3556, 0],
  ['GYM', 0x33363b, 0], ['HARDWARE', 0xa4582a, 0], ['SHOP', 0x52636e, 1], ['AUTO', 0x8f2d25, 0]].map(([word, c, awning]) => ({ word, col: hex(c), awning,
  window: word === 'AUTO' ? 'showroom' : ['EATS', 'CAFE', 'BAR', 'BAKERY'].includes(word) ? 'dining' : ['SALON', 'LAUNDRY', 'BANK', 'GYM'].includes(word) ? 'service' : 'store' }));

/** Where each letter of a sign goes on a fascia `room` metres wide: one line if the name fits, else two smaller ones.
    Returns [character, metres right of centre, metres above centre, x scale, y scale]; scales are of a 0.38 m letter. */
export function lettering(name, room) {
  const wide = (text, size) => (text.length * 5.6 - 1.6) * 0.38 / 6 * size;
  let lines = [name], size = 1;
  if (wide(name, 0.72) > room && name.includes(' ')) {
    const words = name.split(' '), splits = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
    lines = splits.reduce((a, b) => (Math.max(b[0].length, b[1].length) < Math.max(a[0].length, a[1].length) ? b : a)); size = 0.66;
  }
  const out = [];
  lines.forEach((line, row) => {
    let text = line; while (text.length > 1 && wide(text, size * 0.6) > room) text = text.slice(0, -1).trimEnd();
    const sx = size * Math.min(1, room / wide(text, size)), step = 5.6 * 0.38 / 6 * sx, y = lines.length > 1 ? (0.5 - row) * 0.3 + 0.04 : 0;
    [...text].forEach((ch, i) => { if (ch !== ' ') out.push([ch, (i - (text.length - 1) / 2) * step, y, sx, size]); });
  });
  return out;
}
