/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        headline: ['"Plus Jakarta Sans"', 'Inter', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        // Lumina Midnight Slate Surfaces
        surface: '#0b1326',
        'surface-dim': '#0b1326',
        'surface-bright': '#31394d',
        'surface-container-lowest': '#060e20',
        'surface-container-low': '#131b2e',
        'surface-container': '#171f33',
        'surface-container-high': '#222a3d',
        'surface-container-highest': '#2d3449',
        'on-surface': '#dae2fd',
        'on-surface-variant': '#bbcabf',
        'outline-variant': '#3c4a42',
        outline: '#86948a',

        // Lumina Mint / Emerald Primary Accents
        primary: {
          DEFAULT: '#4edea3',
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#22c55e',
          600: '#16a34a',
          700: '#15803d',
          800: '#166534',
          900: '#14532d',
        },
        'primary-container': '#10b981',
        'on-primary': '#003824',
        'on-primary-container': '#003824',
        'primary-fixed': '#6ffbbe',
        'on-primary-fixed': '#002113',

        // Lumina Secondary (Indigo / Violet)
        secondary: {
          DEFAULT: '#c0c1ff',
          container: '#3131c0',
        },
        'secondary-container': '#3131c0',
        'on-secondary': '#1000a9',
        'on-secondary-container': '#b0b2ff',

        // Lumina Tertiary (Amber / Warm Gold)
        tertiary: {
          DEFAULT: '#ffb95f',
          container: '#e29100',
        },
        'tertiary-container': '#e29100',
        'on-tertiary': '#472a00',
        'on-tertiary-container': '#523200',

        // Lumina Ruby / Error
        error: {
          DEFAULT: '#ffb4ab',
          container: '#93000a',
        },
        'error-container': '#93000a',
        'on-error': '#690005',
        'on-error-container': '#ffdad6',

        brand: {
          emerald: '#10b981',
          dark: '#0b1326',
          slate: '#171f33',
          surface: '#0b1326',
          border: '#222a3d',
        }
      },
      boxShadow: {
        'pos-card': '0 1px 3px 0 rgba(0, 0, 0, 0.25), 0 1px 2px -1px rgba(0, 0, 0, 0.2)',
        'pos-hover': '0 4px 14px -2px rgba(0, 0, 0, 0.4), 0 2px 6px -2px rgba(0, 0, 0, 0.3)',
        'pos-modal': '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
        'glow-primary': '0 0 24px rgba(16, 185, 129, 0.35)',
        'glow-tertiary': '0 0 24px rgba(245, 158, 11, 0.35)',
        'glow-secondary': '0 0 24px rgba(99, 102, 241, 0.35)',
      },
      fontSize: {
        'pos-total': ['2rem', { lineHeight: '2.25rem', fontWeight: '800' }],
        'pos-change': ['1.5rem', { lineHeight: '2rem', fontWeight: '800' }],
        'pos-input': ['1.375rem', { lineHeight: '1.75rem', fontWeight: '700' }],
        'pos-qty': ['1.125rem', { lineHeight: '1.5rem', fontWeight: '700' }],
        'pos-name': ['1rem', { lineHeight: '1.375rem', fontWeight: '700' }],
        'pos-price': ['1rem', { lineHeight: '1.375rem', fontWeight: '700' }],
        'pos-body': ['0.875rem', { lineHeight: '1.25rem', fontWeight: '500' }],
        'pos-caption': ['0.8125rem', { lineHeight: '1.125rem', fontWeight: '600' }],
        'pos-badge': ['0.75rem', { lineHeight: '1rem', fontWeight: '700' }],
      }
    },
  },
  plugins: [],
}
