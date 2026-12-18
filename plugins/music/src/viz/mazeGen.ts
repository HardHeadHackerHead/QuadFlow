/** Maze generation (no imports, so tests can load it directly). */
export type Grid = Uint8Array // 1 = wall

export const DX = [1, 0, -1, 0]
export const DY = [0, 1, 0, -1]

/** Recursive-backtracker maze on an n×n cell grid → a (2n+1)² tile grid. */
export function makeMaze(n: number, rnd: () => number = Math.random): { grid: Grid; size: number } {
  const size = 2 * n + 1
  const grid = new Uint8Array(size * size).fill(1)
  const seen = new Uint8Array(n * n)
  const stack: [number, number][] = [[0, 0]]
  seen[0] = 1
  grid[1 * size + 1] = 0
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1]
    const opts: number[] = []
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d]
      const ny = cy + DY[d]
      if (nx >= 0 && ny >= 0 && nx < n && ny < n && !seen[ny * n + nx]) opts.push(d)
    }
    if (!opts.length) {
      stack.pop()
      continue
    }
    const d = opts[Math.floor(rnd() * opts.length)]
    const nx = cx + DX[d]
    const ny = cy + DY[d]
    seen[ny * n + nx] = 1
    grid[(2 * cy + 1 + DY[d]) * size + (2 * cx + 1 + DX[d])] = 0
    grid[(2 * ny + 1) * size + (2 * nx + 1)] = 0
    stack.push([nx, ny])
  }
  return { grid, size }
}


export function isOpen(grid: Grid, size: number, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < size && y < size && grid[y * size + x] === 0
}

/**
 * Right-hand rule at tile (x, y) facing `dir`: right if open, else straight, else left, else back.
 * The caller steps forward after a turn (deciding again before moving would turn back).
 */
export function nextDir(grid: Grid, size: number, x: number, y: number, dir: number): number {
  const can = (d: number) => isOpen(grid, size, x + DX[d], y + DY[d])
  const right = (dir + 1) % 4
  const left = (dir + 3) % 4
  if (can(right)) return right
  if (can(dir)) return dir
  if (can(left)) return left
  return (dir + 2) % 4
}
