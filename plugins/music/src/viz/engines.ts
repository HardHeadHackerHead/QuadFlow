/** The visualizer modes, in the order the mode switchers cycle through them. */
import { bloom, kaleido, lyrics, milk, mosaic, spectrum } from './modes-a'
import { fireworks, galaxy, lava, plasma, tunnel, warp } from './modes-b'
import { harmono, life, matrix, ridges, scope } from './modes-c'
import { maze } from './maze'
import type { Engine } from './util'

export type { DrawInput, Engine } from './util'

export const ENGINES: Engine[] = [spectrum, bloom, lyrics, mosaic, kaleido, milk, warp, plasma, fireworks, galaxy, tunnel, lava, maze, matrix, life, harmono, ridges, scope]
export const engineById = (id: string): Engine => ENGINES.find((e) => e.id === id) ?? ENGINES[0]
