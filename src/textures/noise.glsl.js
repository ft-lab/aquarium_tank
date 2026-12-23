// GLSL noise for texture baking. Pass per to make the noise tile with that period (0 = not periodic).
export const NOISE = /* glsl */ `
#define PI 3.14159265359
// Loop limits go through a uniform to discourage the D3D compiler from unrolling every loop
uniform int uLoopCap;
#define N(n) min(n, uLoopCap)
uvec2 pcg2(uvec2 v){
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}
vec2 hash2(vec2 p){ return vec2(pcg2(uvec2(ivec2(floor(p)) + 32768))) / 4294967295.0; }
float hash1(vec2 p){ return hash2(p).x; }
vec2 wrapP(vec2 p, vec2 per){ return vec2(per.x > 0. ? mod(p.x, max(per.x,1.)) : p.x, per.y > 0. ? mod(p.y, max(per.y,1.)) : p.y); }

float gnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = p - i;
  vec2 u = f*f*f*(f*(f*6.-15.)+10.);
  float v[4];
  for(int k=0;k<4;k++){
    vec2 o = vec2(k & 1, k >> 1);
    float a = hash1(wrapP(i+o, per)) * 2. * PI;
    v[k] = dot(vec2(cos(a), sin(a)), f - o);
  }
  return mix(mix(v[0],v[1],u.x), mix(v[2],v[3],u.x), u.y) * 1.5;
}
float fbm(vec2 p, vec2 per, int oct){
  float s = 0., a = .5;
  for(int i=0;i<N(oct);i++){ s += a*gnoise(p + float(i)*17.0, per); p *= 2.; per *= 2.; a *= .5; }
  return s;
}
float ridged(vec2 p, vec2 per, int oct){
  float s = 0., a = .5;
  for(int i=0;i<N(oct);i++){ s += a*(1.-abs(gnoise(p + float(i)*11.0, per))*1.6); p *= 2.; per *= 2.; a *= .5; }
  return s;
}
// x: distance to the nearest point, y: gap to the second nearest (distance from the edge), zw: random values for the cell id
vec4 voronoi(vec2 p, vec2 per, float jit){
  vec2 i = floor(p), f = p - i;
  float d1 = 9., d2 = 9.; vec2 id = vec2(0);
  for(int y=-1;y<=N(1);y++) for(int x=-1;x<=N(1);x++){
    vec2 g = vec2(x,y);
    vec2 h = hash2(wrapP(i+g, per));
    vec2 r = g + .5 + (h-.5)*jit - f;
    float d = dot(r,r);
    if(d < d1){ d2 = d1; d1 = d; id = h; } else if(d < d2) d2 = d;
  }
  d1 = sqrt(d1); d2 = sqrt(d2);
  return vec4(d1, d2-d1, id);
}
float sat(float x){ return clamp(x,0.,1.); }
float gauss(float x, float w){ x /= w; return exp(-x*x); }
`;
