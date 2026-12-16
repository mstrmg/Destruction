# Embers of Wickhaven (RPG prototype)

A first-person voxel action RPG, a separate game from Wrecking Day that lives in this folder.
Same tech: TypeScript, three.js, Vite. No physics engine; the player and creatures collide
with the block grid directly.

The beacons of Wickhaven have gone cold and the Gloam (shadow creatures) came in with the
dusk. You are the new lamplighter: clear the Gloam around each beacon, light it, and the sky
brightens a step. Light the Meadow (east) and Ruin (west) beacons, then climb to the Summit
Beacon (north), which is guarded by the Gloam Warden.

- Combat: three-swing sword combo (the third swing is a heavy overhead), dodge dash with
  invulnerability, stamina for swings, sprinting and dodges.
- Creatures: crawlers (lunge), wisps (keep their distance and throw slow bolts you can dodge),
  and the Warden (ground slam, and a charge every third attack).
- Progress: XP and levels (more health and damage), embers dropped by the Gloam, Tobble's shop
  (tonics, sword whetstone x3, stamina charm), Keeper Maren's quest lines, saved in the browser.
  Fall and you wake at the last beacon you lit, a bit lighter in embers.
- Look: 0.5 m blocks with baked ambient occlusion, per-block roughness/metalness, image-based
  sky light, planar water reflections on High, bloom on lanterns, flames and crystals. The mood
  goes from violet dusk to clear afternoon as beacons are lit.

Controls: WASD move, Shift sprint, Space jump, click attack (hold-tap to chain), right-click or C
dodge, E talk / light / rest, Q tonic, Esc pause. On phones: left thumb moves (push far to run),
drag the right side to look, STRIKE / DODGE / JUMP / USE / POT buttons.

## Run it

From the repo root: `npm install`, then `npm run rpg` (dev server) or `npm run rpg:build`
(output in `rpg/dist/`).
