import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AssetCard } from '../asset-card'
import type { Asset, AssetStatusDef } from '@/types'

// The fork's rule (lib/verdicts.ts, VERDICTS_UI = false): the asset statuses
// are the review workflow, so a card never wears a verdict badge, and the
// top-right corner of the thumbnail belongs to the status dot.

vi.mock('@/stores/view-store', () => ({
  useViewStore: () => ({ layout: 'grid', cardSize: 'M' }),
}))

const asset: Asset = {
  id: 'a1',
  project_id: 'p1',
  name: 'Clip 1',
  description: null,
  asset_type: 'video',
  status: 'in_review',
  rating: null,
  assignee_id: null,
  folder_id: null,
  due_date: null,
  keywords: [],
  created_by: 'u1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  deleted_at: null,
  verdict_summary: { approved: 2, changes_requested: 0, rejected: 1 },
} as Asset

const status: AssetStatusDef = {
  id: 's1', name: 'Needs PM Review', color: '#3b82f6', position: 1, is_default: false,
} as AssetStatusDef

describe('AssetCard with the verdict UI off', () => {
  it('shows the status dot and no verdict badge, whatever the summary says', () => {
    render(
      <AssetCard
        asset={asset}
        projectId="p1"
        verdictSummary={asset.verdict_summary}
        status={status}
      />,
    )
    expect(screen.queryByTestId('card-verdict')).toBeNull()
    expect(screen.getByTitle('Needs PM Review')).toBeInTheDocument()
  })
})
