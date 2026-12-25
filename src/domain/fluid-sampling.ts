import { Option, Result, Schema } from 'effect'
import {
  BlockId as KernelBlockId,
  BlockStateLevelSchema,
  FLOWING_FLUID_LEVEL,
  blockIdOf,
  blockTypeOfId,
  type EffectiveBlockStateValues,
} from '@nerima-games/mc-kernel'
import { AIR, MAX_BLOCK_ID, type BlockId } from './block-data.js'
import {
  CHUNK_SIZE,
  type ChunkBlockIndex,
  type ChunkNeighbours,
  type ChunkView,
  type ChunkViewFailure,
  type FluidView,
  blockIndex,
  blockStateAt,
  getBlock,
  getBlockAcrossBoundary,
} from './chunk-view.js'
import { type MeshConfig, occludes } from './opacity.js'
import type { FluidFlow } from './fluid-types.js'
import { isCrossPlant } from './plant-mesh.js'

const SOURCE_SURFACE_HEIGHT_NUMERATOR = 14
const SOURCE_SURFACE_HEIGHT_DENOMINATOR = 16
export const SOURCE_SURFACE_HEIGHT: number = SOURCE_SURFACE_HEIGHT_NUMERATOR / SOURCE_SURFACE_HEIGHT_DENOMINATOR

const NO_FLUID = -1
const INDEX_TO_COUNT_OFFSET = 1
const FLUID_LOOKUP_UNSET = 0
const MIN_FLUID_LEVEL = 0
const MAX_FLUID_LEVEL = 0xff
const FULL_HEIGHT = 1
const ZERO_INDEX = 0
const CORNER_WINDOW_START_OFFSET = 1
const CHUNK_MAX_INDEX = CHUNK_SIZE - INDEX_TO_COUNT_OFFSET
const CELL_BELOW_STEP = 1
const AXIS_POSITIVE_STEP = 1
const AXIS_NEGATIVE_STEP = -1
const AXIS_NO_STEP = 0
const ZERO_FLOW_LENGTH = AXIS_NO_STEP
const FIRST_FALLING_FLUID_LEVEL = FLOWING_FLUID_LEVEL + 1

const FLOW_OFFSETS = [
  [AXIS_POSITIVE_STEP, AXIS_NO_STEP],
  [AXIS_NEGATIVE_STEP, AXIS_NO_STEP],
  [AXIS_NO_STEP, AXIS_POSITIVE_STEP],
  [AXIS_NO_STEP, AXIS_NEGATIVE_STEP],
] as const satisfies readonly [
  readonly [dx: number, dz: number],
  readonly [dx: number, dz: number],
  readonly [dx: number, dz: number],
  readonly [dx: number, dz: number],
]

const NO_FLOW_CONTRIBUTION: readonly [number, number] = [AXIS_NO_STEP, AXIS_NO_STEP]
const NO_FLOW_DIRECTION: readonly [number, number] = [AXIS_NO_STEP, AXIS_NO_STEP]

type BlockIdValidationFailure = ReturnType<typeof KernelBlockId.result> extends Result.Result<
  BlockId,
  infer Failure
>
  ? Failure
  : never

export type FluidLookupFailure =
  | BlockIdValidationFailure
  | { readonly _tag: 'InvalidFluidMaxLevel'; readonly blockId: BlockId; readonly maxLevel: number }

export type FluidViewFailure =
  | {
      readonly _tag: 'IncompleteFluidView'
      readonly actual: number
      readonly coord: ChunkView['coord']
      readonly expected: number
      readonly field: 'falling' | 'levels' | 'sources'
    }
  | {
      readonly _tag: 'InvalidFluidView'
      readonly coord: ChunkView['coord']
      readonly field: 'falling' | 'fluid' | 'levels' | 'sources'
    }

export type FluidSamplingFailure =
  | ChunkViewFailure
  | {
      readonly _tag: 'InvalidFluidBlockStateLevel'
      readonly blockId: BlockId
      readonly index: ChunkBlockIndex
      readonly level: unknown
    }

const FLUID_LOOKUP_DATA_VIEWS = new WeakMap<Uint16Array, DataView>()
const ENDIANNESS_MARKER = new Uint16Array([1])
const HOST_IS_LITTLE_ENDIAN = new Uint8Array(ENDIANNESS_MARKER.buffer)[ZERO_INDEX] === 1

const dataViewForLookup = (lookup: Uint16Array): DataView => {
  const cached = FLUID_LOOKUP_DATA_VIEWS.get(lookup)
  if (cached) {
    return cached
  }
  const view = new DataView(lookup.buffer, lookup.byteOffset, lookup.byteLength)
  FLUID_LOOKUP_DATA_VIEWS.set(lookup, view)
  return view
}

const encodedLevelForKnownFluid = (lookup: Uint16Array, blockId: BlockId): number =>
  dataViewForLookup(lookup).getUint16(blockId * Uint16Array.BYTES_PER_ELEMENT, HOST_IS_LITTLE_ENDIAN)

export const validateFluidViews = (
  chunk: ChunkView,
  neighbours: ChunkNeighbours,
): Result.Result<ReadonlyMap<ChunkView, FluidView>, FluidViewFailure> => {
  const validated = new Map<ChunkView, FluidView>()
  const views = [
    chunk,
    neighbours.xPos,
    neighbours.xNeg,
    neighbours.zPos,
    neighbours.zNeg,
    neighbours.xPosZPos,
    neighbours.xPosZNeg,
    neighbours.xNegZPos,
    neighbours.xNegZNeg,
  ]
  for (const view of views) {
    if (typeof view === 'undefined') {
      continue
    }
    const fluid: FluidView | null | undefined = view.fluid
    if (typeof fluid === 'undefined') {
      continue
    }
    if (fluid === null) {
      return Result.fail({ _tag: 'InvalidFluidView', coord: view.coord, field: 'fluid' })
    }
    const levels: Readonly<Uint8Array> | null | undefined = fluid.levels
    const sources: Readonly<Uint8Array> | null | undefined = fluid.sources
    const falling: Readonly<Uint8Array> | null | undefined = fluid.falling
    if (typeof levels === 'undefined' || levels === null) {
      return Result.fail({ _tag: 'InvalidFluidView', coord: view.coord, field: 'levels' })
    }
    if (typeof sources === 'undefined' || sources === null) {
      return Result.fail({ _tag: 'InvalidFluidView', coord: view.coord, field: 'sources' })
    }
    if (typeof falling === 'undefined' || falling === null) {
      return Result.fail({ _tag: 'InvalidFluidView', coord: view.coord, field: 'falling' })
    }
    const expected = CHUNK_SIZE * view.height * CHUNK_SIZE
    const arrays = [
      ['levels', levels],
      ['sources', sources],
      ['falling', falling],
    ] as const
    for (const [field, values] of arrays) {
      if (!(values instanceof Uint8Array)) {
        return Result.fail({ _tag: 'InvalidFluidView', coord: view.coord, field })
      }
      if (values.length < expected) {
        return Result.fail({
          _tag: 'IncompleteFluidView',
          actual: values.length,
          coord: view.coord,
          expected,
          field,
        })
      }
    }
    validated.set(view, { levels, sources, falling })
  }
  return Result.succeed(validated)
}

export const buildFluidLookup = (config: MeshConfig): Result.Result<Uint16Array, FluidLookupFailure> => {
  const lookup = new Uint16Array(MAX_BLOCK_ID + INDEX_TO_COUNT_OFFSET)
  for (const [blockId, maxLevel] of config.fluidMaxLevels) {
    const validBlockId = KernelBlockId.result(blockId)
    if (Result.isFailure(validBlockId)) {
      return Result.fail(validBlockId.failure)
    }
    if (!Number.isInteger(maxLevel) || maxLevel < MIN_FLUID_LEVEL || maxLevel > MAX_FLUID_LEVEL) {
      return Result.fail({ _tag: 'InvalidFluidMaxLevel', blockId: validBlockId.success, maxLevel })
    }
    lookup[validBlockId.success] = maxLevel + INDEX_TO_COUNT_OFFSET
  }
  dataViewForLookup(lookup)
  return Result.succeed(lookup)
}

export const isFluidBlock = (lookup: Uint16Array, blockId: BlockId): boolean => {
  const entry = lookup[blockId]
  return typeof entry !== 'undefined' && entry !== FLUID_LOOKUP_UNSET
}

const WATER_BLOCK_ID = Option.getOrThrow(blockIdOf('water'))
const KELP_BLOCK_ID = Option.getOrThrow(blockIdOf('kelp'))
const SEAGRASS_BLOCK_ID = Option.getOrThrow(blockIdOf('seagrass'))

const heightForLevel = (level: number, maxLevel: number, source: boolean): number => {
  if (source) {
    return SOURCE_SURFACE_HEIGHT
  }
  const steps = maxLevel + INDEX_TO_COUNT_OFFSET
  const filled = FULL_HEIGHT - level / steps
  const floor = FULL_HEIGHT / steps
  if (filled < floor) {
    return floor
  }
  return filled
}

export type FluidContext = {
  readonly fluids: Uint16Array
  readonly layers: Uint8Array
  readonly plants: Uint8Array
}

export type FluidSpace = {
  readonly chunk: ChunkView
  readonly neighbours: ChunkNeighbours
  readonly context: FluidContext
  readonly fluidViews?: ReadonlyMap<ChunkView, FluidView>
  readonly blockStateSamples?: Map<ChunkView, Map<ChunkBlockIndex, FluidBlockStateSample | null>>
  readonly heightSamples: Map<ChunkView, Float64Array>
  readonly surfaceHeights: Map<BlockId, Float64Array>
  readonly stateFailure: { failure: FluidSamplingFailure | null }
}

type FluidBlockStateSample = {
  readonly blockState: EffectiveBlockStateValues
  readonly falling: boolean
  readonly level: number
  readonly maximum: number
  readonly source: boolean
}

export type FluidPosition = readonly [lx: number, y: number, lz: number]

const FLUID_MAXIMUM_LEVELS_BY_SPACE = new WeakMap<FluidSpace, Map<BlockId, number>>()

export const isWaterPlant = (blockId: BlockId): boolean => blockId === KELP_BLOCK_ID || blockId === SEAGRASS_BLOCK_ID

const hasWaterBeside = ({ chunk, neighbours }: FluidSpace, [lx, y, lz]: FluidPosition): boolean =>
  FLOW_OFFSETS.some(([dx, dz]) => getBlockAcrossBoundary(chunk, neighbours, lx + dx, y, lz + dz) === WATER_BLOCK_ID)

const isPlantInWater = (space: FluidSpace, [lx, plantY, lz]: FluidPosition): boolean => {
  const { chunk, neighbours } = space
  let y = plantY
  while (isWaterPlant(getBlockAcrossBoundary(chunk, neighbours, lx, y, lz))) {
    if (hasWaterBeside(space, [lx, y, lz])) {
      return true
    }
    y += AXIS_POSITIVE_STEP
  }
  return getBlockAcrossBoundary(chunk, neighbours, lx, y, lz) === WATER_BLOCK_ID
}

/**
 * The fluid a cell holds, given the block stored there.
 *
 * Kelp and seagrass take the place of the water block they grow in. Their cell
 * counts as a water source when water touches the side of the plant column, or
 * lies on top of it, at this cell or above. Otherwise the plant stands on land.
 *
 * Reads at most one cell outside the chunk, because `getBlockAcrossBoundary`
 * answers with the border cell for anything further. A partial re-mesh keeps no
 * more than that of a neighbour, and must find the same faces.
 */
export const fluidIdOf = (space: FluidSpace, position: FluidPosition, blockId: BlockId): BlockId => {
  if (isWaterPlant(blockId) && isPlantInWater(space, position)) {
    return WATER_BLOCK_ID
  }
  return blockId
}

const maximumLevelForFluidIn = (space: FluidSpace, blockId: BlockId): number => {
  let maximumLevels = FLUID_MAXIMUM_LEVELS_BY_SPACE.get(space)
  if (!maximumLevels) {
    maximumLevels = new Map()
    FLUID_MAXIMUM_LEVELS_BY_SPACE.set(space, maximumLevels)
  }
  const cached = maximumLevels.get(blockId)
  if (typeof cached !== 'undefined') {
    return cached
  }
  const maximum = encodedLevelForKnownFluid(space.context.fluids, blockId) - INDEX_TO_COUNT_OFFSET
  maximumLevels.set(blockId, maximum)
  return maximum
}

export type FluidSample = {
  readonly space: FluidSpace
  readonly position: FluidPosition
  readonly blockId: BlockId
  readonly here: number
}

const fluidArrayValueAt = (values: Readonly<Uint8Array>, index: number): number => Number(values[index])

const fluidViewIn = (space: FluidSpace, view: ChunkView): FluidView | undefined => {
  const fluidViews = space.fluidViews
  if (typeof fluidViews !== 'undefined') {
    return fluidViews.get(view)
  }
  return view.fluid
}

const levelIn = (fluid: FluidView | undefined, index: number): number => {
  if (!fluid) {
    return FLUID_LOOKUP_UNSET
  }
  // Mesh entry points validate complete present views before sampling.
  return fluidArrayValueAt(fluid.levels, index)
}

const sourceIn = (fluid: FluidView | undefined, index: number): boolean => {
  if (!fluid) {
    return false
  }
  return fluidArrayValueAt(fluid.sources, index) !== FLUID_LOOKUP_UNSET
}

const fallingIn = (fluid: FluidView | undefined, index: number): boolean => {
  if (!fluid) {
    return false
  }
  return fluidArrayValueAt(fluid.falling, index) !== FLUID_LOOKUP_UNSET
}

const blockStateSampleCacheFor = (
  space: FluidSpace,
  view: ChunkView,
): Map<ChunkBlockIndex, FluidBlockStateSample | null> | undefined => {
  const samples = space.blockStateSamples
  let viewSamples = samples?.get(view)
  if (samples && !viewSamples) {
    viewSamples = new Map()
    samples.set(view, viewSamples)
  }
  return viewSamples
}

const keepFirstStateFailure = (space: FluidSpace, failure: FluidSamplingFailure): void => {
  if (space.stateFailure.failure === null) {
    space.stateFailure.failure = failure
  }
}

const rememberNoFluidSample = (
  viewSamples: Map<ChunkBlockIndex, FluidBlockStateSample | null> | undefined,
  index: ChunkBlockIndex,
): null => {
  viewSamples?.set(index, null)
  return null
}

const isFluidBlockType = (blockType: string | undefined): boolean => blockType === 'water' || blockType === 'lava'

const isFluidStateLevel = Schema.is(BlockStateLevelSchema)

const stateSampleFor = (
  space: FluidSpace,
  view: ChunkView,
  index: ChunkBlockIndex,
  blockId: BlockId,
): FluidBlockStateSample | null => {
  const viewSamples = blockStateSampleCacheFor(space, view)
  if (viewSamples?.has(index)) {
    return viewSamples.get(index) ?? null
  }

  const blockType = blockTypeOfId(blockId)
  if (Result.isFailure(blockType) || typeof blockType.success !== 'string') {
    const state = blockStateAt(view, index)
    if (Result.isFailure(state)) {
      keepFirstStateFailure(space, state.failure)
    }
    return rememberNoFluidSample(viewSamples, index)
  }
  if (!isFluidBlockType(blockType.success)) {
    return rememberNoFluidSample(viewSamples, index)
  }

  const maximum = maximumLevelForFluidIn(space, blockId)
  if (view.blocks[index] !== blockId) {
    const source: FluidBlockStateSample = {
      blockState: { level: ZERO_INDEX },
      falling: false,
      level: ZERO_INDEX,
      maximum,
      source: true,
    }
    viewSamples?.set(index, source)
    return source
  }

  const state = blockStateAt(view, index)
  if (Result.isFailure(state)) {
    keepFirstStateFailure(space, state.failure)
    return rememberNoFluidSample(viewSamples, index)
  }

  const rawLevel = state.success.level
  if (!isFluidStateLevel(rawLevel)) {
    keepFirstStateFailure(space, { _tag: 'InvalidFluidBlockStateLevel', blockId, index, level: rawLevel })
    return rememberNoFluidSample(viewSamples, index)
  }
  const level = Math.min(maximum, Math.ceil((rawLevel * maximum) / FLOWING_FLUID_LEVEL))
  const sample: FluidBlockStateSample = {
    blockState: state.success,
    falling: rawLevel >= FIRST_FALLING_FLUID_LEVEL,
    level,
    maximum,
    source: rawLevel === ZERO_INDEX,
  }
  viewSamples?.set(index, sample)
  return sample
}

export const blockStateIn = (
  space: FluidSpace,
  position: FluidPosition,
  wantId: BlockId,
): EffectiveBlockStateValues | undefined => {
  const [lx, y, lz] = position
  const view = space.chunk
  return stateSampleFor(space, view, blockIndex(lx, y, lz, view.height), wantId)?.blockState
}

const heightSamplesFor = (space: FluidSpace, view: ChunkView): Float64Array => {
  let viewSamples = space.heightSamples.get(view)
  if (typeof viewSamples === 'undefined') {
    viewSamples = new Float64Array(view.blocks.length).fill(Number.NaN)
    space.heightSamples.set(view, viewSamples)
  }
  return viewSamples
}

const heightInView = (space: FluidSpace, view: ChunkView, position: FluidPosition, wantId: BlockId): number => {
  const [lx, y, lz] = position
  if (getBlock(view, lx, y, lz) !== wantId) {
    return NO_FLUID
  }
  if (!isFluidBlock(space.context.fluids, wantId)) {
    return NO_FLUID
  }
  const index = blockIndex(lx, y, lz, view.height)
  const heightSamples = heightSamplesFor(space, view)
  const cached = Number(heightSamples[index])
  if (cached >= NO_FLUID) {
    return cached
  }
  let height: number
  const fluid = fluidViewIn(space, view)
  if (typeof view.blockStates !== 'undefined' || typeof fluid === 'undefined') {
    const state = stateSampleFor(space, view, index, wantId)
    if (state) {
      if (state.falling) {
        height = FULL_HEIGHT
      } else {
        height = heightForLevel(state.level, state.maximum, state.source)
      }
    } else {
      height = heightForLevel(
        levelIn(fluid, index),
        maximumLevelForFluidIn(space, wantId),
        sourceIn(fluid, index),
      )
    }
  } else {
    height = heightForLevel(
      levelIn(fluid, index),
      maximumLevelForFluidIn(space, wantId),
      sourceIn(fluid, index),
    )
  }
  heightSamples[index] = height
  return height
}

export const heightIn = (space: FluidSpace, position: FluidPosition, wantId: BlockId): number =>
  heightInView(space, space.chunk, position, wantId)

const heightInNeighbour = (neighbour: ChunkView | undefined, space: FluidSpace, position: FluidPosition, wantId: BlockId): number => {
  if (!neighbour) {
    return NO_FLUID
  }
  return heightInView(space, neighbour, position, wantId)
}

const heightAcrossCorner = (space: FluidSpace, position: FluidPosition, wantId: BlockId): number => {
  const { neighbours } = space
  const [lx, y, lz] = position
  if (lx < ZERO_INDEX && lz < ZERO_INDEX) {
    return heightInNeighbour(neighbours.xNegZNeg, space, [CHUNK_MAX_INDEX, y, CHUNK_MAX_INDEX], wantId)
  }
  if (lx < ZERO_INDEX) {
    return heightInNeighbour(neighbours.xNegZPos, space, [CHUNK_MAX_INDEX, y, ZERO_INDEX], wantId)
  }
  if (lz < ZERO_INDEX) {
    return heightInNeighbour(neighbours.xPosZNeg, space, [ZERO_INDEX, y, CHUNK_MAX_INDEX], wantId)
  }
  return heightInNeighbour(neighbours.xPosZPos, space, [ZERO_INDEX, y, ZERO_INDEX], wantId)
}

const heightAcrossEdge = (space: FluidSpace, position: FluidPosition, wantId: BlockId): number => {
  const { neighbours } = space
  const [lx, y, lz] = position
  if (lx < ZERO_INDEX) {
    return heightInNeighbour(neighbours.xNeg, space, [CHUNK_MAX_INDEX, y, lz], wantId)
  }
  if (lx >= CHUNK_SIZE) {
    return heightInNeighbour(neighbours.xPos, space, [ZERO_INDEX, y, lz], wantId)
  }
  if (lz < ZERO_INDEX) {
    return heightInNeighbour(neighbours.zNeg, space, [lx, y, CHUNK_MAX_INDEX], wantId)
  }
  return heightInNeighbour(neighbours.zPos, space, [lx, y, ZERO_INDEX], wantId)
}

const fluidBlockHeightAcross = (space: FluidSpace, position: FluidPosition, wantId: BlockId): number => {
  const [lx, , lz] = position
  const xOut = lx < ZERO_INDEX || lx >= CHUNK_SIZE
  const zOut = lz < ZERO_INDEX || lz >= CHUNK_SIZE
  if (xOut && zOut) {
    return heightAcrossCorner(space, position, wantId)
  }
  if (xOut || zOut) {
    return heightAcrossEdge(space, position, wantId)
  }
  return heightIn(space, position, wantId)
}

export const heightAcross = (space: FluidSpace, position: FluidPosition, wantId: BlockId): number => {
  const height = fluidBlockHeightAcross(space, position, wantId)
  if (height !== NO_FLUID || wantId !== WATER_BLOCK_ID) {
    return height
  }
  const [lx, y, lz] = position
  const blockId = getBlockAcrossBoundary(space.chunk, space.neighbours, lx, y, lz)
  if (fluidIdOf(space, position, blockId) === WATER_BLOCK_ID) {
    return SOURCE_SURFACE_HEIGHT
  }
  return NO_FLUID
}

const flowContributionFromNeighbour = (
  here: number,
  neighbourHeight: number,
  direction: readonly [dx: number, dz: number],
): readonly [number, number] => {
  const [dx, dz] = direction
  const drop = here - neighbourHeight
  return [dx * drop, dz * drop]
}

const belowHeightOfLedge = (
  sample: FluidSample,
  direction: readonly [dx: number, dz: number],
  neighbourId: number,
): number => {
  if (neighbourId !== AIR) {
    return NO_FLUID
  }
  const [lx, y, lz] = sample.position
  const [dx, dz] = direction
  return heightAcross(sample.space, [lx + dx, y - CELL_BELOW_STEP, lz + dz], sample.blockId)
}

const flowContributionFromLedge = (sample: FluidSample, direction: readonly [dx: number, dz: number]): readonly [number, number] => {
  const { space, position, here } = sample
  const { chunk, neighbours } = space
  const [lx, y, lz] = position
  const [dx, dz] = direction
  const neighbourId = getBlockAcrossBoundary(chunk, neighbours, lx + dx, y, lz + dz)
  const belowHeight = belowHeightOfLedge(sample, direction, neighbourId)
  if (belowHeight === NO_FLUID) {
    return NO_FLOW_CONTRIBUTION
  }
  const drop = here + CELL_BELOW_STEP - belowHeight
  return [dx * drop, dz * drop]
}

const flowContributionAt = (sample: FluidSample, direction: readonly [dx: number, dz: number]): readonly [number, number] => {
  const [lx, y, lz] = sample.position
  const [dx, dz] = direction
  const neighbourHeight = heightAcross(sample.space, [lx + dx, y, lz + dz], sample.blockId)
  if (neighbourHeight !== NO_FLUID) {
    return flowContributionFromNeighbour(sample.here, neighbourHeight, direction)
  }
  return flowContributionFromLedge(sample, direction)
}

const flowDirectionOf = (flowX: number, flowZ: number, length: number): readonly [number, number] => {
  if (length === ZERO_FLOW_LENGTH) {
    return NO_FLOW_DIRECTION
  }
  return [flowX / length, flowZ / length]
}

export const flowAt = (sample: FluidSample): FluidFlow => {
  let flowX = 0
  let flowZ = 0
  for (const [dx, dz] of FLOW_OFFSETS) {
    const [contributionX, contributionZ] = flowContributionAt(sample, [dx, dz])
    flowX += contributionX
    flowZ += contributionZ
  }

  const length = Math.hypot(flowX, flowZ)
  const [lx, y, lz] = sample.position
  const view = sample.space.chunk
  const index = blockIndex(lx, y, lz, view.height)
  const fluid = fluidViewIn(sample.space, view)
  const isPlant = view.blocks[index] !== sample.blockId
  const state = (isPlant || typeof view.blockStates !== 'undefined' || typeof fluid === 'undefined')
    ? stateSampleFor(sample.space, view, index, sample.blockId)
    : null
  return {
    direction: flowDirectionOf(flowX, flowZ, length),
    falling: state?.falling ?? fallingIn(fluid, index),
  }
}

const SURFACE_HEIGHT_SAMPLE_WIDTH = CHUNK_SIZE + 2
const SURFACE_HEIGHT_SAMPLE_LAYER = SURFACE_HEIGHT_SAMPLE_WIDTH * SURFACE_HEIGHT_SAMPLE_WIDTH

const surfaceHeightsFor = (space: FluidSpace, wantId: BlockId): Float64Array => {
  let wantHeights = space.surfaceHeights.get(wantId)
  if (typeof wantHeights === 'undefined') {
    wantHeights = new Float64Array((space.chunk.height + 1) * SURFACE_HEIGHT_SAMPLE_LAYER).fill(Number.NaN)
    space.surfaceHeights.set(wantId, wantHeights)
  }
  return wantHeights
}

type SurfaceHeightSampler = {
  readonly space: FluidSpace
  readonly wantId: BlockId
  readonly surfaceHeights: Float64Array
}

const surfaceHeightOfColumn = (sampler: SurfaceHeightSampler, lx: number, y: number, lz: number): number => {
  const { space, wantId, surfaceHeights } = sampler
  const key = (y * SURFACE_HEIGHT_SAMPLE_WIDTH + lx + CORNER_WINDOW_START_OFFSET) *
      SURFACE_HEIGHT_SAMPLE_WIDTH +
    lz +
    CORNER_WINDOW_START_OFFSET
  const cached = Number(surfaceHeights[key])
  if (cached >= NO_FLUID) {
    return cached
  }
  const here = heightAcross(space, [lx, y, lz], wantId)
  let height: number
  if (here === NO_FLUID) {
    height = NO_FLUID
  } else if (heightAcross(space, [lx, y + CELL_BELOW_STEP, lz], wantId) === NO_FLUID) {
    height = here
  } else {
    height = FULL_HEIGHT
  }
  surfaceHeights[key] = height
  return height
}

const meanOfFourCornerHeights = (first: number, second: number, third: number, fourth: number): number => {
  const heightSum = Math.max(first, FLUID_LOOKUP_UNSET) +
    Math.max(second, FLUID_LOOKUP_UNSET) +
    Math.max(third, FLUID_LOOKUP_UNSET) +
    Math.max(fourth, FLUID_LOOKUP_UNSET)
  const sampleCount =
    Number(first !== NO_FLUID) + Number(second !== NO_FLUID) + Number(third !== NO_FLUID) + Number(fourth !== NO_FLUID)
  return heightSum / sampleCount
}

type FourCornerHeights = readonly [number, number, number, number]

/**
 * The four top-patch corner heights of one fluid cell, in the reference
 * winding order (near-near, near-far, far-far, far-near).
 *
 * The four corners share the nine sampled columns around the cell, so each
 * column is sampled once instead of four times. Each corner sums its own four
 * columns in the reference's outer-x then inner-z order, which keeps the
 * floating-point result bit-identical.
 */
export const cornerHeightsForCell = (
  space: FluidSpace,
  position: FluidPosition,
  wantId: BlockId,
): FourCornerHeights => {
  const [lx, y, lz] = position
  const surfaceHeights = surfaceHeightsFor(space, wantId)
  const sampler: SurfaceHeightSampler = { space, wantId, surfaceHeights }
  const nearX = lx - CORNER_WINDOW_START_OFFSET
  const farX = lx + CORNER_WINDOW_START_OFFSET
  const nearZ = lz - CORNER_WINDOW_START_OFFSET
  const farZ = lz + CORNER_WINDOW_START_OFFSET
  const h00 = surfaceHeightOfColumn(sampler, nearX, y, nearZ)
  const h01 = surfaceHeightOfColumn(sampler, nearX, y, lz)
  const h02 = surfaceHeightOfColumn(sampler, nearX, y, farZ)
  const h10 = surfaceHeightOfColumn(sampler, lx, y, nearZ)
  const h11 = surfaceHeightOfColumn(sampler, lx, y, lz)
  const h12 = surfaceHeightOfColumn(sampler, lx, y, farZ)
  const h20 = surfaceHeightOfColumn(sampler, farX, y, nearZ)
  const h21 = surfaceHeightOfColumn(sampler, farX, y, lz)
  const h22 = surfaceHeightOfColumn(sampler, farX, y, farZ)
  return [
    meanOfFourCornerHeights(h00, h01, h10, h11),
    meanOfFourCornerHeights(h01, h02, h11, h12),
    meanOfFourCornerHeights(h11, h12, h21, h22),
    meanOfFourCornerHeights(h10, h11, h20, h21),
  ]
}

export const hidesFluidFace = (context: FluidContext, blockId: BlockId): boolean =>
  occludes(context.layers, blockId) &&
  !isFluidBlock(context.fluids, blockId) &&
  !isCrossPlant(context.plants, blockId)
