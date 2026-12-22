import { Brand, Result } from 'effect'
import { BlockId as KernelBlockId, BLOCK_ID_MAX, type BlockId } from '@nerima-games/mc-kernel'
import { describe, expect, it, vi } from 'vitest'
import {
  blockIndex,
  emptyChunk as emptyChunkResult,
} from '../src/domain/chunk-view.js'
import { EMPTY_MESH_CONFIG } from '../src/domain/opacity.js'
import {
  buildFluidLookup,
  cornerHeight,
  cornerHeightsForCell,
  heightIn,
  validateFluidViews,
} from '../src/domain/fluid-sampling.js'

const BLOCK_ID = Result.getOrThrow(KernelBlockId.result(1))
const MISSING_BLOCK_ID = Result.getOrThrow(KernelBlockId.result(5))
// Deliberately model malformed untrusted input so the public validation boundary is exercised.
const UNVALIDATED_BLOCK_ID = Brand.nominal<BlockId>()(BLOCK_ID_MAX + 1)
const invalidFixture = <T,>(value: any): T => value

describe('fluid lookup construction', () => {
  it('rejects ids outside the kernel domain before writing or reading the lookup', () => {
    const config = {
      ...EMPTY_MESH_CONFIG,
      fluidMaxLevels: new Map([[UNVALIDATED_BLOCK_ID, 1]]),
    }
    expect(buildFluidLookup(config)).toMatchObject({ failure: { _tag: 'BrandError' } })
  })

  it('returns no fluid height when the block id is absent from the fluid table', () => {
    const height = 1
    const emptyChunk = Result.getOrThrow(emptyChunkResult(height))
    const blocks = new Uint16Array(emptyChunk.blocks)
    blocks[blockIndex(2, 0, 3, height)] = MISSING_BLOCK_ID
    const space = {
      chunk: { ...emptyChunk, blocks },
      neighbours: {},
      context: {
        fluids: Result.getOrThrow(buildFluidLookup(EMPTY_MESH_CONFIG)),
        layers: new Uint8Array(BLOCK_ID_MAX + 1),
        plants: new Uint8Array(BLOCK_ID_MAX + 1),
      },
      stateFailure: { failure: null },
    }

    expect(heightIn(space, [2, 0, 3], MISSING_BLOCK_ID)).toBe(-1)
  })

  it('returns structured failures for incomplete and null FluidView sidecars', () => {
    const height = 1
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const incomplete = {
      ...empty,
      fluid: {
        levels: new Uint8Array(0),
        sources: new Uint8Array(empty.blocks.length),
        falling: new Uint8Array(empty.blocks.length),
      },
    }
    expect(validateFluidViews(incomplete, {})).toMatchObject({
      failure: {
        _tag: 'IncompleteFluidView',
        actual: 0,
        expected: empty.blocks.length,
        field: 'levels',
      },
    })

    const nullSidecar = invalidFixture<Parameters<typeof validateFluidViews>[0]>({ ...empty, fluid: null })
    expect(validateFluidViews(nullSidecar, {})).toMatchObject({
      failure: { _tag: 'InvalidFluidView', field: 'fluid' },
    })
  })

  it('skips neighbour slots without a loaded ChunkView', () => {
    const height = 1
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const unloadedNeighbour = invalidFixture<Parameters<typeof validateFluidViews>[1]>({
      xPos: Reflect.get({}, 'xPos'),
    })

    expect(Result.isSuccess(validateFluidViews(empty, unloadedNeighbour))).toBe(true)
  })

  it('ignores enumerable properties outside the declared neighbour directions', () => {
    const height = 1
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const neighbours = invalidFixture<Parameters<typeof validateFluidViews>[1]>({
      unexpected: { ...empty, fluid: null },
    })

    expect(Result.isSuccess(validateFluidViews(empty, neighbours))).toBe(true)
  })

  it('rejects each missing, null, or non-byte FluidView array', () => {
    const height = 1
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const completeFluid = {
      levels: new Uint8Array(empty.blocks.length),
      sources: new Uint8Array(empty.blocks.length),
      falling: new Uint8Array(empty.blocks.length),
    }
    const fields = ['levels', 'sources', 'falling'] as const

    for (const field of fields) {
      const missingFieldFluid = { ...completeFluid }
      Reflect.deleteProperty(missingFieldFluid, field)
      const missingFieldChunk = invalidFixture<Parameters<typeof validateFluidViews>[0]>({
        ...empty,
        fluid: missingFieldFluid,
      })
      expect(validateFluidViews(missingFieldChunk, {})).toMatchObject({
        failure: { _tag: 'InvalidFluidView', field },
      })

      const nullFieldChunk = invalidFixture<Parameters<typeof validateFluidViews>[0]>({
        ...empty,
        fluid: { ...completeFluid, [field]: null },
      })
      expect(validateFluidViews(nullFieldChunk, {})).toMatchObject({
        failure: { _tag: 'InvalidFluidView', field },
      })

      const nonByteArrayChunk = invalidFixture<Parameters<typeof validateFluidViews>[0]>({
        ...empty,
        fluid: { ...completeFluid, [field]: new Float32Array(empty.blocks.length) },
      })
      expect(validateFluidViews(nonByteArrayChunk, {})).toMatchObject({
        failure: { _tag: 'InvalidFluidView', field },
      })
    }
  })

  it('samples a complete FluidView directly when no validated view map is supplied', () => {
    const height = 1
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const position: readonly [number, number, number] = [2, 0, 3]
    const index = blockIndex(...position, height)
    const blocks = new Uint16Array(empty.blocks)
    blocks[index] = BLOCK_ID
    const fluid = {
      levels: new Uint8Array(empty.blocks.length),
      sources: new Uint8Array(empty.blocks.length),
      falling: new Uint8Array(empty.blocks.length),
    }
    fluid.levels[index] = 1
    const chunk = { ...empty, blocks, fluid }
    const config = {
      ...EMPTY_MESH_CONFIG,
      fluidMaxLevels: new Map<BlockId, number>([[BLOCK_ID, 8]]),
    }
    const space = {
      chunk,
      neighbours: {},
      context: {
        fluids: Result.getOrThrow(buildFluidLookup(config)),
        layers: new Uint8Array(BLOCK_ID_MAX + 1),
        plants: new Uint8Array(BLOCK_ID_MAX + 1),
      },
      stateFailure: { failure: null },
    }

    expect(heightIn(space, position, BLOCK_ID)).toBe(8 / 9)
    expect(cornerHeightsForCell(space, position, BLOCK_ID)).toStrictEqual([8 / 9, 8 / 9, 8 / 9, 8 / 9])
    expect([
      cornerHeight(space, position, [0, 0], BLOCK_ID),
      cornerHeight(space, position, [0, 1], BLOCK_ID),
      cornerHeight(space, position, [1, 1], BLOCK_ID),
      cornerHeight(space, position, [1, 0], BLOCK_ID),
    ]).toStrictEqual(cornerHeightsForCell(space, position, BLOCK_ID))
  })

  it('reads each fluid maximum once per sampling space across sidecar height samples', () => {
    const height = 2
    const empty = Result.getOrThrow(emptyChunkResult(height))
    const positions: readonly [readonly [number, number, number], readonly [number, number, number]] = [
      [2, 0, 3],
      [4, 1, 5],
    ]
    const blocks = new Uint16Array(empty.blocks)
    const fluid = {
      levels: new Uint8Array(empty.blocks.length),
      sources: new Uint8Array(empty.blocks.length),
      falling: new Uint8Array(empty.blocks.length),
    }
    const [firstPosition, secondPosition] = positions
    const firstIndex = blockIndex(...firstPosition, height)
    const secondIndex = blockIndex(...secondPosition, height)
    blocks[firstIndex] = BLOCK_ID
    blocks[secondIndex] = BLOCK_ID
    fluid.levels[firstIndex] = 1
    fluid.levels[secondIndex] = 2

    const makeSpace = (maxLevel: number) => {
      const config = {
        ...EMPTY_MESH_CONFIG,
        fluidMaxLevels: new Map<BlockId, number>([[BLOCK_ID, maxLevel]]),
      }
      return {
        chunk: { ...empty, blocks, fluid },
        neighbours: {},
        context: {
          fluids: Result.getOrThrow(buildFluidLookup(config)),
          layers: new Uint8Array(BLOCK_ID_MAX + 1),
          plants: new Uint8Array(BLOCK_ID_MAX + 1),
        },
        stateFailure: { failure: null },
      }
    }
    const firstSpace = makeSpace(8)
    const secondSpace = makeSpace(3)
    const getUint16 = vi.spyOn(DataView.prototype, 'getUint16')

    try {
      expect(heightIn(firstSpace, firstPosition, BLOCK_ID)).toBe(8 / 9)
      expect(heightIn(firstSpace, secondPosition, BLOCK_ID)).toBe(7 / 9)
      expect(heightIn(firstSpace, firstPosition, BLOCK_ID)).toBe(8 / 9)
      expect(heightIn(secondSpace, firstPosition, BLOCK_ID)).toBe(3 / 4)
      expect(getUint16).toHaveBeenCalledTimes(2)
    } finally {
      getUint16.mockRestore()
    }
  })

  it('reports an invalid fluid max level without throwing', () => {
    const config = {
      ...EMPTY_MESH_CONFIG,
      fluidMaxLevels: new Map([[BLOCK_ID, 256]]),
    }

    expect(buildFluidLookup(config)).toMatchObject({
      failure: { _tag: 'InvalidFluidMaxLevel', blockId: BLOCK_ID, maxLevel: 256 },
    })
  })
})
