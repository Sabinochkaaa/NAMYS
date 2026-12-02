import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { buildCharacter, buildHat, DIM, type CharacterParams, type Expression, type Hat, type Parts } from './character';
import { ReliefAudio, type Sfx } from './audio';

/*
 * NAMYS RELIEF — движок сцены. three.js рисует, cannon-es считает настоящую физику:
 * персонаж — ragdoll из 11 тел и 10 шарнирных ограничений (ConeTwist), стоящий за счёт
 * мягкой «пружины равновесия», которая отключается при сильном толчке и плавно возвращается.
 * Игра изолирована: не обращается к API обращений, ничего не сохраняет.
 */
export type ToolId =
  | 'grab' | 'pillow' | 'plush' | 'duck' | 'ball' | 'blocks' | 'feather' | 'bubbles' | 'fan'
  | 'trampoline' | 'magnet' | 'confetti' | 'hearts' | 'slowmo' | 'seam' | 'cotton' | 'rope' | 'stretch' | 'squeeze';
export type Mode = 'free' | 'lab' | 'relax' | 'scene';
export type EnvId = 'studio' | 'park' | 'space' | 'beach';

const G_CHAR = 2, G_WORLD = 1, G_ITEM = 4, G_GHOST = 8;
const MAX_ITEMS = 28;

interface Item { body: CANNON.Body; mesh: THREE.Object3D; kind: ToolId; born: number; float?: boolean; sfx: Sfx }
interface Particle { p: THREE.Vector3; v: THREE.Vector3; life: number; color: THREE.Color; size: number }

export interface EngineStats { fps: number; quality: 'high' | 'low'; items: number; calm: number }

export class ReliefEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  private world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  private clock = performance.now();
  private raf = 0;
  private disposed = false;
  private faceTexture: THREE.Texture | null = null;
  private arenaMode = false;
  private arenaGroup = new THREE.Group();
  private arenaTargets: THREE.Group[] = [];
  private arenaDarts = new THREE.Group();
  onArenaScore: (points: number) => void = () => {};
  private paintSplats: THREE.Group[] = [];
  private readonly paintGeometry = new THREE.CircleGeometry(1, 20);
  private readonly paintMaterial = new THREE.MeshBasicMaterial({ color: '#B51235', transparent: true, opacity: 0.84, depthWrite: false, side: THREE.DoubleSide });
  private faceObjectUrl: string | null = null;
  private faceLoadId = 0;
  private faceScale = 1;
  private faceX = 0;
  private faceY = 0;
  private seamOpen = false;
  private ropeConstraint: CANNON.DistanceConstraint | null = null;
  private ropeLine: THREE.Line;
  private squeezeUntil = 0;

  private parts!: Parts;
  private charRoot = new THREE.Group();
  private bodies: Record<string, CANNON.Body> = {};
  private meshFor = new Map<THREE.Object3D, CANNON.Body>();
  private items: Item[] = [];
  private particles: Particle[] = [];
  private points: THREE.Points;
  private floorMat = new THREE.MeshStandardMaterial({ color: '#EFE9DD', roughness: 0.95 });
  private key: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private stars: THREE.Points | null = null;
  private trampoline: { body: CANNON.Body; mesh: THREE.Object3D } | null = null;

  private matChar = new CANNON.Material('char');
  private matItem = new CANNON.Material('item');
  private matBouncy = new CANNON.Material('bouncy');
  private matFloor = new CANNON.Material('floor');
  private itemContact: CANNON.ContactMaterial;

  // перетаскивание
  private ray = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private jointBody = new CANNON.Body({ mass: 0, collisionFilterGroup: G_GHOST, collisionFilterMask: 0 });
  private drag: { constraint: CANNON.PointToPointConstraint; plane: THREE.Plane; body: CANNON.Body; isChar: boolean } | null = null;
  private down: { x: number; y: number; t: number } | null = null;
  private hold = false;

  // состояние
  private balance = 1;
  private knockedUntil = 0;
  private expressionUntil = 0;
  private baseExpression: Expression = 'smile';
  private blinkAt = 0;
  private timeScale = 1;
  private slowUntil = 0;
  private wind = new CANNON.Vec3();
  private magnetOn = false;
  private magnetPoint = new CANNON.Vec3(0, 1.5, 1);
  private lastBubble = 0;
  private hatMesh: THREE.Object3D | null = null;
  private frameTimes: number[] = [];
  private qualityLocked: 'auto' | 'high' | 'low' = 'auto';
  private quality: 'high' | 'low' = 'high';
  private calm = 0;
  private statsAt = 0;

  tool: ToolId = 'grab';
  mode: Mode = 'free';
  effects = true;
  readonly audio = new ReliefAudio();
  onStats: (s: EngineStats) => void = () => {};

  constructor(private host: HTMLElement, private reduced: boolean, character: CharacterParams) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    const weak = (navigator as Navigator & { deviceMemory?: number }).deviceMemory !== undefined && (navigator as Navigator & { deviceMemory?: number }).deviceMemory! < 4;
    this.quality = weak || matchMedia('(pointer: coarse)').matches ? 'low' : 'high';
    this.applyQuality();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'relief-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.renderer.domElement.style.touchAction = 'none';
    host.appendChild(this.renderer.domElement);

    this.camera.position.set(0, 1.55, 5.55);
    this.camera.lookAt(0, 1.15, 0);

    // свет
    this.hemi = new THREE.HemisphereLight('#fff8ef', '#c9d6e6', 1.3);
    this.scene.add(this.hemi);
    this.key = new THREE.DirectionalLight('#ffffff', 2.4);
    this.key.position.set(-3, 6, 4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.camera.left = -4; this.key.shadow.camera.right = 4; this.key.shadow.camera.top = 5; this.key.shadow.camera.bottom = -1;
    this.key.shadow.radius = 6;
    this.key.shadow.bias = -0.0005;
    this.scene.add(this.key);
    const rim = new THREE.DirectionalLight('#bfe8e6', 0.9);
    rim.position.set(4, 3, -4);
    this.scene.add(rim);

    // пол
    const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // физика мира
    this.world.allowSleep = false;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    (this.world.solver as CANNON.GSSolver).iterations = 14;
    this.world.defaultContactMaterial.friction = 0.4;
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.matChar, this.matFloor, { friction: 0.8, restitution: 0.05 }));
    this.itemContact = new CANNON.ContactMaterial(this.matItem, this.matFloor, { friction: 0.4, restitution: 0.35 });
    this.world.addContactMaterial(this.itemContact);
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.matItem, this.matChar, { friction: 0.3, restitution: 0.4 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.matBouncy, this.matFloor, { friction: 0.2, restitution: 0.88 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.matBouncy, this.matChar, { friction: 0.2, restitution: 0.8 }));
    const ground = new CANNON.Body({ mass: 0, material: this.matFloor, collisionFilterGroup: G_WORLD, collisionFilterMask: G_CHAR | G_ITEM });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(ground);
    // невидимые стены, чтобы предметы не улетали из кадра
    for (const [x, z, ry] of [[-3.6, 0, Math.PI / 2], [3.6, 0, -Math.PI / 2], [0, -2.2, 0], [0, 3.2, Math.PI]] as const) {
      const w = new CANNON.Body({ mass: 0, material: this.matFloor, collisionFilterGroup: G_WORLD, collisionFilterMask: G_CHAR | G_ITEM });
      w.addShape(new CANNON.Plane());
      w.position.set(x, 0, z);
      w.quaternion.setFromEuler(0, ry, 0);
      this.world.addBody(w);
    }
    this.world.addBody(this.jointBody);

    // частицы
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(600 * 3), 3));
    pg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(600 * 3), 3));
    this.points = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, depthWrite: false }));
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    this.scene.add(this.charRoot);
    this.scene.add(this.arenaGroup);
    this.scene.add(this.arenaDarts);
    this.buildArenaTargets();
    const ropeGeometry = new THREE.BufferGeometry();
    ropeGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.ropeLine = new THREE.Line(ropeGeometry, new THREE.LineBasicMaterial({ color: '#D98783', linewidth: 3 }));
    this.ropeLine.visible = false; this.scene.add(this.ropeLine);
    this.setCharacter(character);
    this.setEnv('studio');

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    document.addEventListener('visibilitychange', this.onVisibility);
    this.raf = requestAnimationFrame(this.loop);
  }
  private ro: ResizeObserver;

  // ======================= персонаж =======================
  setCharacter(p: CharacterParams) {
    // удаляем прежние тела и меши
    for (const b of Object.values(this.bodies)) this.world.removeBody(b);
    for (const c of [...this.world.constraints]) if (c !== this.drag?.constraint) this.world.removeConstraint(c);
    this.charRoot.clear();
    this.paintSplats = [];
    this.meshFor.clear();
    this.hatMesh = null;
    this.baseExpression = p.expression;
    this.parts = buildCharacter({ ...p, hat: 'none' });
    if (this.faceTexture) this.parts.face.setPhoto(this.faceTexture);
    this.seamOpen = false; this.parts.seam.visible = true; this.parts.stuffing.visible = false; this.ropeConstraint = null; this.ropeLine.visible = false; this.squeezeUntil = 0;
    const P = this.parts;
    const box = (hx: number, hy: number, hz: number) => new CANNON.Box(new CANNON.Vec3(hx, hy, hz));
    const mk = (name: string, mesh: THREE.Group, mass: number, shape: CANNON.Shape, x: number, y: number, extra?: (b: CANNON.Body) => void) => {
      const b = new CANNON.Body({ mass, material: this.matChar, linearDamping: 0.12, angularDamping: 0.35, collisionFilterGroup: G_CHAR, collisionFilterMask: G_WORLD | G_ITEM });
      b.addShape(shape);
      extra?.(b);
      b.position.set(x, y, 0);
      this.world.addBody(b);
      this.bodies[name] = b;
      this.charRoot.add(mesh);
      mesh.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.meshFor.set(o, b); });
      b.addEventListener('collide', (e: { contact: CANNON.ContactEquation; body: CANNON.Body }) => this.onCharHit(e));
      return b;
    };
    const shinH = DIM.shin[1] / 2 + DIM.shin[0];
    const thighH = DIM.thigh[1] / 2 + DIM.thigh[0];
    const uaH = DIM.upperArm[1] / 2 + DIM.upperArm[0];
    const laH = DIM.lowerArm[1] / 2 + DIM.lowerArm[0];
    const shinY = 0.29, thighY = shinY + shinH + thighH - 0.02, pelvisY = thighY + thighH + 0.05;
    const torsoY = pelvisY + 0.38, headY = torsoY + 0.36 + DIM.headR - 0.06;
    const shoulderY = torsoY + 0.2, uaY = shoulderY - uaH, laY = uaY - uaH - laH + 0.02;

    const foot = (b: CANNON.Body) => b.addShape(new CANNON.Sphere(0.1), new CANNON.Vec3(0, -shinH + 0.02, 0.05));
    const hand = (b: CANNON.Body) => b.addShape(new CANNON.Sphere(0.08), new CANNON.Vec3(0, -laH - 0.04, 0));
    mk('pelvis', P.pelvis, 2.2, box(0.24, 0.12, 0.17), 0, pelvisY);
    mk('torso', P.torso, 3, box(0.27, 0.31, 0.22), 0, torsoY);
    mk('head', P.head, 2, new CANNON.Sphere(DIM.headR), 0, headY);
    mk('upperArmL', P.upperArmL, 0.5, box(0.085, uaH, 0.085), -0.37, uaY);
    mk('upperArmR', P.upperArmR, 0.5, box(0.085, uaH, 0.085), 0.37, uaY);
    mk('lowerArmL', P.lowerArmL, 0.4, box(0.08, laH, 0.08), -0.37, laY, hand);
    mk('lowerArmR', P.lowerArmR, 0.4, box(0.08, laH, 0.08), 0.37, laY, hand);
    mk('thighL', P.thighL, 0.9, box(0.1, thighH, 0.1), -0.13, thighY);
    mk('thighR', P.thighR, 0.9, box(0.1, thighH, 0.1), 0.13, thighY);
    mk('shinL', P.shinL, 0.7, box(0.095, shinH, 0.095), -0.13, shinY, foot);
    mk('shinR', P.shinR, 0.7, box(0.095, shinH, 0.095), 0.13, shinY, foot);

    const B = this.bodies;
    const joint = (a: string, b: string, pa: [number, number, number], pb: [number, number, number], angle: number, twist: number) => {
      const c = new CANNON.ConeTwistConstraint(B[a], B[b], {
        pivotA: new CANNON.Vec3(...pa), pivotB: new CANNON.Vec3(...pb),
        axisA: CANNON.Vec3.UNIT_Y, axisB: CANNON.Vec3.UNIT_Y, angle, twistAngle: twist,
      });
      c.collideConnected = false;
      this.world.addConstraint(c);
    };
    joint('head', 'torso', [0, -DIM.headR + 0.04, 0], [0, 0.34, 0], Math.PI / 6, Math.PI / 8);
    joint('torso', 'pelvis', [0, -0.3, 0], [0, 0.1, 0], Math.PI / 8, Math.PI / 10);
    joint('upperArmL', 'torso', [0, uaH, 0], [-0.33, 0.2, 0], Math.PI / 2.2, Math.PI / 4);
    joint('upperArmR', 'torso', [0, uaH, 0], [0.33, 0.2, 0], Math.PI / 2.2, Math.PI / 4);
    joint('lowerArmL', 'upperArmL', [0, laH, 0], [0, -uaH, 0], Math.PI / 3, Math.PI / 8);
    joint('lowerArmR', 'upperArmR', [0, laH, 0], [0, -uaH, 0], Math.PI / 3, Math.PI / 8);
    joint('thighL', 'pelvis', [0, thighH, 0], [-0.13, -0.08, 0], Math.PI / 4, Math.PI / 10);
    joint('thighR', 'pelvis', [0, thighH, 0], [0.13, -0.08, 0], Math.PI / 4, Math.PI / 10);
    joint('shinL', 'thighL', [0, shinH, 0], [0, -thighH, 0], Math.PI / 5, Math.PI / 12);
    joint('shinR', 'thighR', [0, shinH, 0], [0, -thighH, 0], Math.PI / 5, Math.PI / 12);

    this.standY = { pelvis: pelvisY, head: headY };
    this.balance = 1;
    if (p.hat !== 'none') this.setHat(p.hat, p.accent);
    this.syncMeshes();
  }
  private standY = { pelvis: 1, head: 2 };

  setHat(h: Hat, color = '#B88746') {
    if (this.hatMesh) this.parts.head.remove(this.hatMesh);
    this.hatMesh = null;
    if (h !== 'none') { this.hatMesh = buildHat(h, color); this.parts.head.add(this.hatMesh); }
  }

  toggleRope() {
    if (this.ropeConstraint) { this.world.removeConstraint(this.ropeConstraint); this.ropeConstraint = null; this.ropeLine.visible = false; return; }
    const a = this.bodies.lowerArmL, b = this.bodies.lowerArmR;
    if (!a || !b) return;
    this.ropeConstraint = new CANNON.DistanceConstraint(a, b, 0.45, 45);
    this.ropeConstraint.collideConnected = false; this.world.addConstraint(this.ropeConstraint); this.ropeLine.visible = true;
  }

  setFace(file: File) {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) return;
    const loadId = ++this.faceLoadId;
    const url = URL.createObjectURL(file);
    if (this.faceObjectUrl) URL.revokeObjectURL(this.faceObjectUrl);
    this.faceObjectUrl = url;
    new THREE.TextureLoader().load(url, (texture) => {
      if (this.disposed || loadId !== this.faceLoadId) { texture.dispose(); URL.revokeObjectURL(url); return; }
      // Crop to the portrait-shaped face window before mapping, preserving the photo's proportions.
      const image = texture.image as HTMLImageElement;
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 520;
      const ctx = canvas.getContext('2d');
      if (!ctx) { texture.dispose(); URL.revokeObjectURL(url); return; }
      const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
      const sw = canvas.width / scale, sh = canvas.height / scale;
      const sx = (image.width - sw) / 2, sy = (image.height - sh) / 2;
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      texture.dispose();
      const faceTexture = new THREE.CanvasTexture(canvas);
      faceTexture.colorSpace = THREE.SRGBColorSpace;
      this.faceTexture?.dispose();
      this.faceTexture = faceTexture;
      this.parts.face.setPhoto(faceTexture);
      this.applyFaceTransform();
      this.updateArenaFace();
    }, undefined, () => {
      if (this.faceObjectUrl === url) this.faceObjectUrl = null;
      URL.revokeObjectURL(url);
    });
  }

  setFaceTransform(scale: number, x: number, y: number) {
    this.faceScale = THREE.MathUtils.clamp(scale, 1, 2.5);
    this.faceX = THREE.MathUtils.clamp(x, -1, 1);
    this.faceY = THREE.MathUtils.clamp(y, -1, 1);
    this.applyFaceTransform();
  }
  private applyFaceTransform() {
    if (!this.faceTexture) return;
    const s = this.faceScale;
    this.faceTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.faceTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.faceTexture.repeat.set(s, s);
    this.faceTexture.offset.set((1 - s) / 2 + this.faceX * (s - 1) / 2, (1 - s) / 2 + this.faceY * (s - 1) / 2);
    this.faceTexture.needsUpdate = true;
  }
  clearFace() {
    this.faceLoadId++;
    this.faceScale = 1; this.faceX = 0; this.faceY = 0;
    this.faceTexture?.dispose();
    this.faceTexture = null;
    this.parts.face.setPhoto(null);
    this.updateArenaFace();
    if (this.faceObjectUrl) URL.revokeObjectURL(this.faceObjectUrl);
    this.faceObjectUrl = null;
  }

  private buildArenaTargets() {
    this.arenaGroup.clear(); this.arenaTargets=[];
    const make=(x:number,y:number,scale:number,moving:boolean)=>{
      const t=new THREE.Group();t.position.set(x,y,-1.55);t.scale.setScalar(scale);t.userData.moving=moving;t.userData.baseX=x;
      const rim=new THREE.Mesh(new THREE.CylinderGeometry(.78,.78,.12,48),new THREE.MeshStandardMaterial({color:'#153b68',metalness:.8,roughness:.22}));rim.rotation.x=Math.PI/2;t.add(rim);
      const face=new THREE.Mesh(new THREE.CircleGeometry(.7,64),new THREE.MeshBasicMaterial({color:'#e8f7ff'}));face.position.z=.071;face.userData.arenaFace=true;t.add(face);
      for(const q of [{r:.59,c:'#12c8ef',w:.045},{r:.43,c:'#f2f8ff',w:.035},{r:.27,c:'#11a6df',w:.035},{r:.12,c:'#ffb84d',w:.045}]){const m=new THREE.Mesh(new THREE.TorusGeometry(q.r,q.w,10,64),new THREE.MeshBasicMaterial({color:q.c}));m.position.z=.09;t.add(m);}
      const bull=new THREE.Mesh(new THREE.CircleGeometry(.065,32),new THREE.MeshBasicMaterial({color:'#ff496c'}));bull.position.z=.095;t.add(bull);
      t.traverse(o=>{if((o as THREE.Mesh).isMesh)o.userData.arenaTarget=t;});this.arenaGroup.add(t);this.arenaTargets.push(t);
    };
    make(0,1.75,1.05,false);make(-1.65,2.05,.58,true);make(1.65,1.45,.58,true);this.updateArenaFace();this.arenaGroup.visible=false;
  }
  private updateArenaFace(){this.arenaGroup.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh&&m.userData.arenaFace){const mat=m.material as THREE.MeshBasicMaterial;mat.map=this.faceTexture;mat.color.set(this.faceTexture?'#ffffff':'#e8f7ff');mat.needsUpdate=true;}});}
  setArenaMode(enabled:boolean){this.arenaMode=enabled;this.arenaGroup.visible=enabled;this.charRoot.visible=!enabled;this.arenaDarts.visible=enabled;if(enabled){this.scene.background=new THREE.Color('#06172f');this.scene.fog=new THREE.Fog('#06172f',10,24);this.floorMat.color.set('#102b4b');this.hemi.color.set('#8bdfff');this.hemi.groundColor.set('#07172e');this.key.color.set('#c8f5ff');this.key.intensity=2.8;}else{this.key.color.set('#ffffff');this.key.intensity=2.4;this.setEnv('studio');}}
  resetArena(){this.arenaDarts.clear();}
  private throwArenaDart(hit:THREE.Intersection){if(!hit.object.userData.arenaTarget)return;const target=hit.object.userData.arenaTarget as THREE.Group;const p=target.worldToLocal(hit.point.clone()),d=Math.hypot(p.x,p.y);const score=d<.13?100:d<.29?75:d<.45?50:d<.62?25:10;this.onArenaScore(score);const dart=new THREE.Group();const shaft=new THREE.Mesh(new THREE.CylinderGeometry(.012,.018,.48,8),new THREE.MeshStandardMaterial({color:'#d9e8f4',metalness:.85,roughness:.25}));shaft.rotation.x=Math.PI/2;const tip=new THREE.Mesh(new THREE.ConeGeometry(.035,.13,8),new THREE.MeshStandardMaterial({color:'#ffb84d'}));tip.rotation.x=-Math.PI/2;tip.position.z=-.28;dart.add(shaft,tip);dart.position.copy(hit.point);dart.position.z+=.12;dart.rotation.z=(Math.random()-.5)*.18;dart.rotation.y=Math.PI;this.arenaDarts.add(dart);if(this.effects)this.burst(hit.point,10,['#19d8ff','#b7f5ff','#ffbf5b'],1.8);this.audio.play('pop',.7);}

  // ======================= режимы и окружение =======================
  setMode(m: Mode) {
    this.mode = m;
    if (m === 'relax') {
      this.world.gravity.set(0, -6, 0);
      this.audio.startMusic();
      this.setExpression('sleepy', 0);
    } else {
      this.audio.stopMusic();
      if (this.world.gravity.y === -6) this.world.gravity.set(0, -9.82, 0);
      this.setExpression(this.baseExpression, 0);
    }
  }
  setGravity(y: number) { this.world.gravity.set(0, y, 0); }
  setTimeScale(v: number) { this.timeScale = v; }
  setBounciness(v: number) { this.itemContact.restitution = v; }
  setWind(x: number) { this.wind.set(x, 0, 0); }
  setEffects(v: boolean) { this.effects = v; }
  setQuality(q: 'auto' | 'high' | 'low') {
    this.qualityLocked = q;
    if (q !== 'auto') { this.quality = q; this.applyQuality(); }
  }
  private applyQuality() {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality === 'high' ? 2 : 1));
    this.renderer.shadowMap.enabled = this.quality === 'high';
    this.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
  }

  setEnv(id: EnvId) {
    const env = {
      studio: { bg: '#F4EFE6', floor: '#EAE3D6', fog: '#F4EFE6', g: -9.82, hemi: ['#fff8ef', '#c9d6e6'] },
      park: { bg: '#CFE8F2', floor: '#A9D39B', fog: '#CFE8F2', g: -9.82, hemi: ['#fffbe8', '#9cc58f'] },
      space: { bg: '#13102A', floor: '#2A2550', fog: '#13102A', g: -2.5, hemi: ['#b9b3ff', '#201b45'] },
      beach: { bg: '#BFE4EE', floor: '#F2DDB0', fog: '#BFE4EE', g: -9.82, hemi: ['#fff6e0', '#f2d8a8'] },
    }[id];
    this.scene.background = new THREE.Color(env.bg);
    this.scene.fog = new THREE.Fog(env.fog, 9, 20);
    this.floorMat.color.set(env.floor);
    this.hemi.color.set(env.hemi[0]);
    this.hemi.groundColor.set(env.hemi[1]);
    if (this.mode !== 'relax') this.world.gravity.set(0, env.g, 0);
    if (this.stars) { this.scene.remove(this.stars); this.stars = null; }
    if (id === 'space') {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(900);
      for (let i = 0; i < 900; i += 3) { pos[i] = (Math.random() - 0.5) * 30; pos[i + 1] = Math.random() * 14; pos[i + 2] = -6 - Math.random() * 8; }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.05 }));
      this.scene.add(this.stars);
    }
  }

  setExpression(e: Expression, ms = 900) {
    this.parts.face.setExpression(e);
    this.expressionUntil = ms ? performance.now() + ms : 0;
  }

  reset() {
    for (const it of [...this.items]) this.removeItem(it);
    if (this.trampoline) { this.world.removeBody(this.trampoline.body); this.scene.remove(this.trampoline.mesh); this.trampoline = null; }
    this.particles = [];
    this.seamOpen = false; if (this.parts?.seam) this.parts.seam.visible = true; if (this.parts?.stuffing) this.parts.stuffing.visible = false;
    const p = this.currentParams;
    if (p) this.setCharacter(p);
  }
  private currentParams: CharacterParams | null = null;
  rememberParams(p: CharacterParams) { this.currentParams = p; }

  // ======================= ввод =======================
  private setPointer(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
  }

  private onDown = (e: PointerEvent) => {
    this.audio.play('pop', 0); // разблокировка аудио первым жестом
    this.setPointer(e);
    if(this.arenaMode){const hit=this.ray.intersectObjects(this.arenaTargets.flatMap(t=>t.children),false).find(h=>h.object.userData.arenaTarget);if(hit)this.throwArenaDart(hit);return;}
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
    this.hold = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const charMeshes = [...this.meshFor.keys()];
    const itemMeshes: THREE.Object3D[] = [];
    for (const it of this.items) it.mesh.traverse((o) => { if ((o as THREE.Mesh).isMesh) { itemMeshes.push(o); o.userData.item = it; } });
    const hit = this.ray.intersectObjects([...charMeshes, ...itemMeshes], false)[0];

    if (this.tool === 'feather' && hit && this.meshFor.has(hit.object)) { this.tickle(hit.point); return; }
    if (this.tool === 'magnet') { this.magnetOn = true; this.updateMagnet(); return; }
    if (this.tool === 'fan') return;
    if (hit && (this.tool === 'grab' || this.tool === 'stretch' || this.meshFor.has(hit.object) || hit.object.userData.item)) {
      const body = this.meshFor.get(hit.object) ?? (hit.object.userData.item as Item).body;
      this.startDrag(body, hit.point, this.meshFor.has(hit.object), this.tool === 'stretch' ? 140 : 60);
      return;
    }
    if (this.tool !== 'grab') this.useTool(this.tool);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.hold && !this.drag) return;
    this.setPointer(e);
    if (this.drag) {
      const p = new THREE.Vector3();
      if (this.ray.ray.intersectPlane(this.drag.plane, p)) {
        p.y = Math.max(0.15, p.y);
        this.jointBody.position.set(p.x, p.y, p.z);
      }
    }
    if (this.tool === 'magnet' && this.magnetOn) this.updateMagnet();
  };

  private onUp = (e: PointerEvent) => {
    if (this.drag) {
      this.world.removeConstraint(this.drag.constraint);
      // бросок: скорость по последнему движению
      if (this.down) {
        const dt = Math.max(16, performance.now() - this.down.t);
        const speed = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) / dt;
        if (speed > 1.2 && this.drag.isChar) {
          const vx = THREE.MathUtils.clamp((e.clientX - this.down.x) / dt * 34, -13, 13);
          const vy = THREE.MathUtils.clamp(-(e.clientY - this.down.y) / dt * 34, -13, 13);
          this.drag.body.velocity.x += vx;
          this.drag.body.velocity.y += vy;
          this.knock(2.4);
          this.audio.play('whoosh', 0.75);
        }
      }
      this.drag = null;
    }
    this.hold = false;
    this.magnetOn = false;
    this.down = null;
  };

  private onVisibility = () => { if (document.hidden) this.audio.stopMusic(); else if (this.mode === 'relax') this.audio.startMusic(); };

  private startDrag(body: CANNON.Body, point: THREE.Vector3, isChar: boolean, maxForce = 60) {
    const normal = new THREE.Vector3();
    this.camera.getWorldDirection(normal);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.negate(), point);
    this.jointBody.position.set(point.x, point.y, point.z);
    const local = body.pointToLocalFrame(new CANNON.Vec3(point.x, point.y, point.z));
    const constraint = new CANNON.PointToPointConstraint(body, local, this.jointBody, new CANNON.Vec3(0, 0, 0), maxForce);
    this.world.addConstraint(constraint);
    this.drag = { constraint, plane, body, isChar };
    if (isChar) { this.knock(0.6); this.setExpression('surprised', 1400); this.audio.play('squeak', 0.5); this.calm += 1; }
  }

  private updateMagnet() {
    const p = new THREE.Vector3();
    if (this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.8), p)) this.magnetPoint.set(p.x, Math.max(0.3, p.y), p.z);
  }

  private tickle(at: THREE.Vector3) {
    this.setExpression('laugh', 1600);
    this.audio.play('giggle', 0.7);
    for (const b of Object.values(this.bodies)) b.applyImpulse(new CANNON.Vec3((Math.random() - 0.5) * 0.6, Math.random() * 0.6, 0));
    this.burst(at, 10, ['#F7B2C4', '#FFE08A', '#B9E6E2']);
    this.calm += 2;
  }

  /** Точка появления предмета: по лучу указателя на плоскости перед персонажем */
  private spawnPoint() {
    const p = new THREE.Vector3();
    this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -1.4), p);
    p.x = THREE.MathUtils.clamp(p.x, -3, 3);
    p.y = THREE.MathUtils.clamp(p.y, 0.4, 3.6);
    return p;
  }

  useTool(t: ToolId, at?: THREE.Vector3) {
    const p = at ?? this.spawnPoint();
    const toward = (b: CANNON.Body, speed: number) => {
      const target = this.bodies.torso.position;
      const d = new CANNON.Vec3(target.x - b.position.x, target.y + 0.3 - b.position.y, target.z - b.position.z);
      d.normalize();
      b.velocity.set(d.x * speed, d.y * speed + 1.5, d.z * speed);
    };
    switch (t) {
      case 'pillow': { const it = this.addItem('pillow', p); toward(it.body, 10); this.audio.play('whoosh', 0.3); break; }
      case 'plush': { const it = this.addItem('plush', p); toward(it.body, 10); break; }
      case 'duck': { const it = this.addItem('duck', p); toward(it.body, 9); this.audio.play('squeak', 0.4); break; }
      case 'ball': { const it = this.addItem('ball', p); toward(it.body, 13); break; }
      case 'blocks': for (let i = 0; i < 3; i++) { const it = this.addItem('blocks', p.clone().add(new THREE.Vector3((i - 1) * 0.3, i * 0.25, 0))); toward(it.body, 5); } break;
      case 'bubbles': for (let i = 0; i < 6; i++) this.addItem('bubbles', p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, Math.random() * 0.5, (Math.random() - 0.5) * 0.4))); this.audio.play('bubble', 0.4); break;
      case 'trampoline': this.placeTrampoline(p.x); break;
      case 'confetti': this.burst(p, 70, ['#F4B6B9', '#FFE08A', '#9FD8D3', '#B6A8F0', '#ffffff'], 4); this.audio.play('sparkle', 0.6); this.calm += 1; break;
      case 'hearts': this.burst(p, 40, ['#F28AA6', '#F7B2C4', '#E85D85'], 2.5); this.setExpression('laugh', 1200); this.audio.play('chime', 0.5); this.calm += 2; break;
      case 'slowmo': this.slowUntil = performance.now() + 4000; this.audio.play('chime', 0.4); break;
      case 'rope': this.toggleRope(); this.audio.play('chime', 0.35); break;
      case 'stretch': break;
      case 'squeeze': this.squeezeUntil = performance.now() + 650; this.audio.play('thud', 0.5); break;
      case 'seam': {
        this.seamOpen = !this.seamOpen; this.parts.seam.visible = !this.seamOpen; this.parts.stuffing.visible = this.seamOpen;
        if (this.seamOpen) {
          const torso = this.bodies.torso;
          const at = new THREE.Vector3(torso.position.x, torso.position.y, torso.position.z + 0.3);
          this.burst(at, 30, ['#FFF9EE', '#F3E6D4', '#E5D0B9'], 2.2);
          for (let i = 0; i < 10; i++) {
            const it = this.addItem('cotton', at.clone().add(new THREE.Vector3((Math.random() - .5) * .5, (Math.random() - .5) * .35, 0)));
            it.body.velocity.set((Math.random() - .5) * 1.8, 1.2 + Math.random() * 2.2, 1.4);
          }
          this.audio.play('sparkle', 0.6);
        } else this.audio.play('chime', 0.35);
        break;
      }
      default: break;
    }
  }

  private addItem(kind: ToolId, p: THREE.Vector3): Item {
    if (this.items.length >= MAX_ITEMS) this.removeItem(this.items[0]);
    const soft = (c: string) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.7, sheen: 0.8, sheenColor: new THREE.Color('#ffffff') });
    let shape: CANNON.Shape, mesh: THREE.Object3D, mass = 0.5, material = this.matItem, sfx: Sfx = 'thud', float = false;
    switch (kind) {
      case 'pillow': {
        shape = new CANNON.Box(new CANNON.Vec3(0.3, 0.09, 0.22)); mass = 0.35;
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.3, 6, 16), soft(['#F4C7D3', '#CFE3F2', '#F3E19A'][Math.floor(Math.random() * 3)]));
        m.rotation.z = Math.PI / 2; m.scale.set(0.62, 1, 1.4); mesh = new THREE.Group().add(m); sfx = 'thud'; break;
      }
      case 'plush': {
        shape = new CANNON.Sphere(0.2); mass = 0.3;
        const g = new THREE.Group();
        g.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 18), soft('#C9B6E8')));
        for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), soft('#C9B6E8')); e.position.set(s * 0.14, 0.17, 0); g.add(e); }
        mesh = g; sfx = 'thud'; break;
      }
      case 'duck': {
        shape = new CANNON.Sphere(0.17); mass = 0.25;
        const y = soft('#FFD84D');
        const g = new THREE.Group();
        const bodyM = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), y); bodyM.scale.set(1.2, 0.85, 1);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 14), y); head.position.set(0.1, 0.15, 0);
        const beak = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.09, 12), soft('#F59E42')); beak.rotation.z = -Math.PI / 2; beak.position.set(0.21, 0.14, 0);
        g.add(bodyM, head, beak); mesh = g; sfx = 'squeak'; break;
      }
      case 'ball': {
        shape = new CANNON.Sphere(0.22); mass = 0.4; material = this.matBouncy;
        const tex = beachTexture();
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 24), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 })); sfx = 'boing'; break;
      }
      case 'blocks': {
        shape = new CANNON.Box(new CANNON.Vec3(0.13, 0.13, 0.13)); mass = 0.3;
        const c = ['#9FD8D3', '#F4B6B9', '#FFE08A', '#B6A8F0'][Math.floor(Math.random() * 4)];
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.26), new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 })); sfx = 'thud'; break;
      }
      case 'cotton': {
        shape = new CANNON.Sphere(0.095); mass = 0.045;
        const g = new THREE.Group(), wool = soft('#FFF8ED');
        for (let i = 0; i < 7; i++) {
          const puff = new THREE.Mesh(new THREE.SphereGeometry(0.055 + Math.random() * 0.035, 10, 8), wool);
          puff.position.set((Math.random() - .5) * .12, (Math.random() - .5) * .12, (Math.random() - .5) * .12); g.add(puff);
        }
        mesh = g; sfx = 'pop'; break;
      }
      case 'bubbles': default: {
        shape = new CANNON.Sphere(0.14); mass = 0.02; float = true;
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), new THREE.MeshPhysicalMaterial({ color: '#E8FBFF', transmission: 0.9, thickness: 0.05, roughness: 0, iridescence: 1, transparent: true, opacity: 0.55 }));
        sfx = 'pop'; break;
      }
    }
    const body = new CANNON.Body({ mass, material, linearDamping: float ? 0.6 : 0.05, angularDamping: 0.2, collisionFilterGroup: G_ITEM, collisionFilterMask: G_WORLD | G_CHAR | G_ITEM });
    body.addShape(shape);
    body.position.set(p.x, p.y, p.z);
    body.angularVelocity.set(Math.random() * 4 - 2, Math.random() * 4 - 2, Math.random() * 4 - 2);
    mesh.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).castShadow = true; } });
    this.world.addBody(body);
    this.scene.add(mesh);
    const item: Item = { body, mesh, kind, born: performance.now(), float, sfx };
    body.addEventListener('collide', (e: { contact: CANNON.ContactEquation; body: CANNON.Body }) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (item.kind === 'bubbles' && (e.body.collisionFilterGroup === G_CHAR || v > 0.5)) { this.popBubble(item); return; }
      if (v > 1.2) this.audio.play(item.sfx, Math.min(1, v / 8));
    });
    this.items.push(item);
    return item;
  }

  private popBubble(it: Item) {
    if (!this.items.includes(it)) return;
    const p = new THREE.Vector3(it.body.position.x, it.body.position.y, it.body.position.z);
    this.burst(p, 8, ['#E8FBFF', '#B9E6E2', '#ffffff'], 1.2);
    this.audio.play('pop', 0.5);
    this.calm += 0.5;
    // удаляем после шага физики, а не внутри обработчика столкновения
    queueMicrotask(() => this.removeItem(it));
  }

  private removeItem(it: Item) {
    const i = this.items.indexOf(it);
    if (i < 0) return;
    this.items.splice(i, 1);
    this.world.removeBody(it.body);
    this.scene.remove(it.mesh);
    it.mesh.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); });
  }

  private placeTrampoline(x: number) {
    if (this.trampoline) { this.world.removeBody(this.trampoline.body); this.scene.remove(this.trampoline.mesh); }
    const body = new CANNON.Body({ mass: 0, material: this.matBouncy, collisionFilterGroup: G_WORLD, collisionFilterMask: G_CHAR | G_ITEM });
    body.addShape(new CANNON.Box(new CANNON.Vec3(0.75, 0.06, 0.6)));
    body.position.set(THREE.MathUtils.clamp(x, -2.4, 2.4), 0.12, 0.2);
    this.world.addBody(body);
    const g = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 40), new THREE.MeshStandardMaterial({ color: '#211747', roughness: 0.6 }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.05, 12, 40), new THREE.MeshStandardMaterial({ color: '#168B87' }));
    rim.rotation.x = Math.PI / 2;
    g.add(top, rim);
    g.scale.z = 0.8;
    g.position.copy(body.position as unknown as THREE.Vector3);
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).receiveShadow = true; });
    this.scene.add(g);
    this.trampoline = { body, mesh: g };
    body.addEventListener('collide', () => this.audio.play('boing', 0.6));
    this.audio.play('boing', 0.4);
  }

  // ======================= реакции =======================
  private onCharHit(e: { contact: CANNON.ContactEquation; body: CANNON.Body }) {
    if (e.body.collisionFilterGroup !== G_ITEM) return;
    const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (v < 1.5) return;
    this.setExpression(v > 5 ? 'surprised' : 'laugh', 900);
    const hitBody = e.contact.bi === e.body ? e.contact.bj : e.contact.bi;
    const away = new CANNON.Vec3(hitBody.position.x - e.body.position.x, hitBody.position.y - e.body.position.y, hitBody.position.z - e.body.position.z);
    if (away.length() > 0.0001) {
      away.normalize();
      const impulse = Math.min(5.5, 1.2 + v * 0.62);
      hitBody.applyImpulse(new CANNON.Vec3(away.x * impulse, away.y * impulse + 0.35, away.z * impulse));
    }
    if (v > 2.5) this.knock(Math.min(3.5, 0.8 + v / 2.8));
    this.calm += 1;
    if (this.effects && !this.reduced) {
      const c = e.contact;
      const bi = c.bi;
      const p = new THREE.Vector3(bi.position.x + c.ri.x, bi.position.y + c.ri.y, bi.position.z + c.ri.z);
      // Мультяшная красная краска: брызги и стойкие пятна на ткани куклы.
      this.burst(p, Math.min(42, 16 + Math.floor(v * 3)), ['#9E1835', '#C82043', '#E7475F', '#F47C83', '#FFF0E9'], Math.min(6, 2 + v * 0.38));
      const partName = Object.keys(this.bodies).find((name) => this.bodies[name] === hitBody);
      const partRoot = partName ? (this.parts as unknown as Record<string, THREE.Group>)[partName] : null;
      if (partRoot && this.paintSplats.length < 28) {
        partRoot.updateMatrixWorld(true);
        const localPoint = partRoot.worldToLocal(p.clone());
        const localNormal = new THREE.Vector3(e.body.position.x - hitBody.position.x, e.body.position.y - hitBody.position.y, e.body.position.z - hitBody.position.z).normalize();
        const worldQuat = partRoot.getWorldQuaternion(new THREE.Quaternion());
        localNormal.applyQuaternion(worldQuat.invert()).normalize();
        const splat = new THREE.Group();
        splat.position.copy(localPoint).addScaledVector(localNormal, 0.012);
        splat.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), localNormal);
        const radius = 0.055 + Math.random() * 0.075;
        const center = new THREE.Mesh(this.paintGeometry, this.paintMaterial);
        center.scale.set(radius, radius * (0.65 + Math.random() * 0.55), 1);
        splat.add(center);
        for (let i = 0; i < 5; i++) {
          const drop = new THREE.Mesh(this.paintGeometry, this.paintMaterial);
          const a = Math.random() * Math.PI * 2, d = radius * (0.65 + Math.random() * 1.15), r = radius * (0.12 + Math.random() * 0.24);
          drop.position.set(Math.cos(a) * d, Math.sin(a) * d, 0.001 + i * 0.0001);
          drop.scale.set(r, r * (0.7 + Math.random() * 0.5), 1);
          splat.add(drop);
        }
        partRoot.add(splat);
        this.paintSplats.push(splat);
      }
    }
  }

  /** Сильный толчок: «пружина равновесия» на время отключается — персонаж падает и поднимается сам */
  private knock(seconds: number) {
    this.knockedUntil = Math.max(this.knockedUntil, performance.now() + seconds * 1000);
    this.balance = 0;
  }

  private burst(at: THREE.Vector3, n: number, colors: string[], speed = 2) {
    if (!this.effects) return;
    const count = this.reduced ? Math.ceil(n / 3) : n;
    for (let i = 0; i < count && this.particles.length < 600; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).normalize();
      this.particles.push({ p: at.clone(), v: dir.multiplyScalar(speed * (0.5 + Math.random())), life: 1 + Math.random() * 0.8, color: new THREE.Color(colors[i % colors.length]), size: 1 });
    }
  }

  // ======================= цикл =======================
  private loop = (now: number) => {
    if (this.disposed) return;
    const dt = Math.min(0.05, (now - this.clock) / 1000);
    this.clock = now;
    const ts = this.timeScale * (now < this.slowUntil ? 0.3 : 1);

    this.applyForces(now);
    this.world.step(1 / 60, dt * ts, 4);
    this.syncMeshes();
    this.animateFace(now);
    if(this.arenaMode)this.arenaTargets.forEach((t,i)=>{if(t.userData.moving)t.position.x=(t.userData.baseX as number)+Math.sin(now/(850+i*180))*.38;});
    this.updateParticles(dt * ts);
    if (this.mode === 'relax' && now - this.lastBubble > 1600 && this.items.filter((i) => i.float).length < 10) {
      this.lastBubble = now;
      this.addItem('bubbles', new THREE.Vector3((Math.random() - 0.5) * 4, 0.3, (Math.random() - 0.5) * 1.5 + 0.5));
    }
    this.renderer.render(this.scene, this.camera);
    this.trackPerformance(dt, now);
    this.raf = requestAnimationFrame(this.loop);
  };

  private applyForces(now: number) {
    const B = this.bodies;
    if (!B.pelvis) return;
    const free = !this.drag || !this.drag.isChar;
    if (now > this.knockedUntil && free) this.balance = Math.min(1, this.balance + 0.008);
    const k = this.balance;
    if (k > 0.01) {
      // пружина равновесия: таз держится над полом, голова — над тазом; горизонтально персонаж мягко возвращается в центр
      const sway = this.mode === 'relax' && !this.reduced ? Math.sin(now / 1400) * 0.25 : 0;
      const pel = B.pelvis, head = B.head;
      const fx = (-pel.position.x * 6 - pel.velocity.x * 3) * k;
      const fz = (-pel.position.z * 6 - pel.velocity.z * 3) * k;
      const fy = ((this.standY.pelvis - pel.position.y) * 140 - pel.velocity.y * 14) * k;
      pel.applyForce(new CANNON.Vec3(fx, Math.max(-40, fy), fz));
      const hx = pel.position.x + sway;
      head.applyForce(new CANNON.Vec3(
        ((hx - head.position.x) * 60 - head.velocity.x * 6) * k,
        ((this.standY.head - head.position.y) * 120 - head.velocity.y * 10 + 18) * k,
        ((pel.position.z - head.position.z) * 60 - head.velocity.z * 6) * k,
      ));
      // ноги тянутся вниз, чтобы стоять на полу
      for (const n of ['shinL', 'shinR']) B[n].applyForce(new CANNON.Vec3(0, -14 * k, 0));
      // корпус не вращается волчком
      for (const n of ['pelvis', 'torso']) B[n].angularVelocity.scale(1 - 0.08 * k, B[n].angularVelocity);
    }
    if (now < this.squeezeUntil) {
      const center = B.torso.position;
      for (const body of Object.values(B)) { const d = new CANNON.Vec3(center.x - body.position.x, center.y - body.position.y, center.z - body.position.z); if (d.lengthSquared() > 0.001) { d.normalize(); body.applyForce(d.scale(22 * body.mass)); } }
    }
    for (const it of this.items) {
      if (it.float) it.body.applyForce(new CANNON.Vec3(0, -this.world.gravity.y * it.body.mass * 1.08, 0));
      if (this.wind.x) it.body.applyForce(new CANNON.Vec3(this.wind.x * it.body.mass * 4, 0, 0));
      if (this.magnetOn) {
        const d = this.magnetPoint.vsub(it.body.position);
        const dist = Math.max(0.4, d.length());
        d.normalize();
        it.body.applyForce(d.scale((18 * it.body.mass) / dist));
      }
      if (now - it.born > 45_000 && it.float) this.popBubble(it);
    }
    // вентилятор: удержание указателя дует на персонажа
    if (this.tool === 'fan' && this.hold) {
      const dir = this.pointer.x < 0 ? 1 : -1;
      for (const b of Object.values(B)) b.applyForce(new CANNON.Vec3(dir * 9 * b.mass, 1.5 * b.mass, 0));
      for (const it of this.items) it.body.applyForce(new CANNON.Vec3(dir * 6 * it.body.mass, 0, 0));
      if (Math.random() < 0.05) this.audio.play('whoosh', 0.3);
      this.knock(0.2);
      if (Math.random() < 0.02) this.calm += 0.2;
    }
    if (this.wind.x) for (const b of Object.values(B)) b.applyForce(new CANNON.Vec3(this.wind.x * b.mass * 2, 0, 0));
  }

  private syncMeshes() {
    const P = this.parts as unknown as Record<string, THREE.Object3D>;
    for (const [n, b] of Object.entries(this.bodies)) {
      const m = P[n];
      m.position.set(b.position.x, b.position.y, b.position.z);
      m.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    }
    if (this.ropeConstraint) { const a = this.bodies.lowerArmL.position, b = this.bodies.lowerArmR.position; const attr = this.ropeLine.geometry.attributes.position as THREE.BufferAttribute; attr.setXYZ(0, a.x, a.y, a.z); attr.setXYZ(1, b.x, b.y, b.z); attr.needsUpdate = true; this.ropeLine.geometry.computeBoundingSphere(); }
    for (const it of this.items) {
      it.mesh.position.set(it.body.position.x, it.body.position.y, it.body.position.z);
      it.mesh.quaternion.set(it.body.quaternion.x, it.body.quaternion.y, it.body.quaternion.z, it.body.quaternion.w);
    }
  }

  private animateFace(now: number) {
    if (this.expressionUntil && now > this.expressionUntil) {
      this.expressionUntil = 0;
      this.parts.face.setExpression(this.mode === 'relax' ? 'sleepy' : this.baseExpression);
    }
    if (now > this.blinkAt) this.blinkAt = now + 2500 + Math.random() * 3000;
    const b = this.blinkAt - now < 120 ? 1 : 0;
    this.parts.face.blink(b);
    // зрачки следят за указателем
    this.parts.face.look(THREE.MathUtils.clamp(this.pointer.x, -1, 1), THREE.MathUtils.clamp(this.pointer.y, -1, 1));
  }

  private updateParticles(dt: number) {
    const pos = this.points.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.points.geometry.attributes.color as THREE.BufferAttribute;
    this.particles = this.particles.filter((pt) => (pt.life -= dt) > 0);
    for (let i = 0; i < 600; i++) {
      const pt = this.particles[i];
      if (!pt) { pos.setXYZ(i, 0, -50, 0); continue; }
      pt.v.y -= 3 * dt;
      pt.p.addScaledVector(pt.v, dt);
      if (pt.p.y < 0.02) { pt.p.y = 0.02; pt.v.multiplyScalar(0.3); }
      pos.setXYZ(i, pt.p.x, pt.p.y, pt.p.z);
      col.setXYZ(i, pt.color.r, pt.color.g, pt.color.b);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  /** Автоматическое снижение качества: если кадры дольше ~28 мс, отключаем тени и уменьшаем разрешение */
  private trackPerformance(dt: number, now: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 90) this.frameTimes.shift();
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    if (this.qualityLocked === 'auto' && this.quality === 'high' && this.frameTimes.length === 90 && avg > 0.028) {
      this.quality = 'low';
      this.applyQuality();
      this.frameTimes = [];
    }
    if (now - this.statsAt > 500) {
      this.statsAt = now;
      this.onStats({ fps: Math.round(1 / Math.max(avg, 0.001)), quality: this.quality, items: this.items.length, calm: Math.min(100, Math.round(this.calm)) });
    }
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // на узких экранах камера отъезжает, чтобы персонаж помещался целиком
    this.camera.position.z = w / h < 0.8 ? 9.2 : 6.4;
    this.camera.updateProjectionMatrix();
  }

  /** FACE ARENA: physical waves of soft impact projectiles; face photo remains local. */
  arenaStrike(multiplier = 1) {
    const power = THREE.MathUtils.clamp(multiplier, 0.7, 1.5);
    this.knock(2.2);
    this.slowUntil = performance.now() + 850;
    this.setExpression('surprised', 1200);
    const target = this.bodies.torso;
    const center = new THREE.Vector3(target.position.x, target.position.y + 0.15, target.position.z);
    const count = power > 1.2 ? 8 : 4;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const p = new THREE.Vector3(side * 2.7, 0.65 + Math.random() * 2.1, 0.25 + Math.random() * 0.3);
      const item = this.addItem('ball', p);
      const direction = new CANNON.Vec3(center.x - p.x, center.y - p.y, center.z - p.z);
      direction.normalize();
      const speed = (10 + Math.random() * 3) * power;
      item.body.velocity.set(direction.x * speed, direction.y * speed, direction.z * speed);
      item.body.angularVelocity.set(Math.random() * 8, Math.random() * 8, Math.random() * 8);
    }
    for (const body of Object.values(this.bodies)) {
      const dx = body.position.x - target.position.x;
      const dy = body.position.y - target.position.y;
      const sign = dx === 0 ? (Math.random() > 0.5 ? 1 : -1) : Math.sign(dx);
      body.applyImpulse(new CANNON.Vec3(sign * (0.35 + power * 0.35), dy * 0.22, 0.18));
    }
    this.burst(center, power > 1.2 ? 90 : 46, ['#B51235', '#E22D50', '#F06B79', '#FFF0E9', '#D9B5A2'], 5.2 * power);
    this.audio.play('thud', 0.9);
  }

  /** Для тестов и доступности: «бросок» выбранного предмета без указателя */
  throwSelected() {
    this.ray.setFromCamera(new THREE.Vector2((Math.random() - 0.5) * 0.8, 0.2), this.camera);
    if (this.tool === 'feather') this.tickle(new THREE.Vector3(0, 2, 0.5));
    else if (this.tool === 'fan') { this.hold = true; setTimeout(() => { this.hold = false; }, 800); }
    else if (this.tool === 'magnet') { this.magnetOn = true; this.updateMagnet(); setTimeout(() => { this.magnetOn = false; }, 1500); }
    else if (this.tool === 'grab') { this.knock(1.2); for (const b of Object.values(this.bodies)) b.applyImpulse(new CANNON.Vec3((Math.random() - 0.5) * 2, 2, 0)); this.setExpression('surprised'); }
    else this.useTool(this.tool);
  }

  /** Отладочная проверка, что физика реально работает (используется в E2E) */
  debugState() {
    return { head: this.bodies.head?.position.y ?? 0, items: this.items.length, quality: this.quality, balance: this.balance, rope: Boolean(this.ropeConstraint), ropeDistance: this.ropeConstraint ? this.bodies.lowerArmL.position.distanceTo(this.bodies.lowerArmR.position) : 0, seamOpen: this.seamOpen };
  }

  dispose() {
    this.disposed = true;
    this.faceLoadId++;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    this.audio.dispose(); this.faceTexture?.dispose(); if (this.faceObjectUrl) URL.revokeObjectURL(this.faceObjectUrl);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mt = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mt) ? mt : mt ? [mt] : []).forEach((x) => x.dispose());
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

let beach: THREE.CanvasTexture | null = null;
function beachTexture() {
  if (beach) return beach;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  const cols = ['#F4B6B9', '#ffffff', '#9FD8D3', '#ffffff', '#FFE08A', '#ffffff'];
  cols.forEach((col, i) => { g.fillStyle = col; g.fillRect((i * 256) / cols.length, 0, 256 / cols.length + 1, 128); });
  beach = new THREE.CanvasTexture(c);
  beach.colorSpace = THREE.SRGBColorSpace;
  return beach;
}
