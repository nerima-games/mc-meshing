# @nerima-games/mc-meshing

## 0.8.1

### Patch Changes

- Pin mc-kernel 0.26.0 for the W5 portal piston release chain.

## 0.8.0

### Minor Changes

- Expose texture coordinates and oriented texture roles for end rods and redstone torches, and orient redstone wire texture coordinates along each segment.

### Patch Changes

- Classify spruce, jungle, and acacia logs and leaves as cube blocks with kernel 0.25.0.

- Correct end rod, stone button, and redstone torch geometry.

- Render both sides of redstone wire and its ascending connections.

## 0.7.6

### Patch Changes

- Classify smokers and blast furnaces as solid cubes.

## 0.7.5

### Patch Changes

- Water no longer draws a box around kelp and seagrass. Both plants grow only under water, so their cell now counts as a water source: the water next to it draws no side face, and the plant's own cell draws the lake surface when it reaches the top.

## 0.7.4

### Patch Changes

- Mesh falling water and lava at every kernel level. Fluid sampling rejected block state levels 9 to 15 with `InvalidFluidBlockStateLevel`, so a waterfall stopped terrain rendering. It now accepts the kernel's level range, 0 to 15, and draws 8 to 15 as a full falling column.

## 0.7.3

### Patch Changes

- Chunks that contain an end crystal no longer fail to mesh. An end crystal produces no geometry from this package, so it is not drawn here. Other unsupported block models still fail with `UnsupportedSpecialBlockModel`.

## 0.7.2

### Patch Changes

- Cache fluid height samples within one mesh call and share the column samples between the four top-patch corners of a fluid cell. Fluid geometry is unchanged.

## 0.7.1

### Patch Changes

- Upgrade mc-kernel to 0.19.0 and classify copper blocks as cubes.

## 0.7.0

### Minor Changes

- Add state-aware vanilla non-cube geometry and expose `textureStage` on crop and sapling quads.

## 0.6.0

### Minor Changes

- Select each block model and plant texture stage from that block's state.
- Build door and stair shapes and rail paths from their block states.
- Hide a shared face between adjacent special blocks only when the neighboring block's shape covers that face.
- Pin `@nerima-games/mc-kernel` to `0.17.0`.

## 0.5.0

### Minor Changes

- Pin `@nerima-games/mc-kernel` to `0.14.0`.

## 0.4.0

### Minor Changes

- Migrate to Effect 4 and mc-kernel 0.9, brand block IDs and resource names, use the kernel LightLevel type, return structured failures from fallible APIs, reject null and non-finite resolver seeds, and remove ResourcePackParseError.
  
  An omitted or explicitly undefined blockstate resolver seed uses the stable default; an explicit null or non-finite seed returns the `invalid-seed` resolution failure.
  
  The built declaration comparison also records these API changes:
  
  - Argument or return types changed for `blockCount`, `blockCountOf`, `blockIdsWithRenderKind`, `bucketFor`, `buildCrossPlantLookup`, `buildFluidLookup`, `buildLayerLookup`, `clampMeshLight`, `emptyChunk`, `isCrossPlant`, `isFluidBlock`, `isSpecialBlock`, `layerOfBlockId`, `meshBlockModel`, `meshBlockState`, `meshChunk`, `meshChunkNaive`, `meshChunkRegion`, `meshFluidSurfaces`, `meshSpecialBlocks`, `normalizeResourceName`, `occludes`, `parseResourcePackAssets`, `parseResourcePackAssetsJson`, `railShapeAt`, `railShapeOf`, `resolveBlockModel`, `resolveBlockStateModels`, and `resolveModelTexture`. `MeshScratch.buffersFor` also returns a `Result`.
  - `BlockId.either` and `LightLevel.either` were removed in favor of the branded constructors' `.result` and `.option` validators. `LightCorners`, `LightSample`, `MeshConfig`, `ResolvedBlockModel`, `ResolvedBlockStateModel`, and `ResourceModelQuad` now expose branded value types. The exported `QuadLight` is affected through its `block` and `sky` fields, which use `LightCorners`. `LodLevelSchema` and `ResourcePackAssetsSchema` use Effect 4 schema types.
  - `MINECRAFT_CROSS_PLANT_BLOCK_IDS`, `MINECRAFT_FLUID_MAX_LEVELS`, `MINECRAFT_MESH_CONFIG`, `MINECRAFT_TRANSPARENT_SOLID_BLOCK_IDS`, and `MINECRAFT_WATER_BLOCK_IDS` now return `Result`; the transparent solid IDs result also represents an absent set with `Option`.
  - Exported field changes: `LightSample.block` and `.sky` and all four `LightCorners` elements changed from `number` to `LightLevel`; `QuadLight.block` and `.sky` remain `LightCorners` and are affected through that tuple. `MeshConfig.waterBlockIds`, `transparentSolidBlockIds`, and `crossPlantBlockIds` changed from `ReadonlySet<number>` to `ReadonlySet<BlockId>`; `fluidMaxLevels` changed from `ReadonlyMap<number, number>` to `ReadonlyMap<BlockId, number>`. `ResolvedBlockModel.name`, `ResolvedBlockStateModel.model`, and `ResourceModelQuad.model` changed from `string` to `ModelName`; `ResourceModelQuad.texture` changed from `string` to `TextureName`. No existing exported field was added, removed, or changed optionality.
  - Create IDs with kernel `BlockId.result(rawId)` and light values with kernel `LightLevel.result(rawLight)`. Create `ResourceName` with `normalizeResourceName(rawName, 'blockstate')`, `ModelName` with `normalizeResourceName(rawName, 'model')`, and obtain `TextureName` through `resolveModelTexture(model, reference)`; handle each `Result` failure.
  - Changed exported type and value declarations: `BlockId`, `LightCorners`, `LightLevel`, `LightSample`, `LodLevelSchema`, `MINECRAFT_CROSS_PLANT_BLOCK_IDS`, `MINECRAFT_FLUID_MAX_LEVELS`, `MINECRAFT_MESH_CONFIG`, `MINECRAFT_TRANSPARENT_SOLID_BLOCK_IDS`, `MINECRAFT_WATER_BLOCK_IDS`, `MeshConfig`, `MeshScratch`, `ResolvedBlockModel`, `ResolvedBlockStateModel`, `ResourceModelQuad`, and `ResourcePackAssetsSchema`.
  - Added exports: `BlockDataFailure`, `BucketFailure`, `ChunkBlocksFailure`, `ChunkHeightFailure`, `ChunkLightFailure`, `ChunkViewFailure`, `CrossPlantLookupFailure`, `FluidLookupFailure`, `FluidViewFailure`, `LayerLookupFailure`, `MeshConfigFailure`, `MeshScratchFailure`, `MissingFluidKindFailure`, `ModelName`, `RailShapeFailure`, `ResourceModelMeshFailure`, `ResourceModelMeshFailureCode`, `ResourceName`, `ResourcePackParseFailure`, `ResourcePackResolutionFailure`, `ResourcePackResolutionFailureCode`, `SPECIAL_BLOCK_LOOKUP`, `SpecialBlockLookup`, `SpecialBlockLookupFailure`, `SpecialMeshFailure`, and `TextureName`.
  - Removed export: `ResourcePackParseError`.
  - `meshChunk`, `meshChunkNaive`, and `meshChunkRegion` reject a core or loaded neighbour whose block array length differs from `CHUNK_SIZE * height * CHUNK_SIZE`, returning `InvalidChunkBlocksLength`. An explicit `null` light sidecar returns `InvalidChunkLight`; omitted light sidecars retain the open-sky default. `validateChunkViews` is also a new export.
  - The new `FluidViewFailure` union has `IncompleteFluidView` and `InvalidFluidView` variants. The latter reports a null sidecar or absent/non-`Uint8Array` array property. Fluid validation captures the sidecar arrays once and passes them into sampling.
  
  Use the kernel `BlockId.result` and `LightLevel.result` validators for raw numeric values, and use the listed normalizer and resolver functions to create resource-name brands. Handle all returned `Result` failures before using successful values.

## 0.3.0

### Minor Changes

- [#28](https://github.com/nerima-games/mc-meshing/pull/28) [`c360c6b`](https://github.com/nerima-games/mc-meshing/commit/c360c6baec29c554738cd70913906f5c3bd28247) Thanks [@takeokunn](https://github.com/takeokunn)! - Require `@nerima-games/mc-kernel` 0.8.0. Consumers must align their kernel dependency with 0.8.0. The public declarations continue to use kernel-owned `ChunkCoord` and `BlockId` brands; no additional public declaration changes are introduced.

### Patch Changes

- [#27](https://github.com/nerima-games/mc-meshing/pull/27) [`e3f2f39`](https://github.com/nerima-games/mc-meshing/commit/e3f2f39e6d0259eaea128f7bcee7baae492de528) Thanks [@takeokunn](https://github.com/takeokunn)! - Align the shared TypeScript configuration with mc-kernel and remove documentation drift.

## 0.2.0

### Minor Changes

- [#17](https://github.com/nerima-games/mc-meshing/pull/17) [`76020a7`](https://github.com/nerima-games/mc-meshing/commit/76020a7b703acdd7b6e2f7caa6ab9241caee658c) Thanks [@takeokunn](https://github.com/takeokunn)! - Widened `ChunkView.blocks` from one byte per block (`Uint8Array`, ceiling 255) to two bytes per block (`Uint16Array`, ceiling `MAX_BLOCK_ID` = 65535), matching `@nerima-games/mc-kernel`'s own `BlockState`/`BLOCK_ID_MAX` width. The registry currently tops out at id 122 (kernel 0.7.0), so nothing was truncating yet — this closes the gap before it could, completing what `kernel-0-7-0-pin.md` (0.1.x) deliberately deferred: that changeset decoupled `MAX_BLOCK_ID` from the kernel's own growing ceiling specifically because this package's storage was still one byte wide, and said so. `MAX_BLOCK_ID` now re-exports the kernel's `BLOCK_ID_MAX` directly rather than restating it as a local literal, so the two constants cannot drift apart again the way they already had once.
  
  `domain/chunk-view.ts`'s `ChunkView.blocks`, `emptyChunk`, `getBlock`/`getBlockAcrossBoundary`, `domain/block-data.ts`'s `blockIdAt`, and `domain/mesh-support.ts`'s `solidCeiling` all changed their block-buffer parameter or field type to `Uint16Array`. Every byte-indexed lookup table keyed BY block id (`buildLayerLookup`, `buildCrossPlantLookup`, `SPECIAL_BLOCK_LOOKUP`, `buildFluidLookup`) grows to `MAX_BLOCK_ID + 1` entries automatically, since all of them were already sized from the constant rather than a literal `256`; their VALUES stay small enumerated codes, so they remain `Uint8Array`/`Uint16Array` as before — only their length changed. Light grids (`LightView.blockLight`/`skyLight`), fluid state (`FluidView.levels`/`sources`/`falling`), and `RailShapeView` are deliberately untouched: those are genuinely one byte per cell and have nothing to do with block ids.
  
  The greedy mesher's face mask needed more than a type change. `mesh-greedy.ts` packs `blockId | (ao << AO_SHIFT)` into one integer per cell and merges only while that whole integer repeats; `AO_SHIFT` was 8, immediately above the old byte-wide id range. With ids now up to 16 bits, `AO_SHIFT` moves to 16 and the packed value can need up to 18 bits, so `GreedyMasks.mask` (and every buffer that backs it — `MeshWorkBuffers` in `domain/mesh.ts`, `MeshScratchBuffers`/`MeshScratch` in `domain/mesh-scratch.ts`) widened from `Uint16Array` to `Uint32Array`. Getting only the storage type right and leaving this packing at the old shift would have reintroduced the exact corruption `kernel-0-7-0-pin.md` fixed once already, just at a wider boundary: any block id above `0x3fff` would have collided with the AO bits it merges on.
  
  The packed GPU-ready output also carried block ids narrowly: `domain/mesh-buffers.ts`'s `PackedMeshBuffers.blockIds` was a `Uint8Array` per-vertex attribute and is now `Uint16Array`. This is this package's own output contract, not another package's concern — a consumer reading `blockIds` as bytes will now see the correct wider values instead of a silent truncation.
  
  No persisted or wire format exists in this package to migrate. `ChunkView` is purely in-memory — the caller copies opaque kernel block storage into it at the boundary (`domain/chunk-view.ts`'s header comment) and this package never serializes a chunk itself — so this change has no save-compatibility surface and needs no version bump or migration path, unlike the analogous change in `@nerima-games/mc-worldgen` (0.4.0), which does own a persisted chunk format.
  
  Two regression tests round-trip ids byte storage cannot hold: `test/mesh.test.ts`'s existing AO/merge regression now uses `MAX_BLOCK_ID` (65535) instead of the old byte ceiling 255, so it is a round-trip test for the wider storage as well as for the AO packing; a new test meshes an isolated block at id 300 — which a `Uint8Array` could only ever have stored as 44 — and asserts the emitted quads report `blockId === 300`, never `44`. `test/plant-mesh.test.ts`'s lookup-table-size and out-of-range assertions moved from the literal `256`/`255` to `MAX_BLOCK_ID + 1`/`MAX_BLOCK_ID`, since a hardcoded `256` had gone from "the whole domain" to "an arbitrary interior value" and would no longer have caught a real regression.
  
  `typecheck`, `lint`, `test` (225/225), `test:coverage` (100% statements/branches/functions/lines), `build`, and `package:verify` all pass.

## 0.1.6

### Patch Changes

- [`0c82d5a`](https://github.com/nerima-games/mc-meshing/commit/0c82d5ad5df25bcc611d0b7b5c2fdd0701580410) Thanks [@takeokunn](https://github.com/takeokunn)! - Pin `@nerima-games/mc-kernel` to `0.7.0` (from `0.4.0`).
  
  The registry properties this package reads for face culling and greedy
  meshing — opacity, render kind, and collision shape — are unchanged for every
  currently-registered block, so mesh output is unaffected by the block-data
  side of the bump.
  
  The one real hazard was `BLOCK_ID_MAX`: the kernel widened it from `255` to
  `0xffff` when its own `Chunk` wire format grew a 16-bit element (mc-kernel
  0.5.0). This package re-exported that constant as its own `MAX_BLOCK_ID` and
  used it both to size several byte-indexed lookup tables and, in the greedy
  mesher, to mask a packed `blockId | (ao << 8)` cell back apart. The mask
  silently widening past one byte meant a merged quad's reported `blockId`
  picked up its ambient-occlusion bits whenever `ao` was non-zero — a real
  geometry-affecting corruption caught by the existing id-255 AO regression
  test. `MAX_BLOCK_ID` now reflects this package's own storage boundary — the
  `Uint8Array` `ChunkView.blocks` always was and remains one byte per cell,
  independent of the kernel's wire format — so its value is unchanged from
  before the bump (`0xff`) and every existing geometry assertion still holds.

- [#14](https://github.com/nerima-games/mc-meshing/pull/14) [`9dd4921`](https://github.com/nerima-games/mc-meshing/commit/9dd4921a0ad6e0712b55602372e4a2afe900fbfc) Thanks [@takeokunn](https://github.com/takeokunn)! - Complete the org toolchain devDependency pin set: knip 6.33.0 (its verify gate arrives in Wave 3; the pin belongs to the Wave 0 table) plus @effect/vitest 0.30.0 where it was missing.

## 0.1.5

### Patch Changes

- [#11](https://github.com/nerima-games/mc-meshing/pull/11) [`bdc164c`](https://github.com/nerima-games/mc-meshing/commit/bdc164cabfd30086dd73f3b6f80242e2c0582555) Thanks [@takeokunn](https://github.com/takeokunn)! - Land the local main: chunk view on kernel coordinates and package verification.

- [#8](https://github.com/nerima-games/mc-meshing/pull/8) [`b1e1f59`](https://github.com/nerima-games/mc-meshing/commit/b1e1f593c8707bf8ea7b2cdbc343a3fc19d57a0a) Thanks [@takeokunn](https://github.com/takeokunn)! - Scope lint strictness to production sources and fix real violations across the meshing domain, scripts, and tests.

- [#12](https://github.com/nerima-games/mc-meshing/pull/12) [`20a9654`](https://github.com/nerima-games/mc-meshing/commit/20a9654dc3126e04114c78c55c4b392821c9f6f5) Thanks [@takeokunn](https://github.com/takeokunn)! - Toolchain frozen to org pin set (TypeScript 7.0.2, vitest 4.1.11, effect 3.22.1, node 24, pnpm 11.24.0); build switched to tsc emit; release workflow added

## 0.1.2

### Patch Changes

- Restrict greedy rectangle merging to opaque cube faces. Transparent solids,
  fluids, and plants retain deterministic unit primitives while preserving the
  existing geometry, AO, chunk-boundary, and subregion-halo contracts.

- [#1](https://github.com/nerima-games/mc-meshing/pull/1) [`0fd6a6d`](https://github.com/nerima-games/mc-meshing/commit/0fd6a6db6a71dfdb4a49c4672b583c8f3a61151a) Thanks [@takeokunn](https://github.com/takeokunn)! - Migrate repository layout and tooling to the nerima-games org standard: move
  distributed source under `src/`, drop the bespoke `api-lock` and
  `check-dependency-whitelist` mechanisms in favor of human review
  (API_STANDARD.md) and `.oxlintrc.json`'s `no-restricted-imports`
  (DEPENDENCY_POLICY.md), SHA-pin GitHub Actions, add Dependabot, enable the
  4-metric 99% coverage gate, and adopt changesets for versioning. No runtime
  behavior or public API surface changes.
