import * as THREE from 'three';

/*
 * Оригинальный персонаж NAMYS RELIEF: «чиби»-пропорции, мягкие материалы, кудри из сфер.
 * Модель строится процедурно из параметров (без внешних GLB): лёгкая, тонируется на лету
 * и одинаково выглядит для шаблонов, локального конструктора и ИИ-описаний.
 */
export type Species = 'kid' | 'bear' | 'robot' | 'cat';
export type Hair = 'curly' | 'short' | 'bun' | 'spiky' | 'none';
export type Expression = 'smile' | 'neutral' | 'surprised' | 'sleepy' | 'laugh';
export type Hat = 'none' | 'cap' | 'crown' | 'beanie';

export interface CharacterParams {
  name: string;
  role: string;
  species: Species;
  skin: string;
  hair: Hair;
  hairColor: string;
  outfit: string;
  accent: string;
  pants: string;
  shoes: string;
  expression: Expression;
  glasses: boolean;
  hat: Hat;
  style: 'soft' | 'clay' | 'toon';
}

export const DEFAULT_CHARACTER: CharacterParams = {
  name: 'Шовчик', role: 'none', species: 'kid', skin: '#E8BFA7', hair: 'short', hairColor: '#4A2B28',
  outfit: '#8D354A', accent: '#F2D6A2', pants: '#34445A', shoes: '#A94B59', expression: 'neutral', glasses: false, hat: 'none', style: 'soft',
};

export interface Parts {
  head: THREE.Group; torso: THREE.Group; pelvis: THREE.Group;
  upperArmL: THREE.Group; upperArmR: THREE.Group; lowerArmL: THREE.Group; lowerArmR: THREE.Group;
  thighL: THREE.Group; thighR: THREE.Group; shinL: THREE.Group; shinR: THREE.Group;
  face: Face;
  seam: THREE.Group;
  stuffing: THREE.Group;
}
export interface Face { setExpression(e: Expression): void; blink(v: number): void; look(x: number, y: number): void; setPhoto(texture: THREE.Texture | null): void }

function mat(color: string, style: CharacterParams['style'], opts: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  if (style === 'toon') return new THREE.MeshToonMaterial({ color });
  return new THREE.MeshPhysicalMaterial({
    color, roughness: style === 'clay' ? 0.85 : 0.6, sheen: style === 'soft' ? 0.8 : 0.2, sheenRoughness: 0.6,
    sheenColor: new THREE.Color(color).offsetHSL(0, -0.1, 0.15), clearcoat: style === 'clay' ? 0.1 : 0, ...opts,
  });
}

function capsule(r: number, len: number, m: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 16), m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
const group = (...children: THREE.Object3D[]) => { const g = new THREE.Group(); g.add(...children); return g; };

/** Размеры частей — совпадают с физическими телами в engine.ts */
export const DIM = {
  headR: 0.42, torso: [0.27, 0.36] as const, pelvis: [0.24, 0.12] as const,
  upperArm: [0.085, 0.22] as const, lowerArm: [0.08, 0.2] as const,
  thigh: [0.1, 0.22] as const, shin: [0.095, 0.22] as const,
};

export function buildCharacter(p: CharacterParams): Parts {
  const skin = mat(p.species === 'robot' ? '#C9D4E3' : p.skin, p.style, p.species === 'robot' ? { metalness: 0.5, roughness: 0.35 } : {});
  const outfit = mat(p.outfit, p.style);
  const accent = mat(p.accent, p.style);
  const pants = mat(p.pants, p.style);
  const shoes = mat(p.shoes, p.style);

  // ---------- голова ----------
  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(DIM.headR, 48, 36), skin);
  headMesh.scale.set(1, 0.94, 0.96);
  headMesh.castShadow = true;
  const head = group(headMesh);
  head.scale.set(0.94, 1.06, 0.92);
  // Отдельная UV-поверхность лица повторяет форму головы, а не растягивает фото по всей сфере.
  const photoMaterial = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.92, metalness: 0 });
  const photoPatch = new THREE.Mesh(new THREE.SphereGeometry(DIM.headR + 0.012, 48, 32, Math.PI / 4, Math.PI / 2, Math.PI / 3, Math.PI / 3), photoMaterial);
  photoPatch.scale.copy(headMesh.scale);
  photoPatch.visible = false;
  photoPatch.renderOrder = 2;
  head.add(photoPatch);
  const facialFeatures: THREE.Object3D[] = [];

  // щёки
  const blushMat = new THREE.MeshBasicMaterial({ color: '#F29AA8', transparent: true, opacity: 0.45 });
  for (const s of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.CircleGeometry(0.07, 20), blushMat);
    b.position.set(s * 0.22, -0.07, 0.355);
    b.rotation.y = s * 0.55;
    head.add(b);
    facialFeatures.push(b);
  }

  // глаза
  const eyeWhite = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 });
  const pupilMat = new THREE.MeshPhysicalMaterial({ color: '#1A1530', roughness: 0.1, clearcoat: 1 });
  const eyes: { root: THREE.Group; pupil: THREE.Mesh; lid: THREE.Mesh }[] = [];
  for (const s of [-1, 1]) {
    const root = new THREE.Group();
    root.position.set(s * 0.14, 0.02, 0.34);
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.085, 24, 18), eyeWhite);
    white.scale.z = 0.55;
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.06, 24, 18), pupilMat);
    pupil.position.z = 0.03;
    pupil.scale.z = 0.5;
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff' }));
    shine.position.set(0.02, 0.025, 0.06);
    pupil.add(shine);
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), skin);
    lid.rotation.x = -Math.PI / 2;
    lid.scale.set(1, 1, 0.62);
    lid.position.z = 0.005;
    root.add(white, pupil, lid);
    head.add(root);
    facialFeatures.push(root);
    eyes.push({ root, pupil, lid });
  }
  // брови
  const browMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(p.hairColor).offsetHSL(0, 0, -0.25) });
  const brows = [-1, 1].map((s) => {
    const b = capsule(0.012, 0.07, browMat);
    b.rotation.z = Math.PI / 2;
    b.position.set(s * 0.14, 0.13, 0.36);
    head.add(b);
    facialFeatures.push(b);
    return b;
  });

  // рот: три формы, видна одна
  const mouthMat = new THREE.MeshStandardMaterial({ color: '#7A2E3F', roughness: 0.5 });
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.016, 10, 24, Math.PI), mouthMat);
  smile.rotation.z = Math.PI;
  smile.position.set(0, -0.12, 0.39);
  const open = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 16), mouthMat);
  open.scale.set(1, 1.2, 0.4);
  open.position.set(0, -0.14, 0.38);
  const flat = capsule(0.014, 0.08, mouthMat);
  flat.rotation.z = Math.PI / 2;
  flat.position.set(0, -0.13, 0.39);
  const laugh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 20, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mouthMat);
  laugh.scale.set(1, 0.9, 0.45);
  laugh.position.set(0, -0.1, 0.37);
  head.add(smile, open, flat, laugh);
  facialFeatures.push(smile, open, flat, laugh);

  // нос
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), mat(new THREE.Color(p.skin).offsetHSL(0, 0.1, -0.05).getStyle(), p.style));
  nose.position.set(0, -0.04, 0.41);
  if (p.species !== 'robot') { head.add(nose); facialFeatures.push(nose); }

  // ---------- вид ----------
  const hairMat = mat(p.hairColor, p.style, { sheen: 1 });
  if (p.species === 'bear' || p.species === 'cat') {
    for (const s of [-1, 1]) {
      const ear = p.species === 'bear'
        ? new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), hairMat)
        : new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 20), hairMat);
      ear.position.set(s * 0.27, 0.33, -0.02);
      ear.rotation.z = -s * 0.35;
      ear.castShadow = true;
      head.add(ear);
    }
  }
  if (p.species === 'robot') {
    const ant = capsule(0.012, 0.18, mat('#8C96A8', p.style, { metalness: 0.6 }));
    ant.position.set(0, 0.5, 0);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshStandardMaterial({ color: p.accent, emissive: p.accent, emissiveIntensity: 0.8 }));
    tip.position.y = 0.12;
    ant.add(tip);
    head.add(ant);
  }

  // ---------- волосы ----------
  if (p.species === 'kid' && p.hair !== 'none') {
    const curls = new THREE.Group();
    const rnd = mulberry(7);
    if (p.hair === 'curly') {
      const geo = new THREE.SphereGeometry(0.062, 14, 10);
      for (let i = 0; i < 46; i++) {
        const theta = rnd() * Math.PI * 2;
        const phi = rnd() * 1.25;
        const r = DIM.headR + 0.06 + rnd() * 0.04;
        const c = new THREE.Mesh(geo, hairMat);
        const back = Math.cos(theta) < -0.1 ? 1 : 0;
        const pos = new THREE.Vector3().setFromSphericalCoords(r, phi + back * 0.5 * rnd(), theta);
        if (pos.z > 0.18 && pos.y < 0.2) continue; // открываем лицо
        c.position.copy(pos);
        c.scale.set(1, 0.82, 0.9);
        c.lookAt(0, 0, 0);
        c.rotateZ(rnd() * 3);
        c.castShadow = true;
        curls.add(c);
      }
    } else if (p.hair === 'short' || p.hair === 'bun' || p.hair === 'spiky') {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(DIM.headR + 0.025, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat);
      cap.rotation.x = -0.25;
      cap.castShadow = true;
      curls.add(cap);
      if (p.hair === 'bun') {
        const bun = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 16), hairMat);
        bun.position.set(0, 0.47, -0.08);
        curls.add(bun);
      }
      if (p.hair === 'spiky') {
        for (let i = 0; i < 9; i++) {
          const sp = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 10), hairMat);
          const a = (i / 9) * Math.PI * 2;
          sp.position.set(Math.cos(a) * 0.18, 0.42, Math.sin(a) * 0.18 - 0.04);
          sp.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
          curls.add(sp);
        }
      }
    }
    head.add(curls);
  }

  // ---------- аксессуары ----------
  if (p.glasses) {
    const gm = new THREE.MeshStandardMaterial({ color: '#211747', roughness: 0.3 });
    for (const s of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 24), gm);
      rim.position.set(s * 0.14, 0.02, 0.4);
      head.add(rim);
    }
    const bridge = capsule(0.01, 0.06, gm);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, 0.03, 0.41);
    head.add(bridge);
  }
  if (p.hat !== 'none') head.add(buildHat(p.hat, p.accent));

  // ---------- тело ----------
  const torsoMesh = capsule(DIM.torso[0], DIM.torso[1] - DIM.torso[0], outfit);
  torsoMesh.scale.set(1.05, 1, 0.82);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.045, 10, 24), accent);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = DIM.torso[1] / 2 + 0.02;
  const zip = capsule(0.012, 0.26, accent);
  zip.position.set(0, 0, DIM.torso[0] * 0.82);
  const torso = group(torsoMesh, collar, zip);
  const seam = new THREE.Group();
  const seamMat = new THREE.MeshStandardMaterial({ color: '#D98783', roughness: 0.9 });
  const seamRing = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.009, 6, 48), seamMat);
  seamRing.position.set(0, 0.02, DIM.torso[0] * 0.84 + 0.025); seam.add(seamRing);
  for (let i = 0; i < 14; i++) { const stitch = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), seamMat); const a = i / 14 * Math.PI * 2; stitch.position.set(Math.cos(a) * 0.22, Math.sin(a) * 0.22 + 0.02, DIM.torso[0] * 0.84 + 0.03); seam.add(stitch); }
  torso.add(seam);
  const stuffing = new THREE.Group();
  const stuffingMat = new THREE.MeshStandardMaterial({ color: '#FFF8EC', roughness: 1 });
  for (let i = 0; i < 9; i++) { const puff = new THREE.Mesh(new THREE.SphereGeometry(0.055 + Math.random() * 0.025, 10, 8), stuffingMat); const a = i * 2.399; const radius = 0.13 + (i % 3) * 0.025; puff.position.set(Math.cos(a) * radius, Math.sin(a) * radius + 0.02, DIM.torso[0] * 0.9 + 0.035); stuffing.add(puff); }
  stuffing.visible = false; torso.add(stuffing);
  for (const s of [-1, 1]) {
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), accent);
    btn.position.set(s * 0.1, 0.02, DIM.torso[0] * 0.8);
    torso.add(btn);
  }

  const pelvisMesh = capsule(DIM.pelvis[0], DIM.pelvis[1], pants);
  pelvisMesh.rotation.z = Math.PI / 2;
  pelvisMesh.scale.set(1, 1, 0.85);
  const pelvis = group(pelvisMesh);

  const limb = (r: number, l: number, m: THREE.Material, end?: THREE.Object3D) => {
    const g = group(capsule(r, l, m));
    if (end) g.add(end);
    return g;
  };
  const hand = () => { const h = new THREE.Mesh(new THREE.SphereGeometry(0.085, 18, 14), skin); h.position.y = -DIM.lowerArm[1] / 2 - 0.06; h.castShadow = true; return h; };
  const shoe = () => {
    const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.1, 6, 14), shoes);
    s.rotation.x = Math.PI / 2;
    s.position.set(0, -DIM.shin[1] / 2 - 0.08, 0.05);
    s.castShadow = true;
    return s;
  };
  const sleeve = (len: number) => limb(DIM.upperArm[0], len, outfit);

  const parts: Parts = {
    head, torso, pelvis,
    upperArmL: sleeve(DIM.upperArm[1]), upperArmR: sleeve(DIM.upperArm[1]),
    lowerArmL: limb(DIM.lowerArm[0], DIM.lowerArm[1], skin, hand()), lowerArmR: limb(DIM.lowerArm[0], DIM.lowerArm[1], skin, hand()),
    thighL: limb(DIM.thigh[0], DIM.thigh[1], pants), thighR: limb(DIM.thigh[0], DIM.thigh[1], pants),
    shinL: limb(DIM.shin[0], DIM.shin[1], skin, shoe()), shinR: limb(DIM.shin[0], DIM.shin[1], skin, shoe()),
    seam,
    stuffing,
    face: {
      setPhoto(texture) {
        photoMaterial.map = texture;
        photoMaterial.needsUpdate = true;
        photoPatch.visible = Boolean(texture);
        facialFeatures.forEach((feature) => { feature.visible = !texture; });
      },
      setExpression(e) {
        const photoOn = photoPatch.visible;
        smile.visible = !photoOn && e === 'smile';
        open.visible = !photoOn && e === 'surprised';
        flat.visible = !photoOn && (e === 'neutral' || e === 'sleepy');
        laugh.visible = !photoOn && e === 'laugh';
        const lidY = e === 'sleepy' ? 0.55 : e === 'laugh' ? 0.4 : 0;
        for (const ey of eyes) ey.lid.userData.base = lidY;
        brows.forEach((b, i) => { b.position.y = e === 'surprised' ? 0.17 : 0.13; b.rotation.z = Math.PI / 2 + (e === 'neutral' ? (i ? 0.15 : -0.15) : 0); });
      },
      blink(v) {
        for (const ey of eyes) {
          const base = (ey.lid.userData.base as number) ?? 0;
          const k = Math.max(base, v);
          ey.lid.visible = !photoPatch.visible && k > 0.02;
          ey.lid.rotation.x = -Math.PI / 2 + (1 - k) * -1.1;
        }
      },
      look(x, y) {
        for (const ey of eyes) ey.pupil.position.set(x * 0.025, y * 0.02, 0.03);
      },
    },
  };
  parts.face.setExpression(p.expression);
  parts.face.blink(0);
  return parts;
}

export function buildHat(kind: Hat, color: string) {
  const g = new THREE.Group();
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.5, sheen: 0.6 });
  if (kind === 'cap') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.44, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), m);
    dome.position.y = 0.12;
    const bill = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 24, 1, false, -Math.PI / 2, Math.PI), m);
    bill.position.set(0, 0.13, 0.25);
    g.add(dome, bill);
  } else if (kind === 'crown') {
    const gold = new THREE.MeshPhysicalMaterial({ color: '#F2C94C', metalness: 0.8, roughness: 0.25 });
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.12, 24, 1, true), gold);
    ring.position.y = 0.46;
    g.add(ring);
    for (let i = 0; i < 6; i++) {
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 10), gold);
      const a = (i / 6) * Math.PI * 2;
      tip.position.set(Math.cos(a) * 0.24, 0.57, Math.sin(a) * 0.24);
      g.add(tip);
    }
  } else if (kind === 'beanie') {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.45, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), m);
    b.position.y = 0.1;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), new THREE.MeshPhysicalMaterial({ color: '#ffffff', sheen: 1, roughness: 0.9 }));
    pom.position.y = 0.58;
    g.add(b, pom);
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return g;
}

/** Детерминированный генератор, чтобы кудри не «прыгали» при пересборке */
function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
