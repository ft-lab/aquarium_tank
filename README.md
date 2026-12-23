# Coelacanth in an Aquarium

![A coelacanth swimming through a planted museum aquarium](docs/preview.jpg)

A real-time [three.js](https://threejs.org/) scene of a coelacanth cruising slowly through a large aquarium in a dimly lit museum. Everything is generated in code: the meshes, the textures and the animation. No model or image files are loaded.

This project was vibe-coded with Claude Opus 5.6: a person directed the work in conversation, and the model wrote the code and documentation.

**[View the live demo](https://ft-lab.github.io/aquarium_tank/)**

A computer with a dedicated GPU is recommended, and the first load takes about 30 seconds.

## Features

- **Coelacanth:** modelled on *Latimeria chalumnae*, with lobed fins, a three-lobed tail and overlapping scales. Its soft, translucent fins ripple, its jaw opens and closes, and it slows down to rest inside a rock cave.
- **Aquarium:** soil, individually placed gravel, rocks, driftwood, moss, swaying plants, bubbles and two schools of small fish. The glass is slightly dirty.
- **Lighting:** four shadow-casting spotlights, simulated caustics, volumetric light shafts and wavelength-dependent absorption in the water.
- **Rendering:** SSAO, depth of field, bloom, planar reflections and filmic tone mapping. Surfaces use diffuse, normal, roughness and metallic maps.

| Fins and scales | Soil and gravel |
|---|---|
| ![Close-up of the coelacanth](docs/preview_coelacanth.jpg) | ![Gravel, rocks and carpet plants](docs/preview_gravel.jpg) |

## Built with

- [three.js](https://threejs.org/) for WebGL rendering, with custom GLSL shaders for the water, caustics, textures and post-processing
- [Vite](https://vite.dev/) for the development server and the production build

## Getting started

You need Node.js (20.19 or later in the 20.x line, or 22.12 or later) and a browser with WebGL 2.

```shell
git clone https://github.com/ft-lab/aquarium_tank.git
cd aquarium_tank
npm install
npm run dev
```

Then open http://localhost:5180.

The first load takes about 30 seconds while the shaders compile. Later loads take a few seconds, because the browser caches the result.

## Controls

| Input | Action |
|---|---|
| Drag / mouse wheel | Orbit / zoom |
| Space | Turn the automatic camera on or off (it resumes about 8 seconds after your last input) |
| F | Full screen |
| H | Hide the on-screen text |

## Quality settings

The default is `high`. If the scene runs slowly, add `?quality=medium` or `?quality=low` to the URL. The render resolution also adjusts automatically: it drops when the frame rate is low and recovers when there is room.

On an NVIDIA RTX A5000, `high` runs at close to 60 fps at 1920×1080.

See the [usage guide](docs/usage.md) for the preset details, publishing steps and troubleshooting.

## Project structure

| Path | Contents |
|---|---|
| `src/scene/` | Coelacanth, small fish, plants, cave, gravel, tank, museum and lights |
| `src/textures/` | Procedural diffuse, normal, roughness and metallic maps |
| `src/render/` | Caustics, underwater materials, SSAO and post-processing |
| `docs/` | Documentation and preview images |
| `.github/workflows/deploy.yml` | Automatic build and deployment to GitHub Pages |

## Documentation

- [Usage guide](docs/usage.md): running, controls, quality settings, building and troubleshooting
- [Coelacanth research notes](docs/coelacanth.md): shape, movement and ecology, with sources

## License

Released under the [MIT License](LICENSE). three.js is also distributed under the MIT License.
