# Usage Guide

How to run the aquarium, control the view, adjust the quality and build it for publishing.

## Requirements

- Node.js 20.19 or later in the 20.x line, or 22.12 or later
- A browser with WebGL 2, such as a current version of Chrome or Edge
- A dedicated GPU is recommended for the `high` setting

The scene has been tested only in Chrome on Windows with an NVIDIA RTX A5000.

## Run it locally

Install the dependencies once:

```shell
npm install
```

Start the development server:

```shell
npm run dev
```

Open http://localhost:5180 in your browser. Press `Ctrl+C` in the terminal to stop the server.

The first load takes about 30 seconds, because the textures are generated and the shaders compiled in your browser. Later loads take a few seconds. The wait returns after a browser cache reset, and may return after a graphics driver update.

## Controls

| Input | Action |
|---|---|
| Drag | Orbit around the tank |
| Mouse wheel | Move closer or farther away |
| Space | Turn the automatic camera on or off |
| F | Enter or leave full screen |
| H | Show or hide the on-screen text |

The automatic camera circles the tank slowly and follows the coelacanth. It stops when you drag or zoom, and starts again about 8 seconds after your last input. To keep your own view, press Space to turn it off.

The camera cannot enter the tank or leave the room.

## What to watch for

- The coelacanth takes about two minutes to swim one lap.
- On each lap it passes through the rock cave, slows down and rests for about 25 seconds with its first dorsal fin folded.
- Its mouth opens and closes about every 5 seconds, and occasionally opens wider.
- The small fish keep clear of the coelacanth and the rocks.

## Quality settings

Add `quality` to the URL to choose a preset:

- http://localhost:5180/?quality=low
- http://localhost:5180/?quality=medium
- http://localhost:5180/?quality=high (default)

| Setting | `low` | `medium` | `high` |
|---|---|---|---|
| Maximum pixel ratio | 0.8 | 1.0 | 1.5 |
| Antialiasing (MSAA) | 2x | 4x | 4x |
| Shadow map size | 1024 | 2048 | 2048 |
| Light shaft steps | 18 | 28 | 44 |
| Depth of field | Off | On | On |
| Plant and gravel density | 55% | 80% | 100% |

If frames take longer than about 27 ms on average, the scene also lowers its render resolution step by step, down to half. When frames become fast again, it raises the resolution back in steps, starting after about 6 seconds. If a higher resolution turns out to be too slow, it steps back down and waits longer before the next attempt.

If lowering the resolution does not help, for example because the browser limits the frame rate to save power, the scene restores the previous resolution.

The presets are defined in `src/config.js`.

## Build for publishing

Create the production files:

```shell
npm run build
```

The result is written to `dist/`. Check it locally:

```shell
npm run preview
```

Then open http://localhost:5181.

The build uses relative paths, so you can host the contents of `dist/` on any static web server, including in a subfolder. Opening `dist/index.html` directly from disk does not work, because browsers block JavaScript modules loaded that way.

### GitHub Pages

The workflow in `.github/workflows/deploy.yml` builds the scene and publishes it whenever you push to `main`. Set it up once:

1. On GitHub, open the repository's **Settings** and select **Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Push to `main`, or run the workflow by hand from the **Actions** tab.

The page appears at `https://<username>.github.io/<repository>/`. Quality presets work there too, for example `https://<username>.github.io/<repository>/?quality=low`.

If the first run fails because Pages was not turned on yet, finish step 2 and run the workflow again.

## Troubleshooting

### The loading screen stays for a long time

The first load can take 30 seconds or more, depending on your computer. If it does not finish within a few minutes, open the browser's developer console and look for errors.

### The scene is slow

Use `?quality=medium` or `?quality=low`, make the browser window smaller, and close other programs that use the GPU.

### "Could not display the scene with WebGL 2"

Check that hardware acceleration is turned on in your browser settings, then restart the browser. Browsers can also block WebGL temporarily after a graphics failure, and a restart clears that.

### "GPU rendering was interrupted"

The browser lost its connection to the GPU. Reload the page with `?quality=low`.

### Port 5180 is already in use

The development server stops with an error instead of choosing another port. Close the program using the port, or start the server on a different one:

```shell
npm run dev -- --port 5190
```
