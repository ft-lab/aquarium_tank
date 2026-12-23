// Scene dimensions (in meters) and quality settings

export const TANK = {
  w: 8.0,
  d: 4.4,
  baseY: 0.62, // Top of the plinth = bottom of the tank
  waterTop: 3.6,
  glassTop: 3.8,
};

export const HALL = { w: 24, d: 21, h: 7.2, z: 1.5 };

export const FISH_LENGTH = 1.75;

const PRESETS = {
  low: { pixelRatio: 0.8, msaa: 2, shadow: 1024, volSteps: 18, volScale: 0.33, mirror: 0.35, dofTaps: 0, aoSamples: 10, aniso: 4, plants: 0.55, cave: 0.055 },
  medium: { pixelRatio: 1.0, msaa: 4, shadow: 2048, volSteps: 28, volScale: 0.5, mirror: 0.5, dofTaps: 36, aoSamples: 14, aniso: 8, plants: 0.8, cave: 0.042 },
  high: { pixelRatio: 1.5, msaa: 4, shadow: 2048, volSteps: 44, volScale: 0.5, mirror: 0.6, dofTaps: 56, aoSamples: 20, aniso: 16, plants: 1.0, cave: 0.034 },
};

const params = new URLSearchParams(location.search);
export const QUALITY_NAME = PRESETS[params.get('quality')] ? params.get('quality') : 'high';
export const QUALITY = PRESETS[QUALITY_NAME];
