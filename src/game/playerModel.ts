import * as THREE from 'three';
import type { PlayerKitTextures } from './textures';
import type { HairStyleId, JerseyKitId } from './types';

export interface PlayerPbrMaps {
  fabricNormal: THREE.Texture;
  fabricRoughness: THREE.Texture;
  skinNormal: THREE.Texture;
  skinRoughness: THREE.Texture;
  shoeNormal: THREE.Texture;
  shoeRoughness: THREE.Texture;
}

export interface PlayerRig {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  headbandTailL: THREE.Group;
  headbandTailR: THREE.Group;
  leftShoulder: THREE.Group;
  leftUpperArm: THREE.Group;
  leftElbow: THREE.Group;
  leftForearm: THREE.Group;
  leftHand: THREE.Group;
  rightShoulder: THREE.Group;
  rightUpperArm: THREE.Group;
  rightElbow: THREE.Group;
  rightForearm: THREE.Group;
  rightHand: THREE.Group;
  leftHip: THREE.Group;
  leftThigh: THREE.Group;
  leftKnee: THREE.Group;
  leftShin: THREE.Group;
  leftFoot: THREE.Group;
  rightHip: THREE.Group;
  rightThigh: THREE.Group;
  rightKnee: THREE.Group;
  rightShin: THREE.Group;
  rightFoot: THREE.Group;
  shortsHemL: THREE.Mesh;
  shortsHemR: THREE.Mesh;
  /** Center of palm offset inside rightHand (palm side = +Z) for crisp ball attachment */
  rightPalmAnchor: THREE.Object3D;
  /** Center of palm offset inside leftHand (palm side = +Z) for crisp ball attachment */
  leftPalmAnchor: THREE.Object3D;
  /** Dual contact shadows grounded at y = 0.014 */
  leftFootShadow: THREE.Mesh;
  rightFootShadow: THREE.Mesh;
  applyKit: (kitId: JerseyKitId) => void;
  applyKitAppearance: (appearance: KitAppearance) => void;
  applyCustomLook: (look: { hairStyle?: HairStyleId; headbandEnabled?: boolean }) => void;
  dispose: () => void;
}

export interface KitAppearance {
  textures: PlayerKitTextures;
  jerseyBaseColor: string;
  shortsBaseColor: string;
  headbandColor: string;
  trimColor: string;
}

export interface PlayerAppearanceOptions {
  skinColor?: number;
  hairColor?: number;
  hairStyle?: HairStyleId;
  headbandEnabled?: boolean;
  sleeveSide?: 'left' | 'right';
  hasHeadbandTails?: boolean;
  legCompressionSide?: 'none' | 'left' | 'right';
}

function makeProfileLathe(
  profile: Array<[number, number]>,
  radialSegments = 20,
  vRange?: [number, number],
): THREE.LatheGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  if (vRange) {
    const [vMin, vMax] = vRange;
    const yMin = profile[0][1];
    const yMax = profile[profile.length - 1][1];
    const span = Math.max(1e-5, yMax - yMin);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) - yMin) / span;
      uv.setY(i, vMin + t * (vMax - vMin));
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

export function createPlayerRig(
  kits: Partial<Record<JerseyKitId, KitAppearance>>,
  pbr: PlayerPbrMaps,
  glowTex: THREE.Texture,
  initialKit: JerseyKitId = 'sunset',
  appearance: PlayerAppearanceOptions = {},
): PlayerRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(obj: T): T => {
    disposables.push(obj);
    return obj;
  };

  const fallbackKit = kits.sunset ?? Object.values(kits).find((k): k is KitAppearance => Boolean(k))!;
  const init = kits[initialKit] ?? fallbackKit;
  const skinColor = appearance.skinColor ?? 0xb1714b;
  const hairColor = appearance.hairColor ?? 0x151319;
  const initialHairStyle: HairStyleId = appearance.hairStyle ?? 'curls';
  const sleeveSideSign: -1 | 1 = appearance.sleeveSide === 'right' ? 1 : -1;
  const hasHeadbandTails = appearance.hasHeadbandTails ?? true;
  const initialHeadbandEnabled = appearance.headbandEnabled ?? true;
  const legCompressionSide = appearance.legCompressionSide ?? 'none';

  // Warm, matte-natural skin material (no plastic shine)
  const skinMat = track(
    new THREE.MeshStandardMaterial({
      color: skinColor,
      normalMap: pbr.skinNormal,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughnessMap: pbr.skinRoughness,
      roughness: 0.72,
      metalness: 0.01,
      envMapIntensity: 0.36,
    }),
  );

  const hairMat = track(
    new THREE.MeshStandardMaterial({
      color: hairColor,
      roughness: 0.92,
      metalness: 0.01,
      envMapIntensity: 0.22,
    }),
  );

  const eyeWhiteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.3,
      metalness: 0.02,
    }),
  );

  const eyeIrisMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1a1416,
      roughness: 0.16,
      metalness: 0.04,
    }),
  );

  const headbandMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.headbandColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.95,
      metalness: 0.02,
      envMapIntensity: 0.38,
    }),
  );

  const sleeveMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.jerseyBaseColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.42,
    }),
  );

  const wristbandMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.headbandColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.95,
      metalness: 0.02,
    }),
  );

  const jerseyMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: init.textures.jersey,
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );

  const jerseyBaseMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.jerseyBaseColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );

  const shortsMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: init.textures.shorts,
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );

  const shortsBaseMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.shortsBaseColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );

  const sockMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.94,
      metalness: 0.02,
    }),
  );

  const sockStripeMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(init.trimColor),
      roughness: 0.78,
      metalness: 0.03,
    }),
  );

  const shoeUpperMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: init.textures.shoe,
      normalMap: pbr.shoeNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: pbr.shoeRoughness,
      roughness: 0.92,
      metalness: 0.05,
      envMapIntensity: 0.8,
    }),
  );

  const shoeSoleMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.58,
      metalness: 0.04,
      envMapIntensity: 0.65,
    }),
  );

  const shoeOutsoleMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1a1f2c,
      roughness: 0.85,
      metalness: 0.02,
    }),
  );

  const shoeLaceMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.72,
      metalness: 0.02,
    }),
  );

  const addCastMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // =========================================================
  // 1. ROOT & SCULPTED PELVIS / HIPS (7.5-head athletic frame)
  // =========================================================
  const root = new THREE.Group();
  root.name = 'player_root';

  const hips = new THREE.Group();
  hips.position.set(0, 0.94, 0);
  root.add(hips);

  const pelvisMesh = addCastMesh(
    hips,
    track(
      makeProfileLathe(
        [
          [0.156, -0.064],
          [0.155, -0.015],
          [0.146, 0.035],
          [0.14, 0.08],
        ],
        20,
      ),
    ),
    shortsBaseMat,
  );
  pelvisMesh.scale.set(1.06, 1, 0.76);

  const pelvisWaistband = addCastMesh(
    hips,
    track(new THREE.CylinderGeometry(0.142, 0.144, 0.03, 20)),
    sockStripeMat,
  );
  pelvisWaistband.scale.set(1.06, 1, 0.77);
  pelvisWaistband.position.set(0, 0.08, 0);

  const pelvisCore = addCastMesh(
    hips,
    track(new THREE.SphereGeometry(0.136, 16, 12)),
    shortsBaseMat,
  );
  pelvisCore.scale.set(1.03, 0.64, 0.74);
  pelvisCore.position.set(0, -0.03, 0);

  // =========================================================
  // 2. SPINE & SCULPTED V-TAPER TORSO (Lathe chest + lats)
  // =========================================================
  const spine = new THREE.Group();
  spine.position.set(0, 0.085, 0);
  hips.add(spine);

  const lowerTorsoMesh = addCastMesh(
    spine,
    track(
      makeProfileLathe(
        [
          [0.141, -0.005],
          [0.144, 0.055],
          [0.147, 0.115],
          [0.141, 0.15],
        ],
        24,
        [0.0, 0.34],
      ),
    ),
    jerseyMat,
  );
  lowerTorsoMesh.scale.set(1.06, 1, 0.71);
  lowerTorsoMesh.rotation.y = Math.PI;

  const chest = new THREE.Group();
  chest.position.set(0, 0.135, 0);
  spine.add(chest);

  // Sculpted athletic V-taper jersey torso (u=0.5 faces +Z back when rotated PI)
  const torsoMesh = addCastMesh(
    chest,
    track(
      makeProfileLathe(
        [
          [0.149, -0.012],
          [0.155, 0.045],
          [0.17, 0.125],
          [0.186, 0.215],
          [0.189, 0.265],
          [0.152, 0.305],
          [0.095, 0.312],
        ],
        24,
        [0.28, 0.99],
      ),
    ),
    jerseyMat,
  );
  torsoMesh.scale.set(1.08, 1, 0.7);
  torsoMesh.rotation.y = Math.PI;

  // Sculpted trapezius / clavicle shoulder yoke attached to CHEST (stable!)
  const shoulderBridge = addCastMesh(
    chest,
    track(new THREE.CapsuleGeometry(0.064, 0.275, 8, 16)),
    skinMat,
  );
  shoulderBridge.rotation.z = Math.PI / 2;
  shoulderBridge.scale.set(0.84, 1, 0.88);
  shoulderBridge.position.set(0, 0.282, 0.005);

  // Smooth rounded jersey straps & tucked armhole trims attached to CHEST
  for (const side of [-1, 1]) {
    const strap = addCastMesh(
      chest,
      track(new THREE.CapsuleGeometry(0.024, 0.072, 6, 10)),
      jerseyBaseMat,
    );
    strap.rotation.x = Math.PI / 2;
    strap.rotation.y = side * -0.14;
    strap.scale.set(1.22, 1.0, 0.56);
    strap.position.set(side * 0.132, 0.296, 0.002);

    const armholeTrim = addCastMesh(
      chest,
      track(new THREE.TorusGeometry(0.055, 0.009, 8, 18)),
      sockStripeMat,
    );
    armholeTrim.rotation.y = Math.PI / 2;
    armholeTrim.rotation.x = side * -0.14;
    armholeTrim.position.set(side * 0.185, 0.256, 0);
  }

  // =========================================================
  // 3. NECK, SCULPTED HEAD, SWITCHABLE HAIR & HEADBAND
  // =========================================================
  const neck = new THREE.Group();
  neck.position.set(0, 0.305, 0);
  chest.add(neck);

  const neckCol = addCastMesh(
    neck,
    track(
      makeProfileLathe(
        [
          [0.058, -0.01],
          [0.052, 0.04],
          [0.049, 0.082],
          [0.052, 0.105],
        ],
        16,
      ),
    ),
    skinMat,
  );
  neckCol.position.set(0, 0, 0.006);

  const head = new THREE.Group();
  head.position.set(0, 0.095, -0.006);
  neck.add(head);

  const cranium = addCastMesh(
    head,
    track(new THREE.SphereGeometry(0.106, 22, 18)),
    skinMat,
  );
  cranium.scale.set(0.91, 1.07, 1.02);
  cranium.position.set(0, 0.092, 0.004);

  // Defined athletic jawline & smooth chin facing -Z
  const jaw = addCastMesh(
    head,
    track(new THREE.SphereGeometry(0.072, 16, 12)),
    skinMat,
  );
  jaw.scale.set(0.86, 0.94, 0.98);
  jaw.position.set(0, 0.044, -0.02);

  const chin = addCastMesh(
    head,
    track(new THREE.SphereGeometry(0.026, 12, 10)),
    skinMat,
  );
  chin.scale.set(1.12, 0.72, 0.72);
  chin.position.set(0, 0.022, -0.066);

  const browRidge = addCastMesh(
    head,
    track(new THREE.BoxGeometry(0.088, 0.016, 0.02)),
    skinMat,
  );
  browRidge.position.set(0, 0.112, -0.086);

  const nose = addCastMesh(
    head,
    track(new THREE.CapsuleGeometry(0.011, 0.02, 6, 8)),
    skinMat,
  );
  nose.rotation.x = 0.24;
  nose.position.set(0, 0.084, -0.104);

  const browGeo = track(new THREE.BoxGeometry(0.028, 0.0065, 0.008));
  const eyeGeo = track(new THREE.SphereGeometry(0.0115, 8, 8));
  const irisGeo = track(new THREE.SphereGeometry(0.0068, 8, 8));
  for (const side of [-1, 1]) {
    const brow = new THREE.Mesh(browGeo, hairMat);
    brow.position.set(side * 0.032, 0.116, -0.101);
    brow.rotation.z = side * -0.08;
    brow.rotation.y = side * -0.2;
    head.add(brow);

    const eye = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    eye.scale.set(1.18, 0.78, 0.65);
    eye.position.set(side * 0.032, 0.098, -0.097);
    head.add(eye);

    const iris = new THREE.Mesh(irisGeo, eyeIrisMat);
    iris.position.set(side * 0.032, 0.098, -0.102);
    head.add(iris);
  }

  const earGeo = track(new THREE.SphereGeometry(0.023, 10, 8));
  for (const side of [-1, 1]) {
    const ear = addCastMesh(head, earGeo, skinMat);
    ear.scale.set(0.52, 1.0, 0.72);
    ear.position.set(side * 0.098, 0.086, 0.006);
  }

  // Common hair cap
  const hairBase = addCastMesh(
    head,
    track(new THREE.SphereGeometry(0.108, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.42)),
    hairMat,
  );
  hairBase.scale.set(0.93, 0.96, 1.02);
  hairBase.position.set(0, 0.122, 0.012);
  hairBase.rotation.x = 0.18;

  const hairBackTaper = addCastMesh(
    head,
    track(new THREE.SphereGeometry(0.092, 16, 12)),
    hairMat,
  );
  hairBackTaper.scale.set(0.88, 0.6, 0.88);
  hairBackTaper.position.set(0, 0.118, 0.036);

  // Switchable Hair Groups: curls | fade_braids | short_crop
  const hairCurlsGroup = new THREE.Group();
  head.add(hairCurlsGroup);
  const curlGeo = track(new THREE.DodecahedronGeometry(0.025, 0));
  const curlPositions: Array<[number, number, number, number]> = [
    [0, 0.218, -0.018, 1.06],
    [-0.042, 0.212, -0.012, 0.96],
    [0.042, 0.212, -0.012, 0.96],
    [-0.07, 0.198, 0.014, 0.88],
    [0.07, 0.198, 0.014, 0.88],
    [-0.028, 0.216, 0.026, 1.0],
    [0.028, 0.216, 0.026, 1.0],
    [0, 0.208, 0.062, 0.96],
    [-0.054, 0.194, 0.056, 0.86],
    [0.054, 0.194, 0.056, 0.86],
    [-0.024, 0.188, 0.084, 0.82],
    [0.024, 0.188, 0.084, 0.82],
  ];
  for (const [cx, cy, cz, cs] of curlPositions) {
    const curl = addCastMesh(hairCurlsGroup, curlGeo, hairMat);
    curl.position.set(cx, cy, cz);
    curl.scale.setScalar(cs);
    curl.rotation.set(cx * 9, cy * 7, cz * 11);
  }

  const hairBraidsGroup = new THREE.Group();
  head.add(hairBraidsGroup);
  const rowGeo = track(new THREE.CapsuleGeometry(0.013, 0.115, 6, 8));
  for (const rx of [-0.056, -0.028, 0, 0.028, 0.056]) {
    const row = addCastMesh(hairBraidsGroup, rowGeo, hairMat);
    row.position.set(rx, 0.192 - Math.abs(rx) * 0.22, 0.018);
    row.rotation.x = Math.PI / 2 - 0.16;
  }
  const tailBraidGeo = track(new THREE.CapsuleGeometry(0.011, 0.088, 6, 8));
  for (const bx of [-0.044, -0.015, 0.015, 0.044]) {
    const braid = addCastMesh(hairBraidsGroup, tailBraidGeo, hairMat);
    braid.position.set(bx, 0.125, 0.106);
    braid.rotation.x = 0.34;
  }

  const hairCropGroup = new THREE.Group();
  head.add(hairCropGroup);
  const cropCrown = addCastMesh(
    hairCropGroup,
    track(new THREE.CylinderGeometry(0.082, 0.095, 0.042, 18)),
    hairMat,
  );
  cropCrown.scale.set(0.95, 1, 1.04);
  cropCrown.position.set(0, 0.192, 0.008);

  const syncHairVisibility = (style: HairStyleId) => {
    hairCurlsGroup.visible = style === 'curls';
    hairBraidsGroup.visible = style === 'fade_braids';
    hairCropGroup.visible = style === 'short_crop';
  };
  syncHairVisibility(initialHairStyle);

  // Switchable Headband + articulated tails at back (+Z)
  const headbandGroup = new THREE.Group();
  head.add(headbandGroup);

  const headbandMesh = addCastMesh(
    headbandGroup,
    track(new THREE.CylinderGeometry(0.107, 0.106, 0.028, 24, 1, true)),
    headbandMat,
  );
  headbandMesh.scale.set(0.94, 1, 1.04);
  headbandMesh.position.set(0, 0.144, 0.006);
  headbandMesh.rotation.x = 0.06;

  const tieKnot = addCastMesh(
    headbandGroup,
    track(new THREE.SphereGeometry(0.018, 10, 8)),
    headbandMat,
  );
  tieKnot.position.set(0, 0.14, 0.114);
  tieKnot.visible = hasHeadbandTails;

  const tailGeo = track(new THREE.CapsuleGeometry(0.0085, 0.072, 6, 8));
  const headbandTailL = new THREE.Group();
  headbandTailL.position.set(-0.012, 0.136, 0.116);
  headbandTailL.visible = hasHeadbandTails;
  headbandGroup.add(headbandTailL);
  const tailLMesh = addCastMesh(headbandTailL, tailGeo, headbandMat);
  tailLMesh.position.set(-0.006, -0.036, 0.012);
  tailLMesh.rotation.set(0.24, 0, -0.24);

  const headbandTailR = new THREE.Group();
  headbandTailR.position.set(0.012, 0.136, 0.116);
  headbandTailR.visible = hasHeadbandTails;
  headbandGroup.add(headbandTailR);
  const tailRMesh = addCastMesh(headbandTailR, tailGeo, headbandMat);
  tailRMesh.position.set(0.006, -0.036, 0.012);
  tailRMesh.rotation.set(0.28, 0, 0.26);

  headbandGroup.visible = initialHeadbandEnabled;

  // =========================================================
  // 4. SCULPTED ARMS & ARTICULATED HANDS (PALM = +Z, FINGERS = -Y)
  // =========================================================
  const upperArmGeo = track(
    makeProfileLathe(
      [
        [0.042, -0.256],
        [0.046, -0.19],
        [0.052, -0.125],
        [0.051, -0.055],
        [0.053, 0.0],
      ],
      16,
    ),
  );

  const forearmGeo = track(
    makeProfileLathe(
      [
        [0.029, -0.235],
        [0.033, -0.17],
        [0.041, -0.1],
        [0.045, -0.052],
        [0.042, 0.005],
      ],
      16,
    ),
  );

  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.214, 0.258, 0);
    chest.add(shoulder);

    const deltoid = addCastMesh(
      shoulder,
      track(new THREE.SphereGeometry(0.057, 16, 12)),
      skinMat,
    );
    deltoid.scale.set(0.96, 1.08, 0.96);

    const upperArm = new THREE.Group();
    shoulder.add(upperArm);

    addCastMesh(upperArm, upperArmGeo, skinMat);

    const hasSleeve = side === sleeveSideSign;

    if (hasSleeve) {
      const upperSleeve = addCastMesh(
        upperArm,
        track(
          makeProfileLathe(
            [
              [0.041, -0.252],
              [0.047, -0.19],
              [0.0535, -0.125],
              [0.0515, -0.09],
            ],
            16,
          ),
        ),
        sleeveMat,
      );
      upperSleeve.castShadow = true;
    }

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.25, 0);
    upperArm.add(elbow);

    addCastMesh(
      elbow,
      track(new THREE.SphereGeometry(0.041, 14, 10)),
      hasSleeve ? sleeveMat : skinMat,
    );

    const forearm = new THREE.Group();
    elbow.add(forearm);

    addCastMesh(forearm, forearmGeo, skinMat);

    if (hasSleeve) {
      addCastMesh(
        forearm,
        track(
          makeProfileLathe(
            [
              [0.0345, -0.175],
              [0.0425, -0.1],
              [0.0465, -0.052],
              [0.0425, 0.0],
            ],
            16,
          ),
        ),
        sleeveMat,
      );
    } else {
      const band = addCastMesh(
        forearm,
        track(new THREE.CylinderGeometry(0.0355, 0.033, 0.055, 16)),
        wristbandMat,
      );
      band.position.set(0, -0.192, 0);
    }

    const hand = new THREE.Group();
    hand.position.set(0, -0.235, 0);
    forearm.add(hand);

    addCastMesh(hand, track(new THREE.SphereGeometry(0.029, 12, 10)), skinMat);

    const palmMesh = addCastMesh(
      hand,
      track(new THREE.SphereGeometry(0.036, 14, 12)),
      skinMat,
    );
    palmMesh.scale.set(0.98, 1.05, 0.42);
    palmMesh.position.set(0, -0.038, 0);

    const knucklePad = addCastMesh(
      hand,
      track(new THREE.CapsuleGeometry(0.0145, 0.042, 6, 10)),
      skinMat,
    );
    knucklePad.rotation.z = Math.PI / 2;
    knucklePad.position.set(0, -0.066, 0.002);

    const fingerSpecs: Array<[number, number, number]> = [
      [-side * 0.024, 0.046, 0.0075],
      [-side * 0.008, 0.052, 0.0078],
      [side * 0.009, 0.048, 0.0074],
      [side * 0.025, 0.038, 0.0068],
    ];
    for (const [fx, fLen, fRad] of fingerSpecs) {
      const finger = addCastMesh(
        hand,
        track(new THREE.CapsuleGeometry(fRad, fLen, 5, 8)),
        skinMat,
      );
      finger.position.set(fx, -0.068 - fLen * 0.52, 0.006);
      finger.rotation.x = -0.22;
    }

    const thumbBase = addCastMesh(
      hand,
      track(new THREE.CapsuleGeometry(0.011, 0.024, 5, 8)),
      skinMat,
    );
    thumbBase.position.set(-side * 0.036, -0.028, 0.01);
    thumbBase.rotation.set(-0.35, 0, side * 0.58);

    const thumbTip = addCastMesh(
      hand,
      track(new THREE.CapsuleGeometry(0.0095, 0.022, 5, 8)),
      skinMat,
    );
    thumbTip.position.set(-side * 0.048, -0.048, 0.022);
    thumbTip.rotation.set(-0.48, 0, side * 0.34);

    const palmAnchor = new THREE.Object3D();
    palmAnchor.position.set(0, -0.054, 0.122);
    hand.add(palmAnchor);

    return { shoulder, upperArm, elbow, forearm, hand, palmAnchor };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // =========================================================
  // 5. SCULPTED LEGS, BAGGY HOOP SHORTS & PRO SNEAKERS
  // =========================================================
  const shortsLegGeo = track(
    makeProfileLathe(
      [
        [0.105, -0.26],
        [0.102, -0.17],
        [0.097, -0.08],
        [0.092, 0.015],
      ],
      18,
    ),
  );

  const thighGeo = track(
    makeProfileLathe(
      [
        [0.0535, -0.41],
        [0.06, -0.31],
        [0.07, -0.2],
        [0.074, -0.08],
      ],
      16,
    ),
  );

  const calfGeo = track(
    makeProfileLathe(
      [
        [0.0395, -0.24],
        [0.045, -0.175],
        [0.056, -0.105],
        [0.054, -0.045],
        [0.0535, 0.0],
      ],
      16,
    ),
  );

  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.104, -0.02, 0);
    hips.add(hip);

    const thigh = new THREE.Group();
    hip.add(thigh);

    const hipCap = addCastMesh(
      thigh,
      track(new THREE.SphereGeometry(0.086, 14, 12)),
      shortsBaseMat,
    );
    hipCap.scale.set(0.96, 0.85, 0.88);
    hipCap.position.set(side * -0.004, -0.014, 0);

    const shortsLeg = addCastMesh(thigh, shortsLegGeo, shortsMat);
    shortsLeg.scale.set(0.98, 1, 0.9);
    shortsLeg.rotation.y = Math.PI;
    shortsLeg.position.set(side * -0.004, 0, 0);

    addCastMesh(thigh, thighGeo, skinMat);

    const knee = new THREE.Group();
    knee.position.set(0, -0.41, 0);
    thigh.add(knee);

    addCastMesh(knee, track(new THREE.SphereGeometry(0.054, 14, 12)), skinMat);

    const shin = new THREE.Group();
    knee.add(shin);

    addCastMesh(shin, calfGeo, skinMat);

    const sockMesh = addCastMesh(
      shin,
      track(new THREE.CylinderGeometry(0.0415, 0.037, 0.21, 16)),
      sockMat,
    );
    sockMesh.position.set(0, -0.325, 0);

    const sockStripe = addCastMesh(
      shin,
      track(new THREE.CylinderGeometry(0.0425, 0.042, 0.02, 16)),
      sockStripeMat,
    );
    sockStripe.position.set(0, -0.232, 0);

    if (
      (legCompressionSide === 'left' && side === -1) ||
      (legCompressionSide === 'right' && side === 1)
    ) {
      const legSleeve = addCastMesh(
        shin,
        track(new THREE.CylinderGeometry(0.057, 0.046, 0.24, 16)),
        sleeveMat,
      );
      legSleeve.position.set(0, -0.09, 0);
      addCastMesh(knee, track(new THREE.SphereGeometry(0.0565, 14, 12)), sleeveMat);
    }

    const foot = new THREE.Group();
    foot.position.set(0, -0.43, 0);
    shin.add(foot);

    const ankleCollar = addCastMesh(
      foot,
      track(new THREE.CylinderGeometry(0.045, 0.048, 0.072, 16)),
      shoeUpperMat,
    );
    ankleCollar.position.set(0, 0.005, 0.004);

    const tongue = addCastMesh(
      foot,
      track(new THREE.CapsuleGeometry(0.022, 0.046, 6, 10)),
      shoeUpperMat,
    );
    tongue.scale.set(1.25, 1.0, 0.45);
    tongue.position.set(0, 0.012, -0.038);
    tongue.rotation.x = 0.3;

    const upperBody = addCastMesh(
      foot,
      track(new THREE.BoxGeometry(0.092, 0.06, 0.192)),
      shoeUpperMat,
    );
    upperBody.position.set(0, -0.024, -0.048);

    const heelCounter = addCastMesh(
      foot,
      track(new THREE.BoxGeometry(0.096, 0.048, 0.048)),
      sockStripeMat,
    );
    heelCounter.position.set(0, -0.028, 0.04);

    const toeCap = addCastMesh(
      foot,
      track(new THREE.SphereGeometry(0.046, 14, 10)),
      shoeUpperMat,
    );
    toeCap.scale.set(1.01, 0.64, 1.04);
    toeCap.position.set(0, -0.032, -0.144);

    const laces = addCastMesh(
      foot,
      track(new THREE.BoxGeometry(0.056, 0.015, 0.08)),
      shoeLaceMat,
    );
    laces.position.set(0, 0.001, -0.078);
    laces.rotation.x = 0.24;

    const midsole = addCastMesh(
      foot,
      track(new THREE.BoxGeometry(0.1, 0.026, 0.228)),
      shoeSoleMat,
    );
    midsole.position.set(0, -0.059, -0.054);

    const soleToe = addCastMesh(
      foot,
      track(new THREE.CylinderGeometry(0.05, 0.05, 0.026, 14)),
      shoeSoleMat,
    );
    soleToe.position.set(0, -0.059, -0.164);

    const outsole = addCastMesh(
      foot,
      track(new THREE.BoxGeometry(0.102, 0.016, 0.23)),
      shoeOutsoleMat,
    );
    outsole.position.set(0, -0.072, -0.054);

    const outsoleToe = addCastMesh(
      foot,
      track(new THREE.CylinderGeometry(0.051, 0.051, 0.016, 14)),
      shoeOutsoleMat,
    );
    outsoleToe.position.set(0, -0.072, -0.164);

    return { hip, thigh, knee, shin, foot, shortsLeg };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  const footShadowGeo = track(new THREE.CircleGeometry(0.21, 20));
  const createShadowMat = () =>
    track(
      new THREE.MeshBasicMaterial({
        color: 0x06080f,
        map: glowTex,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      }),
    );
  const leftFootShadow = new THREE.Mesh(footShadowGeo, createShadowMat());
  leftFootShadow.rotation.x = -Math.PI / 2;
  leftFootShadow.position.set(-0.14, 0.014, 0);
  root.add(leftFootShadow);

  const rightFootShadow = new THREE.Mesh(footShadowGeo, createShadowMat());
  rightFootShadow.rotation.x = -Math.PI / 2;
  rightFootShadow.position.set(0.14, 0.014, 0);
  root.add(rightFootShadow);

  const applyKitAppearance = (next: KitAppearance) => {
    jerseyMat.map = next.textures.jersey;
    jerseyMat.needsUpdate = true;
    jerseyBaseMat.color.set(next.jerseyBaseColor);
    sleeveMat.color.set(next.jerseyBaseColor);
    shortsMat.map = next.textures.shorts;
    shortsMat.needsUpdate = true;
    shortsBaseMat.color.set(next.shortsBaseColor);
    shoeUpperMat.map = next.textures.shoe;
    shoeUpperMat.needsUpdate = true;
    headbandMat.color.set(next.headbandColor);
    wristbandMat.color.set(next.headbandColor);
    sockStripeMat.color.set(next.trimColor);
  };

  const applyKit = (kitId: JerseyKitId) => {
    const next = kits[kitId] ?? fallbackKit;
    applyKitAppearance(next);
  };

  const applyCustomLook = (look: { hairStyle?: HairStyleId; headbandEnabled?: boolean }) => {
    if (look.hairStyle) {
      syncHairVisibility(look.hairStyle);
    }
    if (typeof look.headbandEnabled === 'boolean') {
      headbandGroup.visible = look.headbandEnabled;
    }
  };

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    root,
    hips,
    spine,
    chest,
    neck,
    head,
    headbandTailL,
    headbandTailR,
    leftShoulder: leftArm.shoulder,
    leftUpperArm: leftArm.upperArm,
    leftElbow: leftArm.elbow,
    leftForearm: leftArm.forearm,
    leftHand: leftArm.hand,
    rightShoulder: rightArm.shoulder,
    rightUpperArm: rightArm.upperArm,
    rightElbow: rightArm.elbow,
    rightForearm: rightArm.forearm,
    rightHand: rightArm.hand,
    leftHip: leftLeg.hip,
    leftThigh: leftLeg.thigh,
    leftKnee: leftLeg.knee,
    leftShin: leftLeg.shin,
    leftFoot: leftLeg.foot,
    rightHip: rightLeg.hip,
    rightThigh: rightLeg.thigh,
    rightKnee: rightLeg.knee,
    rightShin: rightLeg.shin,
    rightFoot: rightLeg.foot,
    shortsHemL: leftLeg.shortsLeg,
    shortsHemR: rightLeg.shortsLeg,
    rightPalmAnchor: rightArm.palmAnchor,
    leftPalmAnchor: leftArm.palmAnchor,
    leftFootShadow,
    rightFootShadow,
    applyKit,
    applyKitAppearance,
    applyCustomLook,
    dispose,
  };
}
