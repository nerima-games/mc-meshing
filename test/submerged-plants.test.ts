/** Kelp and seagrass grow only under water, so the water around and inside them draws as if they were not there. */
import { Option, Result } from 'effect'
import { ChunkAxis, blockIdOf, chunkCoord } from '@nerima-games/mc-kernel'
import { describe, expect, it } from 'vitest'
import { CHUNK_SIZE, type ChunkView, type FluidView, blockIndex } from '../src/domain/chunk-view.js'
import { meshChunk } from '../src/domain/mesh.js'
import { MINECRAFT_MESH_CONFIG } from '../src/domain/opacity.js'

const HEIGHT = 8
const SURFACE_Y = 4
const CONFIG = Result.getOrThrow(MINECRAFT_MESH_CONFIG)
const WATER = Option.getOrThrow(blockIdOf('water'))
const STONE = Option.getOrThrow(blockIdOf('stone'))
const CELLS = CHUNK_SIZE * CHUNK_SIZE * HEIGHT

type State = 'none' | 'fluid view' | 'block states'

/** A lake four deep over stone, with one column of `plant` from the bed up to `plantTop`. */
const lake = (plant: number, plantTop: number, at: number, state: State): ChunkView => {
  const blocks = new Uint16Array(CELLS)
  const sources = new Uint8Array(CELLS)
  for (let lx = 0; lx < CHUNK_SIZE; lx += 1) {
    for (let lz = 0; lz < CHUNK_SIZE; lz += 1) {
      blocks[blockIndex(lx, 0, lz, HEIGHT)] = STONE
      for (let y = 1; y <= SURFACE_Y; y += 1) {
        const block = lx === at && lz === at && y <= plantTop ? plant : WATER
        blocks[blockIndex(lx, y, lz, HEIGHT)] = block
        sources[blockIndex(lx, y, lz, HEIGHT)] = block === WATER ? 1 : 0
      }
    }
  }
  const fluid: FluidView = { falling: new Uint8Array(CELLS), levels: new Uint8Array(CELLS), sources }
  return {
    blocks,
    coord: chunkCoord(Result.getOrThrow(ChunkAxis.result(0)), Result.getOrThrow(ChunkAxis.result(0))),
    height: HEIGHT,
    ...(state === 'fluid view' ? { fluid } : {}),
    ...(state === 'block states' ? { blockStates: new Uint32Array(CELLS) } : {}),
  }
}

const fluidsOf = (chunk: ChunkView, xPos: ChunkView) => Result.getOrThrow(meshChunk(chunk, { xPos }, CONFIG)).fluids

describe.each(['kelp', 'seagrass'] as const)('water around %s', (type) => {
  const plant = Option.getOrThrow(blockIdOf(type))

  it.each(['none', 'fluid view', 'block states'] as const)('has no faces inside the lake (state: %s)', (state) => {
    const open = lake(WATER, SURFACE_Y, 8, state)

    const surface = fluidsOf(open, open).filter(({ direction }) => direction === 'yPos')
    expect(surface).toHaveLength(CHUNK_SIZE * CHUNK_SIZE)
    for (const { flow, vertices } of surface.filter(({ vertices: [[lx, , lz]] }) => lx > 0 && lx < 15 && lz > 0 && lz < 15)) {
      expect(flow?.direction).toStrictEqual([0, 0])
      expect(vertices.map(([, y]) => y)).toStrictEqual(Array.from({ length: 4 }, () => SURFACE_Y + 14 / 16))
    }
    for (const plantTop of [1, SURFACE_Y - 1, SURFACE_Y]) {
      expect(fluidsOf(lake(plant, plantTop, 8, state), open)).toStrictEqual(fluidsOf(open, open))
    }
  })

  it('has no faces against a plant in the next chunk', () => {
    const open = lake(WATER, SURFACE_Y, 0, 'none')

    expect(fluidsOf(open, lake(plant, SURFACE_Y, 0, 'none'))).toStrictEqual(fluidsOf(open, open))
  })
})
