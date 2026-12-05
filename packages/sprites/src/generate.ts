import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { ACCENT, PALETTE, spriteRows, type ArchetypeSprite } from './agent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const publicDir = path.join(repoRoot, 'apps', 'web', 'public');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function renderSpritePng(rows: string[], accent: string, scale: number, bgHex?: string): Buffer {
  const w = rows[0].length * scale;
  const h = rows.length * scale;
  const png = new PNG({ width: w, height: h });
  const bg = bgHex ? hexToRgb(bgHex) : null;

  for (let y = 0; y < h; y++) {
    const row = rows[Math.floor(y / scale)];
    for (let x = 0; x < w; x++) {
      const ch = row[Math.floor(x / scale)];
      const idx = (y * w + x) * 4;
      if (ch === '.') {
        if (bg) {
          png.data[idx] = bg[0];
          png.data[idx + 1] = bg[1];
          png.data[idx + 2] = bg[2];
          png.data[idx + 3] = 255;
        } else {
          png.data[idx + 3] = 0;
        }
        continue;
      }
      const hex = ch === 'A' ? accent : (PALETTE as Record<string, string>)[ch] ?? '#DDE8F0';
      const [r, g, b] = hexToRgb(hex);
      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

async function main() {
  const avatarsDir = path.join(publicDir, 'avatars');
  const iconsDir = path.join(publicDir, 'icons');
  await fs.mkdir(avatarsDir, { recursive: true });
  await fs.mkdir(iconsDir, { recursive: true });

  const demoAgents: Array<{ label: string; archetype: ArchetypeSprite }> = [
    { label: 'scout01', archetype: 'SCOUT' },
    { label: 'commander01', archetype: 'COMMANDER' },
    { label: 'merchant01', archetype: 'MERCHANT' },
    { label: 'drifter01', archetype: 'COMMANDER' },
    { label: 'rogue01', archetype: 'ROGUE' },
    { label: 'guardian01', archetype: 'GUARDIAN' },
  ];

  for (const ag of demoAgents) {
    const buf = renderSpritePng(spriteRows(ag.archetype), ACCENT[ag.archetype], 8);
    await fs.writeFile(path.join(avatarsDir, `${ag.label}.png`), buf);
  }

  // Generate archetype base avatars as well
  for (const arch of Object.keys(ACCENT) as ArchetypeSprite[]) {
    const buf = renderSpritePng(spriteRows(arch), ACCENT[arch], 8);
    await fs.writeFile(path.join(avatarsDir, `${arch.toLowerCase()}.png`), buf);
  }

  // Generate PWA app icons (192x192 and 512x512)
  await fs.writeFile(
    path.join(iconsDir, 'icon-192.png'),
    renderSpritePng(spriteRows('COMMANDER'), ACCENT.COMMANDER, 12, '#14102B'),
  );
  await fs.writeFile(
    path.join(iconsDir, 'icon-512.png'),
    renderSpritePng(spriteRows('COMMANDER'), ACCENT.COMMANDER, 32, '#14102B'),
  );

  console.log(`Generated PNG avatars and PWA icons in ${publicDir}`);
}

main().catch((err) => {
  console.error('Sprite generation failed:', err);
  process.exit(1);
});
