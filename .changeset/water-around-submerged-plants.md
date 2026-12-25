---
"@nerima-games/mc-meshing": patch
---

Water no longer draws a box around kelp and seagrass. A cell with either plant now counts as a water source when water lies beside the plant column or on top of it, at that cell or above: the water next to it draws no side face, and the plant's own cell draws the lake surface when it reaches the top. A plant with no water around it draws no water.
