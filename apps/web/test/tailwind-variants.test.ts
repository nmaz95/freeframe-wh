// @vitest-environment node
import { describe, expect, it } from 'vitest'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import config from '../tailwind.config'

// postcss-selector-parser 6.1.3 broke Tailwind's selector rewriting: with it in
// the tree, every `group-*` and `peer-*` utility compiled to nothing at all, and
// nothing failed -- the build, the type check and every component test passed
// while each hover-revealed control in the app (a comment's resolve check, the
// grid cards' menus, the scrubber thumb) stayed at opacity 0. This compiles real
// class names through the app's own Tailwind config, so a dependency that does
// that again fails here instead of in production.
async function compile(classes: string): Promise<string> {
  const result = await postcss([
    tailwindcss({ ...config, content: [{ raw: `<div class="${classes}"></div>`, extension: 'html' }] }),
  ]).process('@tailwind utilities;', { from: undefined })
  return result.css
}

describe('Tailwind variants that rewrite a parent or sibling selector', () => {
  it('emits group-hover, including a named group', async () => {
    const css = await compile('group-hover:opacity-100 group-hover/comment:opacity-100')
    expect(css).toContain('.group:hover .group-hover\\:opacity-100')
    expect(css).toContain('.group\\/comment:hover .group-hover\\/comment\\:opacity-100')
  })

  it('emits group-hover under an arbitrary media variant', async () => {
    const css = await compile('[@media(hover:hover)]:group-hover:opacity-100')
    expect(css).toMatch(/@media\s*\(hover:\s*hover\)/)
    expect(css).toContain('.group:hover .\\[\\@media\\(hover\\:hover\\)\\]\\:group-hover\\:opacity-100')
  })

  it('emits peer variants', async () => {
    const css = await compile('peer-hover:opacity-100')
    expect(css).toContain('.peer:hover ~ .peer-hover\\:opacity-100')
  })
})

// The `phone` / `desk` screens are `raw` media queries, and Tailwind 3 answers
// a raw screen by dropping every `max-*` variant for the project: 23 classes
// in the review page, the asset grid, the player and the share screen compiled
// to nothing from a5d7a196 on, and nothing failed. tailwind.config.ts puts the
// `max-*` variants back with a plugin; this pins that they exist, that they
// stack with orientation variants, and that the cascade order matches what the
// core variants give (max-* before min-*, `phone:` after `md:` so it wins on
// a coarse-pointer tablet).
describe('max-* breakpoint variants next to the raw phone/desk screens', () => {
  it('emits max-sm and max-md as not-min-width media queries', async () => {
    const css = await compile('max-sm:w-full max-md:hidden')
    expect(css).toMatch(/@media not all and \(min-width: 640px\)\s*\{\s*\.max-sm\\:w-full/)
    expect(css).toMatch(/@media not all and \(min-width: 768px\)\s*\{\s*\.max-md\\:hidden/)
  })

  it('stacks max-md with orientation variants', async () => {
    const css = await compile('max-md:landscape:flex-row max-md:portrait:hidden')
    expect(css).toContain('.max-md\\:landscape\\:flex-row')
    expect(css).toContain('.max-md\\:portrait\\:hidden')
  })

  it('orders max-* before the min-* screens, widest first, and phone/desk after them', async () => {
    const css = await compile('max-lg:flex max-md:hidden md:flex lg:block phone:left-0 desk:block')
    const at = (s: string) => {
      const i = css.indexOf(s)
      expect(i, s).toBeGreaterThan(-1)
      return i
    }
    expect(at('.max-lg\\:flex')).toBeLessThan(at('.max-md\\:hidden'))
    expect(at('.max-md\\:hidden')).toBeLessThan(at('.md\\:flex'))
    expect(at('.lg\\:block')).toBeLessThan(at('.phone\\:left-0'))
    expect(at('.phone\\:left-0')).toBeLessThan(at('.desk\\:block'))
  })

  it('still emits the phone and desk screens with their raw queries', async () => {
    const css = await compile('phone:hidden desk:block')
    expect(css).toContain('@media (max-width: 767.98px), (pointer: coarse) and (max-width: 1023.98px)')
    expect(css).toContain('@media (min-width: 1024px), (min-width: 768px) and (pointer: fine)')
  })
})
