/**
 * The All assets page kept a 200px filter column on a phone, which left the
 * grid two cards abreast at 375–440px. On the phone shell the same filters
 * are a row of chips above the grid, like the settings tabs.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('swr', () => ({ default: () => ({ data: [], isLoading: false }) }))
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/components/projects/asset-grid', () => ({ AssetGrid: () => <div data-testid="grid" /> }))

import AssetsPage from '../page'

describe('All assets filters on the phone shell', () => {
  it('lays the filters out as a scrollable chip row under phone:, a column otherwise', () => {
    render(<AssetsPage />)
    const nav = screen.getByRole('navigation', { name: 'Asset filters' })
    const classes = nav.className.split(/\s+/)
    expect(classes).toContain('w-[200px]')
    expect(classes).toContain('phone:flex')
    expect(classes).toContain('phone:overflow-x-auto')
    expect(classes).toContain('phone:w-full')
    expect(nav.parentElement!.className.split(/\s+/)).toContain('phone:flex-col')
  })

  it('renders each filter as a chip that reports its pressed state', () => {
    render(<AssetsPage />)
    const all = screen.getByRole('button', { name: 'All Assets' })
    const owned = screen.getByRole('button', { name: 'Owned' })
    expect(all.className.split(/\s+/)).toContain('phone:rounded-full')
    expect(all).toHaveAttribute('aria-pressed', 'true')
    expect(owned).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(owned)
    expect(owned).toHaveAttribute('aria-pressed', 'true')
    expect(all).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Owned')
  })
})
