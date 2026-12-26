import { describe, expect, it } from './effect-test.js'
import { BLOCK_IDS, blockTypeOfId, chunkCoord, ChunkAxis, encodeBlockState } from '@nerima-games/mc-kernel'
import { Effect, Option, Result } from 'effect'
import { BLOCKS_PER_CHUNK, CHUNK_HEIGHT, blockIndex } from '../src/domain/chunk-view'
import { meshSpecialBlocks, SPECIAL_BLOCK_LOOKUP } from '../src/domain/special-mesh'

describe('redstone wire appearance', () => {
  it.effect('emits an underside for an isolated wire', () =>
    Effect.sync(() => {
      const blockId = Option.getOrThrow(Option.fromNullishOr(BLOCK_IDS.find((id) =>
        Result.getOrThrow(blockTypeOfId(id)) === 'redstone_wire',
      )))
      const blocks = new Uint16Array(BLOCKS_PER_CHUNK)
      const blockStates = new Uint32Array(BLOCKS_PER_CHUNK)
      const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
      blocks[index] = blockId
      blockStates[index] = Result.getOrThrow(encodeBlockState(blockId, {
        connections: { north: 'none', east: 'none', south: 'none', west: 'none' },
        power: 0,
      }))
      const quads = Result.getOrThrow(meshSpecialBlocks(
        Result.getOrThrow(SPECIAL_BLOCK_LOOKUP),
        { blocks, blockStates, coord: chunkCoord(ChunkAxis(0), ChunkAxis(0)), height: CHUNK_HEIGHT },
        {}, CHUNK_HEIGHT,
      ))
      expect(quads.some((quad) => quad.kind === 'redstoneWire' && quad.direction === 'yNeg')).toBe(true)
    }),
  )
})
