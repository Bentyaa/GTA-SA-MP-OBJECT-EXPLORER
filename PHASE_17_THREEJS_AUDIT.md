# Phase 17 Three.js Audit
Satu package three ^0.188.0, import hanya dari src/three/{studio,viewer,
gta5-preview,mlo-preview}.ts (core + OrbitControls/GLTFLoader/
TransformControls examples). Vite manualChunks: three-core +
three-examples terpisah, satu instance. Build 2026-12-31: index
26,064 B, three-examples 89,872 B, three-core 603,884 B (gzip 151.95 kB),
studio 279,717 B, gta5 39,673 B. Warning >500kB hanya three-core,
lazy per route. Disposal: geometry/material/map dispose, controls/
renderer dispose + forceContextLoss di preview; studio dispose
instanced/helper. Tidak ada duplicate instance; memecah three-core
lebih jauh berisiko duplikasi — arsitektur dipertahankan, tanpa
refactor. FPS/draw-call runtime = validasi Windows (bench:viewport).
