/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: 'var(--brand-primary, #2563eb)',
          hover: 'var(--brand-primary-hover, #1d4ed8)',
          accent: 'var(--brand-accent, #4f46e5)',
        },
      },
    },
  },
  plugins: [],
};
