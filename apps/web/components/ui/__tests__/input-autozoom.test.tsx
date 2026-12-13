/**
 * The shared Input is the login code field, every rename field and every
 * settings form. Under 16px iOS Safari zooms the page into a focused field
 * and leaves it zoomed. Same guard as the review inputs in #324: 16px on a
 * touch device, the compact size only under `(hover: hover)` — never a
 * viewport-width breakpoint, which a landscape phone is wider than.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Input } from '../input'

describe('Input', () => {
  it('sizes its text at the 16px iOS zoom threshold, compact only under a hover query', () => {
    render(<Input placeholder="Name" />)
    const input = screen.getByPlaceholderText('Name')
    const classes = input.className.split(/\s+/)
    expect(classes).toContain('text-[16px]')
    expect(classes).toContain('[@media(hover:hover)]:text-sm')
    expect(classes).not.toContain('text-sm')
    expect(input.className).not.toMatch(/\bmd:text-/)
  })

  it('lets a caller override the size through className', () => {
    render(<Input placeholder="Small" className="text-xs" />)
    const classes = screen.getByPlaceholderText('Small').className.split(/\s+/)
    expect(classes).toContain('text-xs')
    expect(classes).not.toContain('text-[16px]')
  })
})
