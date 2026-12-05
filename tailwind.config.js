/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;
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
        display: ['"Space Grotesk"', 'Inter', 'sans-serif'],
        code: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        background: token('surface'),
        surface: token('surface'),
        'surface-dim': token('surface-dim'),
        'surface-bright': token('surface-bright'),
        'surface-container-lowest': token('surface-container-lowest'),
        'surface-container-low': token('surface-container-low'),
        'surface-container': token('surface-container'),
        'surface-container-high': token('surface-container-high'),
        'surface-container-highest': token('surface-container-highest'),
        'on-surface': token('on-surface'),
        'on-surface-variant': token('on-surface-variant'),
        'outline-variant': token('outline-variant'),
        outline: token('outline'),

        primary: {
          DEFAULT: token('primary'),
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
        'primary-container': token('primary-container'),
        'on-primary': token('on-primary'),
        'on-primary-container': token('on-primary-container'),
        'category-active': token('category-active'),
        'on-category-active': token('on-category-active'),
        'category-active-border': token('category-active-border'),
        'action-attention': token('action-attention'),
        'on-action-attention': token('on-action-attention'),
        'primary-fixed': '#6ffbbe',
        'on-primary-fixed': '#002113',

        secondary: {
          DEFAULT: token('secondary'),
          container: token('secondary-container'),
        },
        'secondary-container': token('secondary-container'),
        'on-secondary': token('on-secondary'),
        'on-secondary-container': token('on-secondary-container'),

        tertiary: {
          DEFAULT: token('tertiary'),
          container: token('tertiary-container'),
        },
        'tertiary-container': token('tertiary-container'),
        'on-tertiary': token('on-tertiary'),
        'on-tertiary-container': token('on-tertiary-container'),

        error: {
          DEFAULT: token('error'),
          container: token('error-container'),
        },
        'error-container': token('error-container'),
        'on-error': token('on-error'),
        'on-error-container': token('on-error-container'),

        success: {
          DEFAULT: token('success'),
          container: token('success-container'),
        },
        'success-container': token('success-container'),
        'on-success': token('on-success'),
        'on-success-container': token('on-success-container'),

        warning: {
          DEFAULT: token('warning'),
          container: token('warning-container'),
        },
        'warning-container': token('warning-container'),
        'on-warning': token('on-warning'),
        'on-warning-container': token('on-warning-container'),

        info: {
          DEFAULT: token('info'),
          container: token('info-container'),
        },
        'info-container': token('info-container'),
        'on-info': token('on-info'),
        'on-info-container': token('on-info-container'),

        'surface-inverse': token('surface-inverse'),
        'on-surface-inverse': token('on-surface-inverse'),
        scrim: 'rgb(2 6 23 / <alpha-value>)',

        brand: {
          emerald: token('primary-container'),
          dark: token('surface'),
          slate: token('surface-container'),
          surface: token('surface'),
          border: token('surface-container-high'),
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
