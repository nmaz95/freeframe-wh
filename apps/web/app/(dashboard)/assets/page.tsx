'use client'

import * as React from 'react'
import useSWR from 'swr'
import { FolderOpen, Film, Image as ImageIcon, Music, Clock, Users, AtSign, UserCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { api } from '@/lib/api'
import { AssetGrid } from '@/components/projects/asset-grid'
import type { Asset } from '@/types'

type AssetFilter = 'all' | 'owned' | 'shared' | 'mentioned' | 'assigned' | 'due_soon'

interface FilterOption {
  value: AssetFilter
  label: string
  icon: React.ElementType
  apiParam: string | null
}

const FILTERS: FilterOption[] = [
  { value: 'all', label: 'All Assets', icon: FolderOpen, apiParam: null },
  { value: 'owned', label: 'Owned', icon: UserCheck, apiParam: 'owned' },
  { value: 'shared', label: 'Shared with me', icon: Users, apiParam: 'shared' },
  { value: 'mentioned', label: 'Mentioned', icon: AtSign, apiParam: 'mentioned' },
  { value: 'assigned', label: 'Assigned', icon: UserCheck, apiParam: 'assigned' },
  { value: 'due_soon', label: 'Due soon', icon: Clock, apiParam: 'due_soon' },
]

function buildKey(filter: AssetFilter): string {
  const opt = FILTERS.find((f) => f.value === filter)!
  return opt.apiParam ? `/me/assets?filter=${opt.apiParam}` : '/me/assets'
}

export default function AssetsPage() {
  const [activeFilter, setActiveFilter] = React.useState<AssetFilter>('all')

  const swrKey = buildKey(activeFilter)

  const { data: assets, isLoading } = useSWR<Asset[]>(
    swrKey,
    () => api.get<Asset[]>(swrKey),
    { keepPreviousData: true },
  )

  return (
    <div className="flex h-full phone:flex-col">
      {/* Left filter sidebar; on the phone the same filters are a row of
          chips above the grid (as the settings tabs are), where a 200px
          column left the cards two abreast at 375–440px. */}
      <nav
        aria-label="Asset filters"
        className="w-[200px] shrink-0 border-r border-border p-3 space-y-1 phone:w-full phone:space-y-0 phone:flex phone:gap-2 phone:overflow-x-auto phone:border-r-0 phone:border-b phone:px-4 phone:py-2 phone:[scrollbar-width:none] phone:[&::-webkit-scrollbar]:hidden"
      >
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-text-tertiary phone:hidden">
          Filters
        </p>
        {FILTERS.map((f) => {
          const Icon = f.icon
          const isActive = activeFilter === f.value
          return (
            <button
              key={f.value}
              onClick={() => setActiveFilter(f.value)}
              aria-pressed={isActive}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] transition-colors',
                'phone:h-[34px] phone:w-auto phone:shrink-0 phone:whitespace-nowrap phone:rounded-full phone:border phone:px-3 phone:py-0 phone:font-medium',
                isActive
                  ? 'bg-bg-hover text-text-primary font-medium phone:border-accent/50 phone:bg-accent/20'
                  : 'text-text-secondary hover:bg-bg-hover/50 hover:text-text-primary phone:border-white/10 phone:bg-white/[0.06]',
              )}
            >
              <Icon className="h-4 w-4 shrink-0 phone:h-3.5 phone:w-3.5" strokeWidth={1.5} />
              <span className="truncate">{f.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Main content */}
      <div className="flex-1 overflow-y-auto p-5 phone:p-4">
        {/* Header row */}
        <div className="mb-5">
          <h1 className="text-base font-semibold text-text-primary">
            {FILTERS.find((f) => f.value === activeFilter)?.label ?? 'My Assets'}
          </h1>
          <p className="mt-0.5 text-[13px] text-text-tertiary">
            {activeFilter === 'all'
              ? 'All assets accessible to you across projects.'
              : activeFilter === 'owned'
                ? 'Assets you created.'
                : activeFilter === 'shared'
                  ? 'Assets shared with you by others.'
                  : activeFilter === 'due_soon'
                    ? 'Assets due within the next 7 days.'
                    : 'Filtered assets.'}
          </p>
        </div>

        {/* Asset grid */}
        <AssetGrid
          assets={assets ?? []}
          projectId=""
          isLoading={isLoading}
        />

        {/* Empty state */}
        {!isLoading && assets?.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-bg-tertiary">
              <FolderOpen className="h-7 w-7 text-text-tertiary" strokeWidth={1.5} />
            </div>
            <div className="text-center space-y-1">
              <p className="text-sm font-medium text-text-primary">No assets found</p>
              <p className="text-[13px] text-text-tertiary max-w-[280px]">
                {activeFilter === 'all'
                  ? 'Assets from your projects will appear here once uploaded.'
                  : 'No assets match the current filter.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
