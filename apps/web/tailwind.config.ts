export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    borderRadius: { none: '0' },
    extend: {
      colors: {
        ink: '#14102B',
        dusk: '#231C47',
        'dusk-2': '#352C63',
        grid: '#4B4180',
        haze: '#9D97C8',
        frost: '#DDE8F0',
        cyan: '#3CC8E8',
        flare: '#FF4F5E',
        gold: '#F5C542',
        moss: '#52D273',
        rogue: '#C94BFF',
        sun: '#FFF3A8',
        ember: '#FF9A3C',
        water: '#2F5D8C',
        shadow: '#0A0818',
      },
      fontFamily: {
        display: ['"Press Start 2P"', 'monospace'],
        ui: ['"Pixelify Sans"', 'monospace'],
        log: ['VT323', 'monospace'],
      },
      spacing: {
        px4: '4px',
        px8: '8px',
        px12: '12px',
        px16: '16px',
        px24: '24px',
        px32: '32px',
      },
      boxShadow: {
        drop: '0 12px 0 0 #0A0818',
      },
    },
  },
  plugins: [],
} satisfies import('tailwindcss').Config;
