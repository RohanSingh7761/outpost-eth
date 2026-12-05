export const PALETTE = {
  K: '#14102B',
  W: '#DDE8F0',
  G: '#9D97C8',
  E: '#FFF3A8',
  Y: '#F5C542',
  R: '#FF4F5E',
  C: '#3CC8E8',
  M: '#52D273',
  O: '#FF9A3C',
  P: '#C94BFF',
} as const;

export const ACCENT = {
  SCOUT: '#3CC8E8',
  COMMANDER: '#FF4F5E',
  MERCHANT: '#F5C542',
  GUARDIAN: '#52D273',
  ROGUE: '#C94BFF',
} as const;

export type ArchetypeSprite = keyof typeof ACCENT;

export const BASE: string[] = [
  '.......KK.......',
  '.......KA.......',
  '....KKKKKKKK....',
  '...KWWWWWWWWK...',
  '...KWKKWWKKWK...',
  '...KWEEWWEEWK...',
  '...KWWWWWWWWK...',
  '...KWWKKKKWWK...',
  '....KKKKKKKK....',
  '...KAAAAAAAAK...',
  '..KKAAAAAAAAKK..',
  '.KWKAAAGGAAKWK..',
  '.KWKAAAGGAAKWK..',
  '..KKAAAAAAAAKK..',
  '...KKK....KKK...',
  '...KGK....KGK...',
];

export const HATS: Record<ArchetypeSprite, [string, string, string]> = {
  SCOUT:     ['.......KK.......', '.....KKAAKK.....', '....KKKKKKKK....'],
  COMMANDER: ['.......KK.......', '......KAAK......', '....KKAAAAKK....'],
  MERCHANT:  ['.......YY.......', '......YYYY......', '....KKKYYKKK....'],
  GUARDIAN:  ['......KKKK......', '.....KAAAAK.....', '....KKAAAAKK....'],
  ROGUE:     ['..K..........K..', '..KK........KK..', '...KKKKKKKKKK...'],
};

export function spriteRows(archetype: string): string[] {
  const key = (archetype in HATS ? archetype : 'SCOUT') as ArchetypeSprite;
  return [...HATS[key], ...BASE.slice(3)];
}

export function drawSpriteCanvas(
  canvas: HTMLCanvasElement,
  rows: string[],
  accent: string,
  scale: number,
  dormant = false,
): void {
  canvas.width = rows[0].length * scale;
  canvas.height = rows.length * scale;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingEnabled = false;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      g.fillStyle = ch === 'A' ? accent : (PALETTE as Record<string, string>)[ch] ?? '#DDE8F0';
      g.fillRect(x * scale, y * scale, scale, scale);
    }
  });
  canvas.style.filter = dormant ? 'grayscale(1) brightness(0.7)' : '';
}
