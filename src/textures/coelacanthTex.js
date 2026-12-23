import { bakeSurface } from './bake.js';
import { profileTexture, SCALE_ROWS, EYE } from '../scene/coelacanthProfile.js';
import { HEAD_GLSL } from '../scene/coelacanthHead.js';
import { RAY_GLSL } from '../scene/fins.js';
import { FISH_LENGTH as L } from '../config.js';

// Scales: laid like roof tiles, with each scale covering the one behind it.
// Returns x: distance from the rear edge, y: height (0-1), zw: random values per scale. center receives the scale center
const SCALES = /* glsl */ `
vec4 scales(vec2 q, float rows, out vec2 center){
  for(int k=N(2);k>=0;k--){
    float c = floor(q.x) - float(k);
    float off = mod(c, 2.) * .5;
    float r = floor(q.y - off);
    float dy = q.y - off - r - .5;
    vec2 id = hash2(vec2(c + 91., mod(r, rows)));
    float edge = c + 1.12 + .82*sqrt(max(0., 1. - 3.9*dy*dy)) + (id.x-.5)*.12;
    float d = edge - q.x;
    if(d > 0.){
      center = vec2(c + 1.2, r + off + .5);
      float side = 1. - 1.5*dy*dy;
      float h = (1. - d*.42) * side * smoothstep(-.02, .16, d);
      return vec4(d, h, id);
    }
  }
  center = q;
  return vec4(0., 0., .5, .5);
}
// White spots: dense, angular flecks about 1-3 scales in size. q is in scale units, per.y is the period around the body
float fleckLayer(vec2 q, vec2 per, float p, float seed){
  vec4 v = voronoi(q + seed, per, 1.);
  return smoothstep(.0,.05, p - v.z)*mix(.55,1.,smoothstep(.0,.07,v.y));
}
float flecks(vec2 q, vec2 per, float dens){
  vec2 w = vec2(gnoise(q*.75+7., per*.75), gnoise(q*.75+31., per*.75))*.42 + vec2(gnoise(q*3.+3., per*3.), gnoise(q*3.+17., per*3.))*.13;
  float cl = gnoise(q*vec2(.13,.125)+1.9, per*.125)*.10 + gnoise(q*.25+11., per*.25)*.14; // Variation in fleck density
  vec2 k = q+w;
  float a = fleckLayer(k*vec2(.98,.625), per*.625, dens + cl, 0.);
  float b = fleckLayer(k*vec2(1.65,1.), per, dens*.8 + cl*.8, 5.);
  float c = fleckLayer(k*vec2(2.3,1.5), per*1.5, dens*.45 + cl*.4, 9.);
  return max(a, max(b, c*.85));
}
vec3 skinBase(float n){ return mix(vec3(.034,.029,.056), vec3(.120,.106,.188), n); }
const vec3 PALE = vec3(.56,.575,.66);
`;

export function bakeBody(renderer) {
  const big = Math.min(4096, renderer.capabilities.maxTextureSize);
  return bakeSurface(renderer, {
    width: big,
    height: big / 2,
    customMeters: true,
    floatNormal: true,
    uniforms: { tProf: { value: profileTexture() } },
    glsl: /* glsl */ `
      uniform sampler2D tProf;
      const float ROWS = ${SCALE_ROWS.toFixed(1)};
      vec4 prof(float u, int row){
        float f = clamp(u,0.,1.)*1023.; int i = min(int(f), 1022);
        return mix(texelFetch(tProf, ivec2(i,row),0), texelFetch(tProf, ivec2(i+1,row),0), f-float(i));
      }
      vec2 metersAt(vec2 uv){ vec4 b = prof(uv.x,1); return vec2(b.w, max(b.x,.03)); }
      ${SCALES}
      ${HEAD_GLSL}
      float operX(float y){ return .268 - 5.2*(y+.018)*(y+.018); }
      float cheekX(float y){ return .169 - 6.8*(y+.018)*(y+.018); }
      float seg(vec2 p, vec2 a, vec2 b){ vec2 d=b-a; return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.)); }

      void surface(vec2 uv, inout Surf s){
        vec4 A = prof(uv.x,0), B = prof(uv.x,1);
        float th = uv.y*2.*PI - .5*PI;
        float x = A.x, yc = (A.y+A.z)*.5, ry = (A.y-A.z)*.5;
        float y = yc + ry*sin(th), z = A.w*cos(th);
        vec2 p = vec2(x,y);
        vec2 metric = vec2(B.z, uv.y*B.x); // m

        // ---- Body: overlapping scales with fine, rough lengthwise streaks ----
        vec2 q = vec2(B.y, uv.y*ROWS), ctr;
        vec4 sc = scales(q, ROWS, ctr);
        float ed = smoothstep(.0,.11,sc.x), expo = smoothstep(1.35,.15,sc.x);
        float dent = gnoise(q*vec2(2.2,14.), vec2(0.,ROWS*14.))*.6 + gnoise(q*vec2(6.,33.), vec2(0.,ROWS*33.))*.4;
        float mott = fbm(q*.25, vec2(0.,ROWS*.25), 5), grit = gnoise(q*vec2(11.,11.), vec2(0.,ROWS*11.));
        vec3 body = skinBase(sat(.40 + mott*.55 + (sc.z-.5)*.20 + dent*.42 + grit*.16));
        body = mix(body, body*vec3(1.28,1.10,.84), sat(gnoise(q*.125+4., vec2(0.,ROWS*.125))*.9)); // Brownish areas
        body += vec3(.075,.074,.112)*gauss(sc.x-.19,.085)*(.35+.65*sat(.5+dent));                  // Faint sheen along the scale edges
        float dens = .150 + .035*smoothstep(.45,.75,x) - .05*smoothstep(.06,.125,y);
        float bl = mix(flecks(q, vec2(0.,ROWS), dens), flecks(ctr, vec2(0.,ROWS), dens), .22);
        bl = smoothstep(.22,.72, bl + dent*.16 - (1.-ed)*.18);
        body = mix(body, PALE*(.84+.22*sc.w+.16*dent), bl*.93);
        body *= mix(.30,1.,ed)*mix(.80,1.06,smoothstep(1.3,.35,sc.x)); // Overlap shadow (keeps the scale outlines visible on the white spots)
        float belly = smoothstep(-.055,-.115,y)*smoothstep(.80,.5,x);
        body = mix(body, vec3(.215,.215,.285)*(.8+.5*mott+.2*dent), belly*.42);
        vec2 off = q - ctr; // Each scale is rounded and tilted slightly differently, so the reflections vary
        float hBody = sc.y*.00150 + expo*dent*.00022 + grit*.00006 - ed*off.y*off.y*.0011 + ed*((sc.z-.5)*off.x*.00055 + (sc.w-.5)*off.y*.00085);
        float rBody = .335 + .07*bl - .07*dent + (sc.w-.5)*.10 + (1.-ed)*.30 + grit*.03;
        float mBody = (.26 - .16*bl)*expo*ed;
        float llY = yc + .010 + .010*smoothstep(.2,.5,x);
        float ll = gauss(y-llY, .0012)*smoothstep(.27,.31,x), pore = smoothstep(.2,.45,abs(fract(q.x*.5)-.5));
        hBody -= ll*pore*.0005; body *= 1.-.35*ll*pore;

        // Distances from the mouth lines (computed on the head only)
        bool isHead = x < .2; float dm = 9., du = 9., df = 9., dc = 9., dr = 9., dj = 9., lo = 9., up = 9., my = 1.;
        if(isHead){ dm = dMOUTH(p); du = dUNDER(p); df = dUPPER(p); dc = dCHEEK(p); dr = dRIM(p); dj = dJAWL(p); lo = dLIPL(p); up = dLIPU(p); my = y - splitY(x); }
        float jawC = -.016 - .39*x;

        // ---- Head: thick skin without scales ----
        vec2 hq = vec2(metric.x*84., uv.y*64.); vec2 hp = vec2(0.,64.);
        float n1 = fbm(hq*vec2(.5,.5), hp*.5, 6), n2 = gnoise(hq*5., hp*5.), n3 = gnoise(hq*2., hp*2.);
        // Coordinates around the body converge at the snout tip, so switch to a planar projection from the front
        float tipK = smoothstep(.034,.010,x); vec2 tq = vec2(z, y)*147.;
        n1 = mix(n1, fbm(tq*.5, vec2(0.), 6), tipK); n2 = mix(n2, gnoise(tq*5., vec2(0.)), tipK); n3 = mix(n3, gnoise(tq*2., vec2(0.)), tipK);
        vec4 vc = voronoi(hq*3., hp*3., .95); float n4 = gnoise(hq*11., hp*11.)*(1.-tipK); vc = mix(vc, vec4(.4,.3,.5,.5), tipK);
        vec3 head = skinBase(sat(.44 + n1*.95 + n2*.20 + n4*.14 + (vc.z-.5)*.14));
        head = mix(head, head*vec3(1.35,1.18,.72), sat(.25+gnoise(hq*.25+2., hp*.25)*1.1)*.7);
        float hHead = n1*.0009 + n3*.00016 + smoothstep(.55,.15,vc.x)*.00020 + n2*.00010 + n4*.00005;
        float rHead = .50 + n3*.07;
        float xg = cheekX(y), ox = operX(y) + n1*.0025, inOp = smoothstep(xg-.002,xg+.004,x);
        // Pale rear half of the gill cover, and the white fibrous streaks spreading from it
        vec3 soft = vec3(.250,.250,.345)*(.85+.55*n1+.10*n2);
        float pale = inOp*smoothstep(-.062,-.012, x-ox + n1*.045 + smoothstep(.02,-.06,y)*.018);
        head = mix(head, soft, pale*.82);
        vec2 d0 = p - vec2(.182,.022); float r0 = length(d0), a0 = atan(d0.y,d0.x);
        float fib = smoothstep(.05,.40, gnoise(vec2(a0*5.5+n1*.8, r0*22.), vec2(0.)) + .25*gnoise(vec2(a0*15., r0*60.), vec2(0.)));
        float fibM = inOp*smoothstep(.003,.012,r0)*smoothstep(.074,.036,r0+n1*.020)*smoothstep(-.004,.010,d0.x-d0.y*.35);
        head = mix(head, skinBase(.30+n1*.5), fibM*.65);
        head = mix(head, PALE*.88, fib*fibM*.88);
        // Spots on the cheek and forehead
        float hb = flecks(hq*vec2(1.25,1.), hp, mix(.10,.17,smoothstep(.03,-.05,y)) - .14*smoothstep(.05,.0,x));
        hb *= 1.-tipK; hb = smoothstep(.25,.7,hb + n2*.15)*(1.-pale*.35)*(1.-fibM);
        hb *= 1.-.8*smoothstep(1.35,.9,min(lo,up));
        head = mix(head, PALE*(.86+.25*n1), hb*.9);
        // Olive tint around the eye, and the pale throat
        vec2 e0 = p-vec2(${EYE.x},${EYE.y}); float er = length(e0);
        head = mix(head, vec3(.175,.160,.105)*(.8+.7*n1), smoothstep(.052,.022,er+n1*.012)*.55*(1.-hb*.7));
        float throat = smoothstep(jawC+.004, jawC-.005, y+n1*.004)*smoothstep(.235,.17,x);
        head = mix(head, vec3(.29,.29,.32)*(.9+.3*n1), throat*.88);
        // Deep cheek groove and the wrinkles at the corner of the mouth
        float g = .75*gauss(x-xg,.0014)*smoothstep(-.070,-.052,y)*smoothstep(.062,.048,y);
        g = max(g, .70*gauss(df,.0010)); g = max(g, .55*gauss(dc,.0011)); g = max(g, .60*gauss(dj,.0012)); g = max(g, .65*gauss(du,.0011));
        g = max(g, .35*gauss(seg(p, vec2(.105,.047), vec2(.150,.070)), .0013));
        hHead -= g*.0019; head *= 1.-.62*sat(g);
        head = mix(head, PALE*.7, gauss(x-xg-.0045,.0022)*smoothstep(-.06,-.04,y)*smoothstep(.03,.0,y)*.55); // White along the edge of the groove
        float gul = gauss(z,.0016)*smoothstep(.03,.05,x)*smoothstep(.2,.17,x)*step(y,yc);
        hHead -= gul*.0018; head *= 1.-.45*gul;
        float holes = smoothstep(.0021,.0012, length((p-vec2(.0140,-.0010))*vec2(1.,1.3)));
        holes = max(holes, smoothstep(.0027,.0017, length((p-vec2(.0516,.0243))*vec2(1.,1.2))));
        holes = max(holes, smoothstep(.0027,.0017, length((p-vec2(.0535,.0098))*vec2(1.,1.2))));
        for(int i=0;i<N(8);i++){ float f=float(i);
          holes = max(holes, .7*smoothstep(.0014,.0007, length(p-vec2(.030+f*.016, -.0245-.0072*f)))); 
          holes = max(holes, .6*smoothstep(.0013,.0007, length(p-vec2(.090+f*.014, .056+.0046*f)))); }
        hHead -= holes*.0018; head = mix(head, vec3(.006,.006,.010), holes*.85);
        head *= mix(.42,1.,smoothstep(.0150,.0215,er));
        // Lips and folds: the lower lip bulges at the rear, and the upper jaw fold runs from below the snout to the corner of the mouth
        if(isHead){
          float lowM = smoothstep(1.12,.80,lo)*(my < 0. || x > .071 ? 1. : 0.), upM = smoothstep(1.10,.78,up)*step(0.,my);
          vec3 lipC = mix(vec3(.092,.088,.142), vec3(.285,.285,.360), sat(.40+n1*1.5+n3*.25));
          head = mix(head, lipC*mix(1.12,.80,smoothstep(.3,1.,lo)), lowM*.90);
          vec3 foldC = mix(vec3(.085,.078,.110), vec3(.255,.245,.235), sat(.42+n1*1.6+n3*.2));
          head = mix(head, foldC*mix(1.10,.78,smoothstep(.3,1.,up)), upM*.80*smoothstep(.004,.022,x));
          // Triangular hollow of brown skin behind the corner of the mouth, with a white rim below it
          vec2 pk = vec2(x-.089, y+.0268+.36*(x-.089));
          float pocket = exp(-pow(pk.x/.0125,2.)-pow(pk.y/.0046,2.));
          head = mix(head, vec3(.060,.045,.050)*(.8+.6*n1), pocket*.85);
          head = mix(head, PALE*.92, gauss(dr,.0014)*(.55+.6*sat(n1+.4))*(1.-lowM));
          float cut = gauss(dm,.0008)*smoothstep(.002,.009,x);
          head = mix(head, vec3(.012,.007,.010), cut);
          rHead = mix(rHead, .34, max(lowM,upM)*.6);
          g = max(g, pocket*.35);
        }

        // ---- Blend (edge of the soft membrane of the gill cover) ----
        float ramp = smoothstep(.060,.092,y);
        ox = mix(ox, .222 + (y-.07)*.25, ramp);
        float hm = 1.-smoothstep(ox-.0010, ox+.0010, x), hmS = 1.-smoothstep(ox-.012, ox+.012, x + n1*.02);
        hm = mix(hm, hmS, ramp);
        float flap = smoothstep(ox+.0095,ox+.0010,x)*(1.-hm)*(1.-ramp);
        s.albedo = mix(body, head, hm); s.albedo *= 1.-.68*flap;
        s.height = mix(hBody, hHead + .0010*(1.-ramp), hm)*smoothstep(.0005,.016,x);
        s.rough = mix(rBody, rHead, hm); s.metal = mix(mBody, .03, hm);
        s.ao = mix(mix(.62,1.,ed), 1.-.6*sat(g+holes), hm)*mix(1.,.4,gauss(dm,.0026)*hm*smoothstep(.002,.009,x))*(1.-.5*flap);
      }`,
  });
}

/** Fin atlas (2x2): 0 = lobed fin, 1 = first dorsal, 2 = caudal, 3 = terminal lobe. u: base to tip, v: trailing to leading edge */
export function bakeFins(renderer) {
  return bakeSurface(renderer, {
    width: 2048,
    height: 2048,
    repeat: false,
    meters: [0.56, 0.4],
    glsl: /* glsl */ `
      ${SCALES}
      ${RAY_GLSL}
      void surface(vec2 uv, inout Surf s){
        vec2 cell = floor(uv*2.); float kind = cell.x + cell.y*2.;
        vec2 l = fract(uv*2.);
        float a = l.x, b = l.y*2.-1.;
        vec2 seed = cell*31.7;
        float n = fbm(l*vec2(9.,7.)+seed, vec2(0), 5), fine = gnoise(l*vec2(150.,60.)+seed, vec2(0));

        // phi: fin ray coordinate (same formula as the geometry), inside: margin to the outline
        float phi = rayPhi(kind,a,b), inside, lobe = 0., spine = 0., base = 0.; vec2 lq = vec2(0);
        if(kind < .5 || kind > 2.5){
          bool tail = kind > 2.5;
          float c0 = tail ? 0. : .24*smoothstep(0.,.35,a); // The fleshy lobe runs closer to the leading edge
          float w = mix(tail ? .50 : .42, .95, smoothstep(.02,.50,a))*pow(max(0.,1.-pow(sat((a-.48)/.505),2.5)),.56);
          float le = tail ? .42 : .60, lw = (tail ? .34 : .33)*pow(max(0.,1.-pow(a/le,2.2)),.7);
          lobe = smoothstep(-.03,.05, lw - abs(b-c0) + n*.10);
          lq = vec2(a*23., b*7.5+40.);
          inside = (w - abs(b))*.8;
        } else if(kind < 1.5){ // First dorsal fin: 8 spines that open like a fan
          spine = 1.;
          float top = .97 - .20*pow(abs(b-.15),1.8), w = mix(.44,.98,smoothstep(0.,.75,a));
          inside = min((top-a)*1.1, (w-abs(b))*.8);
        } else {              // Upper and lower caudal lobes
          float t = b*.96+.04;
          inside = (.985*pow(max(0.,1.-pow(abs(t),3.4)),.60) - a)*.9;
          base = smoothstep(.34,.02,a+n*.22);
        }
        float id = floor(phi), f = fract(phi)-.5; vec2 h = hash2(vec2(id+200., kind)), h1 = hash2(vec2(floor(phi+.5)+300., kind));
        float ray = exp(-f*f*(spine>.5 ? 20. : 13.));
        float split = exp(-pow(abs(f)-.15,2.)*210.)*smoothstep(.40,.75,a);   // Fin rays branch near the tip

        // ---- Translucent edge ----
        // The membrane thins toward the edge and recedes between the rays, so only the fine ray tips stick out
        float outer = smoothstep(.10,.45,a);
        float recede = (spine>.5 ? .070 : .030)*(1.-ray) + .018*h.x + n*.022;
        float notch = step(.80,h1.y)*smoothstep(.50,.95,a)*smoothstep(.26,.47,abs(f));  // Occasional tears
        float mem = smoothstep(0.,.12, inside - recede*outer)*(1.-.92*notch)*mix(1., .80, smoothstep(.35,1.,a)*(1.-ray*.7));
        float thin = mix(13., 95., smoothstep(.13,.0,inside));
        float tipA = smoothstep(-.004,.050, inside - .034*h.y)*smoothstep(.22,.62,exp(-f*f*thin));
        s.alpha = max(max(mem, tipA*.90), smoothstep(.16,.06,a)*smoothstep(-.01,.04,inside));

        // Bluish purple membrane, and ray ridges that look pale in the light
        vec3 memC = mix(vec3(.072,.069,.142), vec3(.160,.155,.292), sat(.5+n));
        vec3 rc = mix(vec3(.170,.170,.300), vec3(.385,.395,.575), sat(.38+n*1.1+h.x*.35+a*.18));
        float rr = max(ray*.85, split*.75);
        s.albedo = mix(memC, rc, rr*(.78+.22*h.y))*(1.+fine*.12);
        s.albedo *= .90+.22*sat(.5+fbm(vec2(phi*.35, a*2.2)+seed, vec2(0), 3)*1.3);
        s.albedo = mix(s.albedo, vec3(.46,.475,.62), smoothstep(.11,.01,inside)*.42);     // Pale edge
        s.albedo = mix(s.albedo, skinBase(.5+n), smoothstep(.16,.02,a)*.6*(1.-base));    // The base takes on the body color
        float seg0 = smoothstep(.36,.48,abs(fract(a*34.+h.x*3.)-.5))*smoothstep(.2,.4,a)*(1.-spine); // Joints in the fin rays
        s.height = rr*.00050 - seg0*ray*.00016 + fine*.00006;
        s.rough = .46 - .06*ray; s.metal = 0.; s.ao = mix(.70,1.,rr);
        if(base > 0.){ // Spots continuing from the body
          float bf = flecks(vec2(b*17., a*9.)+seed*3., vec2(0.), .26);
          s.albedo = mix(s.albedo, skinBase(.45+n*.6), base*.8); s.albedo = mix(s.albedo, PALE*.9, bf*base*.85);
        }
        if(lobe > 0.){
          vec2 ctr; vec4 sc = scales(lq, 400., ctr);
          float ed = smoothstep(0.,.13,sc.x), dn = gnoise(lq*vec2(3.,14.), vec2(0.));
          vec3 c = skinBase(sat(.28+n*.6+(sc.z-.5)*.2+dn*.2))*mix(.55,1.,ed);
          float bs = smoothstep(.3,.7,flecks(lq*vec2(1.1,1.)+seed*5., vec2(0.), .20) - a*.45);
          c = mix(c, PALE*.9, bs*.9);
          s.albedo = mix(s.albedo, c, lobe); s.height = mix(s.height, .0010 + sc.y*.0007, lobe);
          s.rough = mix(s.rough, .54, lobe); s.ao = mix(s.ao, mix(.6,1.,ed), lobe); s.alpha = max(s.alpha, lobe);
        }
      }`,
  });
}

export function bakeEye(renderer) {
  return bakeSurface(renderer, {
    width: 512,
    height: 512,
    repeat: false,
    meters: [0.06, 0.06],
    glsl: /* glsl */ `
      // uv is a planar projection from the front of the pupil
      void surface(vec2 uv, inout Surf s){
        vec2 p = uv*2.-1.; float r = length(p), a = atan(p.y,p.x);
        float fib = fbm(vec2(a*6., r*5.), vec2(0.), 4), st = gnoise(vec2(a*30., r*3.), vec2(0.));
        float iris = smoothstep(.565,.585,r + fib*.008);
        vec3 ic = mix(vec3(.075,.082,.135), vec3(.200,.215,.330), sat(.5+fib+st*.3));
        ic = mix(ic, vec3(.200,.165,.085), smoothstep(.62,.585,r)*.8); ic *= mix(1.,.25,smoothstep(.72,.80,r)); // Golden inner edge and dark outer rim
        s.albedo = mix(vec3(.003,.005,.008), ic, iris);
        s.albedo = mix(s.albedo, vec3(.016,.015,.026), smoothstep(.84,.92,r));
        s.height = iris*(st*.0001 + .0003); s.rough = mix(.10,.32,iris); s.metal = 0.;
      }`,
  });
}
export const FISH_L = L;
