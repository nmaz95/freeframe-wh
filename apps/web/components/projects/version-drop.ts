import type * as React from 'react'
import { carriesFiles } from '@/lib/drag'
import { collectDataTransfer, type Collected } from '@/lib/upload-folder-walk'

/**
 * An asset, as a card or a list row, as a drop target for a file from outside
 * the browser: the file becomes a new version of that asset.
 *
 * The asset is a more specific target than the region behind it, as a folder
 * card is, and it holds the same single marking (`useFileDropRegion`): while a
 * file is over an asset the whole-area frame is down and only that asset is
 * lit, so the screen says where the file will land. Folder and asset ids are
 * both UUIDs, so one slot serves both.
 *
 * Stateless, unlike the folder card's counter, so a list row inside a `map`
 * can use it: a `dragleave` towards one of the target's own children is told
 * by `relatedTarget`, and where a browser leaves that empty the release it
 * causes is undone by the next `dragover`, which re-claims before the region's
 * 90 ms release runs.
 *
 * With no `onDropFiles` nothing is handled: the drag carries on to the region,
 * or to the shell's refusal, exactly as before this existed.
 */
export function versionDropHandlers(
  assetId: string,
  onDropFiles: ((dropped: Promise<Collected>) => void) | undefined,
  onFileDragOver: ((id: string | null, from?: string) => void) | undefined,
): Pick<React.HTMLAttributes<HTMLElement>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'> {
  if (!onDropFiles) return {}
  return {
    onDragEnter: (e) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      // Not stopped: the region counts dragenter against dragleave to know
      // when the pointer has left it, and needs both halves.
      onFileDragOver?.(assetId)
    },
    onDragOver: (e) => {
      // A card being moved is not this target's business: it goes on to
      // whatever handled it before.
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      onFileDragOver?.(assetId)
    },
    onDragLeave: (e) => {
      if (!carriesFiles(e)) return
      const to = e.relatedTarget
      if (to instanceof Node && e.currentTarget.contains(to)) return
      onFileDragOver?.(null, assetId)
    },
    onDrop: (e) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      // Stops the region uploading the same file as a new asset.
      e.stopPropagation()
      // Read in the drop event's own turn; see FolderCard.
      onDropFiles(collectDataTransfer(e.dataTransfer))
    },
  }
}

/**
 * What the card drag under way holds, as the grid that started it said.
 *
 * A drag's own data is unreadable until the drop, and a card has to know
 * during `dragover` whether it would take what is over it. Module state, as
 * `pageDragActive` in `lib/drag.ts` is: there is one drag at a time, and it
 * is read in event handlers only. Any drag start clears it before the grid
 * sets it (capture on `window` runs first), so a folder card's drag, which
 * says nothing here, never inherits the last asset's; `dragend` clears it.
 */
let draggedCards: { assetIds: string[]; folderIds: string[] } | null = null

export function setDraggedCards(dragged: { assetIds: string[]; folderIds: string[] } | null): void {
  draggedCards = dragged
}

export function getDraggedCards(): { assetIds: string[]; folderIds: string[] } | null {
  return draggedCards
}

if (typeof window !== 'undefined') {
  const clear = () => {
    draggedCards = null
  }
  window.addEventListener('dragstart', clear, true)
  window.addEventListener('dragend', clear, true)
}

type DropHandlers = Pick<
  React.HTMLAttributes<HTMLElement>,
  'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'
>

/**
 * An asset card as a drop target for another asset card: the dragged asset
 * becomes the newest versions of this one ("stacking").
 *
 * `canStack` is asked at every event rather than once: what a drag holds is
 * unreadable until the drop, so the grid remembers what it started dragging
 * and answers from that. A drag it cannot take (a folder, several cards, the
 * card itself, another kind of asset) is left alone and goes on to whatever
 * handled it before.
 */
export function stackDropHandlers(
  canStack: () => boolean,
  onOver: (over: boolean) => void,
  onDrop: () => void,
): DropHandlers {
  const mine = (e: React.DragEvent) => !carriesFiles(e) && canStack()
  return {
    onDragOver: (e) => {
      if (!mine(e)) return
      e.preventDefault()
      // Taken, as a folder card takes a move: a card dragged by its thumbnail
      // lists `Files` in Chrome and Safari, and the shell's refusal behind
      // this would set `none` over the drop.
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      onOver(true)
    },
    onDragLeave: (e) => {
      const to = e.relatedTarget
      if (to instanceof Node && e.currentTarget.contains(to)) return
      onOver(false)
    },
    onDrop: (e) => {
      if (!mine(e)) return
      e.preventDefault()
      e.stopPropagation()
      onOver(false)
      onDrop()
    },
  }
}

/** Two sets of drop handlers on one element; each decides for itself whether
 *  an event is its own. */
export function joinDropHandlers(a: DropHandlers, b: DropHandlers): DropHandlers {
  const both = <K extends keyof DropHandlers>(key: K): DropHandlers[K] => {
    const first = a[key]
    const second = b[key]
    if (!first || !second) return first ?? second
    return ((e: React.DragEvent<HTMLElement>) => {
      first(e)
      second(e)
    }) as DropHandlers[K]
  }
  return {
    onDragEnter: both('onDragEnter'),
    onDragOver: both('onDragOver'),
    onDragLeave: both('onDragLeave'),
    onDrop: both('onDrop'),
  }
}

/**
 * The one file a version drop may hold, or why it holds none.
 *
 * A version is one file. Several files, or a folder, dropped on an asset are
 * refused rather than guessed at: taking the first would silently drop the
 * rest, and uploading them as new assets is not what the lit card promised.
 */
export function versionFileOf(collected: Collected): { file: File } | { error: string } {
  const loose = collected.files.filter((f) => f.dirs.length === 0)
  if (collected.files.length === 1 && loose.length === 1 && collected.unreadableFolders === 0) {
    return { file: loose[0].file }
  }
  if (collected.files.length === 0 && collected.unreadableFolders === 0) {
    return { error: 'That file could not be read. Try dropping it again.' }
  }
  return { error: 'Drop a single file on an asset to add a version' }
}
