# GPU 3D Rendering & Engine Evaluation Spike

## Context & Goal
Benchmarking real-time 60 fps terrain shadows, atmospheric scattering, and 3D overlays (airspace, sun/sky) against full-GPU viewers such as `map.beyondmaps.app`, while preserving 3D Terrain Viewer's 55+ raster/vector map layers, 100% static zero-backend hosting, and offline capability.

## Current Architecture
- **MapLibre GL JS v6** renders the 3D terrain mesh from Mapterhorn Terrarium DEM tiles (`tiles.mapterhorn.com`), drapes all WMTS/XYZ/vector/GeoJSON overlays, and supports `CustomLayerInterface` for direct WebGL2 rendering (already proven by `src/sun/sunDisc.ts`, which depth-tests the sun behind mountain ridges).
- **Cast shadows** currently run on CPU Web Workers (`src/sun/shadow.worker.ts`) via a custom `shadow://` tile protocol with 400 ms throttle and parallel pyramid construction.

## Option A: MapLibre + Custom WebGL2 / Three.js Hybrid (`CustomLayerInterface`) — **Recommended**
- **Pros**:
  - Keeps 100% of existing MapLibre infrastructure: 55+ raster/WMS/WMTS/vector layers, globe projection, 3D `fill-extrusion` airspace, route snapping, hit-testing (`queryRenderedFeatures`), and popups.
  - GPU-accelerated terrain shadows can be implemented as a **WebGL2 compute/fragment-shader pass** (e.g. horizon-angle / ray-marched heightfield shadow map from the loaded Terrarium DEM textures) inside a `CustomLayerInterface` or custom WebGL2 render-to-texture pipeline feeding MapLibre, giving **60 fps time-slider scrubbing** without rebuilding the map engine.
  - Three.js (or lightweight raw WebGL2, matching `SunDisc`) can share MapLibre's WebGL context and `modelViewProjectionMatrix` for atmospheric scattering, volumetric fog, and 3D flight tracks.
- **Cons**:
  - Must respect MapLibre's GL state preservation (rebind VAO/blend/depth state on exit) and terrain elevation sync.

## Option B: Full Custom Three.js / WebGPU Terrain Engine
- **Pros**:
  - Full control over LOD clipmaps, WebGPU compute shaders for shadows/atmosphere, and custom post-processing.
- **Cons**:
  - Would require re-implementing vector tile rendering (Mapbox Vector Tiles + style spec + glyph SDFs), WMTS/WMS tile pyramid management, 2D/3D hit-testing, and label collision — a multi-month rewrite with ~10× maintenance surface.

## Recommendation
Adopt **Option A (MapLibre + WebGL2 `CustomLayerInterface`)**:
1. Keep MapLibre GL JS as the core map & layer compositor.
2. When moving shadows to 60 fps GPU scrubbing, replace the CPU ray-march in `shadow.worker.ts` with a **WebGL2 fragment-shader horizon pass** running on cached Terrarium DEM textures in an OffscreenCanvas/WebGL2 context (or directly in a `CustomLayerInterface` overlay), while keeping the CPU worker as a fallback on WebGL1/restricted devices.
