export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    borderRadius: { none: '0' },
    extend: {
      colors: {
        ink: '#0B0D10',
        dusk: '#14171C',
        'dusk-2': '#1D222A',
        grid: '#2F3744',
        haze: '#8E98A8',
        frost: '#EDEFF2',
        cyan: '#38BDF8',
        flare: '#F43F5E',
        gold: '#F2B84B',
        moss: '#3DD68C',
        rogue: '#C084FC',
        sun: '#FDE68A',
        ember: '#FB923C',
        water: '#1B334D',
        shadow: '#050608',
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
