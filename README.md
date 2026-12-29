# Pixeltree

Make original pixel art for your games by asking for it. Pixeltree runs on your Mac: local models draw, and code makes sure
the result is real pixel art, with exact sizes, hard edges and locked palettes. No cloud image service, credits or API keys.

![The start screen](docs/start.png)
![Asking for a character, then for the same character running](docs/chat.png)

- **Chat:** describe sprites, items, backdrops, parallax layers or ground tiles. Click images to change or combine them.
- **Edit:** a pixel editor, plus "change with words" for the whole image or a selected area.
- **Scene:** stack layers, preview the parallax, merge.
- **Projects:** each game keeps its own art style, palette and library. Every edit is a new version.
- **Claude:** Claude can use all of this from a chat, with the app closed.

It does not animate or draw 4 or 8 directions yet.

## Samples

Eight themes, all drawn by the local models on one Mac. Only the words changed: Pixeltree has no built-in style.

<table>
<tr><td><img src="docs/samples/blossom.png" alt="Spring shrine: a backdrop, a hero, a creature and an item in pixel art"><br><b>Spring shrine</b></td><td><img src="docs/samples/neon.png" alt="Neon city: a backdrop, a hero, a creature and an item in pixel art"><br><b>Neon city</b></td></tr>
<tr><td><img src="docs/samples/frost.png" alt="Frozen pass: a backdrop, a hero, a creature and an item in pixel art"><br><b>Frozen pass</b></td><td><img src="docs/samples/ember.png" alt="Volcano: a backdrop, a hero, a creature and an item in pixel art"><br><b>Volcano</b></td></tr>
<tr><td><img src="docs/samples/reef.png" alt="Sunken temple: a backdrop, a hero, a creature and an item in pixel art"><br><b>Sunken temple</b></td><td><img src="docs/samples/haunted.png" alt="Haunted forest: a backdrop, a hero, a creature and an item in pixel art"><br><b>Haunted forest</b></td></tr>
<tr><td><img src="docs/samples/dunes.png" alt="Desert oasis: a backdrop, a hero, a creature and an item in pixel art"><br><b>Desert oasis</b></td><td><img src="docs/samples/orbit.png" alt="Moon base: a backdrop, a hero, a creature and an item in pixel art"><br><b>Moon base</b></td></tr>
</table>

Backdrops are 320x180 from FLUX.2 klein, sprites 64x64 from RD Flow, shown 3x larger. No pixels were touched up by hand. Each is
the best of 3 or 4 versions, and the moon base needed a second prompt. The neon courier, for example, was:

> A courier in a dark hooded jacket with a glowing cyan visor, magenta stripes on the sleeves, heavy boots and a square backpack,
> full body, side view facing right

You may use the sample art under the MIT licence, except that RD Flow's licence does not allow its images (the sprites) to be used
to train models.

## What you need

- A Mac with Apple silicon. Built and tested on one machine only: M5 Pro, 24 GB memory, macOS 26.6. Less memory is untested.
- [uv](https://docs.astral.sh/uv/), Xcode command line tools (`xcode-select --install`) and [Ollama](https://ollama.com)
- About 16 GB of disk for all the models, or less if you skip some

## Set up

```sh
git clone https://github.com/entyX/pixeltree.git && cd pixeltree
uv venv --python 3.12 && uv pip install -r requirements.txt

.venv/bin/python fetch.py small    # Solstice, its text encoder and tiles, Z-Image pixel LoRA: 1 GB
.venv/bin/python fetch.py rdflow   # 3.6 GB
.venv/bin/python fetch.py klein    # 6.2 GB
.venv/bin/python fetch.py zimage   # 5.5 GB, optional
ollama pull qwen3:4b-instruct      # 2.5 GB, the chat assistant

zsh app/build.sh && cp -R build/Pixeltree.app /Applications/
```

Open Pixeltree from Applications. macOS asks once for access if the folder is in Documents. Keep the folder where it is: the
app points to it, so build again if you move it. To use a browser instead, run `.venv/bin/python server.py` and open
<http://127.0.0.1:7788>. Everything works there except the light-bending glass.

## Local models

The models are not part of this repository. `fetch.py` downloads them from Hugging Face and checks each large file's checksum.
**Each has its own licence, and the MIT licence here does not cover them.** Read them before you sell anything.

| Model | Used for | Size | Licence |
|---|---|---|---|
| [RD Flow 64, MLX](https://huggingface.co/Ouinche/rd-flow-64-mlx) | 64x64 sprites | 3.6 GB | **Non-commercial model.** Its [licence](https://huggingface.co/Retro-Diffusion/rd-flow-64/blob/main/LICENSE.md) lets you use your images, also commercially, but not to train models |
| [FLUX.2 klein 4B, MLX 6-bit](https://huggingface.co/mlx-community/FLUX.2-Klein-4B-6bit) | Every other size, backdrops, and all work from images: changes, poses, combining | 6.2 GB | Apache-2.0 |
| [Solstice 62M](https://huggingface.co/ThalisAI/solstice-62m-pixel-art) | 32x32 sprites | 0.5 GB | Apache-2.0 |
| [Solstice Prism](https://huggingface.co/ThalisAI/solstice-prism-60m-t5gemma2b) | Text encoder for Solstice | 0.3 GB | Gemma terms |
| [Solstice Tileset LoRA](https://huggingface.co/ThalisAI/solstice-tileset-lora) | Ground tiles | 9 MB | Apache-2.0 |
| [Z-Image Turbo 6B, MLX Q4](https://huggingface.co/deepsweet/Z-Image-Turbo-6B-MLX-Q4) | Optional second choice for large pieces | 5.5 GB | Apache-2.0 |
| [Pixel art LoRA for Z-Image](https://huggingface.co/tarn59/pixel_art_style_lora_z_image_turbo) | Pixel look for Z-Image | 0.2 GB | Apache-2.0 |
| [Qwen3 4B Instruct](https://ollama.com/library/qwen3) in Ollama | Turns chat messages into drawing jobs | 2.5 GB | Apache-2.0 |

You can start with only some of them: what a missing model would draw is refused with a message, never swapped silently.
Without Ollama, the chat draws your exact words. One image model is in memory at a time, up to about 9 GB.
[PixelPyramid](https://huggingface.co/ProbablyHumanAB/PixelPyramid) is in `fetch.py` but nothing uses it yet.

## Connect Claude

Pixeltree has an [MCP](https://modelcontextprotocol.io) server. It starts the engine by itself, so the app can stay closed.

**Claude Code**, from this folder:

```sh
claude mcp add pixeltree --scope user -- "$PWD/.venv/bin/python" "$PWD/mcp_server.py"
```

**Claude desktop app:** Settings, Developer, Edit Config, then add this with your own path and restart Claude:

```json
{
  "mcpServers": {
    "pixeltree": {
      "command": "/path/to/pixeltree/.venv/bin/python",
      "args": ["/path/to/pixeltree/mcp_server.py"]
    }
  }
}
```

Then ask, for example: *"Use pixeltree to make a mossy stone golem for my game, and show me the best one."* Claude can list and
set up projects, write their art style, generate, change and combine images, look at the results and export PNGs. The drawing
stays on your Mac, but images Claude looks at are sent to Claude.

## How it works

| File | Job |
|---|---|
| `server.py` | Local engine on `127.0.0.1:7788`: projects, job queue, library |
| `agent.py` | Chat message to drawing jobs, with the local language model |
| `engines.py`, `worker.py` | The image models, one at a time in their own process |
| `pixels.py` | Finds the grid, locks the palette, cuts out backgrounds, checks the result |
| `mcp_server.py` | Claude's tools |
| `app/` | The interface and the Mac app |

The glass in the Mac app (`app/lens.swift`) uses macOS filters that are not public API. Without them it falls back to a blur.

Tests: `.venv/bin/python test_pixels.py` and `.venv/bin/python test_server.py` (needs the `small` models).

## Licence

The code is [MIT](LICENSE). The models keep their own licences, listed above.
