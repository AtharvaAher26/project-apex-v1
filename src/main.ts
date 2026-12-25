import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { CAR, Tuning, defaultTuning, autoGear, rpmForSpeed, driveForceAtWheels, tyreLongitudinalForce, tyreLateralForce, absBrakeForce } from './physics';
import { buildGraphics, QUALITIES, Quality } from './graphics';
import { applyFlakePaint, applyParallax, asphaltMaps } from './graphics2';

const tuning: Tuning = { ...defaultTuning };
const $ = (id: string) => document.getElementById(id)!;

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe4f2, 260, 1500);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 4000);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // HDR-style IBL

const sun = new THREE.DirectionalLight(0xfff2dd, 3.2);
sun.position.set(180, 260, 90);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -90; sun.shadow.camera.right = 90;
sun.shadow.camera.top = 90; sun.shadow.camera.bottom = -90;
sun.shadow.camera.far = 700; sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfe0ff, 0x5d7a52, 0.75);
scene.add(hemi);

// Sky dome (gradient shader)
const sky = new THREE.Mesh(new THREE.SphereGeometry(2200, 24, 12), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false,
  uniforms: { top: { value: new THREE.Color(0x2f6fb8) }, mid: { value: new THREE.Color(0xbfe0f4) }, bot: { value: new THREE.Color(0xf6e3c2) } },
  vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: 'varying vec3 vP; uniform vec3 top,mid,bot; void main(){ float h=normalize(vP).y; vec3 c=h>0.12?mix(mid,top,smoothstep(0.12,0.65,h)):mix(bot,mid,smoothstep(-0.08,0.12,h)); gl_FragColor=vec4(c,1.0); }',
}));
scene.add(sky);

function canvasTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  draw(c.getContext('2d')!, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const asphaltTex = canvasTexture((g, s) => {
  g.fillStyle = '#33373c'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 9000; i++) { const v = 38 + Math.random() * 42; g.fillStyle = `rgb(${v},${v + 3},${v + 7})`; g.fillRect(Math.random() * s, Math.random() * s, 2, 2); }
  g.strokeStyle = 'rgba(0,0,0,.35)'; for (let i = 0; i < 14; i++) { g.beginPath(); let x = Math.random() * s, y = Math.random() * s; g.moveTo(x, y); for (let j = 0; j < 6; j++) { x += (Math.random() - .5) * 70; y += (Math.random() - .5) * 70; g.lineTo(x, y); } g.stroke(); }
});
const grassTex = canvasTexture((g, s) => {
  g.fillStyle = '#5d8a48'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 12000; i++) { const v = 70 + Math.random() * 70; g.fillStyle = `rgb(${v * .55},${v},${v * .45})`; g.fillRect(Math.random() * s, Math.random() * s, 2, 3); }
}, 90);

// ---------- Track definition (~2 km loop) ----------
const control: [number, number][] = [
  [-260, -160], [-80, -172], [120, -172], [300, -142], [412, -62], [432, 58],
  [362, 150], [222, 192], [62, 176], [-58, 206], [-188, 192], [-298, 232],
  [-372, 162], [-342, 60], [-382, -42], [-342, -132],
];
const curve = new THREE.CatmullRomCurve3(control.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'catmullrom', 0.35);
const trackLength = curve.getLength();
const SAMPLES = 720;
const samples = curve.getSpacedPoints(SAMPLES);
$('trackinfo').textContent = `Test track ${(trackLength / 1000).toFixed(2)} km · straight / fast bend / hairpin / slalom / bump / skid pad`;

function ribbon(width: number, y: number, mat: THREE.Material, uvScale = 0.08): THREE.Mesh {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let dist = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const p = samples[i % SAMPLES], q = samples[(i + 1) % SAMPLES];
    const tan = q.clone().sub(p).normalize();
    const side = new THREE.Vector3(-tan.z, 0, tan.x);
    if (i > 0) dist += p.distanceTo(samples[(i - 1) % SAMPLES]);
    for (const s of [-width / 2, width / 2]) {
      pos.push(p.x + side.x * s, y, p.z + side.z * s);
      uv.push(s / width + 0.5, dist * uvScale);
    }
    if (i < SAMPLES) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true;
  return mesh;
}

// ---------- Car visual (PLACEHOLDER — detailed procedural, separate wheels) ----------
function buildCar(color = 0xb01020, detailed = false): { group: THREE.Group; wheels: THREE.Group[]; steerPivots: THREE.Group[]; brakeMats: THREE.MeshStandardMaterial[]; paint: THREE.MeshPhysicalMaterial; glass: THREE.MeshPhysicalMaterial; chrome: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  // v1.2 technique 1+2: still a labelled procedural placeholder (NOT
  // photoscanned — see ASSETS.md), but with far more modelled detail and a
  // clearcoat metal-flake paint shader instead of flat cartoon colour.
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.12, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.25 });
  applyFlakePaint(paint);
  const black = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.55, metalness: 0.4 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x101c26, roughness: 0.05, metalness: 0.1, clearcoat: 1, envMapIntensity: 1.4 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.18, metalness: 1, envMapIntensity: 1.3 });

  // Sculpted body from side-profile extrusion (forward = -Z after rotation)
  const profile = new THREE.Shape();
  profile.moveTo(-2.25, 0.18); profile.lineTo(-2.28, 0.52); profile.quadraticCurveTo(-2.1, 0.72, -1.55, 0.78);
  profile.quadraticCurveTo(-0.7, 0.86, -0.15, 0.88); profile.lineTo(1.15, 0.9);
  profile.quadraticCurveTo(2.0, 0.92, 2.22, 0.78); profile.lineTo(2.28, 0.42); profile.lineTo(2.2, 0.16); profile.lineTo(-2.25, 0.18);
  const bodyGeo = new THREE.ExtrudeGeometry(profile, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.09, bevelSegments: 3, steps: 1 });
  bodyGeo.translate(0, 0, -0.81);
  const body = new THREE.Mesh(bodyGeo, paint);
  body.rotation.y = Math.PI / 2; // profile X (length) -> Z, nose toward -Z
  body.castShadow = true;
  group.add(body);

  const cabinProfile = new THREE.Shape();
  cabinProfile.moveTo(-1.05, 0.82); cabinProfile.quadraticCurveTo(-0.55, 1.28, 0.05, 1.32);
  cabinProfile.quadraticCurveTo(0.75, 1.3, 1.25, 0.86); cabinProfile.lineTo(-1.05, 0.82);
  const cabinGeo = new THREE.ExtrudeGeometry(cabinProfile, { depth: 1.34, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 3 });
  cabinGeo.translate(0, 0, -0.67);
  const cabin = new THREE.Mesh(cabinGeo, glass);
  cabin.rotation.y = Math.PI / 2; cabin.castShadow = true;
  group.add(cabin);

  // Interior hints visible through glass
  const interior = new THREE.Group();
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 0.4), black); dash.position.set(0, 0.92, -0.62);
  const wheelT = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 8, 24), black); wheelT.position.set(-0.36, 0.98, -0.42); wheelT.rotation.x = -0.5;
  interior.add(dash, wheelT);
  for (const sx of [-0.36, 0.36]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.75, 0.16), new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.9 }));
    seat.position.set(sx, 0.78, 0.42); seat.rotation.x = 0.22; interior.add(seat);
  }
  group.add(interior);

  // Details: grille, lights, mirrors, spoiler, exhausts, diffuser
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.2, 0.06), black); grille.position.set(0, 0.42, -2.3); group.add(grille);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, emissive: 0xbfe2ff, emissiveIntensity: 1.6, roughness: 0.2 });
  const brakeMats: THREE.MeshStandardMaterial[] = [];
  for (const sx of [-0.58, 0.58]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.11, 0.05), headMat); head.position.set(sx, 0.66, -2.29); head.rotation.y = sx * 0.18; group.add(head);
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2020, emissiveIntensity: 0.7 });
    brakeMats.push(tailMat);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.05), tailMat); tail.position.set(sx, 0.72, 2.29); group.add(tail);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.11, 0.07), paint); mirror.position.set(sx * 1.62, 1.02, -0.72); group.add(mirror);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 14), chrome);
    exhaust.rotation.x = Math.PI / 2; exhaust.position.set(sx * 0.85, 0.24, 2.32); group.add(exhaust);
  }
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.05, 0.34), black); spoiler.position.set(0, 1.06, 2.08); spoiler.rotation.x = 0.1; spoiler.castShadow = true; group.add(spoiler);
  for (const sx of [-0.55, 0.55]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.08), black); post.position.set(sx, 0.94, 2.1); group.add(post); }
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.18, 0.08), black); diffuser.position.set(0, 0.22, 2.3); group.add(diffuser);
  // --- v1.2 modelled detail: arches, skirts, splitter, shut lines, trim ---
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.42, metalness: 0.55 });
  for (const [wx, wz] of [[-0.83, -1.35], [0.83, -1.35], [-0.83, 1.3], [0.83, 1.3]] as const) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.055, 8, 22, Math.PI), trimMat);
    arch.position.set(wx, CAR.wheelRadius + 0.02, wz);
    arch.rotation.y = Math.PI / 2;
    group.add(arch);
  }
  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 1.75), trimMat);
    skirt.position.set(sx * 0.87, 0.2, -0.02); group.add(skirt);
    // Door shut lines + handle (thin dark insets read as panel gaps)
    for (const dz of [-0.62, 0.58]) {
      const shut = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.52, 0.022), trimMat);
      shut.position.set(sx * 0.905, 0.58, dz); group.add(shut);
    }
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.2), chrome);
    handle.position.set(sx * 0.91, 0.8, 0.32); group.add(handle);
    // Chrome window trim + mirror stalk
    const winTrim = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 1.9), chrome);
    winTrim.position.set(sx * 0.76, 0.9, 0.05); group.add(winTrim);
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.05), trimMat);
    stalk.position.set(sx * 0.85, 0.98, -0.72); group.add(stalk);
    if (detailed) {
      const canard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.025, 0.16), trimMat);
      canard.position.set(sx * 0.78, 0.34, -2.28); canard.rotation.z = sx * 0.18; group.add(canard);
      const fenderVent = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.1, 0.34), trimMat);
      fenderVent.position.set(sx * 0.905, 0.62, -0.88); group.add(fenderVent);
    }
  }
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.05, 0.34), trimMat);
  splitter.position.set(0, 0.13, -2.32); group.add(splitter);
  // Grille slats + DRL strip + full-width rear light bar + plate
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.028, 0.02), chrome);
    slat.position.set(0, 0.35 + i * 0.075, -2.34); group.add(slat);
  }
  const drlMat = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, emissive: 0xcfe8ff, emissiveIntensity: 2.4, roughness: 0.2 });
  const drl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.035, 0.03), drlMat);
  drl.position.set(0, 0.585, -2.315); group.add(drl);
  const lightBarMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2020, emissiveIntensity: 0.9 });
  brakeMats.push(lightBarMat);
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.045, 0.03), lightBarMat);
  lightBar.position.set(0, 0.72, 2.315); group.add(lightBar);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.13, 0.02),
    new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.5 }));
  plate.position.set(0, 0.5, 2.32); group.add(plate);
  if (detailed) {
    for (const sx of [-0.34, 0.34]) { // hood vents
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.62), trimMat);
      vent.position.set(sx, 0.905, -1.28); vent.rotation.x = 0.045; group.add(vent);
    }
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.13, 0.3), paint);
    fin.position.set(0, 1.36, 0.78); fin.rotation.x = 0.16; group.add(fin);
    for (const sx of [-0.79, 0.79]) { // wing endplates
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.4), trimMat);
      end.position.set(sx, 1.04, 2.08); group.add(end);
    }
    for (let i = 0; i < 4; i++) { // diffuser fins
      const dfin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.12), trimMat);
      dfin.position.set(-0.45 + i * 0.3, 0.2, 2.34); group.add(dfin);
    }
  }

  // Wheels: steer pivot -> spin group -> tyre/rim/spokes/brake
  const wheels: THREE.Group[] = [], steerPivots: THREE.Group[] = [];
  const treadTex = canvasTexture((g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#2a2a2a';
    for (let x = 0; x < s; x += 32) { g.fillRect(x, 0, 9, s); g.fillRect(x + 14, 0, 5, s * 0.4); g.fillRect(x + 14, s * 0.6, 5, s * 0.4); }
  });
  treadTex.repeat.set(6, 1);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.94, bumpMap: treadTex, bumpScale: 0.6 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.25, metalness: 1 });
  const positions: [number, number][] = [[-0.79, -1.35], [0.79, -1.35], [-0.79, 1.3], [0.79, 1.3]];
  for (const [x, z] of positions) {
    const pivot = new THREE.Group(); pivot.position.set(x, CAR.wheelRadius, z);
    const spin = new THREE.Group();
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(CAR.wheelRadius, CAR.wheelRadius, 0.27, 28), tyreMat);
    tyre.rotation.z = Math.PI / 2; tyre.castShadow = true; spin.add(tyre);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.28, 20), rimMat); rim.rotation.z = Math.PI / 2; spin.add(rim);
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.07, 0.36), rimMat);
      spoke.rotation.x = (i / 5) * Math.PI * 2; spin.add(spoke);
    }
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 20), chrome); disc.rotation.z = Math.PI / 2; spin.add(disc);
    const sidewall = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.018, 6, 32),
      new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: 0.85 }));
    sidewall.rotation.y = Math.PI / 2; sidewall.position.x = Math.sign(x) * 0.135; spin.add(sidewall);
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.1),
      new THREE.MeshStandardMaterial({ color: 0xc01818, roughness: 0.4, metalness: 0.3 }));
    caliper.position.set(0, 0.1, 0.13); pivot.add(caliper); // fixed, does not spin
    pivot.add(spin); group.add(pivot);
    wheels.push(spin); steerPivots.push(pivot);
  }
  return { group, wheels, steerPivots, brakeMats, paint, glass, chrome };
}

// ---------- Main ----------
async function main(): Promise<void> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 120;

  // Ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400),
    new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; scene.add(ground);
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(1200, 0.5, 1200).setTranslation(0, -0.5, 0).setFriction(1), groundBody);

  // Road + curbs + centre dashes feel via texture repeat
  const asphalt = asphaltMaps(); // v1.2 technique 4: POM height/normal for road
  const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, normalMap: asphalt.normal, normalScale: new THREE.Vector2(0.32, 0.32), roughness: 0.94, metalness: 0, side: THREE.DoubleSide });
  applyParallax(roadMat, asphalt.height, 0.011);
  asphaltTex.repeat.set(1, 1);
  scene.add(ribbon(13, 0.01, roadMat, 0.055));
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });
  // Skid pad (open area south of start straight)
  const skidMat = roadMat.clone();
  applyParallax(skidMat, asphalt.height, 0.011); // clone drops onBeforeCompile
  const skid = new THREE.Mesh(new THREE.CircleGeometry(56, 48), skidMat);
  skid.rotation.x = -Math.PI / 2; skid.position.set(20, 0.015, -248); skid.receiveShadow = true; scene.add(skid);
  const skidRing = new THREE.Mesh(new THREE.RingGeometry(38, 39.2, 64), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  skidRing.rotation.x = -Math.PI / 2; skidRing.position.set(20, 0.03, -248); scene.add(skidRing);

  // Barriers: instanced visual + individual colliders; gap at skid-pad entry
  const barrierGeo = new THREE.BoxGeometry(1, 0.85, 0.42);
  const barrierMat = new THREE.MeshStandardMaterial({ color: 0xe8e8ec, roughness: 0.6 });
  const barrierTransforms: THREE.Matrix4[] = [];
  const redMat = new THREE.MeshStandardMaterial({ color: 0xc02020, roughness: 0.6 });
  const redTransforms: THREE.Matrix4[] = [];
  const step = 6; // every 6th sample ~16 m
  for (let i = 0; i < SAMPLES; i += step) {
    const p = samples[i], q = samples[(i + step) % SAMPLES];
    const tan = q.clone().sub(p); const segLen = tan.length(); tan.normalize();
    const side = new THREE.Vector3(-tan.z, 0, tan.x);
    const yaw = Math.atan2(-tan.x, -tan.z);
    for (const s of [-8.6, 8.6]) {
      const pos = p.clone().addScaledVector(side, s);
      if (pos.z < -178 && pos.x > -55 && pos.x < 95 && s > 0) continue; // skid entry gap (south side)
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(pos.x, 0.43, pos.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw + Math.PI / 2, 0)),
        new THREE.Vector3(segLen + 0.4, 1, 1));
      ((i / step) % 2 === 0 ? barrierTransforms : redTransforms).push(m);
      const b = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, 0.43, pos.z)
        .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw + Math.PI / 2, 0))));
      world.createCollider(RAPIER.ColliderDesc.cuboid((segLen + 0.4) / 2, 0.43, 0.21).setFriction(0.4).setRestitution(0.12), b);
    }
  }
  for (const [list, mat] of [[barrierTransforms, barrierMat], [redTransforms, redMat]] as const) {
    const inst = new THREE.InstancedMesh(barrierGeo, mat, list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = true; inst.receiveShadow = true; scene.add(inst);
  }
  void curbMat;

  // Slalom cones on top straight + bump on start straight + start gantry line
  const coneGeo = new THREE.ConeGeometry(0.32, 0.75, 14);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.7 });
  const coneBase = new THREE.BoxGeometry(0.55, 0.05, 0.55);
  for (let k = 0; k < 8; k++) {
    const idx = Math.floor(SAMPLES * (0.52 + k * 0.016)) % SAMPLES;
    const p = samples[idx], q = samples[(idx + 4) % SAMPLES];
    const tan = q.clone().sub(p).normalize(); const side = new THREE.Vector3(-tan.z, 0, tan.x);
    const pos = p.clone().addScaledVector(side, k % 2 === 0 ? -2.6 : 2.6);
    const cone = new THREE.Mesh(coneGeo, coneMat); cone.position.set(pos.x, 0.4, pos.z); cone.castShadow = true; scene.add(cone);
    const base = new THREE.Mesh(coneBase, coneMat); base.position.set(pos.x, 0.03, pos.z); scene.add(base);
    const cb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, 0.4, pos.z).setLinearDamping(0.4).setAngularDamping(0.6));
    world.createCollider(RAPIER.ColliderDesc.cylinder(0.38, 0.3).setDensity(18).setFriction(0.7), cb);
    cone.userData.body = cb;
  }
  // Bump: low ramp across right half of start straight
  const bump = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.14, 2.6),
    new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.8 }));
  bump.position.set(185, 0.05, -169); bump.rotation.x = 0.045; bump.castShadow = true; scene.add(bump);
  const bumpBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(185, 0.02, -169)
    .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.045, 0, 0))));
  world.createCollider(RAPIER.ColliderDesc.cuboid(2.75, 0.07, 1.3).setFriction(1), bumpBody);
  const startLine = new THREE.Mesh(new THREE.PlaneGeometry(13, 1.6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  startLine.rotation.x = -Math.PI / 2; startLine.rotation.z = Math.PI / 2;
  startLine.position.set(samples[0].x, 0.03, samples[0].z); scene.add(startLine);

  // Environment dressing: instanced trees (green + sakura), mountains, sea
  const treeTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.24, 2.2, 7),
    new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 1 }), 420);
  const treeTop = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1),
    new THREE.MeshStandardMaterial({ color: 0x3f7a3a, roughness: 1, flatShading: true }), 300);
  const sakura = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.1, 1),
    new THREE.MeshStandardMaterial({ color: 0xf2b8c6, roughness: 1, flatShading: true }), 120);
  let ti = 0, gi = 0, si = 0, guard = 0;
  const dummy = new THREE.Object3D();
  while (ti < 420 && guard++ < 8000) {
    const x = (Math.random() - 0.5) * 1250, z = (Math.random() - 0.5) * 950;
    let near = false;
    for (let i = 0; i < SAMPLES; i += 8) { const dx = samples[i].x - x, dz = samples[i].z - z; if (dx * dx + dz * dz < 30 * 30) { near = true; break; } }
    if (near || (Math.abs(x - 20) < 70 && z < -180)) continue;
    const s = 0.8 + Math.random() * 1.1;
    dummy.position.set(x, 1.1 * s, z); dummy.scale.setScalar(s); dummy.rotation.y = Math.random() * 6.28; dummy.updateMatrix();
    treeTrunk.setMatrixAt(ti, dummy.matrix);
    dummy.position.y = (2.2 + 1.5) * s; dummy.updateMatrix();
    if (ti % 7 < 2 && si < 120) sakura.setMatrixAt(si++, dummy.matrix);
    else if (gi < 300) treeTop.setMatrixAt(gi++, dummy.matrix);
    ti++;
  }
  treeTrunk.count = ti; treeTop.count = gi; sakura.count = si;
  treeTop.castShadow = sakura.castShadow = true;
  scene.add(treeTrunk, treeTop, sakura);
  const mountainMat = new THREE.MeshStandardMaterial({ color: 0x54687c, roughness: 1, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + 0.4, dist = 1250 + (i % 3) * 180, h = 170 + (i % 4) * 55;
    const m = new THREE.Mesh(new THREE.ConeGeometry(300, h, 7), mountainMat);
    m.position.set(Math.cos(ang) * dist, h / 2 - 6, Math.sin(ang) * dist); scene.add(m);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(105, h * 0.34, 7), snowMat);
    cap.position.set(m.position.x, h - h * 0.17 - 6, m.position.z); scene.add(cap);
  }
  // Sea is built by the graphics module (flow-map water, technique 8).

  // ---------- v1.1 graphics: 11 techniques (see src/graphics.ts) ----------
  const graphics = buildGraphics(scene, camera, renderer, sun, samples);
  for (const c of graphics.colliders) {
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setTranslation(c.x, c.hy, c.z)
      .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, c.yaw, 0))));
    world.createCollider(RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setFriction(0.6), b);
  }

  // ---------- Car body (Rapier) ----------
  const car = buildCar(0xb01020, true); scene.add(car.group);
  graphics.registerVehicle(car.group, [car.paint, car.glass, car.chrome]);
  const atParam = Number(new URLSearchParams(location.search).get('at'));
  const spawnIdx = Number.isFinite(atParam) && atParam > 0 ? Math.floor(atParam) % SAMPLES : 6; // QA scenic-spawn hook
  const spawnPos = samples[spawnIdx].clone(); spawnPos.y = 0.75;
  const spawnTan = samples[spawnIdx + 4].clone().sub(samples[spawnIdx]).normalize();
  const spawnYaw = Math.atan2(-spawnTan.x, -spawnTan.z);
  const chassisDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(spawnPos.x, spawnPos.y, spawnPos.z)
    .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spawnYaw, 0)))
    .setLinearDamping(0.02).setAngularDamping(0.55).setCcdEnabled(true);
  const chassis = world.createRigidBody(chassisDesc);
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.88, 0.34, 2.18).setTranslation(0, -0.18, 0)
      .setMass(CAR.mass).setFriction(0.3).setRestitution(0.08), chassis);

  const wheelLocal: [number, number, boolean][] = [ // x, z, driven(RWD)
    [-0.79, -1.35, false], [0.79, -1.35, false], [-0.79, 1.3, true], [0.79, 1.3, true],
  ];
  const wheelOmega = [0, 0, 0, 0];
  const wheelTravel = [0, 0, 0, 0];


  // ---------- v1.0 game state: modes / garage / progression / conditions ----------
  const CARS = [
    { name: 'Apex Coupe', power: 1, grip: 1, brakes: 1 },
    { name: 'Sakura Tuner', power: 0.88, grip: 1.12, brakes: 1.05 },
    { name: 'GT-Ridge', power: 1.22, grip: 0.96, brakes: 1.12 },
  ];
  const save = JSON.parse(localStorage.getItem('apex-save') || '{"credits":500,"xp":0,"bestLap":0}');
  let mode: 'free' | 'time' | 'sprint' | 'drift' = 'free';
  let carIndex = 0, weatherGrip = 1, driftScore = 0, checkpointIdx = 0, sprintStart = 0;
  const touch = { throttle: 0, brake: 0, left: 0, right: 0, hand: false };
  const persist = () => localStorage.setItem('apex-save', JSON.stringify(save));
  const profileText = () => { $('profile').textContent = `Credits ${save.credits} · XP ${save.xp} · Level ${1 + Math.floor(save.xp / 500)} · Best lap ${save.bestLap ? (save.bestLap / 1000).toFixed(2) + 's' : '—'}`; };
  profileText();

  // Checkpoint rings for Sprint mode
  const checkpointAt = [0.16, 0.34, 0.52, 0.7, 0.86, 0.995].map(f => Math.floor(SAMPLES * f) % SAMPLES);
  const rings = checkpointAt.map(idx => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.28, 10, 36),
      new THREE.MeshStandardMaterial({ color: 0xff8a00, emissive: 0xff6a00, emissiveIntensity: 1.4 }));
    ring.position.set(samples[idx].x, 5.4, samples[idx].z);
    const tan = samples[(idx + 4) % SAMPLES].clone().sub(samples[idx]);
    ring.rotation.y = Math.atan2(tan.x, tan.z);
    ring.visible = false; scene.add(ring); return ring;
  });

  // AI traffic: kinematic bodies following the spline in offset lanes
  const aiCars: { group: THREE.Group; body: RAPIER.RigidBody; s: number; speed: number; lane: number }[] = [];
  const aiColors = [0x2456c8, 0xe8e8e8, 0x18a058, 0xf2c230, 0x7030c0, 0x22262c];
  for (let i = 0; i < 6; i++) {
    const ai = buildCar(aiColors[i]); ai.group.userData.apexAiCar = true; scene.add(ai.group);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.88, 0.5, 2.18), body);
    aiCars.push({ group: ai.group, body, s: (i + 1) / 7, speed: 13 + i * 1.7, lane: i % 2 === 0 ? -3.1 : 3.1 });
  }

  // Rain particles
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(1400 * 3);
  for (let i = 0; i < 1400; i++) { rainPos[i * 3] = (Math.random() - .5) * 90; rainPos[i * 3 + 1] = Math.random() * 45; rainPos[i * 3 + 2] = (Math.random() - .5) * 90; }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0xaaccee, size: 0.14, transparent: true, opacity: 0.75 }));
  rain.visible = false; scene.add(rain);

  // Engine sound (WebAudio oscillator + filter; starts on user gesture)
  let audio: { ctx: AudioContext; osc: OscillatorNode; gain: GainNode } | null = null;
  function toggleSound(): boolean {
    if (audio) { audio.ctx.close(); audio = null; return false; }
    const ctx = new AudioContext();
    const osc = ctx.createOscillator(); osc.type = 'sawtooth';
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 900;
    const gain = ctx.createGain(); gain.gain.value = 0.045;
    osc.connect(filter).connect(gain).connect(ctx.destination); osc.start();
    audio = { ctx, osc, gain }; return true;
  }

  // Menu wiring
  const selectIn = (rowId: string, btn: HTMLElement) => {
    document.querySelectorAll(`#${rowId} button`).forEach(b => b.classList.toggle('sel', b === btn));
  };
  document.querySelectorAll('#mode-row button').forEach(b => b.addEventListener('click', () => {
    mode = (b as HTMLElement).dataset.mode as typeof mode; selectIn('mode-row', b as HTMLElement);
    rings.forEach(r => { r.visible = mode === 'sprint'; });
    checkpointIdx = 0; driftScore = 0; sprintStart = performance.now();
  }));
  document.querySelectorAll('#car-row button').forEach(b => b.addEventListener('click', () => {
    carIndex = Number((b as HTMLElement).dataset.car); selectIn('car-row', b as HTMLElement);
  }));
  document.querySelectorAll('#paint-row button').forEach(b => b.addEventListener('click', () => {
    car.paint.color.setHex(Number((b as HTMLElement).dataset.paint)); selectIn('paint-row', b as HTMLElement);
  }));
  const times = ['Day', 'Sunset', 'Night']; let timeIdx = 0;
  const skyUniforms = (sky.material as THREE.ShaderMaterial).uniforms;
  function applyTime(idx: number): void {
    timeIdx = idx; $('time-btn').textContent = `Time: ${times[timeIdx]}`;
    if (timeIdx === 0) {
      sun.intensity = 3.2; sun.color.setHex(0xfff2dd); scene.fog!.color.setHex(0xcfe4f2);
      skyUniforms.top.value.setHex(0x2f6fb8); skyUniforms.mid.value.setHex(0xbfe0f4); skyUniforms.bot.value.setHex(0xf6e3c2);
    }
    if (timeIdx === 1) {
      sun.intensity = 2.1; sun.color.setHex(0xff9a4d); scene.fog!.color.setHex(0xdfa87e);
      skyUniforms.top.value.setHex(0x46589e); skyUniforms.mid.value.setHex(0xe8a06a); skyUniforms.bot.value.setHex(0xffd9a0);
    }
    if (timeIdx === 2) {
      sun.intensity = 0.55; sun.color.setHex(0x8fb4e8); scene.fog!.color.setHex(0x14263e);
      skyUniforms.top.value.setHex(0x060d24); skyUniforms.mid.value.setHex(0x14263e); skyUniforms.bot.value.setHex(0x24344e);
    }
    hemi.intensity = [0.75, 0.45, 0.16][timeIdx];
    renderer.toneMappingExposure = [1.05, 1.0, 0.88][timeIdx];
    graphics.setTimeOfDay(timeIdx); // lantern emissive/bloom, shafts, mist, IBL level
  }
  $('time-btn').addEventListener('click', () => applyTime((timeIdx + 1) % 3));
  const weathers = ['Clear', 'Rain', 'Fog']; let weatherIdx = 0;
  function applyWeather(idx: number): void {
    weatherIdx = idx; $('weather-btn').textContent = `Weather: ${weathers[weatherIdx]}`;
    rain.visible = weatherIdx === 1; weatherGrip = weatherIdx === 1 ? 0.74 : 1;
    (scene.fog as THREE.Fog).near = weatherIdx === 2 ? 40 : 260;
    (scene.fog as THREE.Fog).far = weatherIdx === 2 ? 420 : 1500;
  }
  $('weather-btn').addEventListener('click', () => applyWeather((weatherIdx + 1) % 3));
  // Quality: Ultra/High carry GTAO+bloom+planar reflection+PCSS; default High on
  // desktop, Medium on coarse-pointer/mobile so phones stay safe.
  const isMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
  let quality: Quality = isMobile ? 'Medium' : 'High';
  function applyQuality(q: Quality): void {
    quality = q; $('quality-btn').textContent = `Quality: ${q}`;
    graphics.setQuality(q);
  }
  $('quality-btn').addEventListener('click', () => {
    applyQuality(QUALITIES[(QUALITIES.indexOf(quality) + 1) % QUALITIES.length]);
  });
  // QA / shareable view params: ?quality=Ultra&time=Night&weather=Fog&drive=1&at=125
  const params = new URLSearchParams(location.search);
  const qParam = QUALITIES.find(q => q.toLowerCase() === (params.get('quality') || '').toLowerCase());
  applyQuality(qParam || quality);
  const tParam = times.findIndex(t => t.toLowerCase() === (params.get('time') || '').toLowerCase());
  applyTime(tParam >= 0 ? tParam : 0);
  const wParam = weathers.findIndex(w => w.toLowerCase() === (params.get('weather') || '').toLowerCase());
  if (wParam >= 0) applyWeather(wParam);
  $('sound-btn').addEventListener('click', () => { $('sound-btn').textContent = `Sound: ${toggleSound() ? 'On' : 'Off'}`; });
  $('drive-btn').addEventListener('click', () => { $('menu').classList.add('hidden'); lapStart = performance.now(); sprintStart = performance.now(); });
  addEventListener('keydown', e => { if (e.code === 'KeyM') $('menu').classList.toggle('hidden'); });
  if (new URLSearchParams(location.search).get('drive') === '1') $('menu').classList.add('hidden');
  document.querySelectorAll('[data-touch]').forEach(b => {
    const k = (b as HTMLElement).dataset.touch!;
    const on = (e: Event) => { e.preventDefault(); if (k === 'hand') touch.hand = true; else (touch as unknown as Record<string, number>)[k] = 1; };
    const off = () => { if (k === 'hand') touch.hand = false; else (touch as unknown as Record<string, number>)[k] = 0; };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off);
  });

  // ---------- Input ----------
  const keys = new Set<string>();
  addEventListener('keydown', e => { keys.add(e.code); if (e.code === 'KeyR') resetCar(); if (e.code === 'KeyC') camMode = (camMode + 1) % 3; });
  addEventListener('keyup', e => keys.delete(e.code));
  let camMode = 0; // 0 chase, 1 hood, 2 top
  $('reset').addEventListener('click', () => resetCar());
  $('camera').addEventListener('click', () => { camMode = (camMode + 1) % 3; });
  for (const [id, key] of [['t-grip', 'grip'], ['t-power', 'power'], ['t-susp', 'suspension'], ['t-brake', 'brakes']] as const) {
    const el = $(id) as HTMLInputElement;
    const show = () => { (el.nextElementSibling as HTMLElement).textContent = Number(el.value).toFixed(2); };
    el.addEventListener('input', () => { tuning[key] = Number(el.value); show(); }); show();
  }

  let gear = 1, shiftTimer = 0, steerAngle = 0, rpm = CAR.idleRpm, simSteps = 0;
  let lapStart = performance.now(), bestLap = save.bestLap || Infinity, lastIdx = spawnIdx, lapArmed = false;
  function resetCar(): void {
    const p = samples[spawnIdx];
    chassis.setTranslation({ x: p.x, y: 0.75, z: p.z }, true);
    chassis.setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spawnYaw, 0)), true);
    chassis.setLinvel({ x: 0, y: 0, z: 0 }, true); chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
    wheelOmega.fill(0); gear = 1; steerAngle = 0; lapStart = performance.now(); lapArmed = false; lastIdx = spawnIdx;
  }

  const qaDrive = new URLSearchParams(location.search).get('drive') === '1'; // headless QA hook
  function readInput(): { throttle: number; brake: number; steer: number; handbrake: boolean } {
    let throttle = qaDrive || touch.throttle || keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
    let brake = touch.brake || keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
    let steer = (keys.has('KeyA') || keys.has('ArrowLeft') || touch.left ? 1 : 0) + (keys.has('KeyD') || keys.has('ArrowRight') || touch.right ? -1 : 0);
    let handbrake = keys.has('Space') || touch.hand;
    const gp = navigator.getGamepads?.()[0];
    if (gp) {
      steer += -gp.axes[0] || 0;
      throttle = Math.max(throttle, gp.buttons[7]?.value || 0);
      brake = Math.max(brake, gp.buttons[6]?.value || 0);
      handbrake = handbrake || !!gp.buttons[0]?.pressed;
    }
    return { throttle, brake, steer: THREE.MathUtils.clamp(steer, -1, 1), handbrake };
  }

  const V = () => new THREE.Vector3();
  function physicsStep(dt: number): void { simSteps++;
    const input = readInput();
    const pos = chassis.translation(), rot = chassis.rotation();
    const quat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const fwd = V().set(0, 0, -1).applyQuaternion(quat);
    const right = V().set(1, 0, 0).applyQuaternion(quat);
    const up = V().set(0, 1, 0).applyQuaternion(quat);
    const linvel = chassis.linvel(), angvel = chassis.angvel();
    const vel = V().set(linvel.x, linvel.y, linvel.z);
    const speedF = vel.dot(fwd);

    // Steering: speed-sensitive, smoothed
    const maxSteer = THREE.MathUtils.degToRad(Math.max(6.5, CAR.maxSteerDeg / (1 + Math.abs(speedF) * 0.055)));
    const steerTarget = input.steer * maxSteer;
    steerAngle += THREE.MathUtils.clamp(steerTarget - steerAngle, -dt * 3.2, dt * 3.2);

    // Gearbox
    shiftTimer = Math.max(0, shiftTimer - dt);
    let throttle = input.throttle, brakePedal = input.brake;
    if (gear >= 0 && brakePedal > 0 && speedF < 0.6 && throttle === 0) gear = 0;
    const rpmNow = Math.max(rpmForSpeed(speedF, gear), CAR.idleRpm + throttle * 1600);
    const nextGear = autoGear(speedF, gear, throttle, brakePedal, rpmNow);
    if (nextGear !== gear) { gear = nextGear; shiftTimer = gear > 0 ? 0.22 : 0; }
    if (gear < 0) { throttle = brakePedal; brakePedal = 0; }
    rpm = gear === 0 ? CAR.idleRpm + input.throttle * 2600
      : Math.max(rpmForSpeed(speedF, gear), CAR.idleRpm + throttle * (speedF < 4 ? 2400 : 500));
    rpm = Math.min(rpm, CAR.redlineRpm + 200);

    const effTuning = { ...tuning, power: tuning.power * CARS[carIndex].power, grip: tuning.grip * CARS[carIndex].grip, brakes: tuning.brakes * CARS[carIndex].brakes };
    const driveTotal = shiftTimer > 0 ? 0 : driveForceAtWheels(Math.max(rpm, 2700), gear, throttle, effTuning);
    const mu = CAR.mu * effTuning.grip * weatherGrip;
    const springK = 38000 * tuning.suspension, damper = 4300 * Math.sqrt(tuning.suspension);
    const restLen = 0.42;

    chassis.resetForces(false); chassis.resetTorques(false);
    // Aero drag + rolling resistance at CG
    const drag = vel.clone().multiplyScalar(-0.5 * 1.225 * CAR.dragCdA * vel.length());
    chassis.addForce({ x: drag.x, y: 0, z: drag.z }, true);

    wheelLocal.forEach(([lx, lz, driven], wi) => {
      const attach = V().set(lx, -0.05, lz).applyQuaternion(quat).add(V().set(pos.x, pos.y, pos.z));
      const origin = attach.clone().addScaledVector(up, 0.25);
      const ray = new RAPIER.Ray(origin, up.clone().negate());
      const hit = world.castRay(ray, restLen + CAR.wheelRadius + 0.25, true, undefined, undefined, undefined, chassis);
      if (!hit) { wheelTravel[wi] = restLen; if (driven) wheelOmega[wi] += dt * 30 * throttle; return; }
      const groundDist = hit.timeOfImpact - 0.25;
      const suspLen = THREE.MathUtils.clamp(groundDist - CAR.wheelRadius, 0.05, restLen + 0.2);
      const compression = restLen - suspLen;
      wheelTravel[wi] = suspLen;
      const contact = attach.clone().addScaledVector(up, -groundDist);
      const r = contact.clone().sub(V().set(pos.x, pos.y, pos.z));
      const pointVel = vel.clone().add(V().set(angvel.x, angvel.y, angvel.z).cross(r));
      const compVel = -pointVel.dot(up);
      const load = Math.max(0, springK * compression + damper * compVel);
      const suspForce = up.clone().multiplyScalar(load);
      chassis.addForceAtPoint({ x: suspForce.x, y: suspForce.y, z: suspForce.z }, contact, true);
      if (load <= 1) return;

      const steer = wi < 2 ? steerAngle : 0;
      const wFwd = fwd.clone().applyAxisAngle(up, steer);
      const wRight = right.clone().applyAxisAngle(up, steer);
      const vf = pointVel.dot(wFwd), vl = pointVel.dot(wRight);

      // Longitudinal: wheel spin dynamics + slip tyre
      const slip = (wheelOmega[wi] * CAR.wheelRadius - vf) / Math.max(3, Math.abs(vf));
      let longForce = tyreLongitudinalForce(slip, load, mu);
      const driveShare = driven ? driveTotal / 2 : 0;
      let brakeTorque = 0;
      if (brakePedal > 0) {
        const want = (CAR.brakeForce * effTuning.brakes * brakePedal) / 4 * (wi < 2 ? 1.25 : 0.75);
        brakeTorque = absBrakeForce(want, slip, load, mu) * CAR.wheelRadius;
      }
      if (input.handbrake && driven) brakeTorque = Math.max(brakeTorque, load * mu * CAR.wheelRadius * 1.4);
      const wheelInertia = 1.15;
      const netTorque = driveShare * CAR.wheelRadius - longForce * CAR.wheelRadius
        - Math.sign(wheelOmega[wi]) * brakeTorque - wheelOmega[wi] * 0.6;
      wheelOmega[wi] += (netTorque / wheelInertia) * dt;
      if (input.handbrake && driven && Math.abs(wheelOmega[wi]) < 2.5) wheelOmega[wi] = 0;
      if (!driven && brakePedal === 0) wheelOmega[wi] += ((vf / CAR.wheelRadius) - wheelOmega[wi]) * Math.min(1, dt * 18);
      longForce = tyreLongitudinalForce((wheelOmega[wi] * CAR.wheelRadius - vf) / Math.max(3, Math.abs(vf)), load, mu);

      // Lateral: slip-angle tyre; handbrake breaks rear grip for drift
      const slipAngle = Math.atan2(vl, Math.abs(vf) + 1.2);
      const latMu = mu * (input.handbrake && driven ? 0.38 : 1);
      let latForce = tyreLateralForce(slipAngle, load, latMu);
      // Friction circle
      const mag = Math.hypot(longForce, latForce), cap = mu * load;
      if (mag > cap) { longForce *= cap / mag; latForce *= cap / mag; }
      const force = wFwd.multiplyScalar(longForce).add(wRight.multiplyScalar(latForce));
      chassis.addForceAtPoint({ x: force.x, y: 0, z: force.z }, contact, true);
    });
    world.step();
  }

  // ---------- Loop ----------
  $('loading').remove();
  let last = performance.now(), accumulator = 0;
  const camPos = camera.position.set(spawnPos.x - spawnTan.x * 10, 4, spawnPos.z - spawnTan.z * 10);
  function fmt(ms: number): string {
    if (!isFinite(ms)) return '--:--.---';
    const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
    return `${m}:${s.toFixed(3).padStart(6, '0')}`;
  }
  function frame(now: number): void {
    requestAnimationFrame(frame);
    const frameDt = Math.min(0.05, (now - last) / 1000); last = now;
    accumulator += frameDt;
    const step = 1 / 120;
    let n = 0;
    while (accumulator >= step && n < 8) { physicsStep(step); accumulator -= step; n++; }
    if (n === 8) accumulator = 0;

    const pos = chassis.translation(), rot = chassis.rotation();
    car.group.position.set(pos.x, pos.y - 0.70, pos.z);
    car.group.quaternion.set(rot.x, rot.y, rot.z, rot.w);
    const quat = car.group.quaternion;
    const fwd = V().set(0, 0, -1).applyQuaternion(quat);
    const vel = chassis.linvel();
    const speedF = V().set(vel.x, vel.y, vel.z).dot(fwd);
    car.wheels.forEach((w, i) => {
      w.rotation.x -= wheelOmega[i] * frameDt;
      car.steerPivots[i].rotation.y = i < 2 ? steerAngle : 0;
      car.steerPivots[i].position.y = CAR.wheelRadius + (0.42 - wheelTravel[i]) * 0.55;
    });
    const braking = readInput().brake > 0 && gear >= 0;
    car.brakeMats.forEach(m => { m.emissiveIntensity = braking ? 3.2 : 0.7; });

    // Lap timing by nearest sample progress
    let bestI = lastIdx, bestD = Infinity;
    for (let k = -30; k <= 90; k++) {
      const i = (lastIdx + k + SAMPLES) % SAMPLES;
      const d = (samples[i].x - pos.x) ** 2 + (samples[i].z - pos.z) ** 2;
      if (d < bestD) { bestD = d; bestI = i; }
    }
    if (bestI > SAMPLES * 0.55) lapArmed = true;
    if (lapArmed && bestI < SAMPLES * 0.08 && lastIdx > SAMPLES * 0.8) {
      const lap = now - lapStart; bestLap = Math.min(bestLap, lap); save.bestLap = bestLap; save.credits += 250; save.xp += 120; persist(); profileText(); lapStart = now; lapArmed = false;
    }
    lastIdx = bestI;

    // Cameras (smooth transitions)
    const carPos = car.group.position;
    if (camMode === 0) {
      const desired = carPos.clone().addScaledVector(fwd, -9.5).add(V().set(0, 3.4, 0));
      camPos.lerp(desired, 1 - Math.exp(-frameDt * 4.5));
      camera.position.copy(camPos);
      camera.lookAt(carPos.clone().addScaledVector(fwd, 7).add(V().set(0, 1.1, 0)));
    } else if (camMode === 2) {
      camPos.lerp(carPos.clone().add(V().set(0, 42, 0.01)), 1 - Math.exp(-frameDt * 6));
      camera.position.copy(camPos); camera.lookAt(carPos);
    } else {
      const hood = V().set(-0.36, 1.12, -0.5).applyQuaternion(quat).add(carPos);
      camPos.lerp(hood, 1 - Math.exp(-frameDt * 18));
      camera.position.copy(camPos);
      camera.lookAt(hood.clone().addScaledVector(fwd, 30));
    }
    sun.position.set(carPos.x + 180, 260, carPos.z + 90);
    sun.target.position.copy(carPos);


    // AI traffic movement
    for (const ai of aiCars) {
      ai.s = (ai.s + (ai.speed * frameDt) / trackLength) % 1;
      const fIdx = ai.s * SAMPLES, i0 = Math.floor(fIdx) % SAMPLES, i1 = (i0 + 1) % SAMPLES;
      const p = samples[i0].clone().lerp(samples[i1], fIdx - Math.floor(fIdx));
      const tan = samples[(i0 + 4) % SAMPLES].clone().sub(samples[i0]).normalize();
      const side = V().set(-tan.z, 0, tan.x);
      p.addScaledVector(side, ai.lane);
      const yaw = Math.atan2(-tan.x, -tan.z);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      ai.group.position.set(p.x, 0, p.z); ai.group.quaternion.copy(q);
      ai.body.setNextKinematicTranslation({ x: p.x, y: 0.55, z: p.z });
      ai.body.setNextKinematicRotation(q);
    }
    // Sprint checkpoints
    if (mode === 'sprint' && checkpointIdx < rings.length) {
      const rp = rings[checkpointIdx].position;
      rings.forEach((r, i) => { (r.material as THREE.MeshStandardMaterial).emissiveIntensity = i === checkpointIdx ? 2.2 : 0.35; r.rotation.z += frameDt * 0.6; });
      if ((pos.x - rp.x) ** 2 + (pos.z - rp.z) ** 2 < 64) {
        checkpointIdx++; save.credits += 100; save.xp += 40; persist(); profileText();
        if (checkpointIdx >= rings.length) { save.credits += 500; save.xp += 200; persist(); profileText(); checkpointIdx = 0; sprintStart = now; }
      }
    }
    // Drift scoring
    const latVel = Math.abs(V().set(vel.x, vel.y, vel.z).dot(V().set(1, 0, 0).applyQuaternion(quat)));
    if (mode === 'drift' && Math.abs(speedF) > 8 && latVel > 3.2) driftScore += latVel * Math.abs(speedF) * frameDt * 2.2;
    // Rain follows camera, falls
    if (rain.visible) {
      rain.position.set(camera.position.x, 0, camera.position.z);
      const arr = (rainGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < 1400; i++) { arr[i * 3 + 1] -= frameDt * 38; if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] = 45; }
      rainGeo.attributes.position.needsUpdate = true;
    }
    if (audio) audio.osc.frequency.value = 55 + (rpm / CAR.redlineRpm) * 330;
    $('modeinfo').textContent =
      mode === 'sprint' ? `Sprint checkpoint ${Math.min(checkpointIdx + 1, rings.length)}/${rings.length} · ${fmt(now - sprintStart)}` :
      mode === 'drift' ? `Drift score ${Math.floor(driftScore)}` :
      mode === 'time' ? `Time Trial · ${CARS[carIndex].name}` : `Free Roam · ${CARS[carIndex].name} · Credits ${save.credits}`;

    // HUD
    $('speed').textContent = String(Math.round(Math.abs(speedF) * 3.6));
    $('gear').textContent = gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
    $('rpm').textContent = `${Math.round(rpm)} rpm`;
    ($('rpmfill') as HTMLElement).style.width = `${Math.min(100, (rpm / CAR.redlineRpm) * 100)}%`;
    $('lap').textContent = `Lap ${fmt(now - lapStart)} · Best ${fmt(bestLap)}`;
    (window as unknown as { __apex: unknown }).__apex = {
      speedKmh: Math.abs(speedF) * 3.6, gear, rpm, x: pos.x, y: pos.y, z: pos.z, simSteps, wheelOmega: [...wheelOmega],
      graphics: graphics.state(),
    };
    graphics.setVehicleState({
      x: pos.x, y: pos.y, z: pos.z,
      yaw: Math.atan2(-fwd.x, -fwd.z),
      vx: vel.x, vz: vel.z, speed: speedF,
      latSpeed: V().set(vel.x, vel.y, vel.z).dot(V().set(1, 0, 0).applyQuaternion(quat)),
      throttle: readInput().throttle, rpmNorm: rpm / CAR.redlineRpm,
    });
    graphics.update(frameDt, now / 1000);
    graphics.render();
  }
  requestAnimationFrame(frame);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    graphics.resize(innerWidth, innerHeight);
  });
}

main().catch(err => { $('loading').textContent = `Failed to load: ${err}`; console.error(err); });
