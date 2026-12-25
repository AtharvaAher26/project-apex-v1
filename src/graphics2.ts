// PROJECT APEX v1.2 graphics pass — second set of 11 techniques, aimed at
// de-cartooning the cars (realistic paint / reflections / shadows / detail):
//  1 detailed procedural car (in main.ts buildCar; still a labelled placeholder,
//    NOT photoscanned — see ASSETS.md)   2 clearcoat metal-flake paint shader
//  3 dynamic cube-camera reflections     4 parallax occlusion mapping (road/rock)
//  5 leaf translucency (backlit cards)   6 cascaded shadow maps (three CSM example,
//    wired in graphics.ts)               7 GPU ripple-simulation water (pool)
//  8 volumetric-look smoke (drift/exhaust soft sprites, approximation)
//  9 heat-haze distortion (screen-space approximation, labelled)
// 10 god rays (luminance-threshold radial blur, approximation)
// 11 per-object motion blur (velocity buffer rendered for the cars only)
// Everything heavy is gated to Ultra/High by graphics.ts; Medium/Low (mobile
// default) skip CSM, cube camera, POM, ripple sim, smoke and the final pass.
import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

// Shared uniforms (single objects so quality/time changes hit every material).
export const sunDirViewUniform = { value: new THREE.Vector3(0.45, 0.8, 0.25) }; // direction TO sun, view space
export const sunTintUniform = { value: new THREE.Color(0xfff2dd) };
export const flakeStrengthUniform = { value: 1 };
export const pomAmountUniform = { value: 0 }; // 0 = POM off (Medium/Low)
export const translucencyUniform = { value: 0 };

type Patchable = THREE.MeshStandardMaterial;

// ---------- Technique 2: clearcoat metal-flake paint ----------
// MeshPhysicalMaterial already provides the clearcoat layer; this patch adds
// view-dependent metal-flake glints in the basecoat under it: each flake cell
// gets a hashed micro-normal, and glints fire when it aligns with the
// sun/view half-vector, like real metallic paint. Plus a faint fresnel sheen.
export function applyFlakePaint(mat: Patchable): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirView = sunDirViewUniform;
    shader.uniforms.uSunTint = sunTintUniform;
    shader.uniforms.uFlakeStrength = flakeStrengthUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFlakeWorld;')
      .replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvFlakeWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vFlakeWorld;
        uniform vec3 uSunDirView; uniform vec3 uSunTint; uniform float uFlakeStrength;
        float apexHash13( vec3 p ) {
          p = fract( p * 0.1031 );
          p += dot( p, p.zyx + 31.32 );
          return fract( ( p.x + p.y ) * p.z );
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 Vv = normalize( vViewPosition );
          vec3 Hv = normalize( Vv + uSunDirView );
          // Flake cells ~5 mm; hashed micro-normal per cell.
          vec3 cell = floor( vFlakeWorld * 190.0 );
          vec3 micro = normalize( normal + 0.85 * vec3(
            apexHash13( cell ) - 0.5,
            apexHash13( cell + 17.0 ) - 0.5,
            apexHash13( cell + 43.0 ) - 0.5 ) );
          float glint = pow( max( dot( micro, Hv ), 0.0 ), 42.0 );
          float sparkle = step( 0.72, apexHash13( cell + 91.0 ) );
          float fresnel = pow( 1.0 - max( dot( normal, Vv ), 0.0 ), 3.0 );
          totalEmissiveRadiance += uFlakeStrength * uSunTint * (
            glint * sparkle * 1.35 * ( 0.25 + diffuseColor.rgb )
            + fresnel * 0.055 * diffuseColor.rgb );
        }`);
  };
  mat.customProgramCacheKey = () => 'apex-flake-paint';
  mat.userData.apexPatchKey = 'flake';
}

// ---------- Technique 4: parallax occlusion mapping ----------
// Steep parallax + relief interpolation against a height texture, using a
// derivative cotangent frame (no tangent attribute needed). Assumes the map
// transform is identity (true for the road ribbon and cliff UVs, which carry
// their tiling in geometry UVs). uPomAmount=0 disables it on Medium/Low.
export function applyParallax(mat: Patchable, heightTex: THREE.Texture, depth: number): void {
  const depthUniform = { value: depth };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPomHeight = { value: heightTex };
    shader.uniforms.uPomDepth = depthUniform;
    shader.uniforms.uPomAmount = pomAmountUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPomUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPomUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vPomUv;
        uniform sampler2D uPomHeight;
        uniform float uPomDepth; uniform float uPomAmount;
        vec2 apexPom( vec2 uv ) {
          vec3 surfPos = - vViewPosition;
          vec3 V = normalize( vViewPosition ); // surface -> camera, view space
          vec3 q0 = dFdx( surfPos ); vec3 q1 = dFdy( surfPos );
          vec2 st0 = dFdx( uv ); vec2 st1 = dFdy( uv );
          float det = st0.x * st1.y - st1.x * st0.y;
          if ( abs( det ) < 1e-8 ) return uv;
          vec3 S = normalize( ( q0 * st1.y - q1 * st0.y ) / det );
          vec3 T = normalize( ( - q0 * st1.x + q1 * st0.x ) / det );
          vec3 N = normalize( cross( S, T ) );
          vec3 viewTS = vec3( dot( V, S ), dot( V, T ), abs( dot( V, N ) ) );
          if ( viewTS.z < 0.08 ) return uv; // grazing: avoid swimming
          vec2 P = viewTS.xy / viewTS.z * uPomDepth;
          const int LAYERS = 18;
          float layerDepth = 1.0 / float( LAYERS );
          vec2 delta = P / float( LAYERS );
          vec2 curUv = uv;
          float curLayer = 0.0;
          float curH = 1.0 - texture2D( uPomHeight, curUv ).r;
          for ( int i = 0; i < LAYERS; i ++ ) {
            if ( curLayer >= curH ) break;
            curUv -= delta;
            curH = 1.0 - texture2D( uPomHeight, curUv ).r;
            curLayer += layerDepth;
          }
          vec2 prevUv = curUv + delta;
          float after = curH - curLayer;
          float before = ( 1.0 - texture2D( uPomHeight, prevUv ).r ) - ( curLayer - layerDepth );
          float w = after / max( after - before, 1e-5 );
          return mix( curUv, prevUv, clamp( w, 0.0, 1.0 ) );
        }`)
      .replace('#include <map_fragment>', `
        vec2 pomUv = vPomUv;
        if ( uPomAmount > 0.001 ) pomUv = apexPom( vPomUv );
        #ifdef USE_MAP
          diffuseColor *= texture2D( map, pomUv );
        #endif`)
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = texture2D( normalMap, pomUv ).xyz * 2.0 - 1.0;
          mapN.xy *= normalScale;
          normal = normalize( tbn * mapN );
        #endif`);
  };
  mat.customProgramCacheKey = () => 'apex-pom';
  mat.userData.apexPatchKey = 'pom';
}

// ---------- Technique 5: leaf translucency ----------
// Backlit transmission for alpha-masked foliage cards: when looking toward
// the sun through a card, its diffuse colour glows (thin-leaf scattering
// approximation — no thickness map; the card itself is the thin leaf).
export function applyTranslucency(mat: Patchable): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirView = sunDirViewUniform;
    shader.uniforms.uSunTint = sunTintUniform;
    shader.uniforms.uTransStrength = translucencyUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSunDirView; uniform vec3 uSunTint; uniform float uTransStrength;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 Vv = normalize( vViewPosition );
          float back = pow( clamp( - dot( Vv, uSunDirView ), 0.0, 1.0 ), 3.0 );
          float wrap = clamp( ( dot( normal, uSunDirView ) + 0.65 ) / 1.65, 0.0, 1.0 );
          totalEmissiveRadiance += diffuseColor.rgb * uSunTint
            * uTransStrength * back * ( 0.3 + 0.7 * wrap );
        }`);
  };
  mat.customProgramCacheKey = () => 'apex-translucency';
  mat.userData.apexPatchKey = 'translucency';
}

// Procedural asphalt height + normal maps (aggregate stones / cracks) for POM.
export function asphaltMaps(): { height: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const field = new Float32Array(size * size);
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < field.length; i++) field[i] = 0.42 + rnd() * 0.16;
  for (let k = 0; k < 26000; k++) { // aggregate stones: small raised domes
    const cx = rnd() * size, cy = rnd() * size, r = 1.5 + rnd() * 4.5, amp = 0.25 + rnd() * 0.5;
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) {
      const d2 = x * x + y * y;
      if (d2 > r * r) continue;
      const px = ((Math.round(cx + x) % size) + size) % size;
      const py = ((Math.round(cy + y) % size) + size) % size;
      field[py * size + px] = Math.min(1, field[py * size + px] + amp * (1 - d2 / (r * r)));
    }
  }
  for (let k = 0; k < 26; k++) { // cracks carved in
    let x = rnd() * size, y = rnd() * size, ang = rnd() * Math.PI * 2;
    for (let s = 0; s < 90; s++) {
      ang += (rnd() - 0.5) * 0.8;
      x += Math.cos(ang) * 3; y += Math.sin(ang) * 3;
      const px = ((Math.round(x) % size) + size) % size;
      const py = ((Math.round(y) % size) + size) % size;
      field[py * size + px] = Math.max(0, field[py * size + px] - 0.55);
    }
  }
  const mk = (draw: (img: ImageData) => void): THREE.CanvasTexture => {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d')!;
    const img = g.createImageData(size, size);
    draw(img);
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const height = mk((img) => {
    for (let i = 0; i < size * size; i++) {
      const v = Math.round(field[i] * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
  });
  const at = (x: number, y: number) => field[(((y + size) % size) * size) + ((x + size) % size)];
  const normal = mk((img) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 1.15;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.15;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  });
  return { height, normal };
}

// ---------- Technique 7: GPU ripple simulation (pool water) ----------
// Classic two-buffer wave-equation heightfield on the GPU (ping-pong render
// targets). Drops come from the waterfall impact point, ambient rain-like
// drips, and the car splashing near the pool. The flow-water shader samples
// the height gradient to perturb its surface normal/specular.
export class RippleSim {
  texture: THREE.Texture;
  private rtA: THREE.WebGLRenderTarget;
  private rtB: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private frame = 0;
  constructor(size = 192) {
    const opts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false, stencilBuffer: false,
    };
    this.rtA = new THREE.WebGLRenderTarget(size, size, opts);
    this.rtB = new THREE.WebGLRenderTarget(size, size, opts);
    this.texture = this.rtA.texture;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uPrev: { value: null },
        uTexel: { value: new THREE.Vector2(1 / size, 1 / size) },
        uDrop: { value: new THREE.Vector4(0.5, 0.1, 0.012, 0) }, // xy uv, z radius, w strength
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: `
        uniform sampler2D uPrev; uniform vec2 uTexel; uniform vec4 uDrop;
        varying vec2 vUv;
        void main() {
          float c = texture2D( uPrev, vUv ).r;
          float p = texture2D( uPrev, vUv ).g;
          float avg = 0.25 * (
            texture2D( uPrev, vUv + vec2( uTexel.x, 0.0 ) ).r +
            texture2D( uPrev, vUv - vec2( uTexel.x, 0.0 ) ).r +
            texture2D( uPrev, vUv + vec2( 0.0, uTexel.y ) ).r +
            texture2D( uPrev, vUv - vec2( 0.0, uTexel.y ) ).r );
          float next = ( avg * 2.0 - p ) * 0.996; // wave eq + damping
          float d = distance( vUv, uDrop.xy );
          next += uDrop.w * exp( - d * d / max( uDrop.z * uDrop.z, 1e-6 ) );
          // Soft absorbing edge so ripples don't bounce off the rim forever.
          float edge = smoothstep( 0.0, 0.06, vUv.x ) * smoothstep( 1.0, 0.94, vUv.x )
                     * smoothstep( 0.0, 0.06, vUv.y ) * smoothstep( 1.0, 0.94, vUv.y );
          gl_FragColor = vec4( next * mix( 0.92, 1.0, edge ), c, 0.0, 1.0 );
        }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }
  /** dropUv: optional extra drop (car splash) in pool UV space. */
  step(renderer: THREE.WebGLRenderer, dropUv: THREE.Vector2 | null, dropStrength = 0): void {
    this.frame++;
    const drop = this.mat.uniforms.uDrop.value as THREE.Vector4;
    if (dropUv && dropStrength > 0) {
      drop.set(dropUv.x, dropUv.y, 0.02, dropStrength);
    } else if (this.frame % 3 === 0) {
      // Waterfall impact (pool UV: x centre, z near north rim) + jitter.
      drop.set(0.5 + (Math.random() - 0.5) * 0.08, 0.1 + Math.random() * 0.03, 0.014, 0.55);
    } else if (this.frame % 11 === 0) {
      drop.set(Math.random(), Math.random(), 0.008, 0.3); // ambient drip
    } else {
      drop.set(0.5, 0.1, 0.012, 0);
    }
    this.mat.uniforms.uPrev.value = this.rtA.texture;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rtB);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
    const tmp = this.rtA; this.rtA = this.rtB; this.rtB = tmp;
    this.texture = this.rtA.texture;
  }
}

// ---------- Technique 8: volumetric-look smoke (drift + exhaust) ----------
// CPU particle pool rendered as soft, internally-shaded billboards (Points
// with per-particle size/alpha/seed). This is the standard sprite-based
// volumetric approximation, not ray-marched volumetrics — labelled as such.
export interface VehicleState {
  x: number; y: number; z: number; yaw: number;
  vx: number; vz: number; speed: number; latSpeed: number;
  throttle: number; rpmNorm: number;
}
const SMOKE_N = 520;
export class SmokeSystem {
  points: THREE.Points;
  private pos = new Float32Array(SMOKE_N * 3);
  private vel = new Float32Array(SMOKE_N * 3);
  private life = new Float32Array(SMOKE_N);
  private maxLife = new Float32Array(SMOKE_N);
  private size0 = new Float32Array(SMOKE_N);
  private kind = new Float32Array(SMOKE_N); // 0 tyre smoke, 1 exhaust
  private cursor = 0;
  private spawnAcc = 0;
  private exhaustAcc = 0;
  private geo: THREE.BufferGeometry;
  constructor(softTex: THREE.Texture) {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(SMOKE_N), 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(SMOKE_N), 1));
    this.geo.setAttribute('aKind', new THREE.BufferAttribute(this.kind, 1));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(
      Float32Array.from({ length: SMOKE_N }, () => Math.random() * 10), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTex: { value: softTex }, uScale: { value: 800 }, uTint: { value: new THREE.Color(0xffffff) } },
      vertexShader: `
        attribute float aSize; attribute float aAlpha; attribute float aKind; attribute float aSeed;
        varying float vAlpha; varying float vKind; varying float vSeed;
        uniform float uScale;
        void main() {
          vAlpha = aAlpha; vKind = aKind; vSeed = aSeed;
          vec4 mv = modelViewMatrix * vec4( position, 1.0 );
          gl_PointSize = aSize * uScale / max( - mv.z, 0.1 );
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uTex; uniform vec3 uTint;
        varying float vAlpha; varying float vKind; varying float vSeed;
        void main() {
          vec4 tex = texture2D( uTex, gl_PointCoord );
          // Fake internal volume: two offset noise lobes shade the sprite.
          vec2 c = gl_PointCoord - 0.5;
          float lobe = 0.75 + 0.45 * sin( ( c.x * 6.0 + vSeed * 7.0 ) ) * sin( ( c.y * 5.0 - vSeed * 5.0 ) );
          vec3 col = mix( vec3( 0.82, 0.83, 0.85 ), vec3( 0.62, 0.68, 0.78 ), vKind ) * lobe * uTint;
          float a = tex.a * vAlpha;
          if ( a < 0.003 ) discard;
          gl_FragColor = vec4( col, a );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.life.fill(1e9); this.maxLife.fill(1);
  }
  setScale(heightPx: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = heightPx * 0.9;
  }
  setTint(hex: number): void {
    ((this.points.material as THREE.ShaderMaterial).uniforms.uTint.value as THREE.Color).setHex(hex);
  }
  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, size: number, kind: number): void {
    const i = this.cursor; this.cursor = (this.cursor + 1) % SMOKE_N;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = 0; this.maxLife[i] = life; this.size0[i] = size; this.kind[i] = kind;
  }
  update(dt: number, v: VehicleState | null, enabled: boolean): void {
    this.points.visible = enabled;
    if (!enabled) return;
    if (v) {
      const sin = Math.sin(v.yaw), cos = Math.cos(v.yaw);
      const local = (lx: number, lz: number): [number, number] =>
        [v.x + lx * cos + lz * sin, v.z - lx * sin + lz * cos];
      // Tyre smoke: drifting, or burnout/wheelspin from standstill.
      const drift = Math.abs(v.latSpeed) > 3 && Math.abs(v.speed) > 6;
      const burnout = v.throttle > 0.75 && Math.abs(v.speed) < 4;
      const rate = drift ? Math.min(150, Math.abs(v.latSpeed) * 16) : burnout ? 110 : 0;
      this.spawnAcc += rate * dt;
      while (this.spawnAcc >= 1) {
        this.spawnAcc -= 1;
        const side = Math.random() < 0.5 ? -0.79 : 0.79;
        const [wx, wz] = local(side, 1.3);
        this.spawn(wx + (Math.random() - 0.5) * 0.3, 0.22, wz + (Math.random() - 0.5) * 0.3,
          v.vx * 0.25 + (Math.random() - 0.5) * 1.2, 0.7 + Math.random() * 1.1,
          v.vz * 0.25 + (Math.random() - 0.5) * 1.2,
          1.1 + Math.random() * 1.3, 0.85 + Math.random() * 0.7, 0);
      }
      // Exhaust puffs scale with throttle + rpm.
      this.exhaustAcc += (7 + v.throttle * 46 + v.rpmNorm * 16) * dt;
      const backX = sin, backZ = cos; // local +Z (rear) in world
      while (this.exhaustAcc >= 1) {
        this.exhaustAcc -= 1;
        const side = Math.random() < 0.5 ? -0.49 : 0.49;
        const [ex, ez] = local(side, 2.42);
        const puff = 2.2 + v.throttle * 5.5;
        this.spawn(ex, 0.26, ez,
          v.vx * 0.55 + backX * puff + (Math.random() - 0.5) * 0.5,
          0.35 + Math.random() * 0.4,
          v.vz * 0.55 + backZ * puff + (Math.random() - 0.5) * 0.5,
          0.45 + Math.random() * 0.55, 0.22 + v.throttle * 0.22, 1);
      }
    }
    const sizeAttr = this.geo.attributes.aSize as THREE.BufferAttribute;
    const alphaAttr = this.geo.attributes.aAlpha as THREE.BufferAttribute;
    for (let i = 0; i < SMOKE_N; i++) {
      if (this.life[i] >= this.maxLife[i]) { alphaAttr.setX(i, 0); continue; }
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      const drag = Math.exp(-dt * (this.kind[i] === 0 ? 0.9 : 2.2));
      this.vel[i * 3] = this.vel[i * 3] * drag + dt * 0.55; // light wind +x
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag + dt * (this.kind[i] === 0 ? 0.55 : 0.3);
      this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const grow = this.kind[i] === 0 ? 2.6 : 1.5;
      sizeAttr.setX(i, this.size0[i] * (1 + t * grow));
      const peak = this.kind[i] === 0 ? 0.34 : 0.2;
      alphaAttr.setX(i, peak * Math.sin(Math.min(t, 1) * Math.PI));
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    (this.geo.attributes.aKind as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------- Technique 11: per-object motion blur velocity buffer ----------
// Renders screen-space velocity for the registered moving groups (the cars,
// including spinning wheels) against a scene depth prepass, so only moving
// objects blur and the static world stays sharp. Half resolution.
export class VelocityBuffer {
  texture: THREE.Texture;
  private rt: THREE.WebGLRenderTarget;
  private depthMat = new THREE.MeshDepthMaterial();
  private velMat: THREE.ShaderMaterial;
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.texture = this.rt.texture;
    this.velMat = new THREE.ShaderMaterial({
      depthFunc: THREE.LessEqualDepth,
      uniforms: { uPrevMVP: { value: new THREE.Matrix4() }, uCurMVP: { value: new THREE.Matrix4() } },
      vertexShader: `
        uniform mat4 uPrevMVP; uniform mat4 uCurMVP;
        varying vec4 vCur; varying vec4 vPrev;
        void main() {
          vCur = uCurMVP * vec4( position, 1.0 );
          vPrev = uPrevMVP * vec4( position, 1.0 );
          gl_Position = vCur;
        }`,
      fragmentShader: `
        varying vec4 vCur; varying vec4 vPrev;
        void main() {
          vec2 cur = vCur.xy / vCur.w * 0.5 + 0.5;
          vec2 prev = vPrev.xy / vPrev.w * 0.5 + 0.5;
          gl_FragColor = vec4( cur - prev, 1.0, 1.0 ); // rg velocity (uv/frame), b mask
        }`,
    });
  }
  setSize(w: number, h: number): void {
    this.rt.setSize(Math.max(2, Math.floor(w / 2)), Math.max(2, Math.floor(h / 2)));
  }
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene,
    camera: THREE.PerspectiveCamera, groups: THREE.Object3D[],
    hideDuringDepth: THREE.Object3D[] = []): void {
    const prevTarget = renderer.getRenderTarget();
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    // Depth prepass (whole scene) so barriers/trees occlude car velocity.
    const hiddenState = hideDuringDepth.map((o) => o.visible);
    hideDuringDepth.forEach((o) => { o.visible = false; });
    scene.overrideMaterial = this.depthMat;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    hideDuringDepth.forEach((o, i) => { o.visible = hiddenState[i]; });
    // Velocity pass: only the moving groups visible.
    const topState = scene.children.map((c) => c.visible);
    scene.children.forEach((c) => { c.visible = groups.includes(c); });
    const viewProj = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix, camera.matrixWorldInverse);
    const swapped: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];
    for (const g of groups) {
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        swapped.push({ mesh, mat: mesh.material });
        mesh.material = this.velMat;
        mesh.onBeforeRender = () => {
          const cur = new THREE.Matrix4().multiplyMatrices(viewProj, mesh.matrixWorld);
          const prev = (mesh.userData.apexPrevMVP as THREE.Matrix4 | undefined) || cur;
          (this.velMat.uniforms.uCurMVP.value as THREE.Matrix4).copy(cur);
          (this.velMat.uniforms.uPrevMVP.value as THREE.Matrix4).copy(prev);
          mesh.userData.apexNextMVP = cur;
        };
      });
    }
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = true;
    for (const { mesh, mat } of swapped) {
      mesh.material = mat;
      mesh.onBeforeRender = () => {};
      if (mesh.userData.apexNextMVP) mesh.userData.apexPrevMVP = mesh.userData.apexNextMVP;
    }
    scene.children.forEach((c, i) => { c.visible = topState[i]; });
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
  }
}

// ---------- Techniques 9+10 (+11 sampling): final effects pass ----------
// One pass after bloom, before OutputPass:
//  - heat haze: animated screen-space refraction, strongest low-centre
//    (exhaust/road heat) — approximation, not depth-masked.
//  - god rays: radial blur toward the sun's screen position, keeping only
//    bright (sky/sun/lantern) samples — luminance-threshold approximation,
//    not depth-occluded volumetrics.
//  - motion blur: taps along the per-object velocity buffer.
export interface FinalEffects {
  pass: ShaderPass;
  uniforms: Record<string, THREE.IUniform>;
}
export function createFinalEffects(velocityTex: THREE.Texture): FinalEffects {
  const uniforms: Record<string, THREE.IUniform> = {
    tDiffuse: { value: null },
    tVelocity: { value: null }, // attached after ShaderPass clones uniforms
    uTime: { value: 0 },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.8) },
    uGodStrength: { value: 0 },
    uGodTint: { value: new THREE.Color(0xffe0b0) },
    uHazeStrength: { value: 0 },
    uBlurStrength: { value: 1 },
    uAspect: { value: 1 },
  };
  const pass = new ShaderPass({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform sampler2D tVelocity;
      uniform float uTime, uGodStrength, uHazeStrength, uBlurStrength, uAspect;
      uniform vec2 uSunScreen; uniform vec3 uGodTint;
      varying vec2 vUv;
      float apexNoise( vec2 p ) {
        return sin( p.x * 1.7 + sin( p.y * 2.3 ) ) * sin( p.y * 1.3 + sin( p.x * 1.9 ) );
      }
      void main() {
        vec2 uv = vUv;
        // --- Heat haze (technique 9) ---
        if ( uHazeStrength > 0.001 ) {
          float lowCentre = smoothstep( 0.55, 0.05, uv.y )
            * smoothstep( 0.85, 0.25, abs( uv.x - 0.5 ) );
          float horizon = exp( - pow( ( uv.y - 0.52 ) * 9.0, 2.0 ) ) * 0.45;
          float mask = clamp( lowCentre + horizon, 0.0, 1.0 );
          vec2 flow = vec2(
            apexNoise( uv * vec2( 46.0, 30.0 ) + vec2( 0.0, - uTime * 2.6 ) ),
            apexNoise( uv * vec2( 38.0, 52.0 ) + vec2( 7.0, - uTime * 3.4 ) ) );
          uv += flow * mask * uHazeStrength * 0.0035;
        }
        // --- Per-object motion blur (technique 11) ---
        vec4 vel = texture2D( tVelocity, vUv );
        vec3 col;
        if ( vel.b > 0.5 && uBlurStrength > 0.001 ) {
          vec2 v = vel.rg * uBlurStrength;
          float len = length( v );
          if ( len > 0.055 ) v *= 0.055 / len;
          col = vec3( 0.0 );
          const int TAPS = 10;
          for ( int i = 0; i < TAPS; i ++ ) {
            float f = float( i ) / float( TAPS - 1 ) - 0.5;
            col += texture2D( tDiffuse, uv + v * f ).rgb;
          }
          col /= float( TAPS );
        } else {
          col = texture2D( tDiffuse, uv ).rgb;
        }
        // --- God rays (technique 10) ---
        if ( uGodStrength > 0.001 ) {
          vec2 delta = ( uSunScreen - vUv ) / 24.0;
          vec2 p = vUv;
          vec3 rays = vec3( 0.0 );
          float decay = 1.0;
          for ( int i = 0; i < 24; i ++ ) {
            p += delta;
            vec3 s = texture2D( tDiffuse, p ).rgb;
            float lum = max( s.r, max( s.g, s.b ) );
            rays += s * smoothstep( 0.82, 1.6, lum ) * decay;
            decay *= 0.94;
          }
          col += rays / 24.0 * uGodStrength * uGodTint;
        }
        gl_FragColor = vec4( col, 1.0 );
      }`,
  });
  // ShaderPass clones the uniforms object; drive the pass's own copy and
  // re-attach the velocity texture (cloneUniforms drops RT textures).
  pass.uniforms.tVelocity.value = velocityTex;
  return { pass, uniforms: pass.uniforms as Record<string, THREE.IUniform> };
}
