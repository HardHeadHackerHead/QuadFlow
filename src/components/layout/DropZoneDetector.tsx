import { useEffect, useRef, useCallback, useMemo, useState } from 'react'
import { MosaicBranch, MosaicNode } from 'react-mosaic-component'
import { useDragPreviewStore, DropPosition, HoveredDropZone } from '../../stores/dragPreviewStore'
import {
  calculateDropZone,
  computePreviewTree,
  findPathToTile,
  removeTerminalFromTree,
  cloneTree,
} from '../../lib/layoutUtils'
import { isEmptyLeaf, isTermLeaf, isToolLeaf } from '../../lib/layoutIds'

interface DropZoneDetectorProps {
  layoutTree: MosaicNode<string> | null
}

interface TileInfo {
  id: string
  bounds: DOMRect
  path: MosaicBranch[]
}

/** Leaves a pane can be dropped onto (not a global workspace or the project frame). */
const isDropTarget = (id: string) => isTermLeaf(id) || isToolLeaf(id) || isEmptyLeaf(id)

/** Each leaf's rectangle inside `box`, from the tree's split percentages. */
function leafRects(node: MosaicNode<string> | null, box: DOMRect, path: MosaicBranch[] = [], out: TileInfo[] = []): TileInfo[] {
  if (node === null) return out
  if (typeof node === 'string') {
    out.push({ id: node, bounds: box, path })
    return out
  }
  const p = (node.splitPercentage ?? 50) / 100
  if (node.direction === 'row') {
    const w = box.width * p
    leafRects(node.first, new DOMRect(box.x, box.y, w, box.height), [...path, 'first'], out)
    leafRects(node.second, new DOMRect(box.x + w, box.y, box.width - w, box.height), [...path, 'second'], out)
  } else {
    const h = box.height * p
    leafRects(node.first, new DOMRect(box.x, box.y, box.width, h), [...path, 'first'], out)
    leafRects(node.second, new DOMRect(box.x, box.y + h, box.width, box.height - h), [...path, 'second'], out)
  }
  return out
}

/**
 * Drop zones for a pane drag. The targets are measured ONCE per drag from the layout without
 * the preview (for a layout drag: the tree with the dragged pane taken out), never from the live
 * preview: re-measuring the preview moved the target away from the cursor as soon as the preview
 * opened a gap, the preview reverted, the target came back — and the drop kept sliding in and out.
 */
export default function DropZoneDetector({ layoutTree }: DropZoneDetectorProps) {
  const {
    isDragging,
    draggedTileId,
    dragSource,
    originalTree,
    hoveredDropZone,
    setHoveredDropZone,
    setPreviewTree,
  } = useDragPreviewStore()

  const lastZoneRef = useRef<string | null>(null)
  const [rootBox, setRootBox] = useState<DOMRect | null>(null)

  // The layout's box, measured at drag start (and on window resize).
  useEffect(() => {
    if (!isDragging) {
      setRootBox(null)
      return
    }
    const measure = () => {
      const root = document.querySelector('.mosaic-layout .mosaic-root') ?? document.querySelector('.mosaic-layout')
      setRootBox(root ? root.getBoundingClientRect() : null)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [isDragging])

  // The tree the drop zones apply to: what computePreviewTree inserts into.
  const baseTree = useMemo(() => {
    const tree = originalTree ?? layoutTree
    if (!isDragging || !draggedTileId) return null
    return dragSource === 'minimized' ? tree : removeTerminalFromTree(cloneTree(tree), draggedTileId)
  }, [isDragging, draggedTileId, dragSource, originalTree, layoutTree])

  const tileInfos = useMemo(
    () => (rootBox && baseTree ? leafRects(baseTree, rootBox).filter((t) => isDropTarget(t.id) && t.id !== draggedTileId) : []),
    [rootBox, baseTree, draggedTileId],
  )

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging || !draggedTileId || tileInfos.length === 0) return
      const { clientX: x, clientY: y } = e

      let newZone: HoveredDropZone | null = null
      for (const { id, bounds } of tileInfos) {
        if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
          const position = calculateDropZone(x, y, bounds)
          if (position) newZone = { path: findPathToTile(originalTree, id) ?? [], position, targetTileId: id }
          break
        }
      }

      const zoneKey = newZone ? `${newZone.targetTileId}-${newZone.position}` : null
      if (zoneKey === lastZoneRef.current) return
      lastZoneRef.current = zoneKey
      setHoveredDropZone(newZone)

      if (newZone && originalTree) {
        setPreviewTree(computePreviewTree(originalTree, draggedTileId, newZone, dragSource === 'minimized'))
      } else if (dragSource === 'layout' && originalTree && draggedTileId) {
        // Layout drags keep showing the tree with the pane taken out while no zone is hovered
        setPreviewTree(removeTerminalFromTree(cloneTree(originalTree), draggedTileId))
      } else {
        // No zone hovered, clear preview (snap back to original)
        setPreviewTree(null)
      }
    },
    [isDragging, draggedTileId, dragSource, originalTree, tileInfos, setHoveredDropZone, setPreviewTree]
  )

  useEffect(() => {
    if (!isDragging) {
      lastZoneRef.current = null
      return
    }
    window.addEventListener('mousemove', handleMouseMove)
    return () => window.removeEventListener('mousemove', handleMouseMove)
  }, [isDragging, handleMouseMove])

  // Render drop zone indicators
  if (!isDragging || tileInfos.length === 0) return null

  return (
    <div className="fixed inset-0 pointer-events-none z-[9997]">
      {tileInfos.map((tileInfo) => {
        const { id, bounds } = tileInfo
        const isHovered =
          hoveredDropZone?.targetTileId === id

        return (
          <div
            key={id}
            className="absolute"
            style={{
              left: bounds.left,
              top: bounds.top,
              width: bounds.width,
              height: bounds.height,
            }}
          >
            {/* Drop zone indicators for each edge */}
            <DropZoneIndicator
              position="left"
              isActive={isHovered && hoveredDropZone?.position === 'left'}
              bounds={bounds}
            />
            <DropZoneIndicator
              position="right"
              isActive={isHovered && hoveredDropZone?.position === 'right'}
              bounds={bounds}
            />
            <DropZoneIndicator
              position="top"
              isActive={isHovered && hoveredDropZone?.position === 'top'}
              bounds={bounds}
            />
            <DropZoneIndicator
              position="bottom"
              isActive={isHovered && hoveredDropZone?.position === 'bottom'}
              bounds={bounds}
            />
          </div>
        )
      })}
    </div>
  )
}

interface DropZoneIndicatorProps {
  position: DropPosition
  isActive: boolean
  bounds: DOMRect
}

function DropZoneIndicator({ position, isActive }: DropZoneIndicatorProps) {
  // Match the 50% splitPercentage from insertAtPosition
  const positionStyles: Record<DropPosition, React.CSSProperties> = {
    left: {
      left: 0,
      top: 0,
      width: '50%',
      height: '100%',
    },
    right: {
      right: 0,
      top: 0,
      width: '50%',
      height: '100%',
    },
    top: {
      left: 0,
      top: 0,
      width: '100%',
      height: '50%',
    },
    bottom: {
      left: 0,
      bottom: 0,
      width: '100%',
      height: '50%',
    },
  }

  return (
    <div
      className={`absolute transition-all duration-200 ${
        isActive
          ? 'bg-vibe-primary/25 border-2 border-vibe-primary shadow-lg shadow-vibe-primary/20'
          : 'bg-transparent border border-transparent'
      }`}
      style={{
        ...positionStyles[position],
        borderRadius: 6,
      }}
    >
      {isActive && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="bg-vibe-surface px-3 py-1.5 rounded-md text-xs font-medium text-vibe-primary border border-vibe-primary/50 shadow-lg">
            {position === 'left' && 'Insert Left'}
            {position === 'right' && 'Insert Right'}
            {position === 'top' && 'Insert Above'}
            {position === 'bottom' && 'Insert Below'}
          </div>
        </div>
      )}
    </div>
  )
}
