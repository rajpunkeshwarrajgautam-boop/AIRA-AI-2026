/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        aira: {
          clay: '#0a1a1a',
          cream: '#fffaf0',
          surface: '#faf5e8',
          border: '#ebe6d6',
          ochre: '#e8b94a',
          // Legacy aliases — mapped to AIRA primary palette for backward compatibility
          blue: { DEFAULT: '#0a0a0a', hover: '#262626', light: 'rgba(10, 10, 10, 0.08)' },
          silver: '#3a3a3a',
          navy: '#0a1a1a',
          cyan: '#1a3a3a',
        },
        claude: {
          bg: {
            light: 'var(--bg-main)',
            dark: 'var(--bg-main)',
          },
          surface: {
            light: 'var(--bg-surface)',
            dark: 'var(--bg-surface)',
          },
          surface2: {
            light: 'var(--bg-surface-secondary)',
            dark: 'var(--bg-surface-secondary)',
          },
          border: {
            light: 'var(--border-color)',
            dark: 'var(--border-color)',
          },
          borderMuted: {
            light: 'var(--border-subtle)',
            dark: 'var(--border-subtle)',
          },
          text: {
            light: 'var(--text-primary)',
            dark: 'var(--text-primary)',
          },
          muted: {
            light: 'var(--text-muted)',
            dark: 'var(--text-muted)',
          },
          onAccent: 'var(--accent-on)',
          accentInk: 'var(--accent-ink)',
          terracotta: {
            DEFAULT: 'var(--accent-primary, #0a0a0a)',
            hover: 'var(--accent-primary-hover, #262626)',
            light: 'rgba(10, 10, 10, 0.08)',
            dark: 'rgba(10, 10, 10, 0.18)',
          },
          feature: {
            pink: '#ff4d8b',
            teal: '#1a3a3a',
            lavender: '#b8a4ed',
            peach: '#ffb084',
            ochre: '#e8b94a',
            mint: '#a4d4c5',
            coral: '#ff6b5a',
          },
          amber: {
            DEFAULT: '#D97706',
            hover: '#B45309',
            light: '#FEF3C7',
          },
        },
      },
      fontFamily: {
        serif: ['Plain Black', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      boxShadow: {
        'claude-input': '0 0 0 1px rgba(10, 10, 10, 0.08), 0 2px 4px rgba(10, 10, 10, 0.02), 0 12px 28px -4px rgba(10, 10, 10, 0.06)',
        'claude-input-dark': '0 0 0 1px rgba(255, 250, 240, 0.08), 0 2px 6px rgba(0, 0, 0, 0.3), 0 16px 36px -6px rgba(0, 0, 0, 0.5)',
        'claude-card': '0 0 0 1px rgba(10, 10, 10, 0.06), 0 1px 3px rgba(10, 10, 10, 0.03)',
        'claude-card-hover': '0 0 0 1px rgba(255, 107, 90, 0.25), 0 4px 16px -2px rgba(10, 10, 10, 0.08)',
        'claude-popup': '0 0 0 1px rgba(10, 10, 10, 0.08), 0 20px 50px -10px rgba(0, 0, 0, 0.16)',
        'claude-popup-dark': '0 0 0 1px rgba(255, 250, 240, 0.1), 0 20px 50px -10px rgba(0, 0, 0, 0.6)',
      radius: { xs: '6px', sm: '8px', md: '12px', lg: '16px', xl: '24px' },
      },
      keyframes: {
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        pulseSlow: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        scaleIn: {
          '0%': { opacity: '0', transform: 'scale(0.95)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-4px)' },
        },
        sparkle: {
          '0%, 100%': { transform: 'scale(1) rotate(0deg)', opacity: '0.5' },
          '50%': { transform: 'scale(1.2) rotate(15deg)', opacity: '1' },
        },
        shimmerSweep: {
          '0%': { transform: 'translateX(-100%) rotate(30deg)' },
          '100%': { transform: 'translateX(200%) rotate(30deg)' },
        }
      },
      animation: {
        'shimmer': 'shimmer 2s infinite',
        'pulse-slow': 'pulseSlow 3s cubic-bezier(0.2, 0, 0, 1) infinite',
        'fade-in': 'fadeIn 0.4s cubic-bezier(0.2, 0, 0, 1) forwards',
        'slide-up': 'slideUp 0.6s cubic-bezier(0.2, 0, 0, 1) forwards',
        'scale-in': 'scaleIn 0.5s cubic-bezier(0.2, 0, 0, 1) forwards',
        'float': 'float 4s ease-in-out infinite',
        'sparkle': 'sparkle 1.5s ease-in-out infinite',
        'shimmer-sweep': 'shimmerSweep 3s ease-in-out infinite',
      }
    },
  },
  plugins: [],
}
