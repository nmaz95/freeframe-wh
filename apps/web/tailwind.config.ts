import type { Config } from 'tailwindcss'
import plugin from 'tailwindcss/plugin'
import animate from 'tailwindcss-animate'

// Tailwind 3 drops every `max-*` variant (`max-md:`, `max-sm:`, …) for the
// whole project as soon as one `theme.screens` entry is a `raw` media query,
// and the `phone` / `desk` screens below are exactly that. The review page,
// the asset grid, the player and the share screen use 23 such classes, and
// from a5d7a196 until this plugin none of them compiled: "Version:" sat on
// the back button, Share fell off the right edge, the landscape layouts were
// never applied. This re-registers the five `max-*` variants from the same
// screen values Tailwind itself would use, in the same position (before the
// `min-*` screens) so the cascade is what the core variants give.
const maxWidthVariants = plugin(({ addVariant, theme }) => {
  const screens = Object.entries(theme('screens') as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    // Widest first, like the core `max-*` variants: on a 500px screen both
    // `max-lg:` and `max-md:` match and the narrower one has to come last.
    .sort((a, b) => parseFloat(b[1]) - parseFloat(a[1]))
  for (const [name, value] of screens) {
    addVariant(`max-${name}`, `@media not all and (min-width: ${value})`)
  }
})

const config: Config = {
  darkMode: 'class',
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      // The phone shell (tab bar, capsule header, no rail) applies below `md`
      // and, on a touch device, up to `lg`: an unfolded phone or one held
      // sideways is still a phone. `desk` is the exact complement, so a
      // surface is in one shell or the other, never both or neither. The JS
      // twin is `useMobileShell().isPhoneShell`. They stay `screens` rather
      // than plugin variants so they are emitted after `md:` / `lg:` and win
      // on a coarse-pointer 768–1023px screen (`phone:left-0` over
      // `md:left-[220px]` in the uploads panel); see `maxWidthVariants` for
      // the cost of a `raw` screen and how it is paid.
      screens: {
        phone: { raw: '(max-width: 767.98px), (pointer: coarse) and (max-width: 1023.98px)' },
        desk: { raw: '(min-width: 1024px), (min-width: 768px) and (pointer: fine)' },
      },
      colors: {
        bg: {
          primary: 'var(--bg-primary)',
          secondary: 'var(--bg-secondary)',
          tertiary: 'var(--bg-tertiary)',
          elevated: 'var(--bg-elevated)',
          hover: 'var(--bg-hover)',
        },
        border: {
          DEFAULT: 'var(--border-primary)',
          secondary: 'var(--border-secondary)',
          focus: 'var(--border-focus)',
        },
        text: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          tertiary: 'var(--text-tertiary)',
          inverse: 'var(--text-inverse)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          hover: 'var(--accent-hover)',
          muted: 'var(--accent-muted)',
          foreground: 'var(--accent-foreground)',
        },
        status: {
          success: 'var(--status-success)',
          warning: 'var(--status-warning)',
          error: 'var(--status-error)',
          info: 'var(--status-info)',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '0.875rem' }],
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out',
        'fade-in-slow': 'fade-in 0.4s ease-out',
        'slide-up': 'slide-up 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-down': 'slide-down 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-right': 'slide-in-right 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-left': 'slide-in-left 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        'scale-in': 'scale-in 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
        'shimmer': 'shimmer 2s linear infinite',
        'pulse-soft': 'pulse-soft 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-down': {
          from: { opacity: '0', transform: 'translateY(-8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(8px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'slide-in-left': {
          from: { opacity: '0', transform: 'translateX(-8px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.95)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'shimmer': {
          from: { backgroundPosition: '-200% 0' },
          to: { backgroundPosition: '200% 0' },
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
      },
      transitionTimingFunction: {
        'spring': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'smooth': 'cubic-bezier(0.4, 0, 0.2, 1)',
      },
    },
  },
  // `animate-in`, `fade-out-0`, `zoom-in-95` and the rest of that vocabulary are
  // used on 194 class slots across 27 files, 183 of them gated on Radix
  // `data-[state=...]`. Tailwind only emits classes it knows about, so without
  // this every one of them was dropped and the animations were inert (#365).
  plugins: [animate, maxWidthVariants],
}

export default config
