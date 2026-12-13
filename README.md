# Wrecking Day (prototype)

A first-person voxel demolition game. You run a small wrecking business: tear the
building down, don't touch anything else, get graded and paid.

This is the **first prototype**: one job (an old garden shed), a sledgehammer, a
picket fence and the customer's car parked next to it.

## Play it

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173) in Chrome, Edge or Firefox
on a desktop or laptop. To try it on an Android phone on the same Wi-Fi, run
`npm run dev -- --host` and open the network address it prints in Chrome on the phone.

`npm run build` writes a static copy to `dist/` that any static web host can serve.

### Controls

| Input | Action |
| --- | --- |
| Mouse | Look |
| Hold left mouse, release | Wind up and swing the sledgehammer (longer hold = harder hit) |
| W A S D | Move |
| Shift | Run |
| Space | Jump |
| Enter | Finish the job and see your grade |
| Esc | Pause |
| G | Toggle high / low graphics |
| F3 | Performance stats |
| Shift + C | Scripted collapse test (drops the shed on the car and reports frame times) |

On phones and tablets the game switches to touch controls by itself (force them on a
desktop with `?touch`): drag on the left half to move (push the stick all the way to run),
drag on the right half to look, hold **SWING** to wind up and let go to hit (you can drag
the button to aim while holding it), **JUMP** to jump, and the pause button top left.
Phones start on low graphics.

The sledgehammer is a flat picture drawn on a 2D canvas over the view
(`src/player/hammerSprite.ts`). A modelled hammer is rendered once at start-up, in its own
studio lighting, into 17 frames along the swing, with softened shading and an ink outline; play just picks a frame and moves it on
screen, so it looks solid but never touches or picks up light from the world.

### The job

- Fee $1,200, supplies $40, 5 minute limit.
- Grade out of 100: shed demolished (50, full marks at 95% brought down), nothing
  else damaged (40, minus 1 point per $20 of damage), on time (10).
- Every fence or car voxel you destroy or knock loose is billed at its material price.
  Car panels are $60 each, so dropping the roof on the car hurts.

## How it works

| Folder | What's in it |
| --- | --- |
| `src/voxel` | Voxel grid, materials, the face-culled mesher with baked ambient occlusion, greedy box decomposition for colliders |
| `src/sim` | Rapier physics wrapper, the static world, falling `Piece`s, and `Destruction` (damage, support checks, collapses, impacts) |
| `src/render` | Renderer, sky, sun and shadows, image-based lighting, post-processing (GTAO ambient occlusion, bloom), the per-voxel PBR material |
| `src/level` | The shed, fence and car (built in code), plus background trees and hedge |
| `src/player` | First-person controller, the sledgehammer swing and its 2D sprite |
| `src/game` | Job, damage billing and grading |
| `src/fx` | Debris, dust, synthesised sound |
| `src/ui` | HUD, briefing, results screen |

Key ideas:

- **Voxels are 10 cm.** The lot is a 24 × 4.8 × 24 m grid (240 × 48 × 240 cells),
  meshed and given physics colliders in 16³ chunks that rebuild when something breaks.
- **Materials** (`src/voxel/materials.ts`) set strength, weight, repair price, how much
  load a voxel can carry, and look (colour, roughness, metalness, clearcoat).
- **Support.** After each break the game finds pieces no longer connected to the ground
  and turns them into rigid bodies. A cheap load estimate cracks overloaded members, and a
  tipping check cuts a structure loose once its centre of mass is outside what holds it up.
- **Collapse.** When the shed gives way it comes apart into its members (walls, roof
  halves), which lean the way it is falling, like a frame racking over.
- **Impacts.** Hard hits damage both sides; heavy pieces resting on the car or fence crush
  them. Small breakaways become debris.
- **Lighting.** Physically based materials, a sky-based environment map for reflections on
  paint, chrome and glass, a 4096² sun shadow map, GTAO and ACES tone mapping. The game
  drops to low graphics automatically if the first seconds run slowly.

Tuning numbers (material strengths and prices, hammer damage, impact and crush damage)
are first guesses meant to be adjusted by feel.

For debugging, the running game is exposed as `window.__wd` (for example
`__wd.collapseTest()` or `__wd.destruction.checkLoads(false)`), and `?test` in the URL
skips the briefing.
