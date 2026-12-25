// PROJECT APEX v1.1 graphics pass — 11 techniques, all procedural (no external assets).
// v1.2 adds a second set of 11 (src/graphics2.ts + CSM here): detailed car,
// flake clearcoat, cube-camera reflections, POM, leaf translucency, cascaded
// shadow maps, ripple-sim water, smoke, heat haze, god rays, motion blur.
//  1 displacement-mapped cracked rock cliffs   2 recursive fractal sakura trees
//  3 alpha-masked leaf / fern / vine cards     4 procedural wood / bark / moss textures
//  5 PCSS soft shadows (shader-chunk patch)    6 GTAO ambient occlusion (post)
//  7 planar reflection pool (Reflector)        8 flow-map water (sea / stream / pool)
//  9 particles: mist, waterfall spray, petals 10 volumetric light shafts + haze
// 11 emissive lanterns + Unreal bloom (post)
// Heavy passes (GTAO, bloom, planar reflection, PCSS) run only on Ultra/High.
// Default is High on desktop, Medium on coarse-pointer/mobile. Physics untouched.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import {
  applyParallax, applyTranslucency, RippleSim, SmokeSystem, VelocityBuffer,
  createFinalEffects, VehicleState, sunDirViewUniform, sunTintUniform,
  flakeStrengthUniform, pomAmountUniform, translucencyUniform,
} from './graphics2';

export type Quality = 'Ultra' | 'High' | 'Medium' | 'Low';
export const QUALITIES: Quality[] = ['Ultra', 'High', 'Medium', 'Low'];
export interface StaticCollider { x: number; z: number; hx: number; hy: number; hz: number; yaw: number }

// Deterministic RNG so scenery/screenshots are stable between loads.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261225);
const rand = (lo: number, hi: number) => lo + rng() * (hi - lo);

// ---------- Procedural texture helpers (technique 4) ----------
function makeCanvas(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  return c;
}
function toTexture(c: HTMLCanvasElement, srgb = true, repeat = 1): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// Tileable value-noise fbm height field in [0,1].
function fbmField(size: number, cells: number, octaves: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1, total = 0, freq = cells;
  for (let o = 0; o < octaves; o++) {
    const grid = new Float32Array(freq * freq);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const gx = (x / size) * freq, gy = (y / size) * freq;
      const x0 = Math.floor(gx) % freq, y0 = Math.floor(gy) % freq;
      const x1 = (x0 + 1) % freq, y1 = (y0 + 1) % freq;
      let fx = gx - Math.floor(gx), fy = gy - Math.floor(gy);
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const v = grid[y0 * freq + x0] * (1 - fx) * (1 - fy) + grid[y0 * freq + x1] * fx * (1 - fy)
        + grid[y1 * freq + x0] * (1 - fx) * fy + grid[y1 * freq + x1] * fx * fy;
      out[y * size + x] += v * amp;
    }
    total += amp; amp *= 0.55; freq *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}
function heightCanvas(field: Float32Array, size: number, cracks: boolean): HTMLCanvasElement {
  return makeCanvas(size, (g) => {
    const img = g.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      // Ridged transform makes sharp rock crests; strata bands add sedimentary layers.
      const y = Math.floor(i / size);
      let h = 1 - Math.abs(field[i] * 2 - 1);
      h = h * 0.82 + 0.18 * (0.5 + 0.5 * Math.sin(y * 0.11 + field[i] * 6));
      const v = Math.round(THREE.MathUtils.clamp(h, 0, 1) * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    if (cracks) { // dark branching crack walks carved into the height map
      const r = mulberry32(777);
      g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineCap = 'round';
      for (let k = 0; k < 90; k++) {
        let x = r() * size, y = r() * size, ang = r() * Math.PI * 2;
        g.lineWidth = 1 + r() * 2.4; g.beginPath(); g.moveTo(x, y);
        const steps = 14 + Math.floor(r() * 26);
        for (let s = 0; s < steps; s++) {
          ang += (r() - 0.5) * 0.9;
          x += Math.cos(ang) * (4 + r() * 9); y += Math.sin(ang) * (4 + r() * 9);
          g.lineTo(x, y);
        }
        g.stroke();
      }
    }
  });
}
function normalCanvas(field: Float32Array, size: number, strength: number): HTMLCanvasElement {
  return makeCanvas(size, (g) => {
    const img = g.createImageData(size, size);
    const at = (x: number, y: number) => field[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
}

const TEX = 512;
const rockField = fbmField(TEX, 6, 5, 1234);
const rockHeightTex = toTexture(heightCanvas(rockField, TEX, true), false);
const rockNormalTex = toTexture(normalCanvas(rockField, TEX, 3.2), false);
const rockColorTex = toTexture(makeCanvas(TEX, (g, s) => {
  const img = g.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const y = Math.floor(i / s);
    const h = rockField[i];
    const strata = 0.5 + 0.5 * Math.sin(y * 0.11 + h * 6);
    const base = 0.27 + h * 0.42 + strata * 0.08;
    img.data[i * 4] = base * 255 * 0.98;         // warm grey-brown rock
    img.data[i * 4 + 1] = base * 255 * 0.9;
    img.data[i * 4 + 2] = base * 255 * 0.8;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const r = mulberry32(99); // moss staining in low, damp areas (technique 4: moss)
  for (let k = 0; k < 2600; k++) {
    const x = r() * s, y = s * 0.45 + r() * s * 0.55;
    g.fillStyle = `rgba(${40 + r() * 30},${95 + r() * 55},${38 + r() * 26},${0.12 + r() * 0.3})`;
    g.beginPath(); g.arc(x, y, 2 + r() * 9, 0, 7); g.fill();
  }
}));
const barkField = fbmField(256, 4, 4, 555);
const barkTex = toTexture(makeCanvas(256, (g, s) => {
  g.fillStyle = '#4a3828'; g.fillRect(0, 0, s, s);
  const r = mulberry32(31);
  for (let k = 0; k < 240; k++) { // vertical fissures
    const x = r() * s; g.strokeStyle = r() < 0.5 ? 'rgba(24,16,10,0.8)' : 'rgba(122,96,70,0.55)';
    g.lineWidth = 1 + r() * 3.4; g.beginPath(); g.moveTo(x, -6);
    let px = x;
    for (let y = 0; y <= s; y += 22) { px += (r() - 0.5) * 7; g.lineTo(px, y); }
    g.stroke();
  }
  for (let k = 0; k < 500; k++) { // moss flecks on bark
    g.fillStyle = `rgba(70,120,55,${0.1 + r() * 0.28})`;
    g.fillRect(r() * s, r() * s, 2 + r() * 5, 2 + r() * 5);
  }
}));
const barkBumpTex = toTexture(heightCanvas(barkField, 256, false), false);
const woodTex = toTexture(makeCanvas(256, (g, s) => {
  const r = mulberry32(2024);
  const planks = 4, ph = s / planks;
  for (let p = 0; p < planks; p++) {
    const tone = 0.82 + r() * 0.36;
    g.fillStyle = `rgb(${Math.round(146 * tone)},${Math.round(104 * tone)},${Math.round(66 * tone)})`;
    g.fillRect(0, p * ph, s, ph);
    for (let k = 0; k < 46; k++) { // grain lines following a sine wobble
      const y0 = p * ph + r() * ph;
      g.strokeStyle = `rgba(84,54,30,${0.16 + r() * 0.3})`; g.lineWidth = 0.8 + r() * 1.4;
      g.beginPath();
      for (let x = 0; x <= s; x += 10) g.lineTo(x, y0 + Math.sin(x * 0.045 + k) * 2.2);
      g.stroke();
    }
    g.fillStyle = 'rgba(30,18,10,0.9)'; g.fillRect(0, p * ph - 1.5, s, 3); // plank seam
  }
}));
const mossTex = toTexture(makeCanvas(256, (g, s) => {
  g.fillStyle = '#3d5c2e'; g.fillRect(0, 0, s, s);
  const r = mulberry32(808);
  for (let k = 0; k < 5200; k++) {
    const v = 60 + r() * 90;
    g.fillStyle = `rgb(${Math.round(v * 0.55)},${Math.round(v)},${Math.round(v * 0.42)})`;
    g.beginPath(); g.arc(r() * s, r() * s, 1 + r() * 4.5, 0, 7); g.fill();
  }
}), true, 3);

// Alpha-masked foliage cards (technique 3): transparent canvas, alphaTest cutout.
function blossomCard(pink: boolean): THREE.CanvasTexture {
  const c = makeCanvas(256, (g, s) => {
    const r = mulberry32(pink ? 4242 : 5151);
    for (let k = 0; k < 190; k++) {
      const ang = r() * Math.PI * 2, dist = Math.pow(r(), 0.6) * s * 0.44;
      const x = s / 2 + Math.cos(ang) * dist, y = s / 2 + Math.sin(ang) * dist * 0.86;
      const rad = 7 + r() * 15;
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2 + r();
        g.fillStyle = pink
          ? `rgba(${238 + r() * 17},${150 + r() * 55},${178 + r() * 45},0.96)`
          : `rgba(${44 + r() * 40},${104 + r() * 58},${42 + r() * 30},0.96)`;
        g.beginPath();
        g.ellipse(x + Math.cos(pa) * rad * 0.55, y + Math.sin(pa) * rad * 0.55, rad * 0.62, rad * 0.4, pa, 0, 7);
        g.fill();
      }
      g.fillStyle = pink ? 'rgba(255,236,244,0.95)' : 'rgba(140,190,90,0.9)';
      g.beginPath(); g.arc(x, y, rad * 0.26, 0, 7); g.fill();
    }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const fernTex = (() => {
  const c = makeCanvas(256, (g, s) => {
    const r = mulberry32(606);
    for (let f = 0; f < 9; f++) {
      const baseAng = -Math.PI / 2 + (f - 4) * 0.34;
      const len = s * (0.36 + r() * 0.16);
      for (let i = 0; i < 26; i++) {
        const t = i / 26;
        const x = s / 2 + Math.cos(baseAng) * len * t;
        const y = s * 0.98 + Math.sin(baseAng) * len * t + t * t * s * 0.1;
        const leaf = (1 - t) * 26 + 4;
        g.strokeStyle = `rgba(${38 + r() * 34},${104 + r() * 52},${40 + r() * 26},0.97)`;
        g.lineWidth = 3.2 - t * 1.8;
        for (const dir of [-1, 1]) {
          g.beginPath(); g.moveTo(x, y);
          g.lineTo(x + Math.cos(baseAng + dir * 1.05) * leaf, y + Math.sin(baseAng + dir * 1.05) * leaf * 0.72);
          g.stroke();
        }
      }
    }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
})();
const vineTex = (() => {
  const c = makeCanvas(256, (g, s) => {
    const r = mulberry32(707);
    for (let v = 0; v < 13; v++) {
      let x = (v / 12) * s + (r() - 0.5) * 12;
      const len = s * (0.55 + r() * 0.45);
      g.strokeStyle = 'rgba(52,84,40,0.95)'; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(x, 0);
      for (let y = 0; y < len; y += 16) { x += (r() - 0.5) * 14; g.lineTo(x, y); }
      g.stroke();
      for (let y = 12; y < len; y += 15) {
        const lx = x + (r() - 0.5) * 26;
        g.fillStyle = `rgba(${46 + r() * 42},${110 + r() * 54},${44 + r() * 28},0.97)`;
        g.beginPath(); g.ellipse(lx, y, 8 + r() * 7, 5 + r() * 4, r() * 3, 0, 7); g.fill();
      }
    }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
})();
const softDotTex = (() => {
  const c = makeCanvas(64, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, s, s);
  });
  return new THREE.CanvasTexture(c);
})();
// Flow map (technique 8): RG = flow direction, B = foam noise.
const flowMapTex = (() => {
  const size = 256, field = fbmField(size, 3, 3, 31337);
  const c = makeCanvas(size, (g) => {
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const ang = field[i] * Math.PI * 4 + Math.sin(x * 0.03) * 0.7;
      img.data[i * 4] = (Math.cos(ang) * 0.5 + 0.5) * 255;
      img.data[i * 4 + 1] = (Math.sin(ang) * 0.5 + 0.5) * 255;
      img.data[i * 4 + 2] = field[(i + 977) % (size * size)] * 255;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  return toTexture(c, false);
})();
const waterNoiseTex = toTexture(heightCanvas(fbmField(256, 5, 4, 2468), 256, false), false);

// ---------- Technique 5: PCSS soft shadows ----------
// Percentage-closer soft shadows: blocker search -> average blocker depth ->
// penumbra width grows with receiver/blocker distance -> variable-radius PCF.
// Implemented by patching three's shadowmap chunk; sun.shadow.radius is the
// search radius in shadow-map texels. Restored verbatim for Medium/Low.
const originalShadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
const PCSS_GLSL = `
	float pcssDepth( sampler2D shadowMap, vec2 uv ) {
		return unpackRGBAToDepth( texture2D( shadowMap, uv ) );
	}
	float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
		shadowCoord.xyz /= shadowCoord.w;
		shadowCoord.z += shadowBias;
		bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
		if ( ! inFrustum || shadowCoord.z > 1.0 ) return 1.0;
		vec2 texel = vec2( 1.0 ) / shadowMapSize;
		vec2 poisson[ 12 ];
		poisson[ 0 ] = vec2( -0.94, -0.40 ); poisson[ 1 ] = vec2( 0.94, 0.40 );
		poisson[ 2 ] = vec2( -0.09, -0.99 ); poisson[ 3 ] = vec2( 0.09, 0.99 );
		poisson[ 4 ] = vec2( -0.71, 0.71 );  poisson[ 5 ] = vec2( 0.71, -0.71 );
		poisson[ 6 ] = vec2( -0.99, 0.09 );  poisson[ 7 ] = vec2( 0.99, -0.09 );
		poisson[ 8 ] = vec2( -0.40, 0.94 );  poisson[ 9 ] = vec2( 0.40, -0.94 );
		poisson[ 10 ] = vec2( 0.0, 0.0 );    poisson[ 11 ] = vec2( 0.55, 0.55 );
		// 1) Blocker search
		float blockerSum = 0.0; float blockerCount = 0.0;
		for ( int i = 0; i < 12; i ++ ) {
			float d = pcssDepth( shadowMap, shadowCoord.xy + poisson[ i ] * texel * shadowRadius );
			if ( d < shadowCoord.z ) { blockerSum += d; blockerCount += 1.0; }
		}
		if ( blockerCount < 0.5 ) return 1.0;
		float avgBlocker = blockerSum / blockerCount;
		// 2) Penumbra estimate (900 ≈ shadow camera far / light-size scale for this scene)
		float penumbra = clamp( ( shadowCoord.z - avgBlocker ) * 900.0, 1.0, shadowRadius * 2.2 );
		// 3) Variable-radius PCF
		float shadow = 0.0;
		for ( int i = 0; i < 12; i ++ ) {
			shadow += texture2DCompare( shadowMap, shadowCoord.xy + poisson[ i ] * texel * penumbra, shadowCoord.z );
		}
		return shadow / 12.0;
	}
`;
function setPCSS(enabled: boolean, scene: THREE.Scene): void {
  THREE.ShaderChunk.shadowmap_pars_fragment = enabled
    ? originalShadowChunk.replace(/float getShadow\([\s\S]*?\n\t\}\n\tvec2 cubeToUV/, `${PCSS_GLSL}\tvec2 cubeToUV`)
    : originalShadowChunk;
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(m)) m.forEach((x) => { x.needsUpdate = true; });
    else if (m) m.needsUpdate = true;
  });
}

// ---------- Technique 8: flow-map water shader ----------
// Classic two-phase flow mapping: sample noise twice, advected along the flow
// map direction with phase offset, cross-faded so the pattern never visibly resets.
function flowWaterMaterial(deep: number, shallow: number, opacity: number, scale: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: opacity < 1,
    uniforms: {
      uTime: { value: 0 },
      uFlow: { value: flowMapTex },
      uNoise: { value: waterNoiseTex },
      uDeep: { value: new THREE.Color(deep) },
      uShallow: { value: new THREE.Color(shallow) },
      uOpacity: { value: opacity },
      uScale: { value: scale },
      uSunDir: { value: new THREE.Vector3(0.45, 0.8, 0.25).normalize() },
      uRipple: { value: null }, // v1.2 technique 7: GPU ripple heightfield
      uRippleStrength: { value: 0 },
      uPoolCentre: { value: new THREE.Vector2(215, -202) },
      uPoolSize: { value: new THREE.Vector2(68, 32) },
    },
    vertexShader: `
      varying vec3 vWorld; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime, uOpacity, uScale;
      uniform sampler2D uFlow, uNoise;
      uniform vec3 uDeep, uShallow, uSunDir;
      uniform sampler2D uRipple; uniform float uRippleStrength;
      uniform vec2 uPoolCentre, uPoolSize;
      varying vec3 vWorld; varying vec2 vUv;
      void main() {
        vec2 uv = vWorld.xz * uScale;
        vec3 flowTex = texture2D( uFlow, uv * 0.35 ).rgb;
        vec2 flow = ( flowTex.rg * 2.0 - 1.0 ) * 0.55 + vec2( 0.16, 0.05 );
        float phase0 = fract( uTime * 0.055 );
        float phase1 = fract( uTime * 0.055 + 0.5 );
        float blend = abs( phase0 * 2.0 - 1.0 );
        float n0 = texture2D( uNoise, uv - flow * phase0 ).r;
        float n1 = texture2D( uNoise, uv - flow * phase1 ).r;
        float n = mix( n0, n1, blend );
        float detail = texture2D( uNoise, uv * 3.7 - flow * uTime * 0.03 ).r;
        vec3 viewDir = normalize( cameraPosition - vWorld );
        vec3 surfNormal = vec3( 0.0, 1.0, 0.0 );
        if ( uRippleStrength > 0.001 ) {
          vec2 ruv = ( vWorld.xz - uPoolCentre ) / uPoolSize + 0.5;
          if ( all( greaterThan( ruv, vec2( 0.01 ) ) ) && all( lessThan( ruv, vec2( 0.99 ) ) ) ) {
            float e = 1.0 / 192.0;
            float hC = texture2D( uRipple, ruv ).r;
            float hX = texture2D( uRipple, ruv + vec2( e, 0.0 ) ).r;
            float hZ = texture2D( uRipple, ruv + vec2( 0.0, e ) ).r;
            surfNormal = normalize( vec3(
              ( hC - hX ) * uRippleStrength, 1.0, ( hC - hZ ) * uRippleStrength ) );
          }
        }
        float fresnel = pow( 1.0 - max( dot( viewDir, surfNormal ), 0.0 ), 2.4 );
        vec3 col = mix( uDeep, uShallow, smoothstep( 0.35, 0.85, n * 0.7 + detail * 0.45 ) );
        col = mix( col, vec3( 0.75, 0.87, 0.96 ), fresnel * 0.55 );
        float foam = smoothstep( 0.78, 0.95, n * 0.6 + detail * 0.55 + flowTex.b * 0.18 );
        col = mix( col, vec3( 0.96, 0.99, 1.0 ), foam * 0.5 );
        vec3 halfDir = normalize( viewDir + uSunDir );
        float spec = pow( max( dot( surfNormal, halfDir ), 0.0 ), 90.0 );
        col += spec * 0.35 * ( 0.5 + detail );
        gl_FragColor = vec4( col, uOpacity );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// ---------- Technique 2: recursive fractal trees ----------
// Branches are generated by recursion (each branch spawns 2-3 children with
// golden-angle-ish spread, tapering radius/length) and merged into one geometry
// per variant; branch tips are recorded for alpha-masked canopy cards.
interface FractalTree { geometry: THREE.BufferGeometry; tips: THREE.Vector3[] }
function buildFractalTree(seed: number, depth: number): FractalTree {
  const r = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const tips: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  function branch(origin: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, level: number): void {
    const end = origin.clone().addScaledVector(dir, length);
    const geo = new THREE.CylinderGeometry(Math.max(radius * 0.62, 0.02), radius, length, 5, 1, true);
    geo.translate(0, length / 2, 0);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
    geo.applyQuaternion(quat);
    geo.translate(origin.x, origin.y, origin.z);
    parts.push(geo);
    if (level >= depth || radius < 0.035) { tips.push(end); return; }
    const children = level === 0 ? 3 : (r() < 0.72 ? 2 : 3);
    for (let i = 0; i < children; i++) {
      const spread = 0.38 + r() * 0.42;
      const az = (i / children) * Math.PI * 2 + r() * 1.6;
      const axis = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const childDir = dir.clone().applyAxisAngle(axis, spread)
        .add(new THREE.Vector3(0, 0.32, 0)).normalize(); // upward phototropism bias
      branch(end, childDir, length * (0.68 + r() * 0.16), radius * (0.58 + r() * 0.14), level + 1);
    }
    if (level >= depth - 1) tips.push(end);
  }
  branch(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.06, 1, 0.03).normalize(), 2.6, 0.34, 0);
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return { geometry: merged, tips };
}

export interface GraphicsWorld {
  colliders: StaticCollider[];
  update(dt: number, t: number): void;
  setQuality(q: Quality): void;
  setTimeOfDay(idx: number): void; // 0 day, 1 sunset, 2 night
  render(): void;
  resize(w: number, h: number): void;
  state(): Record<string, unknown>;
  registerVehicle(group: THREE.Group, reflectiveMats: THREE.Material[]): void;
  setVehicleState(v: VehicleState): void;
}

export function buildGraphics(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  sun: THREE.DirectionalLight,
  samples: THREE.Vector3[],
): GraphicsWorld {
  const group = new THREE.Group();
  scene.add(group);
  // One shadow-map render per frame: the Reflector and GTAO passes re-render the
  // scene and must reuse it instead of re-rendering shadows each time.
  renderer.shadowMap.autoUpdate = false;
  const colliders: StaticCollider[] = [];
  const dummy = new THREE.Object3D();
  const POOL = new THREE.Vector3(215, 0, -202);

  // ---- Technique 1+4: displacement-mapped cracked cliffs, mossy boulders ----
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockColorTex, normalMap: rockNormalTex, normalScale: new THREE.Vector2(1.15, 1.15),
    displacementMap: rockHeightTex, displacementScale: 11, displacementBias: -5.5,
    roughness: 0.96, metalness: 0,
  });
  applyParallax(rockMat, rockHeightTex, 0.016); // v1.2 technique 4 (rock)
  const cliffDefs: { x: number; z: number; yaw: number; w: number; h: number }[] = [
    { x: -205, z: -226, yaw: 0, w: 270, h: 36 },          // south-west of start straight
    { x: 255, z: -228, yaw: 0, w: 270, h: 40 },           // south-east, waterfall cliff
    { x: 20, z: -338, yaw: 0, w: 240, h: 44 },            // behind skid pad
    { x: 478, z: 30, yaw: -Math.PI / 2, w: 300, h: 42 },  // east bend
    { x: -452, z: 10, yaw: Math.PI / 2, w: 300, h: 38 },  // west hairpin
    { x: 60, z: 300, yaw: Math.PI, w: 420, h: 34 },       // north, before the sea
  ];
  for (const c of cliffDefs) {
    const segX = Math.round(c.w / 1.6), segY = Math.round(c.h / 1.6);
    const geo = new THREE.PlaneGeometry(c.w, c.h, segX, segY);
    // Repeat rock detail along the wall; displacement reads the same UVs.
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (c.w / 46), uv.getY(i) * (c.h / 46));
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const ridge = fbmField(256, 5, 3, Math.round(c.x + c.z + 900));
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i), y = posAttr.getY(i);
      const t = (y + c.h / 2) / c.h; // 0 base -> 1 top
      const profile = 0.72 + ridge[Math.floor(((x + c.w / 2) / c.w) * 255)] * 0.55;
      posAttr.setY(i, -c.h / 2 + t * c.h * profile);
      posAttr.setZ(i, -t * t * 9); // lean the face back like a real cliff
    }
    geo.computeVertexNormals();
    const cliff = new THREE.Mesh(geo, rockMat);
    cliff.position.set(c.x, c.h / 2 - 2.5, c.z);
    cliff.rotation.y = c.yaw;
    cliff.castShadow = true; cliff.receiveShadow = true;
    group.add(cliff);
    colliders.push({ x: c.x, z: c.z, hx: c.w / 2, hy: 14, hz: 5, yaw: c.yaw });
    // Mossy skirt + displaced boulders at the base
    const fwd = new THREE.Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw));
    for (let i = 0; i < Math.round(c.w / 24); i++) {
      const along = -c.w / 2 + (i + rng()) * 24;
      const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
      const pos = new THREE.Vector3(c.x, 0, c.z).addScaledVector(side, along).addScaledVector(fwd, rand(2.5, 6.5));
      const r = rand(1.1, 3.1);
      const boulder = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 2),
        new THREE.MeshStandardMaterial({
          map: mossTex, normalMap: rockNormalTex, displacementMap: rockHeightTex,
          displacementScale: r * 0.34, displacementBias: -r * 0.17, roughness: 1,
        }),
      );
      boulder.position.set(pos.x, r * 0.42, pos.z);
      boulder.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      boulder.castShadow = true; boulder.receiveShadow = true;
      group.add(boulder);
    }
  }

  // ---- Technique 2+3: fractal sakura/green hero trees + alpha canopy cards ----
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkBumpTex, bumpScale: 0.6, roughness: 1 });
  const variants = [buildFractalTree(11, 5), buildFractalTree(23, 5), buildFractalTree(37, 5)];
  const cardTransforms: { pos: THREE.Vector3; scale: number; pink: boolean }[] = [];
  const sakuraSpots: THREE.Vector3[] = [];
  let heroCount = 0;
  for (let i = 0; i < samples.length; i += 15) {
    const p = samples[i];
    const q = samples[(i + 4) % samples.length];
    const tan = q.clone().sub(p).normalize();
    const side = new THREE.Vector3(-tan.z, 0, tan.x);
    const dir = (i / 15) % 2 === 0 ? 1 : -1;
    const pos = p.clone().addScaledVector(side, dir * rand(15.5, 24));
    if (pos.distanceTo(POOL) < 46) continue;
    if (Math.abs(pos.x - 20) < 68 && pos.z < -182) continue; // skid pad
    const variant = variants[heroCount % variants.length];
    const pink = heroCount % 3 !== 2;
    const scale = rand(1.15, 1.75);
    const yaw = rng() * Math.PI * 2;
    const tree = new THREE.Mesh(variant.geometry, barkMat);
    tree.position.copy(pos); tree.scale.setScalar(scale); tree.rotation.y = yaw;
    tree.castShadow = true; tree.receiveShadow = true;
    group.add(tree);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (const tip of variant.tips) {
      const local = tip.clone().multiplyScalar(scale);
      const world = new THREE.Vector3(
        pos.x + local.x * cos + local.z * sin,
        local.y,
        pos.z - local.x * sin + local.z * cos,
      );
      cardTransforms.push({ pos: world, scale: rand(3.4, 5.6) * scale, pink });
      if (rng() < 0.9) cardTransforms.push({ pos: world.clone().add(new THREE.Vector3(rand(-1.4, 1.4), rand(-0.7, 1), rand(-1.4, 1.4))), scale: rand(2.6, 4.4) * scale, pink });
    }
    if (pink) sakuraSpots.push(pos.clone());
    heroCount++;
  }
  function instancedCards(list: typeof cardTransforms, tex: THREE.Texture): THREE.InstancedMesh {
    const mat = new THREE.MeshStandardMaterial({
      map: tex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 1,
    });
    applyTranslucency(mat); // v1.2 technique 5: backlit leaf glow
    const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, Math.max(list.length, 1));
    list.forEach((c, i) => {
      dummy.position.copy(c.pos);
      dummy.rotation.set(rng() * 0.9 - 0.45, rng() * Math.PI, rng() * 0.9 - 0.45);
      dummy.scale.set(c.scale, c.scale * 0.82, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.castShadow = false; // alpha-cutout cards: shadow cost >> benefit
    inst.receiveShadow = true;
    group.add(inst);
    return inst;
  }
  const sakuraCards = instancedCards(cardTransforms.filter((c) => c.pink), blossomCard(true));
  const greenCards = instancedCards(cardTransforms.filter((c) => !c.pink), blossomCard(false));

  // Ferns + vines (technique 3)
  const fernSpots: { pos: THREE.Vector3; scale: number; pink: boolean }[] = [];
  for (let i = 0; i < 620; i++) {
    const p = samples[Math.floor(rng() * samples.length)];
    const a = rng() * Math.PI * 2, d = rand(10.5, 17);
    const pos = new THREE.Vector3(p.x + Math.cos(a) * d, 0.55, p.z + Math.sin(a) * d);
    if (pos.distanceTo(POOL) < 20 && rng() < 0.5) continue;
    fernSpots.push({ pos, scale: rand(1.7, 3.2), pink: false });
  }
  for (let i = 0; i < 90; i++) { // pool + cliff-base ferns
    const a = rng() * Math.PI * 2;
    fernSpots.push({ pos: new THREE.Vector3(POOL.x + Math.cos(a) * rand(30, 40), 0.55, POOL.z + Math.sin(a) * rand(15, 21)), scale: rand(1.2, 2.4), pink: false });
  }
  const ferns = instancedCards(fernSpots, fernTex);
  const vineSpots: { pos: THREE.Vector3; scale: number; pink: boolean }[] = [];
  for (let i = 0; i < 230; i++) {
    const c = cliffDefs[Math.floor(rng() * 3)]; // south cliffs face the track
    const x = c.x + rand(-c.w / 2 + 8, c.w / 2 - 8);
    if (Math.abs(x - POOL.x) < 9 && c.z > -300) continue; // keep waterfall clear
    vineSpots.push({ pos: new THREE.Vector3(x, rand(9, 24), c.z + rand(3.4, 5.2)), scale: rand(5, 10), pink: false });
  }
  const vines = instancedCards(vineSpots, vineTex);
  vines.castShadow = false;

  // ---- Technique 4+11: wooden torii + emissive lanterns ----
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: barkBumpTex, bumpScale: 0.25, roughness: 0.82 });
  const vermillion = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xd84a28, roughness: 0.7 });
  const start = samples[0];
  const startTan = samples[4].clone().sub(samples[0]).normalize();
  const torii = new THREE.Group();
  for (const sx of [-7.6, 7.6]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 8.6, 12), vermillion);
    pillar.position.set(sx, 4.3, 0); pillar.castShadow = true; torii.add(pillar);
  }
  const topBeam = new THREE.Mesh(new THREE.BoxGeometry(19.5, 0.85, 0.9), vermillion);
  topBeam.position.y = 8.9; topBeam.castShadow = true; torii.add(topBeam);
  const midBeam = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.55, 0.6), vermillion);
  midBeam.position.y = 6.9; torii.add(midBeam);
  const centrePost = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.2, 0.5), woodMat);
  centrePost.position.y = 7.9; torii.add(centrePost);
  torii.position.set(start.x, 0, start.z);
  torii.rotation.y = Math.atan2(startTan.x, startTan.z) + Math.PI / 2;
  group.add(torii);
  const toriiSide = new THREE.Vector3(-startTan.z, 0, startTan.x);
  for (const sx of [-7.6, 7.6]) {
    const p = start.clone().addScaledVector(toriiSide, sx);
    colliders.push({ x: p.x, z: p.z, hx: 0.55, hy: 4.3, hz: 0.55, yaw: 0 });
  }

  const lanternPosts: THREE.Matrix4[] = [];
  const lanternCores: THREE.Matrix4[] = [];
  const lanternLights: THREE.PointLight[] = [];
  for (let i = 0; i < samples.length; i += 18) {
    const p = samples[i];
    const q = samples[(i + 4) % samples.length];
    const tan = q.clone().sub(p).normalize();
    const side = new THREE.Vector3(-tan.z, 0, tan.x);
    for (const dir of [-1, 1]) {
      const pos = p.clone().addScaledVector(side, dir * 10.4);
      if (pos.distanceTo(POOL) < 24) continue;
      dummy.position.set(pos.x, 1.05, pos.z); dummy.rotation.set(0, rng() * 3, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); lanternPosts.push(dummy.matrix.clone());
      dummy.position.y = 2.45; dummy.updateMatrix(); lanternCores.push(dummy.matrix.clone());
    }
  }
  const postInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.19, 2.1, 8), woodMat, lanternPosts.length);
  lanternPosts.forEach((m, i) => postInst.setMatrixAt(i, m));
  postInst.castShadow = true; group.add(postInst);
  const capInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.62, 0.42, 4), woodMat, lanternPosts.length);
  lanternPosts.forEach((m, i) => {
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    dummy.position.set(p.x, 3.05, p.z); dummy.rotation.set(0, Math.PI / 4, 0); dummy.scale.set(1, 1, 1);
    dummy.updateMatrix(); capInst.setMatrixAt(i, dummy.matrix);
  });
  capInst.castShadow = true; group.add(capInst);
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xffd9a0, emissive: 0xffa63d, emissiveIntensity: 1.4, roughness: 0.4,
  });
  const coreInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.52, 0.68, 0.52), lanternMat, lanternCores.length);
  lanternCores.forEach((m, i) => coreInst.setMatrixAt(i, m));
  group.add(coreInst);
  for (let i = 0; i < 6; i++) { // a few real lights near the start straight / pool
    const p = samples[(i * 22) % samples.length];
    const light = new THREE.PointLight(0xffa63d, 0, 30, 1.8);
    light.position.set(p.x, 2.6, p.z);
    group.add(light); lanternLights.push(light);
  }

  // ---- Technique 7+8: planar-reflection pool, flow sea/stream, waterfall ----
  const reflector = new Reflector(new THREE.CircleGeometry(1, 48), {
    clipBias: 0.003, textureWidth: 1024, textureHeight: 1024, color: 0x9db8c4,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(POOL.x, 0.06, POOL.z);
  reflector.scale.set(34, 16, 1);
  group.add(reflector);
  const poolFlowMat = flowWaterMaterial(0x14425e, 0x3d8fa8, 0.42, 0.055);
  const poolFlow = new THREE.Mesh(new THREE.CircleGeometry(1, 48), poolFlowMat);
  poolFlow.rotation.x = -Math.PI / 2;
  poolFlow.position.set(POOL.x, 0.12, POOL.z);
  poolFlow.scale.set(34, 16, 1);
  group.add(poolFlow);
  const poolFallbackMat = flowWaterMaterial(0x14425e, 0x3d8fa8, 0.96, 0.055);
  const poolFallback = new THREE.Mesh(new THREE.CircleGeometry(1, 48), poolFallbackMat);
  poolFallback.rotation.x = -Math.PI / 2;
  poolFallback.position.set(POOL.x, 0.05, POOL.z);
  poolFallback.scale.set(34, 16, 1);
  poolFallback.visible = false;
  group.add(poolFallback);
  // Stone rim so the pool reads as a built mirror pond, not a decal
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.028, 8, 64),
    new THREE.MeshStandardMaterial({ map: mossTex, roughness: 1 }));
  rim.rotation.x = Math.PI / 2;
  rim.position.set(POOL.x, 0.16, POOL.z);
  rim.scale.set(34, 16, 6);
  rim.receiveShadow = true;
  group.add(rim);
  colliders.push({ x: POOL.x, z: POOL.z, hx: 30, hy: 0.35, hz: 13, yaw: 0 });

  const seaMat = flowWaterMaterial(0x0e3d63, 0x2e7ba6, 1, 0.012);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(2600, 760), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(0, -0.35, 830);
  group.add(sea);
  const streamMat = flowWaterMaterial(0x17506e, 0x4aa3b8, 0.92, 0.09);
  const stream = new THREE.Mesh(new THREE.PlaneGeometry(150, 5.5), streamMat);
  stream.rotation.x = -Math.PI / 2;
  stream.position.set(POOL.x + 92, 0.05, POOL.z - 13);
  group.add(stream);

  const waterfallMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uNoise: { value: waterNoiseTex } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime; uniform sampler2D uNoise; varying vec2 vUv;
      void main() {
        float streaks = texture2D( uNoise, vec2( vUv.x * 6.0, vUv.y * 1.6 + uTime * 0.55 ) ).r;
        float streaks2 = texture2D( uNoise, vec2( vUv.x * 13.0 + 0.37, vUv.y * 2.6 + uTime * 0.9 ) ).r;
        float edge = smoothstep( 0.0, 0.22, vUv.x ) * smoothstep( 1.0, 0.78, vUv.x );
        float body = smoothstep( 0.25, 0.85, streaks * 0.65 + streaks2 * 0.55 );
        vec3 col = mix( vec3( 0.55, 0.76, 0.88 ), vec3( 0.97, 1.0, 1.0 ), body );
        gl_FragColor = vec4( col, edge * ( 0.32 + body * 0.6 ) );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const waterfall = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 27, 1, 1), waterfallMat);
  waterfall.position.set(POOL.x, 13.2, POOL.z - 13.5);
  group.add(waterfall);

  // ---- Technique 10: volumetric light shafts + haze ----
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uStrength: { value: 0.16 }, uColor: { value: new THREE.Color(0xffe6b8) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime, uStrength; uniform vec3 uColor; varying vec2 vUv;
      void main() {
        float across = sin( vUv.x * 3.14159 );
        float along = smoothstep( 0.0, 0.35, vUv.y ) * smoothstep( 1.0, 0.45, vUv.y );
        float streak = 0.75 + 0.25 * sin( vUv.x * 22.0 + uTime * 0.14 );
        gl_FragColor = vec4( uColor, across * across * along * streak * uStrength );
      }`,
  });
  const shafts = new THREE.Group();
  for (let i = 0; i < 12; i++) {
    const w = rand(5, 13);
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(w, 52), shaftMat);
    const x = -300 + i * 52 + rand(-14, 14);
    shaft.position.set(x, 19, -196 + rand(-8, 10));
    shaft.rotation.set(0.18, rand(-0.25, 0.25), 0.62); // slanted along the sun direction
    shafts.add(shaft);
  }
  for (let i = 0; i < 5; i++) { // shafts through the north sakura line
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(rand(4, 8), 40), shaftMat);
    const p = samples[Math.floor(rand(0, samples.length))];
    shaft.position.set(p.x + rand(-16, 16), 15, p.z + rand(-16, 16));
    shaft.rotation.set(0.15, rng() * 3, 0.58);
    shafts.add(shaft);
  }
  group.add(shafts);

  // ---- Technique 9: particles — mist, waterfall spray, sakura petals ----
  function makePoints(count: number, size: number, color: number, opacity: number): THREE.Points {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const mat = new THREE.PointsMaterial({
      size, map: softDotTex, color, transparent: true, opacity,
      depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);
    return pts;
  }
  const MIST_N = 300, SPRAY_N = 650, PETAL_N = 1100;
  const mist = makePoints(MIST_N, 15, 0xeaf4fb, 0.13);
  const mistSeed = new Float32Array(MIST_N * 4);
  for (let i = 0; i < MIST_N; i++) {
    const zone = rng();
    const cx = zone < 0.45 ? POOL.x + rand(-46, 46) : zone < 0.8 ? rand(-340, 380) : rand(-420, 420);
    const cz = zone < 0.45 ? POOL.z + rand(-24, 24) : zone < 0.8 ? rand(-224, -188) : rand(380, 520);
    mistSeed.set([cx, rand(0.6, 5.5), cz, rng() * 10], i * 4);
  }
  const spray = makePoints(SPRAY_N, 0.55, 0xf2fbff, 0.85);
  const sprayVel = new Float32Array(SPRAY_N * 3);
  const sprayLife = new Float32Array(SPRAY_N);
  const sprayPos = spray.geometry.attributes.position as THREE.BufferAttribute;
  function resetSpray(i: number, randomAge = false): void {
    sprayPos.setXYZ(i, POOL.x + rand(-3.4, 3.4), rand(0.2, 1.2), POOL.z - 13 + rand(-1.6, 1.6));
    sprayVel.set([rand(-1.6, 1.6), rand(2.2, 6.4), rand(0.4, 2.6)], i * 3);
    sprayLife[i] = randomAge ? rng() * 1.4 : 0;
  }
  for (let i = 0; i < SPRAY_N; i++) resetSpray(i, true);
  const petals = makePoints(PETAL_N, 0.42, 0xf6b9cb, 0.95);
  const petalSeed = new Float32Array(PETAL_N * 4);
  const petalPos = petals.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < PETAL_N; i++) {
    const spot = sakuraSpots.length ? sakuraSpots[Math.floor(rng() * sakuraSpots.length)] : new THREE.Vector3(0, 0, -160);
    petalSeed.set([spot.x + rand(-9, 9), rand(1, 11), spot.z + rand(-9, 9), rng() * 10], i * 4);
  }

  // ---- Techniques 6+11: post chain (GTAO + bloom), Ultra/High only ----
  const composerTarget = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
    type: THREE.HalfFloatType, samples: 4,
  });
  const composer = new EffectComposer(renderer, composerTarget);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  gtao.updateGtaoMaterial({
    radius: 2.4, distanceExponent: 1, thickness: 1.2, scale: 1, samples: 16,
    distanceFallOff: 1, screenSpaceRadius: false,
  });
  gtao.blendIntensity = 0.78;
  composer.addPass(gtao);
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.32, 0.55, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ================= v1.2 systems (techniques 3,6,7,8,9,10,11) =================
  // Technique 6: cascaded shadow maps (three.js CSM example, MIT). Three
  // cascades out to 420 m replace the single sun shadow map on Ultra/High;
  // the PCSS chunk patch above still applies per cascade. The original sun
  // light is hidden while CSM is active (its colour/intensity are mirrored).
  const SUN_DIR = new THREE.Vector3(180, 260, 90).normalize(); // direction TO sun
  const csm = new CSM({
    camera, parent: scene, cascades: 3, maxFar: 420, mode: 'practical',
    shadowMapSize: 2048, shadowBias: -0.00018,
    lightDirection: SUN_DIR.clone().negate(),
    lightIntensity: sun.intensity, lightNear: 1, lightFar: 1000, lightMargin: 170,
  });
  csm.fade = true; // blend cascade boundaries
  csm.lights.forEach((l) => { l.visible = false; l.shadow.radius = 6; });
  let csmActive = false;
  function syncCsmMaterials(): void {
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
        if (!mat.userData.apexCsmSetup) {
          const prev = mat.onBeforeCompile;
          const patchKey = (mat.userData.apexPatchKey as string) || 'plain';
          csm.setupMaterial(mat); // sets USE_CSM defines + its onBeforeCompile
          const csmCompile = mat.onBeforeCompile;
          mat.onBeforeCompile = (shader, rendererArg) => {
            if (prev) prev.call(mat, shader, rendererArg); // flake/POM/translucency first
            csmCompile.call(mat, shader, rendererArg);
          };
          mat.customProgramCacheKey = () => `${patchKey}|csm${csmActive ? 1 : 0}`;
          mat.userData.apexCsmSetup = true;
          mat.userData.apexPatchKey = patchKey;
        }
        const defines = (mat.defines || {}) as Record<string, unknown>;
        const has = 'USE_CSM' in defines;
        if (csmActive && !has) {
          defines.USE_CSM = 1; defines.CSM_CASCADES = 3;
          if (csm.fade) defines.CSM_FADE = '';
          mat.defines = defines as Record<string, string | number | boolean>;
          mat.needsUpdate = true;
        } else if (!csmActive && has) {
          delete defines.USE_CSM; delete defines.CSM_CASCADES; delete defines.CSM_FADE;
          mat.needsUpdate = true;
        }
      }
    });
  }

  // Technique 3: dynamic reflections — cube camera at the player car,
  // re-rendered every few frames on Ultra/High, fed to paint/glass/chrome.
  const cubeRT = new THREE.WebGLCubeRenderTarget(192, {
    type: THREE.HalfFloatType, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.6, 900, cubeRT);
  scene.add(cubeCam);
  let vehicleGroup: THREE.Group | null = null;
  let reflectiveMats: THREE.MeshStandardMaterial[] = [];
  let vehicleState: VehicleState | null = null;
  let frameCount = 0;

  // Technique 7: ripple simulation for the pool.
  const ripple = new RippleSim(192);
  for (const m of [poolFlowMat, poolFallbackMat]) {
    (m.uniforms.uRipple as { value: THREE.Texture | null }).value = ripple.texture;
  }
  // Technique 8: smoke. Techniques 9+10+11: final pass + velocity buffer.
  const smoke = new SmokeSystem(softDotTex);
  group.add(smoke.points);
  const velocity = new VelocityBuffer();
  velocity.setSize(innerWidth, innerHeight);
  const finalFx = createFinalEffects(velocity.texture);
  composer.addPass(finalFx.pass); // after bloom; OutputPass was added before,
  // so move OutputPass to the end:
  composer.passes.splice(composer.passes.indexOf(finalFx.pass), 1);
  composer.passes.push(finalFx.pass);
  const outputPass = composer.passes.find((pp) => pp instanceof OutputPass)!;
  composer.passes.splice(composer.passes.indexOf(outputPass), 1);
  composer.passes.push(outputPass);

  let quality: Quality = 'High';
  let timeIdx = 0;
  const fullCounts = {
    sakura: sakuraCards.count, green: greenCards.count,
    ferns: ferns.count, vines: vines.count,
  };
  function applyQuality(q: Quality): void {
    quality = q;
    const heavy = q === 'Ultra' || q === 'High';
    renderer.setPixelRatio(q === 'Ultra' ? Math.min(devicePixelRatio, 2)
      : q === 'High' ? Math.min(devicePixelRatio, 1.5)
      : q === 'Medium' ? 1.25 : 1);
    renderer.setSize(innerWidth, innerHeight);
    renderer.shadowMap.enabled = q !== 'Low';
    renderer.shadowMap.type = heavy ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap; // PCSS patches the PCF branch
    const shadowSize = q === 'Ultra' ? 4096 : q === 'High' ? 2048 : 1024;
    if (sun.shadow.mapSize.x !== shadowSize) {
      sun.shadow.mapSize.set(shadowSize, shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    sun.shadow.radius = q === 'Ultra' ? 15 : 10; // PCSS blocker-search radius (texels)
    setPCSS(heavy, scene);
    // v1.2 gating: everything heavy is Ultra/High only (mobile-safe default).
    csmActive = heavy;
    sun.visible = !heavy;
    const cascadeSize = q === 'Ultra' ? 2048 : 1536;
    csm.shadowMapSize = cascadeSize;
    csm.lights.forEach((l) => {
      l.visible = heavy;
      l.shadow.radius = q === 'Ultra' ? 7 : 5;
      if (l.shadow.mapSize.x !== cascadeSize) {
        l.shadow.mapSize.set(cascadeSize, cascadeSize);
        if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; }
      }
    });
    syncCsmMaterials();
    pomAmountUniform.value = heavy ? 1 : 0;
    flakeStrengthUniform.value = heavy ? 1 : 0.55; // paint glints are cheap; keep some
    translucencyUniform.value = heavy ? [0.85, 1.15, 0.06][timeIdx] : 0;
    for (const m of [poolFlowMat, poolFallbackMat]) {
      (m.uniforms.uRippleStrength as { value: number }).value = heavy ? 26 : 0;
    }
    finalFx.pass.enabled = heavy;
    (finalFx.uniforms.uBlurStrength as { value: number }).value = heavy ? 1.5 : 0;
    for (const m of reflectiveMats) {
      m.envMap = heavy ? cubeRT.texture : null; // fall back to scene IBL below High
      m.needsUpdate = true;
    }
    smoke.setScale(innerHeight * renderer.getPixelRatio());
    gtao.enabled = heavy;
    bloom.enabled = heavy;
    reflector.visible = heavy;
    poolFallback.visible = !heavy;
    poolFlow.visible = heavy; // flow sheen over the mirror; fallback disc carries flow alone below High
    shafts.visible = q !== 'Low';
    const frac = q === 'Ultra' ? 1 : q === 'High' ? 0.8 : q === 'Medium' ? 0.5 : 0.28;
    sakuraCards.count = Math.floor(fullCounts.sakura * frac);
    greenCards.count = Math.floor(fullCounts.green * frac);
    ferns.count = Math.floor(fullCounts.ferns * frac);
    vines.count = Math.floor(fullCounts.vines * frac);
    mist.geometry.setDrawRange(0, Math.floor(MIST_N * frac));
    spray.geometry.setDrawRange(0, Math.floor(SPRAY_N * frac));
    petals.geometry.setDrawRange(0, Math.floor(PETAL_N * frac));
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(innerWidth, innerHeight);
    if (q === 'High') gtao.setSize(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2)); // half-res AO on High
  }
  function applyTime(idx: number): void {
    timeIdx = idx;
    lanternMat.emissiveIntensity = [1.5, 2.8, 4.6][idx];
    bloom.strength = [0.3, 0.62, 1.05][idx];
    (shaftMat.uniforms.uStrength as { value: number }).value = [0.07, 0.2, 0.03][idx];
    (shaftMat.uniforms.uColor as { value: THREE.Color }).value.setHex([0xffe6b8, 0xffb066, 0x9db8e8][idx]);
    lanternLights.forEach((l) => { l.intensity = [0, 55, 95][idx]; l.visible = idx > 0; });
    // Dim IBL at dusk/night or PBR surfaces stay daylight-bright (r160 has no scene.environmentIntensity)
    const envLevel = [1, 0.65, 0.22][idx];
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && 'envMapIntensity' in m) m.envMapIntensity = envLevel;
    });
    (mist.material as THREE.PointsMaterial).opacity = [0.11, 0.16, 0.2][idx];
    // v1.2: sun tint for flake/translucency/god rays; strengths by time.
    sunTintUniform.value.setHex([0xfff2dd, 0xffb066, 0x8fb4e8][idx]);
    (finalFx.uniforms.uGodTint.value as THREE.Color).setHex([0xffe6b8, 0xffa050, 0x223355][idx]);
    const heavy = quality === 'Ultra' || quality === 'High';
    translucencyUniform.value = heavy ? [0.85, 1.15, 0.06][idx] : 0;
    smoke.setTint([0xffffff, 0xffd9b8, 0x5a6c8c][idx]);
  }

  let elapsed = 0;
  return {
    colliders,
    update(dt: number, _t: number): void {
      elapsed += dt;
      const t = elapsed;
      for (const m of [seaMat, poolFlowMat, poolFallbackMat, streamMat]) {
        (m.uniforms.uTime as { value: number }).value = t;
      }
      (waterfallMat.uniforms.uTime as { value: number }).value = t;
      (shaftMat.uniforms.uTime as { value: number }).value = t;
      lanternMat.emissiveIntensity = [1.5, 2.8, 4.6][timeIdx] * (1 + Math.sin(t * 7.3) * 0.05);
      // Mist drift
      const mistPos = mist.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < MIST_N; i++) {
        const [cx, cy, cz, ph] = [mistSeed[i * 4], mistSeed[i * 4 + 1], mistSeed[i * 4 + 2], mistSeed[i * 4 + 3]];
        mistPos.setXYZ(i, cx + Math.sin(t * 0.07 + ph) * 7, cy + Math.sin(t * 0.11 + ph * 2) * 0.7, cz + Math.cos(t * 0.05 + ph) * 4);
      }
      mistPos.needsUpdate = true;
      // Waterfall spray (ballistic)
      for (let i = 0; i < SPRAY_N; i++) {
        sprayLife[i] += dt;
        if (sprayLife[i] > 1.5) { resetSpray(i); continue; }
        sprayVel[i * 3 + 1] -= 5.6 * dt;
        sprayPos.setXYZ(i,
          sprayPos.getX(i) + sprayVel[i * 3] * dt,
          Math.max(0.15, sprayPos.getY(i) + sprayVel[i * 3 + 1] * dt),
          sprayPos.getZ(i) + sprayVel[i * 3 + 2] * dt);
      }
      sprayPos.needsUpdate = true;
      // Falling sakura petals
      for (let i = 0; i < PETAL_N; i++) {
        const [cx, top, cz, ph] = [petalSeed[i * 4], petalSeed[i * 4 + 1], petalSeed[i * 4 + 2], petalSeed[i * 4 + 3]];
        const fall = ((t * (0.55 + (ph % 1) * 0.4) + ph * 3) % 11);
        petalPos.setXYZ(i,
          cx + Math.sin(t * 0.9 + ph * 5) * 1.6 + fall * 0.55,
          Math.max(0.25, top - fall),
          cz + Math.cos(t * 0.7 + ph * 4) * 1.4);
      }
      petalPos.needsUpdate = true;
      // ---- v1.2 per-frame ----
      frameCount++;
      const heavy = quality === 'Ultra' || quality === 'High';
      // Sun direction in view space for flake paint + leaf translucency.
      camera.updateMatrixWorld();
      const camQuat = camera.getWorldQuaternion(new THREE.Quaternion()).invert();
      sunDirViewUniform.value.copy(SUN_DIR).applyQuaternion(camQuat).normalize();
      if (heavy) {
        csm.lights.forEach((l) => { l.color.copy(sun.color); l.intensity = sun.intensity; });
        csm.update();
        csm.updateUniforms();
        if (frameCount % 45 === 0) syncCsmMaterials(); // pick up car/AI materials
        // Ripple sim: car splash drop when close to the pool.
        let splash: THREE.Vector2 | null = null;
        let splashStrength = 0;
        if (vehicleState) {
          const dx = vehicleState.x - POOL.x, dz = vehicleState.z - POOL.z;
          if (Math.abs(dx) < 40 && Math.abs(dz) < 24 && Math.abs(vehicleState.speed) > 2) {
            splash = new THREE.Vector2(dx / 68 + 0.5, dz / 32 + 0.5);
            splashStrength = Math.min(1.6, Math.abs(vehicleState.speed) * 0.05);
          }
        }
        ripple.step(renderer, splash, splashStrength);
        for (const m of [poolFlowMat, poolFallbackMat]) {
          (m.uniforms.uRipple as { value: THREE.Texture | null }).value = ripple.texture;
        }
        // God rays / heat haze strengths.
        const toSun = SUN_DIR.clone();
        const camFwd = camera.getWorldDirection(new THREE.Vector3());
        const facing = camFwd.dot(toSun);
        const sunScreen = camera.position.clone().addScaledVector(toSun, 800).project(camera);
        (finalFx.uniforms.uSunScreen.value as THREE.Vector2)
          .set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5);
        (finalFx.uniforms.uGodStrength as { value: number }).value =
          facing > 0.25 ? [0.5, 0.95, 0][timeIdx] * Math.min(1, (facing - 0.25) * 2.2) : 0;
        const heat = vehicleState
          ? 0.25 + vehicleState.throttle * 0.75 + Math.min(0.5, Math.abs(vehicleState.speed) / 70)
          : 0.3;
        (finalFx.uniforms.uHazeStrength as { value: number }).value =
          [0.55, 0.4, 0.08][timeIdx] * heat;
        (finalFx.uniforms.uTime as { value: number }).value = t;
        (finalFx.uniforms.uAspect as { value: number }).value = camera.aspect;
      }
      smoke.update(dt, vehicleState, heavy);
    },
    setQuality: applyQuality,
    setTimeOfDay: applyTime,
    render(): void {
      renderer.shadowMap.needsUpdate = true;
      const heavy = quality === 'Ultra' || quality === 'High';
      if (heavy && vehicleGroup) {
        // Technique 3: refresh dynamic reflections (staggered cadence).
        const cadence = quality === 'Ultra' ? 3 : 4;
        if (frameCount % cadence === 0) {
          cubeCam.position.set(
            vehicleGroup.position.x, vehicleGroup.position.y + 1.05, vehicleGroup.position.z);
          vehicleGroup.visible = false;
          smoke.points.visible = false;
          cubeCam.update(renderer, scene);
          vehicleGroup.visible = true;
          smoke.points.visible = true; // restore for the main render
        }
        // Technique 11: velocity buffer for player + AI cars.
        const groups: THREE.Object3D[] = [vehicleGroup];
        scene.traverse((o) => { if (o.userData.apexAiCar) groups.push(o); });
        velocity.render(renderer, scene, camera, groups, [shafts, smoke.points]);
        renderer.shadowMap.needsUpdate = true; // ensure cascades render for main pass
      }
      if (heavy) composer.render();
      else renderer.render(scene, camera);
    },
    resize(w: number, h: number): void {
      composer.setSize(w, h);
      velocity.setSize(w, h);
      smoke.setScale(h * renderer.getPixelRatio());
      if (quality === 'High') gtao.setSize(Math.floor(w / 2), Math.floor(h / 2));
    },
    state(): Record<string, unknown> {
      return {
        quality, heroTrees: heroCount, lanterns: lanternCores.length,
        sakuraCards: sakuraCards.count, ferns: ferns.count, vines: vines.count,
        gtao: gtao.enabled, bloom: bloom.enabled, pcss: quality === 'Ultra' || quality === 'High',
        planarReflection: reflector.visible, shadowMapSize: sun.shadow.mapSize.x,
        csm: csmActive, cascades: csmActive ? 3 : 0,
        cubeReflections: (quality === 'Ultra' || quality === 'High') && !!vehicleGroup,
        pom: pomAmountUniform.value > 0, translucency: translucencyUniform.value,
        rippleSim: quality === 'Ultra' || quality === 'High',
        smoke: smoke.points.visible,
        godRays: (finalFx.uniforms.uGodStrength as { value: number }).value,
        heatHaze: (finalFx.uniforms.uHazeStrength as { value: number }).value,
        motionBlur: finalFx.pass.enabled,
      };
    },
    registerVehicle(group: THREE.Group, mats: THREE.Material[]): void {
      vehicleGroup = group;
      reflectiveMats = mats.filter(
        (m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
      const heavy = quality === 'Ultra' || quality === 'High';
      for (const m of reflectiveMats) {
        m.envMap = heavy ? cubeRT.texture : null;
        m.needsUpdate = true;
      }
      syncCsmMaterials();
    },
    setVehicleState(v: VehicleState): void { vehicleState = v; },
  };
}
