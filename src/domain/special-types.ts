import { Result } from 'effect'
import type { BlockId } from './block-data.js'
import type { Face, FaceRole } from './faces.js'
import type { QuadLight } from './light-types.js'
import type { EffectiveBlockStateValues, RailKind } from '@nerima-games/mc-kernel'
import type { RailShape } from './rail-types.js'

export type SpecialRenderKind =
  | 'cactus'
  | 'door'
  | 'ladder'
  | 'lever'
  | 'lilyPad'
  | 'pressurePlate'
  | 'rail'
  | 'redstoneWire'
  | 'repeater'
  | 'slab'
  | 'stairs'
  | 'stoneButton'
  | 'snowLayer'
  | 'blockModel'

export type InvalidBlockStateModelProperty =
  | keyof EffectiveBlockStateValues
  | `connections.${keyof NonNullable<EffectiveBlockStateValues['connections']>}`

export type InvalidBlockStateModelPropertyFailure = {
  readonly _tag: 'InvalidBlockStateModelProperty'
  readonly blockId: BlockId
  readonly property: InvalidBlockStateModelProperty
}

export type SpecialVertex = readonly [x: number, y: number, z: number]

type SpecialQuadGeometry = Face & {
  readonly blockId: BlockId
  readonly vertices: readonly [SpecialVertex, SpecialVertex, SpecialVertex, SpecialVertex]
  /** Normalized atlas-tile coordinates in the same order as vertices. */
  readonly uv?: readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]]
  /** Texture face role after applying the model orientation. */
  readonly textureRole?: FaceRole
  readonly light?: QuadLight
  /** Effective kernel state used to select this block's model or texture. */
  readonly blockState?: EffectiveBlockStateValues
}

export type NonRailSpecialBlockQuad = SpecialQuadGeometry & {
  readonly kind: Exclude<SpecialRenderKind, 'rail'>
}

export type RailRenderKind = Exclude<RailKind, 'none'>

export type RailRenderKindFailure = {
  readonly _tag: 'MissingRailRenderKind'
  readonly railKind: RailKind
}

export const railRenderKindOf = (
  railKind: RailKind,
): Result.Result<RailRenderKind, RailRenderKindFailure> =>
  railKind === 'none'
    ? Result.fail({ _tag: 'MissingRailRenderKind', railKind })
    : Result.succeed(railKind)

export type RailSpecialBlockQuad = SpecialQuadGeometry & {
  readonly kind: 'rail'
  readonly railKind: RailRenderKind
  /** Present when the caller supplied the decoded per-cell rail state. */
  readonly railShape?: RailShape
}

export type SpecialBlockQuad = NonRailSpecialBlockQuad | RailSpecialBlockQuad

/** A chunk-local, half-open region used to restrict special geometry output. */
export type SpecialMeshRegion = {
  readonly min: readonly [lx: number, y: number, lz: number]
  readonly max: readonly [lx: number, y: number, lz: number]
}
