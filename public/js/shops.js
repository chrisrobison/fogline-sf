// The kinds of storefront, indexed by the kind number in data/shops.json: [sign, fascia colour, has an awning].
// What shows through the window follows from the sign: tables, a service counter, a car, or else shelves.
const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
export const SHOPS = [['EATS', 0xa8362c, 1], ['CAFE', 0x4f6b46, 1], ['BAR', 0x4a2f52, 0], ['MARKET', 0x2f7a4d, 1], ['BAKERY', 0xb5782e, 1], ['LIQUOR', 0x7d2430, 0],
  ['PHARMACY', 0x2a5f9e, 0], ['BOUTIQUE', 0xb04d72, 1], ['BOOKS', 0x2c3e66, 0], ['SALON', 0x7a3f73, 0], ['LAUNDRY', 0x2b7c86, 0], ['BANK', 0x1f3556, 0],
  ['GYM', 0x33363b, 0], ['HARDWARE', 0xa4582a, 0], ['SHOP', 0x52636e, 1], ['AUTO', 0x8f2d25, 0]].map(([word, c, awning]) => ({ word, col: hex(c), awning,
  window: word === 'AUTO' ? 'showroom' : ['EATS', 'CAFE', 'BAR', 'BAKERY'].includes(word) ? 'dining' : ['SALON', 'LAUNDRY', 'BANK', 'GYM'].includes(word) ? 'service' : 'store' }));
