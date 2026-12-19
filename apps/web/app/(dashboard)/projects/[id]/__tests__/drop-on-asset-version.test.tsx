/**
 * A file dropped on an asset in the project page becomes a new version of it.
 *
 * The grid hands the page the asset and what the drop held; the page starts
 * the version upload the review page's "Upload new version" starts, for one
 * file only, and only for someone who may upload.
 *
 * Everything but the page, the drop region and the upload store is replaced.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import type { Asset } from '@/types'
import type { Collected } from '@/lib/upload-folder-walk'

const project = { id: 'p1', name: 'Launch film', is_public: false }
const membership = vi.hoisted(() => ({ role: 'editor' }))
const asset = { id: 'a1', project_id: 'p1', name: 'Spot 30s', asset_type: 'video' } as Asset

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'p1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('swr', () => ({
  default: (key: string | null) => ({
    data: typeof key !== 'string' ? undefined
      : key === '/projects/p1' ? project
      : key === '/projects/p1/members' ? [{ user_id: 'u1', role: membership.role }]
      : key.startsWith('/projects/p1/assets') ? []
      : key.startsWith('/projects/p1/folders') ? []
      : undefined,
    isLoading: false,
    mutate: vi.fn(),
  }),
  mutate: vi.fn(),
}))
const { storeHook } = vi.hoisted(() => ({
  storeHook: (state: Record<string, unknown>) =>
    (selector?: (s: Record<string, unknown>) => unknown) =>
      (typeof selector === 'function' ? selector(state) : state),
}))
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: storeHook({ user: { id: 'u1', name: 'Editor' } }),
}))
vi.mock('@/stores/view-store', () => ({
  useViewStore: storeHook({ rightPanelOpen: false, sortKey: 'custom', sortDirection: 'asc', viewMode: 'grid' }),
}))
vi.mock('@/stores/breadcrumb-store', () => ({
  useBreadcrumbStore: storeHook({ setExtraCrumbs: vi.fn(), setLabel: vi.fn(), setHref: vi.fn() }),
}))
vi.mock('@/hooks/use-comments', () => ({
  useComments: () => ({
    comments: [], resolveComment: vi.fn(), deleteComment: vi.fn(),
    addReaction: vi.fn(), removeReaction: vi.fn(), createComment: vi.fn(),
  }),
}))
vi.mock('@/hooks/use-folders', () => ({
  useFolders: () => ({
    tree: [], mutateTree: vi.fn(), createFolder: vi.fn(), renameFolder: vi.fn(), moveFolder: vi.fn(),
    deleteFolder: vi.fn(), moveAsset: vi.fn(), bulkMove: vi.fn(), restoreAsset: vi.fn(), restoreFolder: vi.fn(),
  }),
  useTrash: () => ({ trash: undefined, mutateTrash: vi.fn() }),
}))
vi.mock('@/hooks/use-share-links', () => ({
  useShareLinks: () => ({
    shareLinks: [], toggleEnabled: vi.fn(), deleteShareLink: vi.fn(),
    createFolderShare: vi.fn(), mutateShareLinks: vi.fn(),
  }),
}))
vi.mock('@/hooks/use-page-title', () => ({ usePageTitle: () => undefined }))
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn(), patch: vi.fn() },
}))
// The page's grid stands in as what it was given for a drop on an asset.
const grid = vi.hoisted(() => ({
  onDropVersionFiles: undefined as ((asset: Asset, dropped: Promise<Collected>) => void) | undefined,
  onStackAssets: undefined as ((source: Asset, target: Asset) => void) | undefined,
}))
vi.mock('@/components/projects/asset-grid', () => ({
  AssetGrid: (props: {
    onDropVersionFiles?: (asset: Asset, dropped: Promise<Collected>) => void
    onStackAssets?: (source: Asset, target: Asset) => void
  }) => {
    grid.onDropVersionFiles = props.onDropVersionFiles
    grid.onStackAssets = props.onStackAssets
    return <div data-testid="grid" />
  },
}))
vi.mock('@/components/review/comment-panel', () => ({ CommentPanel: () => null }))
vi.mock('@/components/projects/folder-tree', () => ({ FolderTree: () => null }))
vi.mock('@/components/projects/share-links-table', () => ({ ShareLinksTable: () => null }))
vi.mock('@/components/projects/share-link-detail', () => ({
  ShareLinkContent: () => null,
  ShareLinkSettingsPanel: () => null,
}))
vi.mock('@/components/projects/share-create-dialog', () => ({ ShareCreateDialog: () => null }))

import ProjectDetailPage from '../page'
import { ToastProvider } from '@/components/shared/toast'
import { useUploadStore, __uploadQueueTesting as testing } from '@/stores/upload-store'
import { api, ApiError } from '@/lib/api'

const mov = (name: string) => new File([new Uint8Array(1)], name, { type: 'video/quicktime' })
const holding = (...files: File[]): Promise<Collected> =>
  Promise.resolve({ files: files.map((file) => ({ file, dirs: [] })), unreadable: 0, unreadableFolders: 0 })

const startVersionUpload = vi.fn()
const realStart = useUploadStore.getState().startVersionUpload

function renderPage() {
  render(
    <ToastProvider>
      <ProjectDetailPage />
    </ToastProvider>,
  )
}

/** The grid reports a drop on the asset, as its card does. */
async function dropOnAsset(dropped: Promise<Collected>) {
  await act(async () => {
    grid.onDropVersionFiles!(asset, dropped)
    await dropped
  })
}

beforeEach(() => {
  testing.reset()
  membership.role = 'editor'
  grid.onDropVersionFiles = undefined
  grid.onStackAssets = undefined
  vi.mocked(api.post).mockReset().mockResolvedValue({})
  startVersionUpload.mockReset().mockReturnValue('row-1')
  useUploadStore.setState({ files: [], panelOpen: false, startVersionUpload })
})

afterEach(() => {
  vi.restoreAllMocks()
  useUploadStore.setState({ startVersionUpload: realStart })
  testing.reset()
})

describe('a file dropped on an asset', () => {
  it('starts a version upload of that asset and says so', async () => {
    renderPage()
    const file = mov('spot-30s-v2.mov')

    await dropOnAsset(holding(file))

    expect(await screen.findByText('Uploading a new version of Spot 30s')).toBeInTheDocument()
    expect(startVersionUpload).toHaveBeenCalledTimes(1)
    expect(startVersionUpload).toHaveBeenCalledWith(file, 'a1', 'Spot 30s', 'p1', 'Launch film')
  })

  it('refuses several files rather than versioning with one of them', async () => {
    renderPage()

    await dropOnAsset(holding(mov('a.mov'), mov('b.mov')))

    expect(await screen.findByText('Drop a single file on an asset to add a version')).toBeInTheDocument()
    expect(startVersionUpload).not.toHaveBeenCalled()
  })

  it('says to sign in when the session is gone', async () => {
    startVersionUpload.mockReturnValue(null)
    renderPage()

    await dropOnAsset(holding(mov('a.mov')))

    expect(await screen.findByText('Sign in to upload')).toBeInTheDocument()
  })

  it('is not offered to someone who may not upload', () => {
    membership.role = 'reviewer'
    renderPage()

    expect(screen.getByTestId('grid')).toBeInTheDocument()
    expect(grid.onDropVersionFiles).toBeUndefined()
  })
})

describe('a card dropped on another card', () => {
  const later = { id: 'a2', project_id: 'p1', name: 'Spot 30s v2', asset_type: 'video' } as Asset

  async function dropCardOnCard() {
    renderPage()
    await act(async () => grid.onStackAssets!(later, asset))
  }

  it('asks first, naming both, and stacks only on confirmation', async () => {
    await dropCardOnCard()

    expect(screen.getByText('Add “Spot 30s v2” as a new version of “Spot 30s”?')).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add as version' }))
    })

    expect(api.post).toHaveBeenCalledWith('/assets/a1/stack', { source_asset_id: 'a2' })
    expect(await screen.findByText('“Spot 30s v2” is now the newest version of “Spot 30s”')).toBeInTheDocument()
  })

  it('does nothing when cancelled', async () => {
    await dropCardOnCard()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    })

    expect(api.post).not.toHaveBeenCalled()
  })

  it('keeps the question open and says why when the server refuses', async () => {
    vi.mocked(api.post).mockRejectedValue(
      new ApiError(409, 'One of these assets is still uploading or processing. Try again when it is ready.'),
    )
    await dropCardOnCard()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add as version' }))
    })

    expect(await screen.findByText(/still uploading or processing/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add as version' })).toBeInTheDocument()
  })

  it('is not offered to someone who may not upload', () => {
    membership.role = 'reviewer'
    renderPage()

    expect(grid.onStackAssets).toBeUndefined()
  })
})
