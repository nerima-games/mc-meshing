import { describe, expect, it } from './effect-test.js'
import { BLOCK_IDS, blockTypeOfId, chunkCoord, ChunkAxis as chunkAxis, encodeBlockState } from '@nerima-games/mc-kernel'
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
        { blocks, blockStates, coord: chunkCoord(chunkAxis(0), chunkAxis(0)), height: CHUNK_HEIGHT },
        {}, CHUNK_HEIGHT,
      ))
      expect(quads.some((quad) => quad.kind === 'redstoneWire' && quad.direction === 'yNeg')).toBe(true)
    }),
  )

  it.effect('draws both sides of each ascending connection and keeps the horizontal arm', () =>
    Effect.sync(() => {
      const blockId = Option.getOrThrow(Option.fromNullishOr(BLOCK_IDS.find((id) =>
        Result.getOrThrow(blockTypeOfId(id)) === 'redstone_wire',
      )))
      for (const direction of ['north', 'east', 'south', 'west'] as const) {
        const blocks = new Uint16Array(BLOCKS_PER_CHUNK)
        const blockStates = new Uint32Array(BLOCKS_PER_CHUNK)
        const index = blockIndex(8, 64, 8, CHUNK_HEIGHT)
        blocks[index] = blockId
        blockStates[index] = Result.getOrThrow(encodeBlockState(blockId, {
          connections: { north: 'none', east: 'none', south: 'none', west: 'none', [direction]: 'up' },
          power: 15,
        }))
        const quads = Result.getOrThrow(meshSpecialBlocks(
          Result.getOrThrow(SPECIAL_BLOCK_LOOKUP),
          { blocks, blockStates, coord: chunkCoord(chunkAxis(0), chunkAxis(0)), height: CHUNK_HEIGHT },
          {}, CHUNK_HEIGHT,
        ))
        expect(quads.filter((quad) => quad.direction === 'yPos')).toHaveLength(2)
        expect(quads.filter((quad) => quad.direction === 'yNeg')).toHaveLength(2)
        const vertical = quads.filter((quad) => quad.direction !== 'yPos' && quad.direction !== 'yNeg')
        expect(vertical).toHaveLength(2)
        expect(vertical.every((quad) => quad.blockState?.power === 15)).toBe(true)
        expect(vertical.every((quad) => new Set(quad.vertices.map(([x, , z]) =>
          direction === 'north' || direction === 'south' ? z : x,
        )).size === 1)).toBe(true)
      }
    }),
  )
})
