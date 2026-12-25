---
"@nerima-games/mc-meshing": patch
---

fix: mesh falling water and lava at every kernel level

Fluid sampling rejected block state levels 9 to 15 with InvalidFluidBlockStateLevel, so a waterfall stopped terrain rendering. It now accepts the kernel's level range, 0 to 15, and draws 8 to 15 as a full falling column.
