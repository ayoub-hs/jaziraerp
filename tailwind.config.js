/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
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
        brand: {
          emerald: '#059669',
          dark: '#0f172a',
          slate: '#1e293b',
          surface: '#f8fafc',
          border: '#e2e8f0',
        }
      },
      boxShadow: {
        'pos-card': '0 1px 3px 0 rgba(0, 0, 0, 0.05), 0 1px 2px -1px rgba(0, 0, 0, 0.05)',
        'pos-hover': '0 4px 12px -2px rgba(0, 0, 0, 0.08), 0 2px 6px -2px rgba(0, 0, 0, 0.05)',
        'pos-modal': '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
      },
      fontSize: {
        'pos-total': ['1.875rem', { lineHeight: '2.25rem', fontWeight: '900' }],
        'pos-change': ['1.5rem', { lineHeight: '2rem', fontWeight: '900' }],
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
