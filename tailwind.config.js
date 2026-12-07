module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        ink: '#111318',
        'ink-2': '#3E4554',
        mute: '#647084',
        line: '#E4E8F0',
        soft: '#EFF2F7',
        obsidian: '#14161B',
        brand: {
          DEFAULT: '#0D9488',
          2: '#0F766E',
          3: '#115E59',
          bg: '#E6F7F2',
        },
      },
      fontFamily: {
        display: ['Outfit', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['DM Sans', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        card: '22px',
      },
    },
  },
  plugins: [],
};
