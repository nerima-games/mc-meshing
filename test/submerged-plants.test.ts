/**
 * Kelp and seagrass take the place of the water block they grow in. Under water
 * the lake draws as if they were not there; on land they draw no water.
 */
import { Option, Result } from 'effect'
import { ChunkAxis, blockIdOf, chunkCoord } from '@nerima-games/mc-kernel'
import { describe, expect, it } from 'vitest'
import { CHUNK_SIZE, type ChunkNeighbours, type ChunkView, type FluidView, blockIndex } from '../src/domain/chunk-view.js'
import { meshChunk } from '../src/domain/mesh.js'
import { MINECRAFT_MESH_CONFIG } from '../src/domain/opacity.js'

const HEIGHT = 8
const SURFACE_Y = 4
const CONFIG = Result.getOrThrow(MINECRAFT_MESH_CONFIG)
const WATER = Option.getOrThrow(blockIdOf('water'))
const STONE = Option.getOrThrow(blockIdOf('stone'))
const GLASS = Option.getOrThrow(blockIdOf('glass'))
const AIR = 0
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

type BlockAt = (lx: number, y: number, lz: number) => number

/** A chunk with a stone floor and `blockAt` above it. */
const onStone = (blockAt: BlockAt): ChunkView => {
  const blocks = new Uint16Array(CELLS)
  for (let lx = 0; lx < CHUNK_SIZE; lx += 1) {
    for (let lz = 0; lz < CHUNK_SIZE; lz += 1) {
      for (let y = 0; y < HEIGHT; y += 1) {
        blocks[blockIndex(lx, y, lz, HEIGHT)] = y === 0 ? STONE : blockAt(lx, y, lz)
      }
    }
  }
  return {
    blocks,
    coord: chunkCoord(Result.getOrThrow(ChunkAxis.result(0)), Result.getOrThrow(ChunkAxis.result(0))),
    height: HEIGHT,
  }
}

const meshed = (chunk: ChunkView, neighbours: ChunkNeighbours = {}) =>
  Result.getOrThrow(meshChunk(chunk, neighbours, CONFIG)).fluids

describe.each(['kelp', 'seagrass'] as const)('water in the cell of %s', (type) => {
  const plant = Option.getOrThrow(blockIdOf(type))

  it.each([1, 2, 3])('is absent on land, for a column of %i', (top) => {
    expect(meshed(onStone((lx, y, lz) => (lx === 8 && lz === 8 && y <= top ? plant : AIR)))).toStrictEqual([])
  })

  it.each([1, 2, 3])('fills a shaft one block wide, for a column of %i under water', (top) => {
    const shaft = (plantTop: number): BlockAt => (lx, y, lz) => {
      if (Math.abs(lx - 8) > 1 || Math.abs(lz - 8) > 1 || y > SURFACE_Y) {
        return AIR
      }
      if (lx !== 8 || lz !== 8) {
        return GLASS
      }
      return y <= plantTop ? plant : WATER
    }
    const water = meshed(onStone(shaft(0)))

    expect(water.filter(({ direction }) => direction !== 'yPos')).toHaveLength(4 * SURFACE_Y)
    expect(meshed(onStone(shaft(top)))).toStrictEqual(water)
  })

  it('fills the cells below water that only touches the top of the column', () => {
    const pit = (block: number): BlockAt => (lx, y, lz) => {
      if (lx === 8 && lz === 8) {
        return y <= 3 ? block : AIR
      }
      if (y === 3) {
        return WATER
      }
      return y < 3 ? GLASS : AIR
    }
    const water = meshed(onStone(pit(WATER)))

    expect(water.filter(({ direction, vertices: [[, bottom]] }) => direction !== 'yPos' && bottom < 3)).toHaveLength(8)
    expect(meshed(onStone(pit(plant)))).toStrictEqual(water)
  })

  it('is a still source, whatever the fluid view holds for the plant', () => {
    const [still, stale] = [0, 1].map((falling) => {
      const chunk = lake(plant, SURFACE_Y, 8, 'fluid view')
      const at = blockIndex(8, SURFACE_Y, 8, HEIGHT)
      const fluid: FluidView = {
        falling: new Uint8Array(CELLS).fill(falling, at, at + 1),
        levels: new Uint8Array(CELLS).fill(falling * 7, at, at + 1),
        sources: chunk.fluid?.sources ?? new Uint8Array(CELLS),
      }
      return meshed({ ...chunk, fluid })
    })

    expect(stale).toStrictEqual(still)
  })

  it('stops at the height of a pool beside the column', () => {
    const pool = (column: BlockAt): BlockAt => (lx, y, lz) => {
      if (lx === 8 && lz === 8) {
        return column(lx, y, lz)
      }
      return y === 1 ? WATER : AIR
    }

    expect(meshed(onStone(pool((_lx, y) => (y <= 3 ? plant : AIR)))))
      .toStrictEqual(meshed(onStone(pool((_lx, y) => (y === 1 ? WATER : AIR)))))
  })

  it.each([
    ['xNeg', 0, 8],
    ['xPos', 15, 8],
    ['zNeg', 8, 0],
    ['zPos', 8, 15],
  ] as const)('comes from water across the %s border', (side, atX, atZ) => {
    const neighbours = { [side]: onStone((_lx, y) => (y === 1 ? WATER : AIR)) }
    const single = (block: number) => onStone((lx, y, lz) => (lx === atX && lz === atZ && y === 1 ? block : AIR))
    const water = meshed(single(WATER), neighbours)

    expect(water).not.toHaveLength(0)
    expect(meshed(single(plant), neighbours)).toStrictEqual(water)
  })

  it('is decided from at most one cell of a neighbouring chunk', () => {
    const palette = [AIR, STONE, WATER, plant, plant]
    const scatter = (salt: number): BlockAt => (lx, y, lz) =>
      palette[(Math.imul(lx * 73 + y * 179 + lz * 283 + salt * 419, 2654435761) >>> 16) % palette.length] ?? AIR
    const sides = {
      xNeg: (lx: number) => lx === 15,
      xNegZNeg: (lx: number, lz: number) => lx === 15 && lz === 15,
      xNegZPos: (lx: number, lz: number) => lx === 15 && lz === 0,
      xPos: (lx: number) => lx === 0,
      xPosZNeg: (lx: number, lz: number) => lx === 0 && lz === 15,
      xPosZPos: (lx: number, lz: number) => lx === 0 && lz === 0,
      zNeg: (_lx: number, lz: number) => lz === 15,
      zPos: (_lx: number, lz: number) => lz === 0,
    }
    const around = (salt: number, cut: boolean): ChunkNeighbours =>
      Object.fromEntries(Object.entries(sides).map(([side, isBorder], index) => {
        const blockAt = scatter(salt + index + 1)
        return [side, onStone((lx, y, lz) => (cut && !isBorder(lx, lz) ? AIR : blockAt(lx, y, lz)))]
      }))

    for (let salt = 0; salt < 60; salt += 10) {
      const chunk = onStone(scatter(salt))
      expect(meshed(chunk, around(salt, true))).toStrictEqual(meshed(chunk, around(salt, false)))
    }
  })
})
