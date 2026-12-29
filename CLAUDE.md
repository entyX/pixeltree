# Pixeltree

A local pixel-art tool for the owner's own games. The owner prompts Claude Code, Claude calls the local MCP server,
local models draw, and deterministic code enforces real pixels. No cloud generation, credits or API keys.

Status (2026-12-28): the Mac app and the Claude connection work, with Solstice (32 px sprites, ground tiles), RD Flow
(64 px sprites), klein (every other size, backgrounds, and all work from images: changes, new poses, combining) and Z-Image
(second choice for large pieces). PixelPyramid is being downloaded and has not been run yet. Speeds below are other people's numbers unless marked "measured here".

First game: a **side-scroller platformer with parallax**. The owner likes NEO TITAN and dark, nearly one-colour teal scenes
with thin rim light, layered haze, tiny bright lights and one warm area. That is a taste, not a default: **never build a
style into the app or the models**. Style lives in each project's art bible, style prompt and palette.

## How it is built

| File | Job |
|---|---|
| `engines.py` | The models. Add one here and the app, Claude and the benchmark all get it |
| `worker.py` | One model in its own process. Killing it cancels the job and frees its memory |
| `pixels.py` | Grid, palette, alpha and checks |
| `server.py` | Engine on `127.0.0.1:7788`: projects, one job at a time, library. Frees the model after 5 idle minutes, quits after 30 |
| `agent.py` | Turns a chat message into drawing jobs with `qwen3:4b-instruct` in Ollama, on this Mac. Code corrects its slips: see `settle` and `orders` |
| `app/create.js`, `editor.js`, `scene.js` | Chat (prompt bubble and conversation), pixel editor, stack and merge with parallax preview |
| `app/main.js`, `util.js`, `style.css` | Project tabs, library, side panel, shared parts, the look (white, glass, blossom scenery; the owner asked for this) |
| `app/lens.swift` | Real glass: swaps WebKit's backdrop blurs for the Mac's displacement and colour-split filters (not public API; without them the page keeps its blur). It reads the corner radius from CSS, so write `blur(Npx)` equal to `border-radius: Npx`. A test browser cannot show it |
| `app/main.swift`, `app/build.sh` | The Dock app around the page, and its build. Install by copying `build/Pixeltree.app` to `/Applications` |
| `mcp_server.py` | Claude's tools (user scope, name `pixeltree`). Starts the engine itself; the app can stay closed |
| `projects/<name>/` | `project.json` (art bible), `history.jsonl` (older bibles), `art/` (PNG, raw PNG, JSON record) |

The engine restarts itself when its code changes and it is idle; press Cmd+R in the app for page changes. Rebuilding the app makes macOS ask for Documents
access again. The app is chat first: new features should work by asking, not by adding buttons. Images are hidden, never deleted, and every edit is saved as
a new version. Tests: `test_server.py` (real engine, temporary library, 5 s) and `test_pixels.py`.

## Rules for Claude

1. **Never draw final art yourself** with SVG, canvas, ASCII or PIL shapes. That is the "AI slop" this project replaces.
   Generate with the local models. Code is for cleanup, palettes, rigging, layout and export.
2. **Look before you hand over.** Open each result at 1x and at 8x nearest-neighbour. Reject weak ones and say why.
3. Generate at least 4 candidates per still. Show the best and keep the rest.
4. Edit the smallest region that fixes the problem. Pixels outside the mask must stay identical.
5. Never overwrite a source or earlier version. Save prompt, model, seed, palette and parent with every asset.
6. Never use a cloud fallback, and never swap models silently.
7. Never claim a feature, speed or licence that has not been checked. Report failures plainly.
8. Tell the owner the size before any download over 1 GB.
9. Run one large model at a time: 24 GB is shared by macOS, the GPU and everything else.
10. All art is original. Other games set the quality level only: no copying their characters, sprites, maps or names,
    and no training on their art. The same goes for PixelLab: match capabilities, not its code, branding or interface.

## Machine

Apple M5 Pro, 20 GPU cores, 24 GB unified memory, about 464 GB free disk, macOS (Darwin 25.6).
`uv`, `node` and `ollama` are installed.
Homebrew, ffmpeg and Aseprite are missing.

## Quality bar

Reference level: NEO TITAN (idoz & phops, Steam app 2401440). Observed by eye in its public screenshots:

- **Value separation.** Dark, quiet, low-contrast floors in one or two hue families. Actors and threats are far brighter.
- **Small sprites, strong silhouettes.** A few large shapes, one or two bright accents, readable as a solid black shape.
- **Effects carry the energy.** Near-white cores, saturated edges, afterimages, hit flashes, chunky particles.
- **Texture in clusters.** Cracks, moss and stones are grouped shapes with empty space between them, not even noise.
- **Lighting looks engine-made.** Soft glow and coloured light seem to be added over the sprites at runtime. So export
  clean sprites, emissive masks and normal maps, and do bloom and lights in the game engine.

### Every export must pass (automatic)

- Exact requested size, one art pixel per image pixel.
- Alpha is only 0 or 255. Every opaque pixel is in the locked palette.
- Default colour budget: 8-16 at 32 px, 12-24 at 64 px, up to 32 at 128 px. These are our starting values; tune them.
- No unintended single-pixel specks and no holes in the outline.
- Animations: one palette, one canvas size, one grid offset, stable foot anchor, no size drift.

### Judged by eye

Silhouette, clear light direction, hue-shifted shadows, deliberate clusters, no pillow shading, sensible anatomy,
consistent outline style. The owner's blind pick is the final test.

## Models

### Default stack for 24 GB

| Job | Model | Download | Licence | Notes |
|---|---|---|---|---|
| Main stills | [Z-Image Turbo 6B, MLX Q4](https://huggingface.co/deepsweet/Z-Image-Turbo-6B-MLX-Q4) ([Q8](https://huggingface.co/deepsweet/Z-Image-Turbo-6B-MLX-Q8)) | 5.9 GB (11 GB) | Apache-2.0 | An optimised runtime reports 1024px in 21.8 s at 12.5 GB peak on a 16 GB M5 Air |
| Pixel style for it | [tarn59 pixel art LoRA](https://huggingface.co/tarn59/pixel_art_style_lora_z_image_turbo) | 0.17 GB | Apache-2.0 | Output still needs grid and palette enforcement |
| Edit, inpaint, rotate, references | [FLUX.2 klein 4B, MLX 6-bit](https://huggingface.co/mlx-community/FLUX.2-Klein-4B-6bit) ([4-bit](https://huggingface.co/mlx-community/FLUX.2-Klein-4B-4bit)) | 6.6 GB (4.6 GB) | Apache-2.0 | About 15 s per image reported on an M5 Pro 24 GB |
| Pixel style for it | [Limbicnation pixel LoRA](https://huggingface.co/Limbicnation/pixel-art-lora) | 0.33 GB | Apache-2.0 | Aimed at game sprites |
| Native 64x64 with alpha | [PixelPyramid v1.0](https://huggingface.co/ProbablyHumanAB/PixelPyramid) | 4.4 GB + Qwen3.5-4B encoder | Apache-2.0 | Palette control, 8-step LoRA. Mac speed unknown |
| Native 64x64 with alpha | [RD Flow 64, MLX port](https://huggingface.co/Ouinche/rd-flow-64-mlx) | 3.9 GB | Non-commercial model | 7-8 s on an M1 16 GB. See licence notes |
| Native 32x32 with alpha | [Solstice 62M](https://huggingface.co/ThalisAI/solstice-62m-pixel-art) | about 0.8 GB for one variant (full repo is 27 GB, do not clone it) | Apache-2.0; text encoder has Gemma terms | Items and small characters; tileset LoRA |
| Animation in-betweens | [LTX-2.5, MLX Q4](https://huggingface.co/Mrbizarro/ltx-2.5-mlx-q4) | 20.7 GB + text encoder | LTX community licence (paid above $10M revenue) | 5 s at 576p in 2 min 45 s reported on an M5 Pro 24 GB. Not trained on sprites |
| Background removal | [BiRefNet](https://huggingface.co/ZhengPeng7/BiRefNet) | 0.44 GB | MIT | Only for models without real alpha |

### Animation models to test

| Model | Why | Problem |
|---|---|---|
| [4-direction walk LoRA](https://huggingface.co/svntax-dev/pixel_spritesheet_4walk_small_lora_v1) for FLUX.2 klein **base** 4B | Draws a whole small walk sheet at once; 52 s reported on a 48 GB M5 Pro | Small characters only; author calls it a first attempt |
| [Wan 2.2 I2V 14B](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B) + [pixel-animate](https://huggingface.co/styly-agents/Wan2-2-pixel-animate), [pixel walk](https://huggingface.co/theamusing/wan2.2_pixel_walk_lora) or [attack](https://huggingface.co/Teluv/Wan_Video_Attack_Sprite_Animation) LoRA | The best sprite-specific motion training found | About 36 GB of files; 8-12 min per clip on a **48 GB** M5 Pro. May swap badly on 24 GB |
| [Wan 2.2 TI2V 5B, MLX Q8](https://huggingface.co/Anes1032/Wan2.2-TI2V-5B-mlx-q8) | Smaller Wan | 19.6 GB; card recommends 32 GB+. The sprite LoRAs are for 14B |
| [LTX-2.3 pixel LoRA](https://huggingface.co/OmerHagage/ltx2-ume-pixelart-lora) | Pixel look on LTX | Text-to-video, for LTX-2.3; not confirmed on 2.5 |
| [pixelsprite AnimGPT v3](https://huggingface.co/ihor-umanets/pixelsprite-animgpt-v3) | 39M params, 8 directions, 17 actions, keeps the sprite's palette | 32 px max. **CC BY-NC**, and its card flags commercial use of output. Study only |

### Checked, not in the default stack

| Model | Finding |
|---|---|
| [LiliPixel V1 190M](https://huggingface.co/Pinkstack/LiliPixel-V1-190M) | 16/32/64 px, about 1 GB, OpenMDW-1.1. No transparency at 64. Worth a benchmark slot |
| [Pixie P32](https://huggingface.co/EmilioSchwaiger/pixie-32) / [P50 (pixie-16)](https://huggingface.co/EmilioSchwaiger/pixie-16) | 66M, palette-indexed, real transparency, Apache-2.0. 32 and 16 px only |
| [Pixel Sprite Diffusion](https://huggingface.co/Hypersniper/pixel-sprite-diffusion) | ONNX, MIT, 16x16 only |
| [Sprite Diffusion](https://huggingface.co/Cyronius/sprite-diffusion) | 32x32, Apache-2.0, but takes eight categories, **not text prompts** |
| [Pixel DiT](https://huggingface.co/trkmnu/pixel-dit) | 58M, 64x64 RGB, CC BY 4.0. Its card admits weak detail following |
| [pixelsprite canvas v3](https://huggingface.co/ihor-umanets/pixelsprite-canvas-v3) | 16-32 px, CC BY-NC |
| [SDXL pixel-art-xl](https://huggingface.co/nerijs/pixel-art-xl) | Popular 2023 LoRA. Fallback only |
| FLUX.1 schnell | 12B, older than klein. Not researched further |
| Qwen-Image 2.1 | About 37 GB peak reported: too large here |
| [Qwen-Image-Edit-2511](https://huggingface.co/Qwen/Qwen-Image-Edit-2511) + [Multiple-Angles LoRA](https://huggingface.co/fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA) | Better rotations; about 31 GB of files. Try only if klein rotations fail |

### Licence notes

- RD Flow 64: the weights are non-commercial. Its licence gives you your images, including for commercial use, but they
  may not train any model. Never build a sold or hosted product on it.
- Do not train on outputs of RD Flow, PixelLab or any NC model. Re-read each licence before a commercial release.
- Open datasets if we ever train: [pixel-art-atlas-1.4m](https://huggingface.co/datasets/Angais/pixel-art-atlas-1.4m)
  (CC0, 16 px, synthetic) and [pixelart-172k](https://huggingface.co/datasets/azyg0s/pixelart-172k) (MIT, 32 px, synthetic).

### Measured here

**Solstice 62M, 32 px** (Turbo 20-step, Prism text encoder, GPU): 19 subjects x 4 seeds in 16 s, 1.5 GB peak, 76/76 pass
the pixel checks. The same seed gives different art on CPU and GPU; quality looked equal over 8 seeds each.
- Strong: robot, wizard, golem, slime, sword, rifle, shield, potion, chest, chair, rocks, hut, panel frame.
- Weak: unusual anatomy (scythe arms were missed or detached), thin parts (maces, tree fungus), capes against legs, health
  bars (it invents buttons and lettering).
- Tileset LoRA (CPU, about 2 min; much faster on the GPU): stone edges join well; moss came out noisy with faint tile lines.
- Style prompts steer sprites well. In ground tiles, words like "rim light" draw a bright line across every tile, so the
  style prompt is left out there. These are ground-to-ground tiles; platform edges against empty air are not covered yet.

**RD Flow 64, 64 px** (MLX, text encoder at 8-bit): 84 images at 0.8 s each, 4.9 GB peak, 84/84 pass the pixel checks.
Clearly better than Solstice; the default for sprites.
- Strong: scout, wizard, robot, golem boss, slime, rifle, shield, chest, chair, rocks, hut, panel frame, small dusk scenes.
- Weak: hands and held weapons (knight), thin glowing edges (sword), loose bits (tree fungus, one chair), the plant looked
  like a creature, health bars came out as plain slots. The automatic checks did not catch these: always look.

**Z-Image Turbo Q4 + pixel LoRA** (9 steps): about 20 s per image, 8.9 GB peak. Tried on about 15 images, not the full set.
- Strong: backdrops at 320x176, 128 px knight and golem, parallax layers once the style and palette are set.
- Keep the LoRA separate (`bake_lora=False`): baking it in pushed 14 GB to swap and lost part of it. Strength 0.8 beats 1.0.
- It draws pixels 4 to 5.5 screen pixels wide, so sizes over about 65,000 art pixels (640x352) give uneven pixels and are
  refused. Make 320x176 and scale it up in the game.
- Layers are cut from magenta, which tints pale edges pink. A locked palette removes the tint, so set one first. Flat areas can
  still show light speckle after palette locking. Layers do not loop sideways yet.

**FLUX.2 klein 4B, 6-bit** (4 steps): 64 px in 2 to 4 s, 320x180 or 128 px in 8 s, a change to an image 8.5 s, 7 to 8 GB peak.
Tried on about 30 images, not the full set.
- Strong: recolouring, adding objects, the same character running or from behind, putting one image's item into another's hand,
  matching items, backdrops and clean layers. Changes kept 84 to 90% of pixels identical; with a selected area, all outside it.
- Weak: about 1 in 4 combinations misses the point, new poses lose small details, and "blend" on a merged scene changes little.
- **Do not load the Limbicnation LoRA**: it turns every image into noise here. Klein draws good pixel art without it.
- New work is drawn at 8 screen pixels per art pixel (crisper), changes at 12 (truer colours). The backdrop is green instead of
  magenta when the art is pink or purple.

Sizes: anything from 8 px a side up to 65,536 art pixels in all (256x256, 320x180, 512x128). Under 32 px the models lose detail.

Commands: `bench/run.py ENGINE --ids a,b --seeds 4`, `bench/sheet.py OUT.png ENGINE --ids a,b --seeds 1,2`,
`test_pixels.py`, `fetch.py GROUP` (one resumable, checksum-verified download at a time). Run them with `.venv/bin/python`.

## How stills are made

1. Claude turns the request into a full art brief: subject, pose, view, silhouette, materials, light, palette, size.
   The native models were trained on long descriptions, so short prompts do badly.
2. Route: 32 px to Solstice; 64 px to PixelPyramid or RD Flow; other sizes or complex subjects to Z-Image + LoRA.
3. For Z-Image, apply the grid and palette **during** denoising, as described in [PAPify](https://arxiv.org/abs/2611.40102).
   We found no public code, so we write our own. The paper shows its biggest gains at coarse grids.
4. Recover the grid with [Pixel Art Fixer](https://github.com/Retro-Diffusion/pixel-art-fixer) (MIT), lock the palette,
   make alpha binary, remove specks.
5. Run the export checks, view the result, then fix local problems with klein inpainting or direct pixel edits.

## How animation is made

Do not ask a model for a finished sprite sheet and hope. Pick the cheapest method that works:

1. **Rig and pixel edits** for idle, bob, recoil, hover, capes, simple attacks. Cut the sprite into parts and move them on
   whole pixels. Identity and palette cannot drift. References: [ink-and-bones](https://github.com/sero-labs/ink-and-bones),
   [AI-Sprite-Animation](https://github.com/remynopse-del/AI-Sprite-Animation) (both MIT, both very new).
2. **Key poses** for attacks, jumps, hurt, death. Klein edits the approved sprite into 2-4 key poses; approve those first.
3. **Video in-betweens** for walks, runs and complex motion. Put the sprite on a flat key colour at a whole-number upscale,
   give LTX the start and end frames (the same frame for a loop), then pick 4-12 frames.
4. **Code** for particles, glows, trails, hit flashes and projectiles.

Every sequence then gets one shared grid, one locked palette, aligned feet and the export checks.

Lessons reported by [comfy-sprite-lab](https://github.com/themessie/comfy-sprite-lab):
- Choosing the right frames matters as much as generating them. Pick by stride and foot lift, not at even intervals.
- Front and back walks are the hardest. Start them from a mid-step pose, not a standing one.
- A magenta backdrop keys out better than grey.

Motion craft: strong anticipation and follow-through, uneven frame timing, a one-frame smear on fast hits, hold the impact
frame. Start with idle 4, walk 6-8, run 6-8, attack 5-8, hurt 2-3, death 6-10 frames.

## Everything that is not a character

Same quality bar and export checks. Models paint the material and mood; code guarantees anything that must line up.

| Asset | Route | Expect |
|---|---|---|
| Items, weapons, pickups, icons | Solstice (32 px), PixelPyramid or RD Flow (64 px). [Tiny Treasures LoRA](https://huggingface.co/sunnygirl0106/tiny-treasures-pixel-klein4b) (Apache-2.0, klein base) for a cute look only | Strongest category |
| Props, plants, rocks, buildings | Native models when small, Z-Image + LoRA when large | Strong |
| Terrain | [Solstice Tileset LoRA](https://huggingface.co/ThalisAI/solstice-tileset-lora) (Apache-2.0): two materials to a 16-tile, 32 px Wang set. Or Z-Image textures + our Wang-tile code | Good; edges checked by code on a random test map |
| Parallax backgrounds | Z-Image per layer: sky, far, mid, near. One palette, less contrast with distance. Fix the wrap seam by offsetting half a width and inpainting it with klein | Good; needs layer-by-layer art direction |
| GUI | Model paints one panel, button or frame material. Code cuts 9-slice corners and edges, mirrors them, builds hover/pressed/disabled states and bar fills | Good only as a hybrid. Never generate a whole GUI screen as one image |
| Text and fonts | Use a licensed pixel font. Do not generate lettering | Models are unreliable here |
| Effects | Code-driven particles first; LTX for smoke, fire, water reference motion | Medium |

Make one style sheet per game first (palette, light direction, outline rule, pixel scale) and use it for every asset.

## Claude connection (MCP)

Our server: Python, official [MCP SDK](https://github.com/modelcontextprotocol/python-sdk), stdio, running on this Mac.
Slow work returns a job ID; results return file paths, seed, model and check results.

Working: `list_projects`, `get_project`, `save_project`, `generate_art`, `get_job`, `cancel_job`, `list_art`, `view_art`,
`export_art`. `generate_art` takes `refs`, `change` and `region`. Next: 8 directions, animate, export a sheet, platform tiles.

Useful existing pieces, both with their own MCP server:
- [mlx-het-turbo](https://github.com/LiuTianjie/mlx-het-turbo) (Apache-2.0): Z-Image on low-memory Macs.
- [Phosphene](https://github.com/mrbizarro/Phosphene) (MIT): LTX-2.5 on Mac, start and end frames.

## Code and tools to build on

| Tool | Use | Licence |
|---|---|---|
| [mflux](https://github.com/filipstrand/mflux) | Runs Z-Image and FLUX.2 on MLX with LoRAs; also trains LoRAs | MIT |
| [ltx-2-mlx](https://github.com/dgrauet/ltx-2-mlx) | LTX on MLX, start/end frames, `--low-ram` | MIT (code only) |
| [mlx-video](https://github.com/Blaizzy/mlx-video) | Wan 2.2 on MLX with LoRAs | MIT |
| [pixel-bench](https://github.com/Retro-Diffusion/pixel-bench) | Tests grid recovery | MIT |
| [xprite-pixelate](https://github.com/rhinoc/xprite-pixelate) | Second grid-recovery option | MIT |
| [SpriteKiln](https://github.com/brunocpf/spritekiln) | 40 ComfyUI workflows, built on an M5 Pro 48 GB. Benchmark against it; copying code brings GPL | GPL-3.0 |
| [Solstice ComfyUI nodes](https://github.com/thalismind/comfyui-pixel-art-nodes) | Tilesets and palettes at 32 px | Apache-2.0 |
| [Lospec palettes](https://lospec.com/palette-list) | Palette library | Check each palette |

## PixelLab reference

Public docs: [API v2](https://api.pixellab.ai/v2/docs), [API v1](https://api.pixellab.ai/v1/docs),
[MCP](https://www.pixellab.ai/mcp), [workflows](https://www.pixellab.ai/docs/ways-to-use-pixellab),
[MCP repo](https://github.com/pixellab-code/pixellab-mcp). Its architecture and training data are not published.

| PixelLab capability | Our route | Confidence |
|---|---|---|
| Text to sprite, palettes, transparency | Native models, Z-Image + constraints | High |
| Image to pixel art, cleanup, colour reduction | PAPify-style pass, Pixel Art Fixer, code | High |
| Edit and inpaint | Klein + exact mask restore | High |
| Style reference | Klein with reference images; own LoRA later | Medium |
| 4 and 8 directions | Klein, mirror symmetric views, hand fixes | Medium |
| Tilesets | Solstice tileset LoRA; Z-Image textures + Wang-tile code | Medium |
| Text and skeleton animation | Rig, key poses, LTX | Medium to low |
| Equipment layers, UI, fonts, normal maps | Later | Not tested |

## Plan

The owner moved the app and the Claude connection to the front (2026-12-28). The quality tests below still decide which
models we keep.

1. **Benchmark stills.** 20 prompts, 4 seeds, every default still model. Record time, peak memory and check results.
   Pass: the owner picks our best result over their current art and PixelLab samples at least half the time, blind.
2. **App and MCP server.** Built. Pass: the owner prompts Claude in a new session and gets a checked sprite file.
3. **Characters.** Reference sheet, edits, 4 then 8 directions.
4. **Animation.** Uses the LTX copy already on disk. Idle, walk, attack on one approved character, comparing rig, klein sheet LoRA and LTX.
5. **Tilesets, effects, equipment, UI.**
6. **Pixel editor inside the app**, only if Claude plus an existing pixel editor is not enough.

Benchmark subjects (all original designs): armoured knight, robed wizard, hooded scout, small robot, insect creature,
large boss, slime, sword, energy rifle, shield, potion, chest, chair, twisted tree, rock cluster, stone hut, alien plant,
terrain set, parallax background, health bar and panel.

## Further reading

- [RD Flow 64 technical report](https://retrodiffusion.ai/blog/rd-flow-64-technical-report): why latent models blur pixels.
- [PixelBench](https://arxiv.org/abs/2611.20628): how well language models draw pixel art.
- [Directional sprite frames](https://arxiv.org/abs/2610.27253): in-betweening from only 280 training triplets.
- [24 GB Mac video timings](https://phosphene.video/benchmarks/24gb/): the vendor's own telemetry.
