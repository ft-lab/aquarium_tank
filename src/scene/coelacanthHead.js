// Line drawing of the grooves and folds on the head, measured from reference photos (not included). Points are [distance from snout, height above body axis] as fractions of total length.
// Both the geometry (relief) and the textures (GLSL) use these lines, so the relief and the markings stay aligned.

// Mouth line. It rises toward the back, passes over the bulge of the lower lip, then curves around behind it
const MOUTH = [[0, -0.0126], [0.02, -0.016], [0.04, -0.0194], [0.0488, -0.0176], [0.0545, -0.0148], [0.0631, -0.0148], [0.0712, -0.0188], [0.0757, -0.0258], [0.0728, -0.0312]];
// Crease just below the lower lip
const UNDER_LIP = [[0.0029, -0.018], [0.0201, -0.0246], [0.0401, -0.0275], [0.0545, -0.0298], [0.066, -0.0327], [0.0728, -0.0312]];
// Upper edge of the upper jaw fold: a deep crease from below the snout to behind the corner of the mouth
const UPPER_FOLD = [[0.0205, 0.003], [0.0344, 0.0002], [0.0488, -0.0032], [0.066, -0.0105], [0.0846, -0.0194], [0.1047, -0.0285]];
const CHEEK_FOLD = [[0.1047, -0.0285], [0.1205, -0.0356], [0.149, -0.0416]];
// White ridge along the lower side of the hollow at the corner of the mouth
const POCKET_RIM = [[0.111, -0.0312], [0.0889, -0.0338], [0.0746, -0.0378], [0.0545, -0.0352]];
// Long groove along the lower jaw. It passes under the preopercle and joins the cheek groove
const JAW = [[0.0344, -0.031], [0.0631, -0.0432], [0.0846, -0.0497], [0.1348, -0.0655], [0.158, -0.0685], [0.171, -0.056], [0.1685, -0.03]];
// Bulges: [x, y, radius, height]
const LOWER_LIP = [[0.003, -0.0155, 0.003, 0.002], [0.02, -0.0203, 0.0042, 0.0026], [0.04, -0.0236, 0.0044, 0.0034], [0.054, -0.0222, 0.0072, 0.0058], [0.0635, -0.0236, 0.0088, 0.0074], [0.0675, -0.0248, 0.0078, 0.007]];
const UPPER_LIP = [[0.004, -0.0055, 0.0075, 0.0016], [0.0215, -0.0068, 0.0075, 0.0024], [0.035, -0.0092, 0.0078, 0.0034], [0.0488, -0.0098, 0.0062, 0.0036], [0.061, -0.0112, 0.0046, 0.0036], [0.071, -0.0155, 0.0052, 0.004], [0.078, -0.0205, 0.0044, 0.003]];

function densify(pts, n) {
  // Smooth the polyline with a cubic Catmull-Rom spline
  const out = [], k = pts.length - 1, D = pts[0].length;
  for (let i = 0; i <= n; i++) {
    const f = (i / n) * k, s = Math.min(Math.floor(f), k - 1), t = f - s;
    const p = [pts[Math.max(s - 1, 0)], pts[s], pts[s + 1], pts[Math.min(s + 2, k)]];
    out.push(Array.from({ length: D }, (_, d) => 0.5 * (2 * p[1][d] + (p[2][d] - p[0][d]) * t + (2 * p[0][d] - 5 * p[1][d] + 4 * p[2][d] - p[3][d]) * t * t + (3 * p[1][d] - p[0][d] - 3 * p[2][d] + p[3][d]) * t * t * t)));
  }
  return out;
}
const L = {
  mouth: densify(MOUTH, 24), under: densify(UNDER_LIP, 12), upper: densify(UPPER_FOLD, 12), cheek: densify(CHEEK_FOLD, 5),
  rim: densify(POCKET_RIM, 9), jaw: densify(JAW, 18), lipL: densify(LOWER_LIP, 14), lipU: densify(UPPER_LIP, 14),
};

function dist(line, x, y) {
  let m = 9;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1], dx = bx - ax, dy = by - ay;
    const t = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0), 1);
    m = Math.min(m, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return m;
}
// A rounded bulge whose radius and height vary along the line
function bulge(line, x, y) {
  let m = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.min(Math.max(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy), 0), 1);
    const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) / (a[2] + (b[2] - a[2]) * t);
    if (d < 1.25) m = Math.max(m, (a[3] + (b[3] - a[3]) * t) * (d < 0.8 ? Math.sqrt(1 - d * d * 0.85) : Math.sqrt(1 - 0.544) * ((1.25 - d) / 0.45) ** 1.5));
  }
  return m;
}
const gauss = (x, w) => Math.exp(-(x * x) / (w * w));
const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// Height of the border between the upper and lower jaws. Behind the mouth line it runs through the hollow at the corner toward the jaw joint
const SPLIT = [...L.mouth.filter((p, i) => i < 21), [0.0757, -0.0262], [0.0889, -0.0282], [0.105, -0.0306], [0.1205, -0.0372], [0.16, -0.045]];
export function splitY(x) {
  for (let i = 0; i < SPLIT.length - 1; i++) if (x <= SPLIT[i + 1][0]) return SPLIT[i][1] + ((SPLIT[i + 1][1] - SPLIT[i][1]) * (x - SPLIT[i][0])) / Math.max(SPLIT[i + 1][0] - SPLIT[i][0], 1e-6);
  return SPLIT.at(-1)[1];
}

export const JAW_HINGE = [0.15, -0.036];
export const MOUTH_CORNER = 0.0755;
/**
 * Weight of the lower jaw bone, 0 to 1. side: +1 = upper lip, -1 = lower lip.
 * The lips separate completely at the front. Toward the corner both sides approach 0.5, so the skin stays connected
 */
export function jawWeight(x, y, side = 0) {
  if (x > 0.17) return 0;
  const w = 0.002 + 0.012 * ss(0.05, 0.13, x), off = side * w * (1 - ss(0.05, MOUTH_CORNER, x));
  return ss(w, -w, y - splitY(x) + off) * (1 - ss(0.098, 0.168, x));
}

/** Relief around the mouth (as a fraction of total length) */
export function mouthRelief(x, y) {
  if (x > 0.2 || y > 0.03) return 0;
  let d = Math.max(bulge(L.lipL, x, y) * (y < splitY(x) || x > 0.071 ? 1 : 0.0), bulge(L.lipU, x, y) * (y > splitY(x) ? 1 : 0));
  d -= 0.0022 * gauss(dist(L.under, x, y), 0.0015);
  d -= 0.0024 * gauss(dist(L.upper, x, y), 0.0013);
  d -= 0.0014 * gauss(dist(L.cheek, x, y), 0.0014);
  d -= 0.0022 * gauss(dist(L.jaw, x, y), 0.0017);
  d += 0.0018 * gauss(dist(L.rim, x, y), 0.0024);
  const px = x - 0.089, py = y + 0.0268 + 0.36 * px; // Hollow at the corner of the mouth
  d -= 0.0042 * Math.exp(-((px / 0.0115) ** 2) - (py / 0.0042) ** 2);
  d *= ss(0, 0.0075, x); // The normals converge at the snout tip, so fade the relief out there
  return d - 0.0042 * ss(0.001, 0.008, x) * gauss(dist(L.mouth, x, y), 0.0016); // The lip edges curl inward
}

const arr = (name, line) => `const vec2 ${name}[${line.length}] = vec2[${line.length}](${line.map((p) => `vec2(${p[0].toFixed(5)},${p[1].toFixed(5)})`).join(',')});
float d${name}(vec2 p){ float m = 9.; for(int i=0;i<N(${line.length - 1});i++){ vec2 a=${name}[i], d=${name}[i+1]-a, q=p-a; float t=clamp(dot(q,d)/dot(d,d),0.,1.); q-=d*t; m=min(m,dot(q,q)); } return sqrt(m); }`;
const lip = (name, line) => `const vec4 ${name}[${line.length}] = vec4[${line.length}](${line.map((p) => `vec4(${p.map((v) => v.toFixed(5)).join(',')})`).join(',')});
float d${name}(vec2 p){ float m = 9.; for(int i=0;i<N(${line.length - 1});i++){ vec4 a=${name}[i], b=${name}[i+1]; vec2 d=b.xy-a.xy, q=p-a.xy; float t=clamp(dot(q,d)/dot(d,d),0.,1.); m=min(m,length(q-d*t)/mix(a.z,b.z,t)); } return m; }`;
export const HEAD_GLSL = [arr('MOUTH', L.mouth), arr('UNDER', L.under), arr('UPPER', L.upper), arr('CHEEK', L.cheek), arr('RIM', L.rim), arr('JAWL', L.jaw), lip('LIPL', L.lipL), lip('LIPU', L.lipU), arr('SPLIT', SPLIT),
  `float splitY(float x){ for(int i=0;i<N(${SPLIT.length - 1});i++) if(x <= SPLIT[i+1].x) return mix(SPLIT[i].y, SPLIT[i+1].y, clamp((x-SPLIT[i].x)/max(SPLIT[i+1].x-SPLIT[i].x,1e-6),0.,1.)); return SPLIT[${SPLIT.length - 1}].y; }`].join('\n');
