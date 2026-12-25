/**
 * Fluid surface geometry: how high the water sits, and which way it leans.
 *
 * Six groups. The one that matters most is `the corner averaging`, because that
 * is where flow direction lives and it is the only part of this file whose
 * failure is invisible to a count: every quad can be present, in the right
 * order, with the right block id and the right winding, and the surface still be
 * flat when it should be tilted.
 *
 * Regression names (docs/design-notes.md M-12):
 *   meshing-fluid-height-comes-from-injected-max-level
 *   meshing-fluid-corners-are-the-flow-direction
 *   meshing-fluid-blocks-emit-no-cube-faces
 *   meshing-fluid-surfaces-never-merge
 */
import { describe, expect, it } from './effect-test.js'
import { Effect, Option, Result } from 'effect'
import { vi } from 'vitest'
import * as FastCheck from 'fast-check'
import { BlockId as KernelBlockId, ChunkAxis, blockIdOf, chunkCoord, encodeBlockState } from '@nerima-games/mc-kernel'
import { MAX_BLOCK_ID, type BlockId } from '../src/domain/block-data'
import {
  BLOCKS_PER_CHUNK,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  type ChunkNeighbours,
  type ChunkView,
  blockIndex,
} from '../src/domain/chunk-view'
import { type QuadAxis, tangentAxes } from '../src/domain/faces'
import {
  type FluidQuad,
  SOURCE_SURFACE_HEIGHT,
  buildFluidLookup as buildFluidLookupResult,
  isFluidBlock,
  meshFluidSurfaces as meshFluidSurfacesResult,
} from '../src/domain/fluid-mesh'
import { type MeshLayers, type Quad, meshChunk as meshChunkResult, meshChunkNaive as meshChunkNaiveResult, meshChunkRegion as meshChunkRegionResult, totalQuadArea, totalQuadCount } from '../src/domain/mesh'
import { MESH_LAYERS, type MeshConfig } from '../src/domain/opacity'
import { PROPERTY_TIMEOUT_MS } from './property-timeout'

const expectSuccess = <Value, Failure>(result: Result.Result<Value, Failure>): Value => {
  if (Result.isFailure(result)) {
    throw new Error(`Unexpected Result failure: ${JSON.stringify(result.failure)}`)
  }
  return result.success
}

const makeBlockId = (value: number): BlockId => expectSuccess(KernelBlockId.result(value))
const invalidFixture = <T,>(value: any): T => value
const ORIGIN_AXIS = Result.getOrThrow(ChunkAxis.result(0))

const meshChunk = (...args: Parameters<typeof meshChunkResult>) => expectSuccess(meshChunkResult(...args))
const meshChunkNaive = (...args: Parameters<typeof meshChunkNaiveResult>) => expectSuccess(meshChunkNaiveResult(...args))
const buildFluidLookup = (...args: Parameters<typeof buildFluidLookupResult>) => expectSuccess(buildFluidLookupResult(...args))

const STONE = Option.getOrThrow(blockIdOf('stone'))
const GLASS = Option.getOrThrow(blockIdOf('glass'))
const WATER = Option.getOrThrow(blockIdOf('water'))
const LAVA = Option.getOrThrow(blockIdOf('lava'))
const FLOWER = Option.getOrThrow(blockIdOf('dandelion'))

/**
 * The two max levels are the REFERENCE'S, injected rather than declared.
 *
 * 7 for water and 3 for lava (`packages/block/domain/fluid-model.ts:15-16`).
 * They are written here, in a test, precisely because `domain/` must not name
 * them: a test may spell another repository's numbers to check that they are
 * honoured, where the library spelling them would be a second source of truth.
 * The two fluids deliberately have DIFFERENT max levels, so that every height
 * assertion below fails if the code substitutes a constant for the injected one.
 */
const WATER_MAX_LEVEL = 7
const LAVA_MAX_LEVEL = 3

const CONFIG: MeshConfig = {
  crossPlantBlockIds: new Set([FLOWER]),
  fluidMaxLevels: new Map([
    [WATER, WATER_MAX_LEVEL],
    [LAVA, LAVA_MAX_LEVEL],
  ]),
  transparentSolidBlockIds: new Set([GLASS]),
  waterBlockIds: new Set([WATER]),
}

/** The same config with the fluid table removed: water goes back to being a cube. */
const CUBE_WATER_CONFIG: MeshConfig = {
  crossPlantBlockIds: new Set([FLOWER]),
  fluidMaxLevels: new Map(),
  transparentSolidBlockIds: new Set([GLASS]),
  waterBlockIds: new Set([WATER]),
}

type BlockCell = readonly [number, number, number, number]
/** Coordinates plus decoded level/source; this fixture defaults omitted falling flags to zero. */
type FluidCell = readonly [number, number, number, number, number, number?]

const chunkWith = (cells: ReadonlyArray<BlockCell>, fluidCells: ReadonlyArray<FluidCell> = []): ChunkView => {
  const blocks = new Uint16Array(BLOCKS_PER_CHUNK)
  for (const [lx, y, lz, blockId] of cells) {
    blocks[blockIndex(lx, y, lz, CHUNK_HEIGHT)] = blockId
  }
  if (fluidCells.length === 0) {
    return { coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS), height: CHUNK_HEIGHT, blocks }
  }
  const levels = new Uint8Array(BLOCKS_PER_CHUNK)
  const sources = new Uint8Array(BLOCKS_PER_CHUNK)
  const falling = new Uint8Array(BLOCKS_PER_CHUNK)
  for (const [lx, y, lz, level, source, isFalling = 0] of fluidCells) {
    levels[blockIndex(lx, y, lz, CHUNK_HEIGHT)] = level
    sources[blockIndex(lx, y, lz, CHUNK_HEIGHT)] = source
    falling[blockIndex(lx, y, lz, CHUNK_HEIGHT)] = isFalling
  }
  return { coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS), height: CHUNK_HEIGHT, blocks, fluid: { falling, levels, sources } }
}

const chunkWithBlockState = (blockId: BlockId, state: unknown): ChunkView => {
  const blocks = new Uint16Array(BLOCKS_PER_CHUNK)
  const blockStates = new Uint32Array(BLOCKS_PER_CHUNK)
  const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
  blocks[index] = blockId
  blockStates[index] = expectSuccess(encodeBlockState(blockId, state))
  return { blockStates, blocks, coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS), height: CHUNK_HEIGHT }
}

/** The one quad facing `direction`, or `undefined`. Fails loudly if there are two. */
const faceOfDirection = (quads: ReadonlyArray<FluidQuad>, direction: string): FluidQuad | undefined => {
  const found = quads.filter((quad) => quad.direction === direction)
  expect(found.length).toBeLessThanOrEqual(1)
  return found[0]
}

/** Every Y a quad's four vertices sit at, in vertex order. */
const ysOf = (quad: FluidQuad): readonly [number, number, number, number] => {
  const [first, second, third, fourth] = quad.vertices
  return [first[1], second[1], third[1], fourth[1]]
}

/** Narrow a lookup/find result that the test already expects to be present. */
const expectDefined = <T,>(value: T | undefined, message: string): T => {
  if (typeof value === 'undefined') {
    throw new Error(message)
  }
  return value
}

const boundedInteger = (minimum: number, maximum: number) => FastCheck.integer({ min: minimum, max: maximum })

const fluidBlockIds: ReadonlyArray<BlockId> = [STONE, GLASS, WATER, LAVA, FLOWER]

const arbitraryFluidBox = FastCheck.record({
  blockIdIndex: boundedInteger(0, fluidBlockIds.length - 1),
  falling: boundedInteger(0, 1),
  level: boundedInteger(0, 8),
  lx: boundedInteger(0, CHUNK_SIZE - 1),
  lz: boundedInteger(0, CHUNK_SIZE - 1),
  source: boundedInteger(0, 1),
  sx: boundedInteger(1, 4),
  sy: boundedInteger(1, 3),
  sz: boundedInteger(1, 4),
  y: boundedInteger(0, 6),
})

const topAt = (quads: ReadonlyArray<FluidQuad>, lx: number, lz: number): FluidQuad | undefined =>
  quads.find((quad) => quad.direction === 'yPos' && quad.vertices[0][0] === lx && quad.vertices[0][2] === lz)

describe('the height of one cell', () => {
  it.effect('a source sits at the reference’s 14/16, not flush with the cell top', () =>
    Effect.sync(() => {
      // Meshing-fluid-height-comes-from-injected-max-level.
      // `greedy-meshing-fluid-state.ts:37`, and the reason is in its comment
      // (:32-36): a source flush with the top of its cell meets the grass beside
      // It at the grass's own height and the shoreline reads as a glass wall.
      expect(SOURCE_SURFACE_HEIGHT).toBe(14 / 16)

      const layers = meshChunk(chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 1]]), {}, CONFIG)
      const top = faceOfDirection(layers.fluids, 'yPos')
      expect(ysOf(expectDefined(top, 'expected a fluid quad'))).toStrictEqual([64.875, 64.875, 64.875, 64.875])
    }),
  )

  it.effect('a non-source cell drops one step per level, sized by the INJECTED max level', () =>
    Effect.sync(() => {
      // `1 - level / (maxLevel + 1)` (`greedy-meshing-fluid-state.ts:39-43`).
      // Water's step is 1/8 and lava's is 1/4, and they are different on purpose:
      // A max level hard-coded on either side of the seam gives one of the two
      // Fluids the other's steps, and every assertion in this test notices.
      const heightOf = (blockId: number, level: number): number => {
        const chunk = chunkWith([[8, 64, 8, blockId]], [[8, 64, 8, level, 0]])
        const top = faceOfDirection(meshChunk(chunk, {}, CONFIG).fluids, 'yPos')
        return ysOf(expectDefined(top, 'expected a fluid quad'))[0] - 64
      }

      expect(heightOf(WATER, 0)).toBe(1)
      expect(heightOf(WATER, 1)).toBe(7 / 8)
      expect(heightOf(WATER, 4)).toBe(4 / 8)
      expect(heightOf(WATER, 7)).toBe(1 / 8)

      expect(heightOf(LAVA, 0)).toBe(1)
      expect(heightOf(LAVA, 1)).toBe(3 / 4)
      expect(heightOf(LAVA, 3)).toBe(1 / 4)
    }),
  )

  it.effect('uses encoded water and lava levels when no fluid sidecar is present', () =>
    Effect.sync(() => {
      const heightOfState = (blockId: BlockId, level: number): number => {
        const chunk = chunkWithBlockState(blockId, { level })
        const top = faceOfDirection(meshChunk(chunk, {}, CONFIG).fluids, 'yPos')
        return expectDefined(top, 'Expected a visible fluid surface').vertices[0][1] - 64
      }

      expect(heightOfState(WATER, 0)).toBe(SOURCE_SURFACE_HEIGHT)
      expect(heightOfState(WATER, 7)).toBe(1 / 8)
      expect(heightOfState(WATER, 8)).toBe(1)
      expect(heightOfState(LAVA, 0)).toBe(SOURCE_SURFACE_HEIGHT)
      expect(heightOfState(LAVA, 6)).toBe(1 / 4)

      const waterTop = faceOfDirection(meshChunk(chunkWithBlockState(WATER, { level: 6 }), {}, CONFIG).fluids, 'yPos')
      expect(waterTop?.blockState?.level).toBe(6)
    }),
  )

  it.each([
    ['water', WATER, [SOURCE_SURFACE_HEIGHT, 7 / 8, 6 / 8, 5 / 8, 4 / 8, 3 / 8, 2 / 8, 1 / 8]],
    ['lava', LAVA, [SOURCE_SURFACE_HEIGHT, 3 / 4, 3 / 4, 2 / 4, 2 / 4, 1 / 4, 1 / 4, 1 / 4]],
  ] as const)('meshes every kernel level of %s, treating 8 to 15 as a full falling column', (_kind, blockId, flowingHeights) => {
    const surfaces = Array.from({ length: 16 }, (_unused, level) => {
      const top = expectDefined(
        faceOfDirection(meshChunk(chunkWithBlockState(blockId, { level }), {}, CONFIG).fluids, 'yPos'),
        'Expected a visible fluid surface',
      )
      return { falling: top.flow?.falling, height: top.vertices[0][1] - 64, level: top.blockState?.level }
    })

    expect(surfaces).toStrictEqual([
      ...flowingHeights.map((height, level) => ({ falling: false, height, level })),
      ...Array.from({ length: 8 }, (_unused, depth) => ({ falling: true, height: 1, level: 8 + depth })),
    ])
  })

  it.effect('returns a typed codec failure for malformed fluid block state during meshing', () =>
    Effect.sync(() => {
      const chunk = chunkWithBlockState(WATER, { level: 0 })
      const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
      const blockStates = new Uint32Array(expectDefined(chunk.blockStates, 'expected encoded block states'))
      blockStates[index] = 0xffff_ffff
      const malformed: ChunkView = { ...chunk, blockStates }

      expect(meshChunkResult(malformed, {}, CONFIG)).toMatchObject({
        failure: { _tag: 'ChunkBlockStateCodecFailure', blockId: WATER, index },
      })
    }),
  )

  it.effect('the height has a FLOOR of one step, so the emptiest cell is still visible', () =>
    Effect.sync(() => {
      // The `max` in `greedy-meshing-fluid-state.ts:42`. Without it a level past
      // The maximum gives height 0 — a zero-height sheet lying exactly on the
      // Ground, which z-fights with it and vanishes at grazing angles.
      const heightOf = (blockId: number, level: number): number => {
        const chunk = chunkWith([[8, 64, 8, blockId]], [[8, 64, 8, level, 0]])
        const top = faceOfDirection(meshChunk(chunk, {}, CONFIG).fluids, 'yPos')
        return ysOf(expectDefined(top, 'expected a fluid quad'))[0] - 64
      }

      // Levels past the injected maximum, which is what the floor is there for.
      expect(heightOf(WATER, 8)).toBe(1 / 8)
      expect(heightOf(WATER, 12)).toBe(1 / 8)
      expect(heightOf(LAVA, 4)).toBe(1 / 4)
      expect(heightOf(LAVA, 9)).toBe(1 / 4)
    }),
  )

  it.effect('a submerged cell is FULL, so a deep lake is one surface and not a stack of sheets', () =>
    Effect.sync(() => {
      // `fluidSurfaceHeightForColumn` (`greedy-meshing-fluid-state.ts:74-87`):
      // Same fluid directly above means height 1, whatever this cell's own level
      // Says. Without it the 14/16 inset appears at every depth and a lake
      // Renders as separated sheets with gaps a player can see through.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [8, 65, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 1],
          [8, 65, 8, 0, 1],
        ],
      )
      const layers = meshChunk(chunk, {}, CONFIG)

      // Exactly one top, and it belongs to the upper cell.
      const tops = layers.fluids.filter((quad) => quad.direction === 'yPos')
      expect(tops.length).toBe(1)
      expect(ysOf(expectDefined(tops[0], 'expected a fluid quad'))).toStrictEqual([65.875, 65.875, 65.875, 65.875])

      // And the LOWER cell's own sides run to a full 65, not to 64.875: the
      // Submerged rule feeds the corner averaging too, so the wall of the lake
      // Has no notch at every cell boundary.
      const lowerSides = layers.fluids.filter((quad) => quad.direction === 'xPos' && quad.vertices[1][1] <= 65)
      expect(lowerSides.length).toBe(1)
      expect(ysOf(expectDefined(lowerSides[0], 'expected a fluid quad'))).toStrictEqual([64, 65, 65, 64])
    }),
  )

  it.effect('fluid on the world’s TOP ROW still shows a surface', () =>
    Effect.sync(() => {
      // Two things at once, and both are load-bearing.
      //
      // 1. `solidCeiling`'s off-by-one. Every other test here sits around y=64,
      //    So a scan ceiling that stopped one row short would leave them all
      //    Green and silently delete the top row of the world —— the same fault
      //    `test/mesh.test.ts`'s `the Y scan ceiling` group exists for.
      // 2. `heightIn` carries NO y-range check, because `getBlock` already
      //    Answers out-of-range with `AIR`. This is the case that exercises it:
      //    The corner averaging probes `y + 1`, which is `CHUNK_HEIGHT` here.
      //    A statement of the behaviour, not a guard being defended.
      const top = CHUNK_HEIGHT - 1
      const chunk = chunkWith([[8, top, 8, WATER]], [[8, top, 8, 0, 1]])
      const layers = meshChunk(chunk, {}, CONFIG)

      expect(layers.fluids.length).toBe(5)
      const surface = faceOfDirection(layers.fluids, 'yPos')
      expect(ysOf(expectDefined(surface, 'expected a fluid quad'))).toStrictEqual([
        top + 0.875,
        top + 0.875,
        top + 0.875,
        top + 0.875,
      ])
      expect(layers.fluids.every((quad) => ysOf(quad).every((y) => Number.isFinite(y)))).toBe(true)
    }),
  )

  it.effect('fluid on the top row of a short chunk still shows a surface', () =>
    Effect.sync(() => {
      const height = 8
      const blocks = new Uint16Array(CHUNK_SIZE * height * CHUNK_SIZE)
      const levels = new Uint8Array(blocks.length)
      const sources = new Uint8Array(blocks.length)
      const falling = new Uint8Array(blocks.length)
      const top = height - 1
      const index = blockIndex(8, top, 8, height)
      blocks[index] = WATER
      levels[index] = 0
      sources[index] = 1

      const layers = meshChunk(
        { blocks, coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS), height, fluid: { falling, levels, sources } },
        {},
        CONFIG,
      )

      expect(layers.fluids.length).toBe(5)
      expect(ysOf(expectDefined(faceOfDirection(layers.fluids, 'yPos'), 'expected a fluid quad'))).toStrictEqual([
        top + 0.875,
        top + 0.875,
        top + 0.875,
        top + 0.875,
      ])
    }),
  )

  it.effect('validates a FluidView once and samples the captured sidecar', () =>
    Effect.sync(() => {
      const valid = chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 1]])
      const fluid = expectDefined(valid.fluid, 'expected a complete FluidView')
      let reads = 0
      const chunk: ChunkView = {
        ...valid,
        get fluid() {
          reads += 1
          return fluid
        },
      }

      expect(Result.isSuccess(meshChunkResult(chunk, {}, CONFIG))).toBe(true)
      expect(reads).toBe(1)
    }),
  )

  it.effect('a missing FluidView uses the kernel default fluid state rather than hiding the fluid', () =>
    Effect.sync(() => {
      // Kernel's default level 0 is a source, so its surface sits at 14/16.
      // The fallback still emits the fluid instead of treating absent sidecars
      // as absent fluid, because the cube passes have already skipped it.
      const layers = meshChunk(chunkWith([[8, 64, 8, WATER]]), {}, CONFIG)
      const top = faceOfDirection(layers.fluids, 'yPos')
      expect(ysOf(expectDefined(top, 'expected a fluid quad'))).toStrictEqual([64.875, 64.875, 64.875, 64.875])
    }),
  )

  it.effect(
    'rejects every FluidView array that does not cover the chunk',
    () =>
      Effect.sync(() => {
        const blocks = new Uint16Array(BLOCKS_PER_CHUNK)
        blocks[blockIndex(8, 64, 8, CHUNK_HEIGHT)] = WATER
        const completeFluid = {
          falling: new Uint8Array(BLOCKS_PER_CHUNK),
          levels: new Uint8Array(BLOCKS_PER_CHUNK),
          sources: new Uint8Array(BLOCKS_PER_CHUNK),
        }

        for (const field of ['levels', 'sources', 'falling'] as const) {
          const incompleteChunk: ChunkView = {
            coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS),
            height: CHUNK_HEIGHT,
            blocks,
            fluid: { ...completeFluid, [field]: new Uint8Array(1) },
          }
          const result = meshChunkResult(
            incompleteChunk,
            {},
            CONFIG,
          )

          expect(Result.isFailure(result)).toBe(true)
          if (Result.isFailure(result)) {
            expect(result.failure).toMatchObject({
              _tag: 'IncompleteFluidView',
              actual: 1,
              expected: BLOCKS_PER_CHUNK,
              field,
            })
          }
          expect(Result.isFailure(meshChunkNaiveResult(incompleteChunk, {}, CONFIG))).toBe(true)
          const directResult = meshFluidSurfacesResult(
            incompleteChunk,
            {},
            new Uint16Array(MAX_BLOCK_ID + 1),
            new Uint8Array(MAX_BLOCK_ID + 1),
            new Uint8Array(MAX_BLOCK_ID + 1),
            CHUNK_HEIGHT,
          )
          expect(Result.isFailure(directResult)).toBe(true)
          if (Result.isFailure(directResult)) {
            expect(directResult.failure).toMatchObject({ _tag: 'IncompleteFluidView', field })
          }
          expect(
            Result.isFailure(
              meshChunkRegionResult(incompleteChunk, {}, CONFIG, {
                max: [CHUNK_SIZE, CHUNK_HEIGHT, CHUNK_SIZE],
                min: [0, 0, 0],
              }),
            ),
          ).toBe(true)
        }

        const validChunk: ChunkView = {
          coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS),
          height: CHUNK_HEIGHT,
          blocks: new Uint16Array(BLOCKS_PER_CHUNK),
        }
        const incompleteNeighbour: ChunkView = {
          ...validChunk,
          fluid: { falling: new Uint8Array(1), levels: new Uint8Array(1), sources: new Uint8Array(1) },
        }
        const neighbourResult = meshChunkResult(validChunk, { xPos: incompleteNeighbour }, CONFIG)
        expect(Result.isFailure(neighbourResult)).toBe(true)
        if (Result.isFailure(neighbourResult)) {
          expect(neighbourResult.failure).toMatchObject({
            _tag: 'IncompleteFluidView',
            actual: 1,
            expected: BLOCKS_PER_CHUNK,
            field: 'levels',
          })
        }
      }),
  )
})

describe('the corner averaging', () => {
  it.effect('REGRESSION: the surface TILTS toward the emptier neighbour', () =>
    Effect.sync(() => {
      // The top patch's SLOPE is independent of its renderer-facing flow
      // Descriptor. It exists because each corner is the mean of the up-to-four
      // Columns touching it
      // (`greedy-meshing-fluid-state.ts:89-113`). Replace that average with the
      // Cell's own height and every quad is still emitted, in the right order,
      // With the right winding and the right block id — and every lake in the
      // World is a flat plate with a stair-step edge.
      //
      // Full cell at lx=8 (height 1), half-full at lx=9 (level 4 -> 1/2).
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 0],
          [9, 64, 8, 4, 0],
        ],
      )
      const layers = meshChunk(chunk, {}, CONFIG)
      const top = layers.fluids.find((quad) => quad.direction === 'yPos' && quad.vertices[0][0] === 8)

      // Winding is (0,0), (0,1), (1,1), (1,0) — the reference's, at :82-85. The
      // Two corners on the lx=8 side see only the full cell; the two on the lx=9
      // Side average the full cell with the half-full one.
      expect(ysOf(expectDefined(top, 'expected a fluid quad'))).toStrictEqual([65, 65, 64.75, 64.75])

      // Stated independently of the literals above: whatever the numbers, the
      // +X edge must sit LOWER than the -X edge. An edit that "fixes" both
      // Literals at once still has to face this.
      const ys = ysOf(expectDefined(top, 'expected a fluid quad'))
      expect(Math.max(ys[2], ys[3])).toBeLessThan(Math.min(ys[0], ys[1]))
    }),
  )

  it.effect('a lone cell has four equal corners: no neighbours, no slope', () =>
    Effect.sync(() => {
      const chunk = chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 4, 0]])
      const top = faceOfDirection(meshChunk(chunk, {}, CONFIG).fluids, 'yPos')
      expect(ysOf(expectDefined(top, 'expected a fluid quad'))).toStrictEqual([64.5, 64.5, 64.5, 64.5])
    }),
  )

  it.effect('the cell is always one of its own corner samples, so no corner is ever NaN', () =>
    Effect.sync(() => {
      // The corner average divides by `sampleCount` and carries NO guard against
      // Zero, because the cell that reached it resolved to the fluid being asked
      // About and is one of the four samples of all four of its own corners. A
      // Guard would be the unreachable branch M-11 removed from
      // `buildCrossPlantLookup` after no mutation could make it fail. This test
      // Is the statement that the reasoning holds, at every corner of the chunk
      // — which is where a sampler that walked off the edge would divide by 0.
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [0, CHUNK_SIZE - 1],
        [CHUNK_SIZE - 1, 0],
        [CHUNK_SIZE - 1, CHUNK_SIZE - 1],
      ]
      for (const [lx, lz] of corners) {
        const chunk = chunkWith([[lx, 64, lz, WATER]], [[lx, 64, lz, 2, 0]])
        const quads = meshChunk(chunk, {}, CONFIG).fluids
        expect(quads.length).toBeGreaterThan(0)
        for (const quad of quads) {
          for (const y of ysOf(quad)) {
            expect(Number.isFinite(y)).toBe(true)
          }
        }
      }
    }),
  )
})

describe('the per-call sampling caches', () => {
  it.effect('water and lava beside each other keep their own cached surface heights', () =>
    Effect.sync(() => {
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, LAVA],
        ],
        [
          [8, 64, 8, 0, 1],
          [9, 64, 8, 1, 0],
        ],
      )
      const quads = meshChunk(chunk, {}, CONFIG).fluids
      expect(ysOf(expectDefined(topAt(quads, 8, 8), 'expected the water top'))).toStrictEqual([
        64.875,
        64.875,
        64.875,
        64.875,
      ])
      expect(ysOf(expectDefined(topAt(quads, 9, 8), 'expected the lava top'))).toStrictEqual([
        64.75,
        64.75,
        64.75,
        64.75,
      ])
    }),
  )

  it.effect('a neighbour chunk’s same-index water is not read from this chunk’s cache', () =>
    Effect.sync(() => {
      const chunk = chunkWith(
        [
          [0, 64, 8, WATER],
          [15, 64, 8, WATER],
        ],
        [
          [0, 64, 8, 0, 1],
          [15, 64, 8, 0, 1],
        ],
      )
      const neighbour = chunkWith([[0, 64, 8, WATER]], [[0, 64, 8, 4, 0]])
      const quads = meshChunk(chunk, { xPos: neighbour }, CONFIG).fluids
      expect(ysOf(expectDefined(topAt(quads, 0, 8), 'expected the far top'))).toStrictEqual([
        64.875,
        64.875,
        64.875,
        64.875,
      ])
      expect(ysOf(expectDefined(topAt(quads, 15, 8), 'expected the seam top'))).toStrictEqual([
        64.875,
        64.875,
        64.6875,
        64.6875,
      ])
    }),
  )

  it.effect('distant columns of different heights do not share a cache key', () =>
    Effect.sync(() => {
      const chunk = chunkWith(
        [
          [2, 64, 2, WATER],
          [2, 64, 13, WATER],
          [13, 64, 2, WATER],
          [13, 64, 13, WATER],
        ],
        [
          [2, 64, 2, 0, 1],
          [2, 64, 13, 6, 0],
          [13, 64, 2, 4, 0],
          [13, 64, 13, 2, 0],
        ],
      )
      const quads = meshChunk(chunk, {}, CONFIG).fluids
      expect(ysOf(expectDefined(topAt(quads, 2, 2), 'expected top at 2,2'))).toStrictEqual([
        64.875, 64.875, 64.875, 64.875,
      ])
      expect(ysOf(expectDefined(topAt(quads, 2, 13), 'expected top at 2,13'))).toStrictEqual([
        64.25, 64.25, 64.25, 64.25,
      ])
      expect(ysOf(expectDefined(topAt(quads, 13, 2), 'expected top at 13,2'))).toStrictEqual([
        64.5, 64.5, 64.5, 64.5,
      ])
      expect(ysOf(expectDefined(topAt(quads, 13, 13), 'expected top at 13,13'))).toStrictEqual([
        64.75, 64.75, 64.75, 64.75,
      ])
    }),
  )
})

describe('the renderer flow descriptor', () => {
  it.effect('source and flat flow state are horizontally still', () =>
    Effect.sync(() => {
      const source = chunkWith([[4, 64, 4, WATER]], [[4, 64, 4, 0, 1]])
      const flat = chunkWith([[12, 64, 12, WATER]], [[12, 64, 12, 0, 0]])

      expect(topAt(meshChunk(source, {}, CONFIG).fluids, 4, 4)?.flow).toStrictEqual({
        direction: [0, 0],
        falling: false,
      })
      expect(topAt(meshChunk(flat, {}, CONFIG).fluids, 12, 12)?.flow).toStrictEqual({
        direction: [0, 0],
        falling: false,
      })
    }),
  )

  it.effect('water and lava point toward the lower same-fluid neighbour', () =>
    Effect.sync(() => {
      for (const [blockId, lowLevel] of [
        [WATER, WATER_MAX_LEVEL],
        [LAVA, LAVA_MAX_LEVEL],
      ] as const) {
        const chunk = chunkWith(
          [
            [8, 64, 8, blockId],
            [9, 64, 8, blockId],
          ],
          [
            [8, 64, 8, 0, 0],
            [9, 64, 8, lowLevel, 0],
          ],
        )
        expect(topAt(meshChunk(chunk, {}, CONFIG).fluids, 8, 8)?.flow?.direction).toStrictEqual([1, 0])
      }
    }),
  )

  it.effect('combined X/Z gradients are normalized deterministically', () =>
    Effect.sync(() => {
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, WATER],
          [8, 64, 7, WATER],
        ],
        [
          [8, 64, 8, 0, 0],
          [9, 64, 8, 4, 0],
          [8, 64, 7, 4, 0],
        ],
      )
      const direction = topAt(meshChunk(chunk, {}, CONFIG).fluids, 8, 8)?.flow?.direction
      expect(direction?.[0]).toBeCloseTo(Math.SQRT1_2)
      expect(direction?.[1]).toBeCloseTo(-Math.SQRT1_2)
    }),
  )

  it.effect('falling state is explicit and side skirts do not duplicate the top descriptor', () =>
    Effect.sync(() => {
      const chunk = chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 0, 1]])
      const quads = meshChunk(chunk, {}, CONFIG).fluids
      expect(topAt(quads, 8, 8)?.flow).toStrictEqual({ direction: [0, 0], falling: true })
      expect(quads.filter((quad) => quad.direction !== 'yPos').every((quad) => !quad.flow)).toBe(true)
    }),
  )

  it.effect('a stream crossing a ledge points toward the same fluid one cell below', () =>
    Effect.sync(() => {
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 63, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 0],
          [9, 63, 8, 0, 0],
        ],
      )
      expect(topAt(meshChunk(chunk, {}, CONFIG).fluids, 8, 8)?.flow?.direction).toStrictEqual([1, 0])
    }),
  )

  it.effect('a loaded chunk neighbour contributes to flow while a missing neighbour stays neutral', () =>
    Effect.sync(() => {
      const last = CHUNK_SIZE - 1
      const chunk = chunkWith([[last, 64, 8, WATER]], [[last, 64, 8, 0, 0]])
      const xPos = chunkWith([[0, 64, 8, WATER]], [[0, 64, 8, WATER_MAX_LEVEL, 0]])

      expect(topAt(meshChunk(chunk, { xPos }, CONFIG).fluids, last, 8)?.flow?.direction).toStrictEqual([1, 0])
      expect(topAt(meshChunk(chunk, {}, CONFIG).fluids, last, 8)?.flow?.direction).toStrictEqual([0, 0])
    }),
  )
})

describe('which fluid faces exist', () => {
  it.effect('an isolated cell emits a top and four sides — five faces, never six', () =>
    Effect.sync(() => {
      // FIVE, NOT SIX. The reference's fluid pass has no `yNeg` case at all
      // (`greedy-meshing-fluids.ts:70, 92, 120, 148, 176` and nothing else), so
      // The underside of a lake is not drawn and a swimmer below one sees
      // Through it. Transcribed rather than endorsed — docs/design-notes.md M-12
      // Records it as the one visible gap this port did not invent geometry to
      // Close. This test exists so that the gap is a decision on the record and
      // Not something a later reader discovers in a renderer.
      const layers = meshChunk(chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 1]]), {}, CONFIG)
      expect(layers.fluids.length).toBe(5)
      expect(layers.fluids.map((quad) => quad.direction).sort()).toStrictEqual([
        'xNeg',
        'xPos',
        'yPos',
        'zNeg',
        'zPos',
      ])
      expect(layers.fluids.some((quad) => quad.direction === 'yNeg')).toBe(false)
    }),
  )

  it.effect('an opaque block above hides the top; GLASS above does not — the aquarium rule', () =>
    Effect.sync(() => {
      // `isFluidFaceOccluder` (`greedy-meshing-fluid-state.ts:129-134`): only a
      // TRULY opaque neighbour occludes. Water behind glass must still show its
      // Surface or the tank renders empty.
      const under = (lidId: number): ReadonlyArray<FluidQuad> =>
        meshChunk(
          chunkWith(
            [
              [8, 64, 8, WATER],
              [8, 65, 8, lidId],
            ],
            [[8, 64, 8, 0, 1]],
          ),
          {},
          CONFIG,
        ).fluids

      expect(under(STONE).some((quad) => quad.direction === 'yPos')).toBe(false)
      expect(under(GLASS).some((quad) => quad.direction === 'yPos')).toBe(true)
    }),
  )

  it.effect('fluid ABOVE hides the top even when it is the other fluid', () =>
    Effect.sync(() => {
      // The reference tests `aboveFluid === null` (`greedy-meshing-fluids.ts:69`)
      // And that is false for the other kind too. It has to be that way round: a
      // Fluid is never an occluder, so if this test only looked for the SAME
      // Fluid, neither clause would catch lava and the water's surface would be
      // Drawn inside it.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [8, 65, 8, LAVA],
        ],
        [
          [8, 64, 8, 0, 1],
          [8, 65, 8, 0, 1],
        ],
      )
      const waterQuads = meshChunk(chunk, {}, CONFIG).fluids.filter((quad) => quad.blockId === WATER)
      expect(waterQuads.some((quad) => quad.direction === 'yPos')).toBe(false)
    }),
  )

  it.effect('REGRESSION: neither a fluid nor a plant hides a fluid’s side', () =>
    Effect.sync(() => {
      // Two separate rules meeting in one place.
      //
      // LAVA is not in `waterBlockIds`, so `occludes` classifies it OPAQUE. Only
      // The fluid table stops it hiding the water beside it — take that clause
      // Out and the shore of every lava lake eats the water's edge.
      //
      // A CROSS PLANT is M-11's rule, applied here for consistency rather than
      // Decided again: two diagonal panes filling a tenth of a cell cannot hide
      // A lake's edge.
      const besideWater = (neighbourId: number): ReadonlyArray<FluidQuad> =>
        meshChunk(
          chunkWith(
            [
              [8, 64, 8, WATER],
              [9, 64, 8, neighbourId],
            ],
            [[8, 64, 8, 0, 1]],
          ),
          {},
          CONFIG,
        ).fluids.filter((quad) => quad.blockId === WATER)

      expect(besideWater(LAVA).some((quad) => quad.direction === 'xPos')).toBe(true)
      expect(besideWater(FLOWER).some((quad) => quad.direction === 'xPos')).toBe(true)
      // The control: a genuinely opaque neighbour DOES hide it. Without this an
      // Implementation that occludes nothing at all would pass the two above.
      expect(besideWater(STONE).some((quad) => quad.direction === 'xPos')).toBe(false)
    }),
  )

  it.effect('two cells of equal height share no wall, from either side', () =>
    Effect.sync(() => {
      // The fluid analogue of M-6. `greedy-meshing-fluids.ts:97` skips the skirt
      // When the neighbour is at least as high; without it the inside of a lake
      // Is a grid of walls, which is both wrong and ruinously expensive.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 1],
          [9, 64, 8, 0, 1],
        ],
      )
      const quads = meshChunk(chunk, {}, CONFIG).fluids
      const atSeam = quads.filter(
        (quad) => (quad.direction === 'xPos' || quad.direction === 'xNeg') && quad.vertices[0][0] === 9,
      )
      expect(atSeam).toStrictEqual([])
    }),
  )

  it.effect('REGRESSION: a skirt starts at the NEIGHBOUR’s surface, not at the floor', () =>
    Effect.sync(() => {
      // `greedy-meshing-fluids.ts:94-97`. The skirt covers only the STEP between
      // The two surfaces. Running it to `y` instead buries a wall of fluid inside
      // The lake wherever two cells of different height meet — invisible from
      // Above, and exactly the sort of fault a face count cannot see, because
      // The face count is identical either way.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 0],
          [9, 64, 8, 4, 0],
        ],
      )
      const quads = meshChunk(chunk, {}, CONFIG).fluids
      const step = quads.find((quad) => quad.direction === 'xPos' && quad.vertices[0][0] === 9)

      // Bottom at the neighbour's 64.5, top at this cell's two +X corners.
      expect(ysOf(expectDefined(step, 'expected a fluid quad'))).toStrictEqual([64.5, 64.75, 64.75, 64.5])

      // And the taller cell owns the step: the shorter one emits nothing back.
      const backwards = quads.filter((quad) => quad.direction === 'xNeg' && quad.vertices[0][0] === 9)
      expect(backwards).toStrictEqual([])
    }),
  )

  it.effect('every fluid face carries zero ambient occlusion', () =>
    Effect.sync(() => {
      // `ZERO_AO` (`greedy-meshing-fluids.ts:13`, used at :52). A fluid surface
      // Is shaded by the water shader, and `domain/ambient-occlusion.ts` samples
      // The tangent neighbours of an axis-aligned UNIT face, which a patch at
      // 0.875 is not. Boxed in on all sides, where a cube face would darken.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [7, 64, 8, STONE],
          [8, 64, 7, STONE],
          [8, 63, 8, STONE],
        ],
        [[8, 64, 8, 0, 1]],
      )
      expect(meshChunk(chunk, {}, CONFIG).fluids.every((quad) => quad.ao === 0)).toBe(true)
    }),
  )
})

describe('what a fluid does to the six cube passes', () => {
  it.effect('REGRESSION: a fluid block emits no cube faces at all', () =>
    Effect.sync(() => {
      // Meshing-fluid-blocks-emit-no-cube-faces. Without the guard a lake is
      // Drawn TWICE — flat at y+1 by the cube passes and again at y+0.875 by the
      // Fluid pass — and the two z-fight along every shoreline. The same failure
      // M-11's plant guard exists to prevent, one step worse because the two
      // Copies are at different heights and so the artefact moves as the camera does.
      const chunk = chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 1]])

      const withFluid = meshChunk(chunk, {}, CONFIG)
      expect(withFluid.water).toStrictEqual([])
      expect(withFluid.fluids.length).toBe(5)

      // And the control, which is what fixes that it is the CONFIG deciding this
      // And not the block id: the same chunk, the same id, no fluid table.
      const asCube = meshChunk(chunk, {}, CUBE_WATER_CONFIG)
      expect(asCube.water.length).toBe(6)
      expect(asCube.fluids).toStrictEqual([])
    }),
  )

  it.effect('an absent fluid table leaves its ids in the solid layer', () =>
    Effect.sync(() => {
      // An empty fluid table means that no block id has fluid geometry. The
      // Explicit empty table remains a useful control for configuration tests.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [8, 63, 8, STONE],
          [9, 64, 8, GLASS],
        ],
        [[8, 64, 8, 0, 1]],
      )
      const before: MeshConfig = {
        crossPlantBlockIds: new Set(),
        fluidMaxLevels: new Map(),
        transparentSolidBlockIds: new Set([GLASS]),
        waterBlockIds: new Set([WATER]),
      }
      const after: MeshConfig = { ...before }

      expect(meshChunk(chunk, {}, after)).toStrictEqual(meshChunk(chunk, {}, before))
      expect(meshChunk(chunk, {}, before).fluids).toStrictEqual([])
    }),
  )

  it.effect('fluid surfaces are outside totalQuadArea and totalQuadCount', () =>
    Effect.sync(() => {
      // Those two measure the block-face area the merge must conserve and the
      // Count it must reduce. A surface at 0.875 covers no block face, so
      // Counting it would make the merge's central invariant read as violated by
      // A puddle — exactly the argument M-11 made for cross plates.
      const chunk = chunkWith([[8, 64, 8, WATER]], [[8, 64, 8, 0, 1]])
      const layers = meshChunk(chunk, {}, CONFIG)
      expect(layers.fluids.length).toBe(5)
      expect(totalQuadCount(layers)).toBe(0)
      expect(totalQuadArea(layers)).toBe(0)
    }),
  )

  it.effect('a solid block beside water still shows its face — the lake bed renders', () =>
    Effect.sync(() => {
      // A DELIBERATE DIVERGENCE from the reference, and an EXISTING one this
      // Change does not touch. The reference's `isSolidFaceExposed`
      // (`greedy-meshing-fluid-state.ts:145-157`) exposes a solid face only
      // Through air or a transparent solid, so a stone block underwater has no
      // Faces at all there. `domain/mesh.ts` has always used its own layer rule
      // Instead, and the fluid port deliberately left it alone: this row is
      // About fluid geometry, not about re-deciding solid exposure. Pinned here
      // So that the divergence is visible from the fluid side too.
      const chunk = chunkWith(
        [
          [8, 64, 8, WATER],
          [8, 63, 8, STONE],
        ],
        [[8, 64, 8, 0, 1]],
      )
      const layers = meshChunk(chunk, {}, CONFIG)
      expect(layers.opaque.some((quad) => quad.direction === 'yPos' && quad.y === 63)).toBe(true)
    }),
  )
})

describe('across a chunk boundary', () => {
  const LAST = CHUNK_SIZE - 1
  const waterAt = (lx: number, lz: number, level: number, source: number): ChunkView =>
    chunkWith([[lx, 64, lz, WATER]], [[lx, 64, lz, level, source]])

  /**
   * The four seams, each as (the cell in THIS chunk, the neighbour holding the
   * continuation, the direction of the skirt that must not appear).
   *
   * ALL FOUR, and that is the point of the table. A mutation that reverted just
   * ONE of `heightAcross`'s four branches to the reference's chunk-local read
   * survived an earlier version of this file, which tested `xPos` only — the
   * other three arms were never executed and a lake could have walled itself off
   * along three of its four edges with the suite still green.
   */
  const SEAMS = [
    { here: [LAST, 8] as const, key: 'xPos' as const, side: 'xPos' as const, there: [0, 8] as const },
    { here: [0, 8] as const, key: 'xNeg' as const, side: 'xNeg' as const, there: [LAST, 8] as const },
    { here: [8, LAST] as const, key: 'zPos' as const, side: 'zPos' as const, there: [8, 0] as const },
    { here: [8, 0] as const, key: 'zNeg' as const, side: 'zNeg' as const, there: [8, LAST] as const },
  ]

  it.effect('REGRESSION: a lake continuing into the neighbour grows no wall at the seam', () =>
    Effect.sync(() => {
      // A DELIBERATE DEVIATION from the reference, whose `resolveFluidState`
      // Returns null for anything outside the chunk
      // (`greedy-meshing-fluid-state.ts:52-54`) and which therefore puts a wall
      // Of water inside every lake every 16 blocks, in both axes. M-10 made the
      // Same deviation for ambient occlusion and recorded it; this applies that
      // Decision rather than making a new one.
      for (const seam of SEAMS) {
        const chunk = waterAt(seam.here[0], seam.here[1], 0, 1)
        const neighbour = waterAt(seam.there[0], seam.there[1], 0, 1)
        const neighbours: ChunkNeighbours = { [seam.side]: neighbour }

        const joined = meshChunk(chunk, neighbours, CONFIG).fluids
        expect(joined.some((quad) => quad.direction === seam.key)).toBe(false)

        // The control, per seam: with no neighbour loaded the seam IS a wall,
        // Which is the correct answer there — the lake genuinely ends as far as
        // This chunk can tell, and drawing nothing would open a hole in the
        // World. Without it, an implementation that emitted no side faces at all
        // Would pass the assertion above four times over.
        const alone = meshChunk(chunk, {}, CONFIG).fluids
        expect(alone.some((quad) => quad.direction === seam.key)).toBe(true)
      }
    }),
  )

  it.effect('the neighbour’s LEVELS reach the corner averaging, not just its block ids', () =>
    Effect.sync(() => {
      // The half of the boundary read that a presence-only implementation would
      // Silently skip: it is not enough to know the neighbour has water, the
      // Corner mean needs how MUCH. Half-full water across each seam must tilt
      // This chunk's edge column toward it — checked on all four, for the reason
      // The table above gives.
      //
      // `yOnSide` picks the two corners lying ON the seam. The winding is
      // (0,0), (0,1), (1,1), (1,0) in (x, z), so +X is corners 2 and 3, -X is 0
      // And 1, +Z is 1 and 2, and -Z is 0 and 3.
      const cornersOnSide: Record<string, readonly [number, number]> = {
        xNeg: [0, 1],
        xPos: [2, 3],
        zNeg: [0, 3],
        zPos: [1, 2],
      }

      for (const seam of SEAMS) {
        const chunk = waterAt(seam.here[0], seam.here[1], 0, 1)
        const half = waterAt(seam.there[0], seam.there[1], 4, 0)

        const top = meshChunk(chunk, { [seam.side]: half }, CONFIG).fluids.find(
          (quad) => quad.direction === 'yPos',
        )
        const ys = ysOf(expectDefined(top, 'expected a fluid quad'))
        const near = expectDefined(cornersOnSide[seam.side], `no corner mapping for seam side ${seam.side}`)
        const far = [0, 1, 2, 3].filter((index) => !near.includes(index))

        const nearMax = Math.max(...near.map((index) => expectDefined(ys[index], 'corner index out of range')))
        const farMin = Math.min(...far.map((index) => expectDefined(ys[index], 'corner index out of range')))
        expect(nearMax).toBeLessThan(farMin)
      }
    }),
  )

  it.effect('a diagonal neighbour contributes its level to the shared corner', () =>
    Effect.sync(() => {
      const chunk = waterAt(0, 0, 0, 1)
      const half = waterAt(LAST, LAST, 4, 0)

      const openTop = meshChunk(chunk, {}, CONFIG).fluids.find((quad) => quad.direction === 'yPos')
      const joinedTop = meshChunk(chunk, { xNegZNeg: half }, CONFIG).fluids.find(
        (quad) => quad.direction === 'yPos',
      )
      const open = ysOf(expectDefined(openTop, 'expected a fluid quad'))
      const joined = ysOf(expectDefined(joinedTop, 'expected a fluid quad'))

      expect(joined[0]).toBeLessThan(open[0])
      expect(joined.slice(1)).toEqual(open.slice(1))
    }),
  )
})

describe('the injected fluid table', () => {
  it.effect('the map’s keys are the fluid set and its values size the steps', () =>
    Effect.sync(() => {
      const lookup = buildFluidLookup(CONFIG)
      expect(isFluidBlock(lookup, WATER)).toBe(true)
      expect(isFluidBlock(lookup, LAVA)).toBe(true)
      expect(isFluidBlock(lookup, STONE)).toBe(false)
      expect(isFluidBlock(lookup, GLASS)).toBe(false)
      expect(isFluidBlock(lookup, makeBlockId(0))).toBe(false)
    }),
  )

  it.effect('an empty map explicitly disables fluid geometry', () =>
    Effect.sync(() => {
      const lookup = buildFluidLookup({
        crossPlantBlockIds: new Set(),
        fluidMaxLevels: new Map(),
        transparentSolidBlockIds: new Set(),
        waterBlockIds: new Set([WATER]),
      })
      for (let rawBlockId = 0; rawBlockId <= MAX_BLOCK_ID; rawBlockId += 1) {
        expect(isFluidBlock(lookup, makeBlockId(rawBlockId))).toBe(false)
      }
    }),
  )

  it.effect('an empty chunk emits no fluid quads even with a fluid table configured', () =>
    Effect.sync(() => {
      const lookup = buildFluidLookup(CONFIG)
      expect(isFluidBlock(lookup, WATER)).toBe(true)
      const layers = new Uint8Array(MAX_BLOCK_ID + 1)
      const plants = new Uint8Array(MAX_BLOCK_ID + 1)
      for (const chunk of [chunkWith([]), chunkWith([], [[0, 0, 0, 0, 0]])]) {
        const result = meshFluidSurfacesResult(chunk, {}, lookup, layers, plants, CHUNK_HEIGHT)
        expect(expectSuccess(result)).toStrictEqual([])
      }
    }),
  )

  it.effect('represents the full level range and rejects invalid configuration', () =>
    Effect.sync(() => {
      const lookup = buildFluidLookup({ ...CONFIG, fluidMaxLevels: new Map([[WATER, 255]]) })
      expect(lookup).toBeInstanceOf(Uint16Array)
      expect(lookup.length).toBe(MAX_BLOCK_ID + 1)
      expect(lookup[WATER]).toBe(256)
      expect(isFluidBlock(lookup, WATER)).toBe(true)
      expect(isFluidBlock(lookup, STONE)).toBe(false)
      expect(Result.isFailure(KernelBlockId.result(-1))).toBe(true)
      expect(Result.isFailure(KernelBlockId.result(MAX_BLOCK_ID + 1))).toBe(true)

      for (const maxLevel of [-1, 1.5, 256]) {
        const result = buildFluidLookupResult({ ...CONFIG, fluidMaxLevels: new Map([[WATER, maxLevel]]) })
        expect(Result.isFailure(result)).toBe(true)
        if (Result.isFailure(result)) {
          expect(result.failure).toMatchObject({ _tag: 'InvalidFluidMaxLevel', blockId: WATER, maxLevel })
        }
      }
    }),
  )

  it.effect('returns the first invalid encoded water state when later fluid samples also fail', () =>
    Effect.sync(() => {
      const firstIndex = blockIndex(8, 64, 8, CHUNK_HEIGHT)
      const secondIndex = blockIndex(9, 64, 8, CHUNK_HEIGHT)
      const source = chunkWith(
        [
          [8, 64, 8, WATER],
          [9, 64, 8, WATER],
        ],
        [
          [8, 64, 8, 0, 1],
          [9, 64, 8, 0, 1],
        ],
      )
      const blockStates = new Uint32Array(BLOCKS_PER_CHUNK)
      blockStates[firstIndex] = 0xFFFF_FFFF
      blockStates[secondIndex] = 0xFFFF_FFFF
      const expectedFailure = Result.fail({
        _tag: 'ChunkBlockStateCodecFailure',
        blockId: WATER,
        encoded: 0xFFFF_FFFF,
        index: firstIndex,
        reason: 'reserved-code',
      })

      expect(meshChunkResult({ ...source, blockStates }, {}, CONFIG)).toStrictEqual(expectedFailure)
    }),
  )

  it.effect('returns a typed failure for explicit state storage on an unknown fluid id', () =>
    Effect.sync(() => {
      const unknownFluid = makeBlockId(300)
      const source = chunkWith([[8, 64, 8, unknownFluid]])
      const chunk = { ...source, blockStates: new Uint32Array(BLOCKS_PER_CHUNK) }
      const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
      const config: MeshConfig = {
        ...CONFIG,
        fluidMaxLevels: new Map([[unknownFluid, WATER_MAX_LEVEL]]),
        waterBlockIds: new Set([unknownFluid]),
      }

      expect(meshChunkResult(chunk, {}, config)).toStrictEqual(Result.fail({
        _tag: 'ChunkBlockStateCodecFailure',
        blockId: unknownFluid,
        encoded: 0,
        index,
        reason: 'unknown-block-id',
      }))
    }),
  )

  it.effect('meshes a custom fluid id without kernel state only when state storage is omitted', () =>
    Effect.sync(() => {
      const customFluid = makeBlockId(300)
      const chunk = chunkWith([[8, 64, 8, customFluid]])
      const config: MeshConfig = {
        ...CONFIG,
        fluidMaxLevels: new Map([[customFluid, WATER_MAX_LEVEL]]),
        waterBlockIds: new Set([customFluid]),
      }

      const result = meshChunkResult(chunk, {}, config)
      expect(Result.isSuccess(result)).toBe(true)
      if (Result.isSuccess(result)) {
        expect(result.success.fluids.filter((quad) => quad.direction === 'yPos')).toHaveLength(1)
        expect(result.success.fluids.every((quad) => quad.blockId === customFluid && typeof quad.blockState === 'undefined')).toBe(true)
      }
    }),
  )

  it.effect('uses configured fluid geometry for a known block type without fluid state', () =>
    Effect.sync(() => {
      const chunk = chunkWith([[8, 64, 8, STONE]])
      const config: MeshConfig = {
        ...CONFIG,
        fluidMaxLevels: new Map([[STONE, WATER_MAX_LEVEL]]),
        waterBlockIds: new Set([STONE]),
      }

      const fluids = meshChunk(chunk, {}, config).fluids
      expect(fluids.filter((quad) => quad.direction === 'yPos')).toHaveLength(1)
      expect(fluids.every((quad) => quad.blockId === STONE && typeof quad.blockState === 'undefined')).toBe(true)
    }),
  )

  it.each([
    ['no level', Reflect.get({}, 'level')],
    ['a fractional level', 0.5],
    ['a level below the kernel range', -1],
    ['a level above the kernel range', 16],
  ])('returns a typed failure when the kernel yields %s', async (_description, level) => {
    vi.resetModules()
    vi.doMock('@nerima-games/mc-kernel', async () => {
      const kernel = await vi.importActual<typeof import('@nerima-games/mc-kernel')>('@nerima-games/mc-kernel')
      const effectiveBlockStateOf: typeof kernel.effectiveBlockStateOf = (blockId, encoded) =>
        blockId === WATER
          ? invalidFixture(Result.succeed(typeof level === 'undefined' ? {} : { level }))
          : kernel.effectiveBlockStateOf(blockId, encoded)
      return { ...kernel, effectiveBlockStateOf }
    })
    try {
      const { meshFluidSurfaces: meshFluids, buildFluidLookup: buildLookup } =
        await import('../src/domain/fluid-mesh.js')
      const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
      const source = chunkWith([[8, 64, 8, WATER]])
      const chunk = { ...source, blockStates: new Uint32Array(BLOCKS_PER_CHUNK) }
      const result = meshFluids(
        chunk,
        {},
        Result.getOrThrow(buildLookup(CONFIG)),
        new Uint8Array(MAX_BLOCK_ID + 1),
        new Uint8Array(MAX_BLOCK_ID + 1),
        CHUNK_HEIGHT,
      )

      expect(result).toStrictEqual(Result.fail({
        _tag: 'InvalidFluidBlockStateLevel',
        blockId: WATER,
        index,
        level,
      }))
    } finally {
      vi.doUnmock('@nerima-games/mc-kernel')
      vi.resetModules()
    }
  })
})

/**
 * Boxes of a few ids, the same device `test/mesh.test.ts` uses, plus a level for
 * every cell. The ids deliberately include BOTH fluids, a plant and a
 * transparent solid, because the interesting faults are at the meetings: lava
 * against water, glass over a lake, a flower on a shore.
 */
// arbitraryFluidBox has y <= 6 and sy <= 3, so its highest occupied row is 8.
const ARBITRARY_FLUID_CHUNK_HEIGHT = 9

const arbitraryFluidChunk = FastCheck.array(arbitraryFluidBox, { maxLength: 8, minLength: 1 }).map((boxes): ChunkView => {
  const blocks = new Uint16Array(CHUNK_SIZE * ARBITRARY_FLUID_CHUNK_HEIGHT * CHUNK_SIZE)
  const levels = new Uint8Array(CHUNK_SIZE * ARBITRARY_FLUID_CHUNK_HEIGHT * CHUNK_SIZE)
  const sources = new Uint8Array(CHUNK_SIZE * ARBITRARY_FLUID_CHUNK_HEIGHT * CHUNK_SIZE)
  const falling = new Uint8Array(CHUNK_SIZE * ARBITRARY_FLUID_CHUNK_HEIGHT * CHUNK_SIZE)
  for (const box of boxes) {
    const blockId = expectDefined(fluidBlockIds[box.blockIdIndex], `invalid fluid block index: ${box.blockIdIndex}`)
    for (let { lx } = box; lx < Math.min(box.lx + box.sx, CHUNK_SIZE); lx += 1) {
      for (let { y } = box; y < Math.min(box.y + box.sy, ARBITRARY_FLUID_CHUNK_HEIGHT); y += 1) {
        for (let { lz } = box; lz < Math.min(box.lz + box.sz, CHUNK_SIZE); lz += 1) {
          const index = blockIndex(lx, y, lz, ARBITRARY_FLUID_CHUNK_HEIGHT)
          blocks[index] = blockId
          levels[index] = box.level
          sources[index] = box.source
          falling[index] = box.falling
        }
      }
    }
  }
  return {
    coord: chunkCoord(ORIGIN_AXIS, ORIGIN_AXIS),
    height: ARBITRARY_FLUID_CHUNK_HEIGHT,
    blocks,
    fluid: { falling, levels, sources },
  }
})

/** A fluid quad as a string, for multiset comparison. */
const keyOfFluid = (quad: FluidQuad): string =>
  `${quad.blockId}:${quad.direction}:${quad.ao}:${quad.vertices.map((vertex) => vertex.join(',')).join('|')}:` +
  `${quad.flow ? `${quad.flow.direction.join(',')}:${Number(quad.flow.falling)}` : '-'}`

/** Every unit block-face a `Quad` covers — the same translation `test/mesh.test.ts` rests on. */
const unitFacesOf = (quad: Quad): ReadonlyArray<string> => {
  const [widthAxis, heightAxis] = tangentAxes(quad.direction)
  const at = (axis: QuadAxis, alongWidth: number, alongHeight: number): number => {
    const origin = axis === 'x' ? quad.lx : axis === 'y' ? quad.y : quad.lz
    return origin + (axis === widthAxis ? alongWidth : axis === heightAxis ? alongHeight : 0)
  }
  const faces: Array<string> = []
  for (let alongWidth = 0; alongWidth < quad.width; alongWidth += 1) {
    for (let alongHeight = 0; alongHeight < quad.height; alongHeight += 1) {
      faces.push(
        `${quad.direction}:${at('x', alongWidth, alongHeight)},` +
          `${at('y', alongWidth, alongHeight)},${at('z', alongWidth, alongHeight)}:${quad.blockId}:${quad.ao}`,
      )
    }
  }
  return faces
}

const allUnitFaces = (layers: MeshLayers): ReadonlyArray<string> =>
  MESH_LAYERS.flatMap((layer) => layers[layer].flatMap(unitFacesOf))

describe('the two meshers, and the merge, with fluids configured', () => {
  it.effect(
    'both meshers agree on the fluid surfaces, exactly',
    () =>
      Effect.sync(() =>
        FastCheck.assert(
          FastCheck.property(arbitraryFluidChunk, (chunk) => {
            const merged = meshChunk(chunk, {}, CONFIG).fluids.map(keyOfFluid)
            const naive = meshChunkNaive(chunk, {}, CONFIG).fluids.map(keyOfFluid)
            expect([...merged].sort()).toStrictEqual([...naive].sort())
          }),
          { numRuns: 100 },
        ),
      ),
    PROPERTY_TIMEOUT_MS,
  )

  it.effect(
    'REGRESSION: the coverage property still holds when fluids are configured',
    () =>
      Effect.sync(() =>
        FastCheck.assert(
          FastCheck.property(arbitraryFluidChunk, (chunk) => {
            const mergedLayers = meshChunk(chunk, {}, CONFIG)
            const naiveLayers = meshChunkNaive(chunk, {}, CONFIG)
            const merged = allUnitFaces(mergedLayers)
            const naive = allUnitFaces(naiveLayers)
            expect([...merged].sort()).toStrictEqual([...naive].sort())
            expect(totalQuadArea(mergedLayers)).toBe(totalQuadArea(naiveLayers))
          }),
          { numRuns: 100 },
        ),
      ),
    PROPERTY_TIMEOUT_MS,
  )

  it.effect(
    'REGRESSION: no two fluid quads are identical, and none merges',
    () =>
      Effect.sync(() =>
        FastCheck.assert(
          FastCheck.property(arbitraryFluidChunk, (chunk) => {
            const quads = meshChunk(chunk, {}, CONFIG).fluids
            const keys = quads.map(keyOfFluid)
            expect(new Set(keys).size).toBe(keys.length)
            for (const quad of quads) {
              const xs = quad.vertices.map((vertex) => vertex[0])
              const zs = quad.vertices.map((vertex) => vertex[2])
              expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(1)
              expect(Math.max(...zs) - Math.min(...zs)).toBeLessThanOrEqual(1)
            }
          }),
          { numRuns: 100 },
        ),
      ),
    PROPERTY_TIMEOUT_MS,
  )

  it.effect('emits in lx, then y, then lz order', () =>
    Effect.sync(() => {
      const cells: ReadonlyArray<BlockCell> = [
        [2, 5, 2, WATER],
        [2, 5, 9, WATER],
        [2, 9, 2, WATER],
        [9, 5, 2, WATER],
      ]
      const layers = meshChunk(
        chunkWith(
          cells,
          cells.map(([lx, y, lz]): FluidCell => [lx, y, lz, 0, 1]),
        ),
        {},
        CONFIG,
      )
      const tops = layers.fluids
        .filter((quad) => quad.direction === 'yPos')
        .map((quad) => `${quad.vertices[0][0]},${Math.floor(quad.vertices[0][1])},${quad.vertices[0][2]}`)
      expect(tops).toStrictEqual(['2,5,2', '2,5,9', '2,9,2', '9,5,2'])
    }),
  )
})
