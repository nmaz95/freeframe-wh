/**
 * Dropping a file on an asset, in the grid or the list, to add a version.
 *
 * Before this the only way to add a version was to open the asset and use
 * "Upload new version" there; a file dropped on a card went to the region
 * behind it and became a new asset in the folder.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AssetGrid } from '../asset-grid'
import { versionFileOf } from '../version-drop'
import type { Asset, Folder } from '@/types'
import type { Collected } from '@/lib/upload-folder-walk'
import { folderDrop } from '@/test/folder-drop'

const view = vi.hoisted(() => ({ layout: 'grid' }))
vi.mock('@/stores/view-store', () => ({
  useViewStore: () => ({
    layout: view.layout,
    cardSize: 'M',
    aspectRatio: 'landscape',
    thumbnailScale: 'fill',
    showCardInfo: true,
    titleLines: '2',
    flattenFolders: false,
    showFileSize: true,
    showUploader: true,
    sortKey: 'custom',
    sortDirection: 'asc',
  }),
}))

function makeAsset(n: number): Asset {
  return {
    id: `a${n}`,
    project_id: 'p1',
    name: `Clip ${n}`,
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
  } as Asset
}

const assets = [makeAsset(1), makeAsset(2)]
const file = new File(['x'], 'clip-v2.mov', { type: 'video/quicktime' })
const fileDrag = () => ({ dataTransfer: { types: ['Files'], files: [file], dropEffect: 'none' } })

beforeEach(() => {
  view.layout = 'grid'
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each(['grid', 'list'])('a file dropped on an asset in the %s', (layout) => {
  beforeEach(() => {
    view.layout = layout
  })

  it('is handed on as a version of that asset, and not to the region behind', async () => {
    const onDropVersionFiles = vi.fn()
    const regionDrop = vi.fn()
    render(
      <div onDrop={regionDrop}>
        <AssetGrid assets={assets} projectId="p1" onDropVersionFiles={onDropVersionFiles} />
      </div>,
    )

    fireEvent.drop(screen.getByText('Clip 2'), fileDrag())

    expect(onDropVersionFiles).toHaveBeenCalledTimes(1)
    expect(onDropVersionFiles.mock.calls[0][0].id).toBe('a2')
    const collected: Collected = await onDropVersionFiles.mock.calls[0][1]
    expect(collected.files).toEqual([{ file, dirs: [] }])
    expect(regionDrop).not.toHaveBeenCalled()
  })

  it('claims the file-drag marking while the file is over it and gives it back on leaving', () => {
    const onFileDragOverFolder = vi.fn()
    render(
      <AssetGrid
        assets={assets}
        projectId="p1"
        onDropVersionFiles={vi.fn()}
        onFileDragOverFolder={onFileDragOverFolder}
      />,
    )
    const target = screen.getByText('Clip 1')

    fireEvent.dragEnter(target, fileDrag())
    fireEvent.dragOver(target, fileDrag())
    expect(onFileDragOverFolder).toHaveBeenLastCalledWith('a1')

    fireEvent.dragLeave(target, fileDrag())
    expect(onFileDragOverFolder).toHaveBeenLastCalledWith(null, 'a1')
  })

  it('leaves the drop to the region when versions cannot be added here', () => {
    const regionDrop = vi.fn()
    render(
      <div onDrop={regionDrop}>
        <AssetGrid assets={assets} projectId="p1" />
      </div>,
    )

    fireEvent.drop(screen.getByText('Clip 1'), fileDrag())

    expect(regionDrop).toHaveBeenCalledTimes(1)
  })

  it('does not take a card being moved', () => {
    const onDropVersionFiles = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" onDropVersionFiles={onDropVersionFiles} />)

    fireEvent.drop(screen.getByText('Clip 1'), {
      dataTransfer: { types: ['application/json'], files: [], getData: () => '{"assetIds":["a2"]}' },
    })

    expect(onDropVersionFiles).not.toHaveBeenCalled()
  })

  it('is not offered while picking assets for a share link', () => {
    const onDropVersionFiles = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" shareMode onDropVersionFiles={onDropVersionFiles} />)

    fireEvent.drop(screen.getByText('Clip 1'), fileDrag())

    expect(onDropVersionFiles).not.toHaveBeenCalled()
  })
})

describe('the card holding the file-drag marking', () => {
  it('says what letting go will do, and only that card', () => {
    render(<AssetGrid assets={assets} projectId="p1" onDropVersionFiles={vi.fn()} fileDragTarget="a2" />)

    const hints = screen.getAllByTestId('card-drop-hint')
    expect(hints).toHaveLength(1)
    expect(hints[0]).toHaveTextContent('Drop to add a new version')
  })

  it('says nothing where versions cannot be added', () => {
    render(<AssetGrid assets={assets} projectId="p1" fileDragTarget="a2" />)

    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
  })
})

describe('what a version drop may hold', () => {
  const one = (f: File, dirs: string[] = []) => ({ file: f, dirs })

  it('is one loose file', () => {
    expect(versionFileOf({ files: [one(file)], unreadable: 0, unreadableFolders: 0 })).toEqual({ file })
  })

  it('is not several files', () => {
    const other = new File(['y'], 'b.mov')
    expect(versionFileOf({ files: [one(file), one(other)], unreadable: 0, unreadableFolders: 0 })).toEqual({
      error: 'Drop a single file on an asset to add a version',
    })
  })

  it('is not a folder, even one holding a single file', async () => {
    const drop = folderDrop('Shoot', ['a.mov'])
    const { collectDataTransfer } = await import('@/lib/upload-folder-walk')
    const collected = await collectDataTransfer(drop.dataTransfer as unknown as DataTransfer)
    expect(versionFileOf(collected)).toEqual({ error: 'Drop a single file on an asset to add a version' })
  })

  it('says so when the one file could not be read', () => {
    expect(versionFileOf({ files: [], unreadable: 1, unreadableFolders: 0 })).toEqual({
      error: 'That file could not be read. Try dropping it again.',
    })
  })
})

/**
 * Dropping one asset on another, card on card or row on row, stacks the
 * dragged asset as the newest versions of the other. What a drag holds cannot be read before the drop, so
 * the grid goes by what it started dragging.
 */
describe.each(['grid', 'list'])('an asset dropped on another asset in the %s', (layout) => {
  beforeEach(() => {
    view.layout = layout
  })

  const cardDrag = () => ({
    dataTransfer: { types: ['application/json'], files: [], setData: vi.fn(), getData: () => '', dropEffect: 'none', effectAllowed: 'none' },
  })
  const card = (name: string) => screen.getByText(name).closest('[data-asset-card]')!

  function drag(from: string, to: string) {
    fireEvent.dragStart(card(from), cardDrag())
    fireEvent.dragOver(card(to), cardDrag())
  }

  it('asks to stack the dragged asset on the one it was dropped on', () => {
    const onStackAssets = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" onStackAssets={onStackAssets} />)

    drag('Clip 1', 'Clip 2')
    expect(screen.getByTestId('card-drop-hint')).toHaveTextContent('Drop to stack as a new version')
    fireEvent.drop(card('Clip 2'), cardDrag())

    expect(onStackAssets).toHaveBeenCalledTimes(1)
    expect(onStackAssets.mock.calls[0].map((a: Asset) => a.id)).toEqual(['a1', 'a2'])
    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
  })

  it('does not offer a card to itself', () => {
    const onStackAssets = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" onStackAssets={onStackAssets} />)

    drag('Clip 1', 'Clip 1')
    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
    fireEvent.drop(card('Clip 1'), cardDrag())

    expect(onStackAssets).not.toHaveBeenCalled()
  })

  it('does not stack assets of different kinds', () => {
    const onStackAssets = vi.fn()
    const still = { ...makeAsset(3), asset_type: 'image' } as Asset
    render(<AssetGrid assets={[...assets, still]} projectId="p1" onStackAssets={onStackAssets} />)

    drag('Clip 3', 'Clip 1')
    fireEvent.drop(card('Clip 1'), cardDrag())

    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
    expect(onStackAssets).not.toHaveBeenCalled()
  })

  it('forgets the drag once it has ended somewhere else', () => {
    const onStackAssets = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" onStackAssets={onStackAssets} />)

    fireEvent.dragStart(card('Clip 1'), cardDrag())
    fireEvent.dragEnd(card('Clip 1'), cardDrag())
    fireEvent.drop(card('Clip 2'), cardDrag())

    expect(onStackAssets).not.toHaveBeenCalled()
  })

  it('takes down the marking when the card is dragged off again', () => {
    render(<AssetGrid assets={assets} projectId="p1" onStackAssets={vi.fn()} />)

    drag('Clip 1', 'Clip 2')
    fireEvent.dragLeave(card('Clip 2'), cardDrag())

    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
  })

  it('is not offered where assets cannot be stacked', () => {
    render(<AssetGrid assets={assets} projectId="p1" />)

    drag('Clip 1', 'Clip 2')

    expect(screen.queryByTestId('card-drop-hint')).toBeNull()
  })
})

/**
 * The list's rows are draggable as the grid's cards are, so a row can be
 * moved into a folder's row. Before, nothing in the list could be dragged.
 */
describe('an asset row dragged onto a folder row in the list', () => {
  const folder = { id: 'f1', name: 'Selects', project_id: 'p1', parent_id: null, item_count: 0, created_at: '2026-01-01T00:00:00Z' } as unknown as Folder
  const cardDrag = () => ({
    dataTransfer: { types: ['application/json'], files: [], setData: vi.fn(), getData: () => '', dropEffect: 'none', effectAllowed: 'none' },
  })
  const row = (name: string) => screen.getByText(name).closest('[data-asset-card]')!
  const folderRow = () => screen.getByText('Selects').closest('[data-folder-row]')!

  beforeEach(() => {
    view.layout = 'list'
  })

  it('moves the asset into the folder', () => {
    const onDropToFolder = vi.fn()
    render(<AssetGrid assets={assets} projectId="p1" folders={[folder]} onDropToFolder={onDropToFolder} />)

    fireEvent.dragStart(row('Clip 1'), cardDrag())
    fireEvent.dragOver(folderRow(), cardDrag())
    expect(folderRow().className).toContain('ring-accent')
    fireEvent.drop(folderRow(), cardDrag())

    expect(onDropToFolder).toHaveBeenCalledWith('f1', ['a1'], [])
    expect(folderRow().className).not.toContain('ring-accent')
  })

  it('leaves a file drag to the region behind', () => {
    const onDropToFolder = vi.fn()
    const regionDrop = vi.fn()
    render(
      <div onDrop={regionDrop}>
        <AssetGrid assets={assets} projectId="p1" folders={[folder]} onDropToFolder={onDropToFolder} />
      </div>,
    )

    fireEvent.drop(folderRow(), fileDrag())

    expect(onDropToFolder).not.toHaveBeenCalled()
    expect(regionDrop).toHaveBeenCalledTimes(1)
  })

  it('makes no row draggable while picking assets for a share link', () => {
    render(<AssetGrid assets={assets} projectId="p1" shareMode />)

    expect(row('Clip 1')).toHaveAttribute('draggable', 'false')
  })
})
