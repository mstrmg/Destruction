# Wrecking Day (prototype)

A first-person voxel demolition game. You run a small wrecking business: tear the
building down, don't touch anything else, get graded and paid.

There are two ways to play from the title screen:

- **Career**: start with $500 and a sledgehammer. Pick a job from the job board, choose
  which of your tools to bring (each costs supplies and transport), knock the building down
  and get graded out of 100 (50 for how much came down, full marks at 95%; 40 for leaving
  everything else alone; 10 for finishing in time) and paid: fee minus supplies minus
  damage. The fee is only paid once at least half the building is down. Grades S/A/B/C/D/F;
  each job unlocks with a C or B on the one before. Care and time points scale with how much is down, so walking away
  scores nothing. Spend the profit on tools in the shop, two upgrades each
  (+20% power apiece), and repairs: tools wear with use (a few % per minute in hand),
  and a worn tool hits up to 40% softer. Damaged cars, fences and neighbouring buildings are billed. While you're in
  debt only the small jobs (shed, garage) are offered. Progress is saved in the browser. At the start of a job, labels float over the building to knock
  down and over every protected car, fence and neighbouring building nearby (H shows them again).
- **Sandbox**: every tool, no clock, jump between buildings with T.

- Buildings: garden shed, garage, timber barn, two-storey farmhouse, grain silo, steel radio
  mast, warehouse, apartment block and a brick smokestack, each on its own lot along a street,
  plus cars and fences.
- Contracts: some jobs on the board come with a twist (rush job: less time, more pay; fussy
  client: damage billed double, more pay; scrap deal: scrap pays double). Steel, chrome and
  sheet metal you bring down are sold as scrap, in proportion to how much of the building is down.
  Damage to cars and fences is still counted.
- Tools, all handheld: sledgehammer, pry bar, cut-off saw, jackhammer, cutting torch and
  explosive charges. Each is strong on some materials and weak on others. (The excavators
  and crane were removed; a career save that owned one gets its price back.)
- Under the crosshair: what you're aiming at, a warning if it's protected (car, fence, a neighbour's
  building), and whether the tool in hand is good, slow or wrong for it. A "Look out above!"
  warning and a creak go off when something heavy is coming down near you.
- Settings (title screen or pause): graphics Auto/High/Low, look speed, volume. The first
  job shows a few tips; they can be turned back on in Settings.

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
| 1 to 6, mouse wheel | Sledgehammer, pry bar, cut-off saw, jackhammer, cutting torch, charges |
| Mouse | Look |
| Left mouse | Use the tool (see below) |
| F or right mouse | Detonate charges |
| W A S D | Walk |
| Shift / Space | Run / jump |
| T | Jump to the next building (also in the pause menu) |
| Esc | Pause |
| G | Toggle high / low graphics |
| F3 | Performance stats |

- **Sledgehammer**: hold to wind up, release to swing.
- **Charges**: click to stick one on whatever you aim at (up to 12, they ride along on
  falling pieces), F to set them all off one after another.
- **Pry bar**: quick blows, hold to keep going. Strips wood, glass, shingles and siding;
  next to useless on masonry and steel. Loose pieces get levered toward you.
- **Cut-off saw**: hold to cut a thin slot where you aim; sweep it across a wall or beam to
  slice it. Best on wood and sheet metal, slower on brick and concrete, slow on steel.
- **Jackhammer**: hold to drill. Fast through brick and concrete, short reach.
- **Cutting torch**: hold to melt steel beams, rings and sheet metal. Barely marks anything else.

On phones and tablets the game switches to touch controls by itself (force them on a
desktop with `?touch`): drag on the left half to move (push the stick all the way to run),
drag on the right half to look, the big button uses the current tool (SWING, PRY, CUT, DRILL, BURN, PLACE; you can drag it to aim
while holding), the red button detonates charges, **JUMP**
jumps, the tool bar at the top switches tools, and the pause button top left has the
building list.
Phones start on low graphics.

The sledgehammer is a flat picture drawn on a 2D canvas over the view
(`src/player/hammerSprite.ts`). A modelled hammer is rendered once at start-up, in its own
studio lighting, into 17 frames along the swing, with softened shading and an ink outline; play just picks a frame and moves it on
screen, so it looks solid but never touches or picks up light from the world.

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
