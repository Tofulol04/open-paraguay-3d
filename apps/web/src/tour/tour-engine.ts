import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import type { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import {
  buildShrubClusterGeo,
  buildTreeContactShadowTexture,
  computeAdaptivePixelScale,
  createAtmosphereMotes,
  createCinemaFinishPass,
  createCoastalBirds,
  createWalkRipple,
  dampExp,
  patchFoliageShader,
  shortestAngleDeltaDeg,
  stepWalkVelocity,
  zoomFromWheelDelta,
  type AtmosphereMotes,
  type CoastalFlock,
  type FoliageShaderUniforms,
  type WalkRipple,
} from "./tour-atmosphere";
import {
  loadSDF,
  patchMaterialWithSDFAO,
  setSDFAOBounceColors,
  setSDFAOEnabled,
  type SdfMetadata,
} from "./fast-sdf-ao";
import { buildCostaneraHero, type CostaneraResult } from "./tour-costanera";
import {
  buildBespokeLandmark,
  isBespokeLandmark,
  loadMonumentGlb,
  MONUMENT_GLB_CONFIG,
  shouldSkipDuplicateLandmark,
} from "./tour-landmarks";
import {
  buildBuildingKitDetails,
  buildBuildingTint,
  buildRoofTint,
  createBuildingKitBuckets,
  type BuildingKitInput,
  type KitBucket,
} from "./tour-buildings";
import { buildRoadNetworkGeometry, CURB_HEIGHT_M } from "./tour-roads";
import { isNavigationCode, readNavigationInput, slideMove, speedScaleFromWheel } from "./tour-controls";
import { buildPitchedRoofGeometry } from "./tour-roofs";
import {
  clampPointToTrustPoly,
  clipPolylineToTrustPoly,
  computeTrustStats,
  isPointInTrustPoly,
  TRUSTED_ZONE_POLY,
  type TrustStats,
} from "./tour-trust";
import {
  GaussianSplatLayer,
  packDotSplatToEwa52B,
  parseStreetShotsBin,
  synthesizeCitySplatsEwa,
  synthesizeFoliageSplatsEwa,
  type EwaSplatBuffer,
  type EwaSplatSource,
} from "./tour-splats";
import {
  BAY_BED_Y,
  BAY_WATER_Y,
  buildGradedDem,
  CIVIC_PLAZA_NAMES,
  deriveCostaneraShoreline,
  sampleShoreZ,
  triangulatePolygonOnGrid,
  type ShorelineProfile,
} from "./tour-terrain";
import {
  applyBuildingFacadeUVs,
  applyFacadeBayUvs,
  buildDrapedBasemapTexture,
  createMaterialBank,
  type TourMaterialBank,
} from "./tour-textures";
import {
  enuToLl,
  llToEnu,
  pointInPolygonXZ,
  sampleDem,
  type TerrainOverlayMode,
  type TourBuilding,
  type TourCameraPose,
  type TourManifest,
  type TourMinimapVectorData,
  type TourPhotostop,
  type TourQuality,
  type TourRenderMode,
  type TourRoad,
  type TourTerrain,
  type TourTile,
  type TourTimeOfDay,
} from "./tour-types";

const EYE_HEIGHT = 1.64;
const WALK_FOV = 62;
const WALK_SPEED = 6.8;
const MAX_MOVE_SPEED = 60;
const TURN_SPEED_DEG = 95;
const RISE_SPEED = 3.2;
const EYE_OFFSET_MIN = -1;
const EYE_OFFSET_MAX = 12;
const WHEEL_STEP_M = 3;
const DRAG_PAN_M_PER_PX = 0.02;
const CLICK_SLOP_PX = 5;
const PLAYER_RADIUS = 0.52;
const OVERLOOK_DEFAULT_ALT = 64;
const OVERLOOK_MIN_ALT = 22;
const OVERLOOK_MAX_ALT = 190;
const OVERLOOK_DURATION = 0.85;
const CLICK_WALK_SPEED = 5.4;

type TimePreset = {
  elevDeg: number;
  azDeg: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fillColor: number;
  fillIntensity: number;
  fogColor: number;
  fogDensity: number;
  zenith: number;
  horizon: number;
  ground: number;
  exposure: number;
  facadeEmissive: number;
  lampEmissive: number;
  sunDiscIntensity: number;
  bloomStrength: number;
  bounceSky: number;
  bounceWarm: number;
  nightFactor: number;
  starsOpacity: number;
  cloudColor: number;
  cloudShadow: number;
  whiteBalance: [number, number, number];
  sunShaftStrength: number;
  sunShaftColor: number;
  vignette: number;
  moteColor: number;
  moteOpacity: number;
};

const TIME_PRESETS: Record<TourTimeOfDay, TimePreset> = {
  morning: {
    azDeg: 82,
    bloomStrength: 0.14,
    bounceSky: 0xaad0f2,
    bounceWarm: 0xe6c79c,
    cloudColor: 0xfff5e6,
    cloudShadow: 0x89a5c2,
    elevDeg: 28,
    exposure: 1.08,
    facadeEmissive: 0,
    fillColor: 0x9ec4e8,
    fillIntensity: 0.16,
    fogColor: 0xd0e0ee,
    fogDensity: 0.00056,
    ground: 0xd9cebc,
    hemiGround: 0x7b6e58,
    hemiIntensity: 0.88,
    hemiSky: 0xd4e8ff,
    horizon: 0xd2e3f2,
    lampEmissive: 0,
    moteColor: 0xfff1cf,
    moteOpacity: 0.28,
    nightFactor: 0,
    starsOpacity: 0,
    sunColor: 0xffebca,
    sunDiscIntensity: 1.35,
    sunIntensity: 2.85,
    sunShaftColor: 0xffe4b8,
    sunShaftStrength: 0.20,
    vignette: 0.14,
    whiteBalance: [1.02, 1.0, 0.96],
    zenith: 0x2668b5,
  },
  noon: {
    azDeg: 25,
    bloomStrength: 0.12,
    bounceSky: 0xb8daf8,
    bounceWarm: 0xead8be,
    cloudColor: 0xf6f6f2,
    cloudShadow: 0x86a3c2,
    elevDeg: 64,
    exposure: 0.98,
    facadeEmissive: 0,
    fillColor: 0xb0d0ee,
    fillIntensity: 0.14,
    fogColor: 0xd6e6f4,
    fogDensity: 0.00046,
    ground: 0xdcd3c3,
    hemiGround: 0x887d68,
    hemiIntensity: 0.94,
    hemiSky: 0xe0efff,
    horizon: 0xd6eaf7,
    lampEmissive: 0,
    moteColor: 0xfffaf0,
    moteOpacity: 0.14,
    nightFactor: 0,
    starsOpacity: 0,
    sunColor: 0xfff9ee,
    sunDiscIntensity: 1.1,
    sunIntensity: 3.1,
    sunShaftColor: 0xfff4df,
    sunShaftStrength: 0.09,
    vignette: 0.12,
    whiteBalance: [1.0, 1.0, 1.0],
    zenith: 0x2262b8,
  },
  golden: {
    azDeg: 278,
    bloomStrength: 0.26,
    bounceSky: 0x9ab0cf,
    bounceWarm: 0xffb878,
    cloudColor: 0xffc68c,
    cloudShadow: 0x5c4f61,
    elevDeg: 11,
    exposure: 1.14,
    facadeEmissive: 0.35,
    fillColor: 0x7e9bc4,
    fillIntensity: 0.12,
    fogColor: 0xdcb492,
    fogDensity: 0.00058,
    ground: 0x947356,
    hemiGround: 0x594433,
    hemiIntensity: 0.72,
    hemiSky: 0xd8b8a4,
    horizon: 0xf0ad72,
    lampEmissive: 0.85,
    moteColor: 0xffcf94,
    moteOpacity: 0.42,
    nightFactor: 0.48,
    starsOpacity: 0.06,
    sunColor: 0xffab62,
    sunDiscIntensity: 1.85,
    sunIntensity: 3.15,
    sunShaftColor: 0xffbe7d,
    sunShaftStrength: 0.24,
    vignette: 0.16,
    whiteBalance: [1.04, 0.99, 0.93],
    zenith: 0x1e3c73,
  },
  night: {
    azDeg: 220,
    bloomStrength: 0.38,
    bounceSky: 0x3a5a8a,
    bounceWarm: 0x6e5438,
    cloudColor: 0x536b91,
    cloudShadow: 0x101928,
    elevDeg: 38,
    exposure: 1.16,
    facadeEmissive: 1.25,
    fillColor: 0x365480,
    fillIntensity: 0.10,
    fogColor: 0x121b2c,
    fogDensity: 0.00088,
    ground: 0x101622,
    hemiGround: 0x161e2b,
    hemiIntensity: 0.56,
    hemiSky: 0x283e63,
    horizon: 0x1a2a47,
    lampEmissive: 2.35,
    moteColor: 0xffdd9c,
    moteOpacity: 0.16,
    nightFactor: 1.0,
    starsOpacity: 0.94,
    sunColor: 0x8fb4dc,
    sunDiscIntensity: 0.5,
    sunIntensity: 0.84,
    sunShaftColor: 0x99bce0,
    sunShaftStrength: 0.06,
    vignette: 0.20,
    whiteBalance: [0.95, 0.98, 1.06],
    zenith: 0x091122,
  },
};

type PlazaTerrace = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  pts: Array<[number, number]>;
  terraceY: number;
};

function patchTerrainStrata(mat: THREE.MeshStandardMaterial, bayWaterY: number) {
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
vec4 _tWp = modelMatrix * vec4( transformed, 1.0 );
vTerrainWorldPos = _tWp.xyz;
vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
{
  float _ny = clamp( normalize( vTerrainWorldNormal ).y, 0.0, 1.0 );
  float _cliff = smoothstep( 0.92, 0.78, _ny );
  float _band = 0.85 + 0.15 * sin( vTerrainWorldPos.y * 2.1 + sin( vTerrainWorldPos.x * 0.05 ) * 1.4 );
  float _band2 = 0.9 + 0.1 * sin( vTerrainWorldPos.y * 5.7 + vTerrainWorldPos.z * 0.04 );
  vec3 _sandstone = vec3( 0.27, 0.11, 0.055 ) * _band * _band2;
  diffuseColor.rgb = mix( diffuseColor.rgb, _sandstone, _cliff * 0.88 );

  float _coastMask = smoothstep( -460.0, -560.0, vTerrainWorldPos.z );
  float _lowMask = smoothstep( ${(bayWaterY + 1.85).toFixed(2)}, ${(bayWaterY + 0.15).toFixed(2)}, vTerrainWorldPos.y );
  vec3 _riverSand = vec3( 0.54, 0.42, 0.23 );
  diffuseColor.rgb = mix( diffuseColor.rgb, _riverSand, _coastMask * _lowMask * 0.9 );
}`
      );
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? `${prevKey()}|` : ""}terrain-barranca-strata-v1`;
}

type StopPin = {
  stop: TourPhotostop;
  mesh: THREE.Mesh;
  ring: THREE.Mesh;
  baseY: number;
};

type CollisionPoly = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  pts: Array<[number, number]>;
  building?: TourBuilding;
};

type RoadSeg = {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  halfW: number;
  hasSidewalk: boolean;
  sidewalkPad: number;
  yOff: number;
};

type SdfState = {
  field: THREE.Data3DTexture;
  meta: SdfMetadata;
};

function yieldToMain(): Promise<void> {
  if (typeof globalThis.scheduler?.yield === "function") {
    return globalThis.scheduler.yield();
  }
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}

function fillVertexColor(geo: THREE.BufferGeometry, r: number, g: number, b: number) {
  const count = (geo.attributes.position as THREE.BufferAttribute | undefined)?.count ?? 0;
  if (count === 0) return;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3 + 0] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
}

function mergeStaticGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  let totalVerts = 0;
  let hasColor = false;
  let hasWallBand = false;
  const nonIndexed: THREE.BufferGeometry[] = [];
  for (const raw of list) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.position || !g.attributes.uv) {
      if (g !== raw) g.dispose();
      continue;
    }
    if (g.attributes.color) hasColor = true;
    if (g.attributes.aWallBand) hasWallBand = true;
    totalVerts += g.attributes.position.count;
    nonIndexed.push(g);
  }
  if (nonIndexed.length === 0 || totalVerts === 0) return null;

  const posOut = new Float32Array(totalVerts * 3);
  const nrmOut = new Float32Array(totalVerts * 3);
  const uvOut = new Float32Array(totalVerts * 2);
  const colOut = hasColor ? new Float32Array(totalVerts * 3) : null;
  const bandOut = hasWallBand ? new Float32Array(totalVerts * 3) : null;
  let off3 = 0;
  let off2 = 0;
  for (const g of nonIndexed) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const u = g.attributes.uv as THREE.BufferAttribute;
    posOut.set(p.array as Float32Array, off3);
    nrmOut.set(n.array as Float32Array, off3);
    uvOut.set(u.array as Float32Array, off2);
    if (colOut) {
      const c = g.attributes.color as THREE.BufferAttribute | undefined;
      if (c && c.itemSize === 3) {
        colOut.set(c.array as Float32Array, off3);
      } else {
        colOut.fill(1, off3, off3 + p.count * 3);
      }
    }
    if (bandOut) {
      const wb = g.attributes.aWallBand as THREE.BufferAttribute | undefined;
      if (wb && wb.itemSize === 3) {
        bandOut.set(wb.array as Float32Array, off3);
      } else {
        for (let k = 0; k < p.count; k++) {
          bandOut[off3 + k * 3 + 0] = 8;
          bandOut[off3 + k * 3 + 1] = 8;
          bandOut[off3 + k * 3 + 2] = 0;
        }
      }
    }
    off3 += p.count * 3;
    off2 += u.count * 2;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(posOut, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(nrmOut, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvOut, 2));
  if (colOut) merged.setAttribute("color", new THREE.BufferAttribute(colOut, 3));
  if (bandOut) merged.setAttribute("aWallBand", new THREE.BufferAttribute(bandOut, 3));
  merged.computeBoundingSphere();
  return merged;
}

function arraysToBufferGeometry(
  pos: Float32Array,
  nrm: Float32Array,
  uv: Float32Array
): THREE.BufferGeometry | null {
  if (pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

function kitBucketToGeometry(b: KitBucket): THREE.BufferGeometry | null {
  if (b.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
  return g;
}

function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickBuildingFacadeKey(b: TourBuilding): string {
  const h = hashId(b.id);
  if (b.style === "tower") return h % 3 === 0 ? "tower_concrete" : "tower_glass";
  if (b.style === "apartments") return h % 4 === 0 ? "art_deco" : "apartments_balcony";
  if (b.style === "church") return "church_stone";
  if (b.style === "heritage") return h % 2 === 0 ? "heritage_neoclassic" : "colonial_ochre";
  if (b.style === "commercial") {
    const opts = ["commercial_modern", "commercial_brick", "art_deco", "colonial_cream", "commercial_modern"];
    return opts[h % opts.length];
  }
  const colonialOpts = [
    "colonial_cream",
    "colonial_ochre",
    "colonial_terracotta",
    "colonial_rose",
    "colonial_sage",
    "colonial_blue",
    "heritage_neoclassic",
    "art_deco",
  ];
  return colonialOpts[h % colonialOpts.length];
}

function pointToSegDist(px: number, pz: number, s: RoadSeg): number {
  const dx = s.x1 - s.x0;
  const dz = s.z1 - s.z0;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-6) return Math.hypot(px - s.x0, pz - s.z0);
  const t = Math.max(0, Math.min(1, ((px - s.x0) * dx + (pz - s.z0) * dz) / l2));
  return Math.hypot(px - (s.x0 + t * dx), pz - (s.z0 + t * dz));
}

function sunDirectionFromPreset(p: TimePreset): THREE.Vector3 {
  const el = (p.elevDeg * Math.PI) / 180;
  const az = (p.azDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    -Math.cos(el) * Math.cos(az)
  ).normalize();
}

function buildDisplacedCrownGeo(): THREE.BufferGeometry {
  // Smooth organic multi-lobed canopy (detail=2 eliminates low-poly faceted triangles)
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      1 +
      0.13 * Math.sin(x * 3.1 + y * 2.3) * Math.cos(z * 2.9 - x * 1.7) +
      0.06 * Math.cos(y * 5.2 + z * 4.1);
    pos.setXYZ(i, x * n, y * n * 0.86, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildPalmFrondClusterGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 9;
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2;
    const droop = 0.25 + (i % 3) * 0.18;
    const segs = 4;
    const len = 3.2;
    const w0 = 0.34;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const y = Math.sin(t * Math.PI * 0.72) * 0.85 - t * t * droop * 2.1;
      const w = w0 * Math.sin((1 - t * 0.82) * Math.PI * 0.6);
      pos.push(-w, y, r, w, y, r);
      uv.push(0, t, 1, t);
      if (s < segs) {
        const b = s * 2;
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.rotateY(ang);
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeStaticGeometries(parts);
  if (!merged) throw new Error("Failed to build palm frond geometry");
  return merged;
}

export type SplatInfo = {
  count: number;
  source: EwaSplatSource | "unsupported";
};

export type TourEngineCallbacks = {
  onPoseChange?: (pose: TourCameraPose) => void;
  onBuildingHover?: (building: TourBuilding | null, screenX: number, screenY: number) => void;
  onBuildingSelect?: (building: TourBuilding | null) => void;
  onPhotostopSelect?: (stop: TourPhotostop) => void;
  onTileProgress?: (loaded: number, total: number) => void;
  onContextLost?: (lost: boolean) => void;
  onSplatInfo?: (info: SplatInfo) => void;
  onMinimapVectorData?: (data: TourMinimapVectorData) => void;
  onSdfStatus?: (status: { ready: boolean; enabled: boolean }) => void;
  onTreeAudit?: (audit: { placed: number; onRoads: number; inBuildings: number }) => void;
  onTrustStats?: (stats: TrustStats) => void;
  onInteraction?: (kind: "walk" | "look" | "zoom") => void;
  onSpeedScaleChange?: (scale: number) => void;
};

export class AsuncionTourEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private finishPass: ShaderPass | null = null;
  private quality: TourQuality = "high";
  private baseDpr = 1;
  private adaptiveDpr = 1;
  private frameSamples: number[] = [];
  private grainSeed = 0;
  private sceneFade = 0;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fillLight: THREE.DirectionalLight;
  private fog: THREE.FogExp2;
  private skyMat: THREE.ShaderMaterial;
  private waterMat: THREE.ShaderMaterial;
  private lampBulbMat: THREE.MeshStandardMaterial;
  private farLightsMat: THREE.PointsMaterial | null = null;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envScene: THREE.Scene;
  private envSkyMat: THREE.ShaderMaterial;
  private mats: TourMaterialBank;
  private manifest: TourManifest;
  private rawDem: TourTerrain;
  private dem: TourTerrain;
  private shoreline: ShorelineProfile | null = null;
  private costanera: CostaneraResult | null = null;
  private callbacks: TourEngineCallbacks;

  private terrainMesh: THREE.Mesh | null = null;
  private terrainOverlayMat: THREE.MeshStandardMaterial | null = null;
  private waterMeshes: Array<{ mesh: THREE.Mesh; baseY: number }> = [];
  private horizonGroup = new THREE.Group();
  private lotGroup = new THREE.Group();
  private meshCityGroup = new THREE.Group();
  private landmarkGroup = new THREE.Group();
  private treesGroup = new THREE.Group();
  private pinsGroup = new THREE.Group();
  private foliageSplatGroup = new THREE.Group();
  private citySplatGroup = new THREE.Group();
  private foliageSplatLayer: GaussianSplatLayer | null = null;
  private citySplatLayer: GaussianSplatLayer | null = null;
  private splatSource: EwaSplatSource | "unsupported" = "synthesized";
  private motes: AtmosphereMotes | null = null;
  private coastalFlock: CoastalFlock | null = null;
  private walkRipple: WalkRipple | null = null;
  private treeShadowTex: THREE.CanvasTexture | null = null;
  private shrubMat: THREE.MeshStandardMaterial | null = null;
  private foliageUniforms: FoliageShaderUniforms;

  private landmarkPickMeshes: THREE.Mesh[] = [];
  private stopPins: StopPin[] = [];
  private collisionGrid = new Map<string, CollisionPoly[]>();
  private roadGrid = new Map<string, RoadSeg[]>();
  private waterPolys: Array<Array<[number, number]>> = [];
  private plazaPerimeters: Array<Array<[number, number]>> = [];
  private plazaTerraces: PlazaTerrace[] = [];
  private overlayCache = new Map<"satellite" | "map", THREE.CanvasTexture>();
  private activeOverlay: TerrainOverlayMode = "procedural";
  private renderMode: TourRenderMode = "mesh";
  private timeOfDay: TourTimeOfDay = "morning";
  private sunDir = sunDirectionFromPreset(TIME_PRESETS.morning);
  private targetExposure = TIME_PRESETS.morning.exposure;
  private currentExposure = TIME_PRESETS.morning.exposure;
  private parkUnderstoryPolys: Array<{ pts: Array<[number, number]>; kind: string; cx: number; cz: number }> = [];

  private sdfState: SdfState | null = null;
  private sdfEnabled = true;
  private sdfPatchedMats = new Set<THREE.MeshStandardMaterial>();

  private rafId: number | null = null;
  private disposed = false;
  private lastTime = performance.now();
  private elapsed = 0;
  private lastPoseEmit = 0;
  private lastHoverCheck = 0;
  private prefersReducedMotion = false;

  // Player state (Sunfall-inspired damped camera, velocity, optical zoom & click-to-walk)
  private px = 166.9;
  private pz = 18.8;
  private velX = 0;
  private velZ = 0;
  private eyeY = 0;
  private eyeInit = false;
  private yawDeg = 174;
  private targetYawDeg = 174;
  private pitchDeg = 3;
  private targetPitchDeg = 3;
  private zoom = 1.0;
  private targetZoom = 1.0;
  private walkTarget: { x: number; z: number } | null = null;
  private overlook = false;
  private overlookTarget = 0;
  private overlookBlend = 0;
  private overlookAlt = OVERLOOK_DEFAULT_ALT;
  private overlookPitchDeg = -42;
  private targetOverlookPitchDeg = -42;
  private keys = new Set<string>();
  private speedScale = 1;
  private eyeOffset = 0;
  /** Metres still to travel along the view heading, queued by the wheel. */
  private wheelTravel = 0;
  /** Sideways metres queued by a middle-button drag. */
  private panTravel = 0;
  private dragging = false;
  private dragMoved = false;
  private dragDistance = 0;
  private heldButtons = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownTime = 0;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private started = false;
  private autoOrbitAngle = 0;
  private lastShadowSnapX = Infinity;
  private lastShadowSnapZ = Infinity;
  private sunProjVec = new THREE.Vector3();
  private camFwdVec = new THREE.Vector3();

  private resizeObserver: ResizeObserver;
  private abortCtrl = new AbortController();

  constructor(
    container: HTMLElement,
    manifest: TourManifest,
    dem: TourTerrain,
    callbacks: TourEngineCallbacks
  ) {
    this.container = container;
    this.manifest = manifest;
    this.rawDem = dem;
    this.dem = dem;
    this.callbacks = callbacks;
    this.prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.baseDpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.adaptiveDpr = this.baseDpr;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(this.adaptiveDpr);
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = TIME_PRESETS.morning.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(TIME_PRESETS.morning.horizon);
    this.fog = new THREE.FogExp2(TIME_PRESETS.morning.fogColor, TIME_PRESETS.morning.fogDensity);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(WALK_FOV, w / h, 0.3, 6500);
    this.camera.rotation.order = "YXZ";

    this.mats = createMaterialBank();
    // Chain barranca sandstone + coastal sand world-space blending before Fast-SDF-AO patches it
    patchTerrainStrata(this.mats.groundProcedural, BAY_WATER_Y);

    // Sunfall-inspired botanical foliage shading (multi-frequency gusting + backlit translucency + waxy Fresnel + crown AO)
    const windAmp = this.prefersReducedMotion ? 0 : 0.11;
    this.foliageUniforms = {
      uSkyColor: { value: new THREE.Color(TIME_PRESETS.morning.hemiSky) },
      uSunColor: { value: new THREE.Color(TIME_PRESETS.morning.sunColor) },
      uSunDir: { value: this.sunDir.clone() },
      uTranslucency: { value: 0.72 },
      uWindAmp: { value: windAmp },
      uWindTime: { value: 0 },
    };
    patchFoliageShader(this.mats.foliageGreen, this.foliageUniforms, { translucency: 0.68 });
    patchFoliageShader(this.mats.palmFoliage, this.foliageUniforms, { isPalm: true, translucency: 0.85 });
    patchFoliageShader(this.mats.foliageLapacho, this.foliageUniforms, { translucency: 0.82 });
    patchFoliageShader(this.mats.foliageJacaranda, this.foliageUniforms, { translucency: 0.78 });

    this.shrubMat = new THREE.MeshStandardMaterial({ color: 0x3f6e37, roughness: 0.8 });
    patchFoliageShader(this.shrubMat, this.foliageUniforms, { translucency: 0.48 });

    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffebb8,
      emissive: 0xffd282,
      emissiveIntensity: 0,
      roughness: 0.3,
    });

    // Rayleigh/Mie sky dome + tiny PMREM IBL hemisphere scene
    const { mesh: skyMesh, mat: skyMat } = this.buildSkyDome();
    this.skyMat = skyMat;
    this.scene.add(skyMesh);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envScene = new THREE.Scene();
    this.envSkyMat = skyMat.clone();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 16, 12), this.envSkyMat));

    // Animated Bahía de Asunción water GLSL ShaderMaterial
    this.waterMat = this.buildWaterMaterial();

    this.hemiLight = new THREE.HemisphereLight(0xd4e8ff, 0x7b6e58, 0.88);
    this.scene.add(this.hemiLight);

    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    const shadowRes = maxTex >= 4096 ? 3072 : 2048;
    this.sunLight = new THREE.DirectionalLight(0xffebca, 2.85);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(220);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 25;
    this.sunLight.shadow.camera.far = 560;
    const d = 135;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00055;
    this.sunLight.shadow.normalBias = 0.068;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle cool sky bounce only — never flat omnidirectional helper fill (PDF Rule #1)
    this.fillLight = new THREE.DirectionalLight(0x9ec4e8, 0.16);
    this.fillLight.position.set(-140, 90, -180);
    this.scene.add(this.fillLight);

    // Atmospheric nature details: sunlit pollen/dust motes + soaring Bahía birds + click-to-walk ripple
    this.motes = createAtmosphereMotes(220);
    this.scene.add(this.motes.points);

    this.coastalFlock = createCoastalBirds(160, -760, BAY_WATER_Y, 14);
    this.scene.add(this.coastalFlock.group);

    this.walkRipple = createWalkRipple();
    this.scene.add(this.walkRipple.group);

    this.treeShadowTex = buildTreeContactShadowTexture();

    this.setTimeOfDay("morning", true);

    this.lotGroup.visible = false;
    this.foliageSplatGroup.visible = false;
    this.citySplatGroup.visible = false;
    this.scene.add(this.horizonGroup);
    this.scene.add(this.buildTerrain());
    this.scene.add(this.meshCityGroup);
    this.scene.add(this.landmarkGroup);
    this.scene.add(this.treesGroup);
    this.scene.add(this.lotGroup);
    this.scene.add(this.foliageSplatGroup);
    this.scene.add(this.citySplatGroup);
    this.scene.add(this.pinsGroup);

    this.initPostProcessing(w, h);
    this.setTimeOfDay("morning");

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.bindEvents();
    this.lastTime = performance.now();
    this.loop();
  }

  private initPostProcessing(w: number, h: number) {
    try {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, w), Math.max(1, h)),
        TIME_PRESETS[this.timeOfDay].bloomStrength,
        0.52,
        0.88
      );
      composer.addPass(bloom);
      const finish = createCinemaFinishPass(w, h);
      finish.uniforms.uGrain.value = this.prefersReducedMotion ? 0 : 0.0038;
      composer.addPass(finish);
      composer.addPass(new OutputPass());
      this.composer = composer;
      this.bloomPass = bloom;
      this.finishPass = finish;
    } catch (err) {
      console.warn("[tour] EffectComposer unavailable; dropping to Eco direct render:", err);
      this.composer = null;
      this.bloomPass = null;
      this.finishPass = null;
      this.quality = "eco";
    }
  }

  setQuality(q: TourQuality) {
    this.quality = q;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    if (q === "eco") {
      this.adaptiveDpr = 1;
      this.renderer.setPixelRatio(1);
      this.sunLight.shadow.mapSize.set(1024, 1024);
    } else {
      this.adaptiveDpr = this.baseDpr;
      this.renderer.setPixelRatio(this.adaptiveDpr);
      const shadowRes = maxTex >= 4096 ? 3072 : 2048;
      this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
      if (!this.composer) this.initPostProcessing(w, h);
    }
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    this.lastShadowSnapX = Infinity;
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.bloomPass?.resolution.set(w, h);
    this.finishPass?.uniforms.uResolution.value.set(Math.max(1, w), Math.max(1, h));
  }

  private buildSkyDome(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
    const geo = new THREE.SphereGeometry(5600, 32, 20);
    const mat = new THREE.ShaderMaterial({
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uCloudColor: { value: new THREE.Color(TIME_PRESETS.morning.cloudColor) },
        uCloudShadow: { value: new THREE.Color(TIME_PRESETS.morning.cloudShadow) },
        uGround: { value: new THREE.Color(TIME_PRESETS.morning.ground) },
        uHorizon: { value: new THREE.Color(TIME_PRESETS.morning.horizon) },
        uStarsOpacity: { value: TIME_PRESETS.morning.starsOpacity },
        uSunColor: { value: new THREE.Color(TIME_PRESETS.morning.sunColor) },
        uSunDir: { value: this.sunDir.clone() },
        uSunIntensity: { value: TIME_PRESETS.morning.sunDiscIntensity },
        uTime: { value: 0 },
        uZenith: { value: new THREE.Color(TIME_PRESETS.morning.zenith) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        uniform float uTime;
        uniform float uStarsOpacity;
        uniform vec3 uCloudColor;
        uniform vec3 uCloudShadow;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;
          vec3 col = h >= 0.0
            ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.54))
            : mix(uHorizon, uGround, clamp(-h * 4.5, 0.0, 1.0));
          float mu = max(dot(dir, normalize(uSunDir)), 0.0);
          // Mie horizon scattering glow + crisp solar/lunar disc
          float mie = pow(mu, 10.0) * 0.28 + pow(mu, 96.0) * 0.35;
          float disc = smoothstep(0.9991, 0.9997, mu) * 2.2;
          col += uSunColor * (mie + disc) * uSunIntensity * smoothstep(-0.08, 0.08, h);

          // Procedural starfield for night & late dusk
          if (h > 0.04 && uStarsOpacity > 0.01) {
            vec2 sUv = dir.xz / (h + 0.16) * 95.0;
            vec2 cell = floor(sUv);
            float rnd = hash21(cell);
            if (rnd > 0.992) {
              vec2 f = fract(sUv) - 0.5;
              float star = smoothstep(0.28, 0.02, length(f)) * smoothstep(0.04, 0.25, h);
              float twinkle = 0.72 + 0.28 * sin(uTime * 1.9 + rnd * 120.0);
              col += vec3(0.88, 0.92, 1.0) * star * twinkle * uStarsOpacity * 1.1;
            }
          }

          // 3-octave FBM drifting cloud layer with sunlit silver-lining rim
          if (h > 0.025) {
            vec2 cUv = dir.xz / (h + 0.22) * 1.65 + vec2(uTime * 0.0085, -uTime * 0.0052);
            float c0 = vnoise(cUv);
            float c1 = vnoise(cUv * 2.35 + vec2(4.7, -2.1));
            float c2 = vnoise(cUv * 4.9 + vec2(-1.3, 6.2));
            float fbm = c0 * 0.56 + c1 * 0.30 + c2 * 0.14;
            float cloudAlpha = smoothstep(0.47, 0.80, fbm) * smoothstep(0.025, 0.20, h) * 0.62;
            float silverLining = pow(mu, 6.0) * (1.0 - smoothstep(0.55, 0.84, fbm)) * 0.72;
            float lit = 0.36 + 0.58 * pow(mu, 1.6) + 0.26 * c1 + silverLining;
            vec3 cloudCol = mix(uCloudShadow, uCloudColor, clamp(lit, 0.0, 1.25));
            col = mix(col, cloudCol, cloudAlpha);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    return { mat, mesh: new THREE.Mesh(geo, mat) };
  }

  private buildWaterMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      depthWrite: false,
      side: THREE.DoubleSide,
      transparent: true,
      uniforms: {
        uNightFactor: { value: 0 },
        uSkyHorizon: { value: new THREE.Color(TIME_PRESETS.morning.horizon) },
        uSkyZenith: { value: new THREE.Color(TIME_PRESETS.morning.zenith) },
        uSunColor: { value: new THREE.Color(TIME_PRESETS.morning.sunColor) },
        uSunDir: { value: this.sunDir.clone() },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aShoreDist;
        varying vec3 vWorldPos;
        varying float vShoreDist;
        void main() {
          vShoreDist = aShoreDist;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uNightFactor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        varying vec3 vWorldPos;
        varying float vShoreDist;

        float wave(vec2 p) {
          return sin(p.x) * cos(p.y);
        }

        void main() {
          vec2 uv = vWorldPos.xz;
          // Dual-octave animated wave normal perturbation
          float t = uTime * 0.72;
          float h0 = wave(uv * 0.14 + vec2(t, t * 0.55));
          float h1 = wave(uv * 0.31 + vec2(-t * 1.15, t * 0.85));
          float hx = wave((uv + vec2(0.4, 0.0)) * 0.14 + vec2(t, t * 0.55)) - h0
                   + (wave((uv + vec2(0.25, 0.0)) * 0.31 + vec2(-t * 1.15, t * 0.85)) - h1) * 0.65;
          float hz = wave((uv + vec2(0.0, 0.4)) * 0.14 + vec2(t, t * 0.55)) - h0
                   + (wave((uv + vec2(0.0, 0.25)) * 0.31 + vec2(-t * 1.15, t * 0.85)) - h1) * 0.65;

          vec3 N = normalize(vec3(-hx * 0.42, 1.0, -hz * 0.42));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 R = reflect(-V, N);
          float NoV = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.06 + 0.94 * pow(1.0 - NoV, 4.0);

          vec3 deepCol = vec3(0.09, 0.24, 0.34);
          vec3 siltCol = vec3(0.24, 0.36, 0.40);
          float siltMix = smoothstep(140.0, 0.0, vShoreDist);
          vec3 baseCol = mix(deepCol, siltCol, siltMix * 0.72);

          vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, clamp(R.y * 1.4, 0.0, 1.0));
          vec3 col = mix(baseCol, skyRefl, fresnel * 0.8);

          vec3 H = normalize(normalize(uSunDir) + V);
          float spec = pow(max(dot(N, H), 0.0), 160.0) * 1.65;
          col += uSunColor * spec;

          // Subtle warm night city-light shimmer reflecting from Chaco far shore
          if (uNightFactor > 0.01) {
            float shimmer = pow(max(0.0, sin(uv.x * 0.09 + h1 * 1.8) * 0.5 + 0.5), 10.0)
              * smoothstep(18.0, 260.0, vShoreDist) * smoothstep(2600.0, 800.0, vShoreDist);
            col += vec3(1.0, 0.72, 0.36) * shimmer * uNightFactor * 0.22;
          }

          // Shoreline wave-foam ripple driven by exact distance to shore
          float waveRipple = 0.5 + 0.5 * sin(vShoreDist * 0.9 - uTime * 2.2 + h0 * 1.4);
          float foamBand = smoothstep(14.0, 0.6, vShoreDist) * (0.35 + 0.65 * waveRipple);
          col = mix(col, vec3(0.86, 0.91, 0.94), clamp(foamBand * 0.38, 0.0, 0.42));

          gl_FragColor = vec4(col, 0.93);
        }
      `,
    });
  }

  private updateEnvironmentIBL(preset: TimePreset) {
    this.envSkyMat.uniforms.uZenith.value.setHex(preset.zenith);
    this.envSkyMat.uniforms.uHorizon.value.setHex(preset.horizon);
    this.envSkyMat.uniforms.uGround.value.setHex(preset.ground);
    this.envSkyMat.uniforms.uSunColor.value.setHex(preset.sunColor);
    this.envSkyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.envSkyMat.uniforms.uSunIntensity.value = preset.sunDiscIntensity;

    const nextRT = this.pmrem.fromScene(this.envScene, 0.04);
    if (this.envRT) this.envRT.dispose();
    this.envRT = nextRT;
    this.scene.environment = nextRT.texture;
    this.scene.environmentIntensity = this.timeOfDay === "night" ? 0.35 : 0.55;
  }

  setTimeOfDay(mode: TourTimeOfDay, immediate = false) {
    this.timeOfDay = mode;
    const p = TIME_PRESETS[mode];
    this.sunDir = sunDirectionFromPreset(p);

    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.fillLight.color.setHex(p.fillColor);
    this.fillLight.intensity = p.fillIntensity;

    this.fog.color.setHex(p.fogColor);
    this.fog.density = p.fogDensity;
    this.scene.background = new THREE.Color(p.horizon);
    this.targetExposure = p.exposure;
    if (immediate) {
      this.currentExposure = p.exposure;
      this.renderer.toneMappingExposure = p.exposure;
    }

    this.skyMat.uniforms.uZenith.value.setHex(p.zenith);
    this.skyMat.uniforms.uHorizon.value.setHex(p.horizon);
    this.skyMat.uniforms.uGround.value.setHex(p.ground);
    this.skyMat.uniforms.uSunColor.value.setHex(p.sunColor);
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uSunIntensity.value = p.sunDiscIntensity;
    this.skyMat.uniforms.uStarsOpacity.value = p.starsOpacity;
    this.skyMat.uniforms.uCloudColor.value.setHex(p.cloudColor);
    this.skyMat.uniforms.uCloudShadow.value.setHex(p.cloudShadow);

    this.waterMat.uniforms.uSkyZenith.value.setHex(p.zenith);
    this.waterMat.uniforms.uSkyHorizon.value.setHex(p.horizon);
    this.waterMat.uniforms.uSunColor.value.setHex(p.sunColor);
    this.waterMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.waterMat.uniforms.uNightFactor.value = p.nightFactor;

    // Keep botanical translucency & waxy sky sheen synced to current time of day
    this.foliageUniforms.uSunDir.value.copy(this.sunDir);
    this.foliageUniforms.uSunColor.value.setHex(p.sunColor);
    this.foliageUniforms.uSkyColor.value.setHex(p.hemiSky);

    if (this.motes) {
      this.motes.material.uniforms.uColor.value.setHex(p.moteColor);
      this.motes.material.uniforms.uOpacity.value = p.moteOpacity;
    }

    this.mats.setFacadeEmissiveIntensity(p.facadeEmissive);
    this.lampBulbMat.emissiveIntensity = p.lampEmissive;
    this.costanera?.setNightGlow(p.nightFactor);
    if (this.farLightsMat) {
      this.farLightsMat.opacity = p.nightFactor * 0.88;
      this.farLightsMat.needsUpdate = true;
    }
    if (this.bloomPass) {
      this.bloomPass.strength = p.bloomStrength;
    }
    if (this.finishPass) {
      this.finishPass.uniforms.uWhiteBalance.value.set(...p.whiteBalance);
      this.finishPass.uniforms.uSunShaftColor.value.setHex(p.sunShaftColor);
      this.finishPass.uniforms.uVignette.value = p.vignette;
    }
    setSDFAOBounceColors(this.sdfPatchedMats, p.bounceSky, p.bounceWarm);

    // Force sun shadow camera update immediately on time-of-day switch
    this.lastShadowSnapX = Infinity;
    this.updateEnvironmentIBL(p);
  }

  getTimeOfDay(): TourTimeOfDay {
    return this.timeOfDay;
  }

  setSdfAoEnabled(enabled: boolean) {
    this.sdfEnabled = enabled;
    if (this.sdfState) {
      setSDFAOEnabled(this.sdfPatchedMats, enabled, this.sdfState.meta.intensity);
      this.callbacks.onSdfStatus?.({ enabled, ready: true });
    }
  }

  private patchMaterialForSdf(mat: THREE.MeshStandardMaterial) {
    if (!this.sdfState) return;
    const { field, meta } = this.sdfState;
    patchMaterialWithSDFAO(mat, {
      bias: meta.bias,
      field,
      intensity: this.sdfEnabled ? meta.intensity : 0,
      min: meta.min,
      multiBounce: true,
      radius: meta.radius,
      span: meta.span,
    });
    this.sdfPatchedMats.add(mat);
  }

  private async initSdfAO() {
    const sdfBase = `${import.meta.env.BASE_URL.replace(/\/+$/, "")}/sdf`;
    try {
      const metaRes = await fetch(`${sdfBase}/centro.json`, { signal: this.abortCtrl.signal });
      if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status}`);
      const meta = (await metaRes.json()) as SdfMetadata;
      const field = await loadSDF(`${sdfBase}/centro.f16.gz`, {
        dims: meta.dims,
        format: meta.format,
      });
      if (this.disposed) {
        field.dispose();
        return;
      }
      this.sdfState = { field, meta };

      for (const m of this.mats.getSdfPatchableMaterials()) {
        this.patchMaterialForSdf(m);
      }
      this.landmarkGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of ms) {
            if (m instanceof THREE.MeshStandardMaterial) this.patchMaterialForSdf(m);
          }
        }
      });
      setSDFAOBounceColors(
        this.sdfPatchedMats,
        TIME_PRESETS[this.timeOfDay].bounceSky,
        TIME_PRESETS[this.timeOfDay].bounceWarm
      );
      this.callbacks.onSdfStatus?.({ enabled: this.sdfEnabled, ready: true });
    } catch (err) {
      console.warn("[sdf] Continuing without macro Fast-SDF-AO:", err);
      this.callbacks.onSdfStatus?.({ enabled: false, ready: false });
    }
  }

  private buildTerrain(): THREE.Mesh {
    const { n, xMin, xMax, zMin, zMax, heights } = this.dem;
    const width = xMax - xMin;
    const depth = zMax - zMin;
    const geo = new THREE.PlaneGeometry(width, depth, n - 1, n - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ix = i % n;
      const iz = Math.floor(i / n);
      pos.setY(i, heights[iz * n + ix]);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.mats.groundProcedural);
    mesh.position.set((xMin + xMax) / 2, 0, (zMin + zMax) / 2);
    mesh.receiveShadow = true;
    this.terrainMesh = mesh;
    return mesh;
  }

  private rebuildTerrainGeometry() {
    if (!this.terrainMesh) return;
    const { n, xMin, xMax, zMin, zMax, heights } = this.dem;
    const geo = new THREE.PlaneGeometry(xMax - xMin, zMax - zMin, n - 1, n - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ix = i % n;
      const iz = Math.floor(i / n);
      pos.setY(i, heights[iz * n + ix]);
    }
    geo.computeVertexNormals();
    this.terrainMesh.geometry.dispose();
    this.terrainMesh.geometry = geo;
  }

  private buildHorizonWorld() {
    while (this.horizonGroup.children.length > 0) {
      this.horizonGroup.remove(this.horizonGroup.children[0]);
    }
    const { xMin, xMax, zMin, zMax } = this.dem;
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0x8f8776, roughness: 0.98 });

    // South, West, and East outer skirts spanning [-4800, 4800] matching border heights
    const makeSkirtStrip = (x0: number, x1: number, z0: number, z1: number, yFn: (x: number, z: number) => number, sx = 24, sz = 12) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, sx, sz);
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position as THREE.BufferAttribute;
      const cx = (x0 + x1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      for (let i = 0; i < pos.count; i++) {
        const wx = pos.getX(i) + cx;
        const wz = pos.getZ(i) + cz;
        pos.setY(i, yFn(wx, wz));
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, skirtMat);
      m.position.set(cx, 0, cz);
      m.receiveShadow = true;
      this.horizonGroup.add(m);
    };

    const southH = (x: number, z: number) => {
      const edgeY = sampleDem(this.dem, x, zMax);
      const t = Math.min(1, Math.max(0, (z - zMax) / 1400));
      const cerro = Math.sin(x * 0.0014 + 0.5) * 16 + Math.cos(z * 0.0012 - x * 0.0007) * 14;
      return edgeY - 0.4 + Math.max(0, t * t * (28 + cerro));
    };
    const westH = (x: number, z: number) => {
      const clampedZ = Math.max(zMin, Math.min(zMax, z));
      const edgeY = sampleDem(this.dem, xMin, clampedZ);
      const isBay = this.shoreline ? z < sampleShoreZ(this.shoreline, x) - 2 : z < -610;
      if (isBay) return BAY_BED_Y - 1.0;
      const t = Math.min(1, Math.max(0, (xMin - x) / 1800));
      return edgeY - 0.45 + t * (14 + Math.sin(z * 0.0019) * 12);
    };
    const eastH = (x: number, z: number) => {
      const clampedZ = Math.max(zMin, Math.min(zMax, z));
      const edgeY = sampleDem(this.dem, xMax, clampedZ);
      const isBay = this.shoreline ? z < sampleShoreZ(this.shoreline, x) - 2 : z < -610;
      if (isBay) return BAY_BED_Y - 1.0;
      const t = Math.min(1, Math.max(0, (x - xMax) / 1800));
      return edgeY - 0.45 + t * (18 + Math.cos(z * 0.0017) * 14);
    };

    makeSkirtStrip(-4800, 4800, zMax - 12, 4800, southH, 40, 20);
    makeSkirtStrip(-4800, xMin + 12, zMin, zMax, westH, 16, 20);
    makeSkirtStrip(xMax - 12, 4800, zMin, zMax, eastH, 16, 20);

    // Far-shore Chaco / Costanera Norte undulating ridge across the bay (z ∈ [-2100, -4500])
    const chacoGeo = new THREE.PlaneGeometry(9200, 2400, 80, 20);
    chacoGeo.rotateX(-Math.PI / 2);
    const cp = chacoGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cp.count; i++) {
      const wx = cp.getX(i);
      const wz = cp.getZ(i) - 3300;
      const tNorth = Math.min(1, Math.max(0, (-2100 - wz) / 2400));
      const bank = Math.sin(tNorth * Math.PI * 0.85);
      const ridge =
        14 +
        19 * Math.max(0, Math.sin(wx * 0.0011 + 0.8) * Math.cos(wx * 0.0005 - 0.3)) +
        18 * Math.pow(tNorth, 1.3);
      const y = -1.2 + bank * ridge + 6 * Math.sin(wx * 0.0029 + wz * 0.0021) * tNorth;
      cp.setY(i, Math.max(-1.0, Math.min(54, y)));
    }
    chacoGeo.computeVertexNormals();
    const chacoMat = new THREE.MeshStandardMaterial({ color: 0x455c5b, roughness: 0.96 });
    const chacoMesh = new THREE.Mesh(chacoGeo, chacoMat);
    chacoMesh.position.set(0, 0, -3300);
    this.horizonGroup.add(chacoMesh);

    // Distant warm amber/cream city lights along Chaco far shore peninsula (420 points)
    const lightCount = 420;
    const lPos = new Float32Array(lightCount * 3);
    const lCol = new Float32Array(lightCount * 3);
    for (let i = 0; i < lightCount; i++) {
      const s0 = Math.sin(i * 12.9898 + 1.3) * 43758.5453;
      const s1 = Math.sin(i * 78.233 + 2.7) * 43758.5453;
      const s2 = Math.sin(i * 39.425 + 4.1) * 43758.5453;
      const rx = s0 - Math.floor(s0);
      const rz = s1 - Math.floor(s1);
      const rc = s2 - Math.floor(s2);
      lPos[i * 3 + 0] = (rx - 0.5) * 4200;
      lPos[i * 3 + 1] = 4 + rc * 20;
      lPos[i * 3 + 2] = -2150 - rz * 300;
      if (rc > 0.65) {
        lCol[i * 3 + 0] = 1.0;
        lCol[i * 3 + 1] = 0.92;
        lCol[i * 3 + 2] = 0.72;
      } else {
        lCol[i * 3 + 0] = 1.0;
        lCol[i * 3 + 1] = 0.72;
        lCol[i * 3 + 2] = 0.36;
      }
    }
    const lGeo = new THREE.BufferGeometry();
    lGeo.setAttribute("position", new THREE.BufferAttribute(lPos, 3));
    lGeo.setAttribute("color", new THREE.BufferAttribute(lCol, 3));
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = 32;
    glowCanvas.height = 32;
    const gCtx = glowCanvas.getContext("2d");
    if (gCtx) {
      const grad = gCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(0.45, "rgba(255,235,195,0.65)");
      grad.addColorStop(1, "rgba(255,210,140,0)");
      gCtx.fillStyle = grad;
      gCtx.fillRect(0, 0, 32, 32);
    }
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    this.farLightsMat = new THREE.PointsMaterial({
      depthWrite: false,
      map: glowTex,
      opacity: TIME_PRESETS[this.timeOfDay].nightFactor * 0.9,
      size: 18,
      sizeAttenuation: true,
      transparent: true,
      vertexColors: true,
    });
    const farLights = new THREE.Points(lGeo, this.farLightsMat);
    this.horizonGroup.add(farLights);
  }

  private buildTrustBoundaryLine() {
    const verts: number[] = [];
    const poly = TRUSTED_ZONE_POLY;
    const stepM = 8;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      const len = Math.hypot(bx - ax, bz - az);
      const segs = Math.max(1, Math.ceil(len / stepM));
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs;
        const t1 = (s + 1) / segs;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;
        verts.push(
          x0, Math.max(BAY_WATER_Y + 0.35, sampleDem(this.dem, x0, z0)) + 0.55, z0,
          x1, Math.max(BAY_WATER_Y + 0.35, sampleDem(this.dem, x1, z1)) + 0.55, z1
        );
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      opacity: 0.72,
      transparent: true,
    });
    this.horizonGroup.add(new THREE.LineSegments(geo, mat));
  }

  private sampleWalkGroundY(x: number, z: number): number {
    let y = sampleDem(this.dem, x, z);
    for (const pt of this.plazaTerraces) {
      if (x < pt.minX || x > pt.maxX || z < pt.minZ || z > pt.maxZ) continue;
      if (pointInPolygonXZ(x, z, pt.pts) && pt.terraceY > y) y = pt.terraceY;
    }
    const cell = 25;
    const list = this.roadGrid.get(`${Math.floor(x / cell)}_${Math.floor(z / cell)}`);
    if (list) {
      const demY = sampleDem(this.dem, x, z);
      for (const seg of list) {
        if (!seg.hasSidewalk) continue;
        const pad = seg.sidewalkPad;
        if (
          x < seg.minX - pad ||
          x > seg.maxX + pad ||
          z < seg.minZ - pad ||
          z > seg.maxZ + pad
        ) {
          continue;
        }
        const dist = pointToSegDist(x, z, seg);
        if (dist >= seg.halfW && dist <= seg.halfW + pad) {
          const swY = demY + seg.yOff + CURB_HEIGHT_M;
          if (swY > y) y = swY;
        }
      }
    }
    return y;
  }

  private addCollisionPoly(pts: Array<[number, number]>, building?: TourBuilding, pad = PLAYER_RADIUS) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const poly: CollisionPoly = {
      building,
      maxX: maxX + pad,
      maxZ: maxZ + pad,
      minX: minX - pad,
      minZ: minZ - pad,
      pts,
    };
    const cell = 25;
    for (let gx = Math.floor(poly.minX / cell); gx <= Math.floor(poly.maxX / cell); gx++) {
      for (let gz = Math.floor(poly.minZ / cell); gz <= Math.floor(poly.maxZ / cell); gz++) {
        const key = `${gx}_${gz}`;
        const list = this.collisionGrid.get(key);
        if (list) list.push(poly);
        else this.collisionGrid.set(key, [poly]);
      }
    }
  }

  private addRoadSeg(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    halfW: number,
    hasSidewalk = false,
    sidewalkPad = 0,
    yOff = 0.1
  ) {
    const reach = halfW + sidewalkPad;
    const seg: RoadSeg = {
      halfW,
      hasSidewalk,
      maxX: Math.max(x0, x1) + halfW,
      maxZ: Math.max(z0, z1) + halfW,
      minX: Math.min(x0, x1) - halfW,
      minZ: Math.min(z0, z1) - halfW,
      sidewalkPad,
      x0,
      x1,
      yOff,
      z0,
      z1,
    };
    const cell = 25;
    for (let gx = Math.floor((Math.min(x0, x1) - reach) / cell); gx <= Math.floor((Math.max(x0, x1) + reach) / cell); gx++) {
      for (let gz = Math.floor((Math.min(z0, z1) - reach) / cell); gz <= Math.floor((Math.max(z0, z1) + reach) / cell); gz++) {
        const key = `${gx}_${gz}`;
        const list = this.roadGrid.get(key);
        if (list) list.push(seg);
        else this.roadGrid.set(key, [seg]);
      }
    }
  }

  private isEdgeStreetFacing(midX: number, midZ: number, outNx: number, outNz: number): boolean {
    const cell = 25;
    const gx0 = Math.floor(midX / cell);
    const gz0 = Math.floor(midZ / cell);
    for (let gx = gx0 - 1; gx <= gx0 + 1; gx++) {
      for (let gz = gz0 - 1; gz <= gz0 + 1; gz++) {
        const list = this.roadGrid.get(`${gx}_${gz}`);
        if (!list) continue;
        for (const s of list) {
          const dx = s.x1 - s.x0;
          const dz = s.z1 - s.z0;
          const l2 = dx * dx + dz * dz;
          const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((midX - s.x0) * dx + (midZ - s.z0) * dz) / l2));
          const toX = s.x0 + dx * t - midX;
          const toZ = s.z0 + dz * t - midZ;
          const dist = Math.hypot(toX, toZ);
          if (dist <= 14.0 && dist > 1e-3 && (toX * outNx + toZ * outNz) / dist > 0.35) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private isNearSidewalkRoad(x: number, z: number): boolean {
    const cell = 25;
    const list = this.roadGrid.get(`${Math.floor(x / cell)}_${Math.floor(z / cell)}`);
    if (!list) return false;
    for (const seg of list) {
      if (!seg.hasSidewalk) continue;
      const distFromEdge = pointToSegDist(x, z, seg) - seg.halfW;
      if (distFromEdge >= 1.8 && distFromEdge <= 4.2) return true;
    }
    return false;
  }

  private isOnVehicularRoad(x: number, z: number, extraMargin = 1.6): boolean {
    const cell = 25;
    const list = this.roadGrid.get(`${Math.floor(x / cell)}_${Math.floor(z / cell)}`);
    if (!list) return false;
    for (const seg of list) {
      if (
        x < seg.minX - extraMargin ||
        x > seg.maxX + extraMargin ||
        z < seg.minZ - extraMargin ||
        z > seg.maxZ + extraMargin
      ) {
        continue;
      }
      if (pointToSegDist(x, z, seg) < seg.halfW + extraMargin) return true;
    }
    return false;
  }

  private collides(x: number, z: number): boolean {
    const cell = 25;
    const list = this.collisionGrid.get(`${Math.floor(x / cell)}_${Math.floor(z / cell)}`);
    if (!list) return false;
    for (const poly of list) {
      if (x < poly.minX || x > poly.maxX || z < poly.minZ || z > poly.maxZ) continue;
      if (pointInPolygonXZ(x, z, poly.pts)) return true;
    }
    return false;
  }

  private hasBuildingClearance(x: number, z: number, r = 1.6): boolean {
    if (this.collides(x, z)) return false;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      if (this.collides(x + Math.cos(a) * r, z + Math.sin(a) * r)) return false;
    }
    return true;
  }

  private findNearestOpenStreet(x: number, z: number, clearance = 2.6): [number, number] {
    if (this.hasBuildingClearance(x, z, clearance)) return [x, z];
    for (let rad = 3; rad <= 75; rad += 3) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const nx = x + Math.cos(ang) * rad;
        const nz = z + Math.sin(ang) * rad;
        if (this.hasBuildingClearance(nx, nz, clearance)) return [nx, nz];
      }
    }
    return [x, z];
  }

  async loadAllTiles(baseUrl: string, photostops: TourPhotostop[]) {
    const total = this.manifest.tiles.length;
    let loaded = 0;
    const allTiles: TourTile[] = [];

    const queue = [...this.manifest.tiles];
    const concurrency = 8;
    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0 && !this.disposed) {
        const entry = queue.shift();
        if (!entry) break;
        try {
          const res = await fetch(`${baseUrl}/${entry.file}`, { signal: this.abortCtrl.signal });
          if (res.ok) {
            const tile = (await res.json()) as TourTile;
            allTiles.push(tile);
          }
        } catch {
          // Aborted or transient fetch failure
        } finally {
          loaded += 1;
          this.callbacks.onTileProgress?.(loaded, total);
        }
      }
    });

    await Promise.all(workers);
    if (this.disposed) return;

    const allRoads = allTiles.flatMap((t) => t.roads);
    const allBuildings = allTiles.flatMap((t) => t.buildings.filter((b) => !shouldSkipDuplicateLandmark(b)));
    const trustStats = computeTrustStats(allBuildings, TRUSTED_ZONE_POLY);
    this.callbacks.onTrustStats?.(trustStats);
    console.info(
      `[trust] verified=${trustStats.totalInZone} real=${trustStats.realPct}% excluded=${trustStats.excludedBuildings} (chacarita=${trustStats.excludedChacarita}, other=${trustStats.excludedOther})`
    );
    this.shoreline = deriveCostaneraShoreline(allRoads);
    this.dem = buildGradedDem(this.rawDem, allRoads, allBuildings, this.shoreline);
    this.rebuildTerrainGeometry();
    this.buildHorizonWorld();
    this.buildTrustBoundaryLine();

    const palmCandidates = await this.buildSpatialIndicesAndCity(allTiles);
    if (this.disposed) return;

    const validTrees = this.buildAllValidTrees(allTiles, palmCandidates);
    this.buildPhotostopPins(photostops);

    void this.initSdfAO();
    void this.initGaussianSplats(baseUrl, allTiles, validTrees);

    if (!this.overlook && !this.hasBuildingClearance(this.px, this.pz, 2.5)) {
      const [nx, nz] = this.findNearestOpenStreet(this.px, this.pz, 2.5);
      this.px = nx;
      this.pz = nz;
      this.emitPose(true);
    }
  }

  private async buildSpatialIndicesAndCity(tiles: TourTile[]): Promise<Array<[number, number, number]>> {
    const facadeBuckets = new Map<string, THREE.BufferGeometry[]>();
    const plinthGeos: THREE.BufferGeometry[] = [];
    const roofBuckets: Record<"flat" | "pitched" | "metal", THREE.BufferGeometry[]> = {
      flat: [],
      metal: [],
      pitched: [],
    };
    const eaveGeos: THREE.BufferGeometry[] = [];
    const gutterGeos: THREE.BufferGeometry[] = [];
    const kitInputs: BuildingKitInput[] = [];
    const curbRetainGeos: THREE.BufferGeometry[] = [];
    const plazaGeos: THREE.BufferGeometry[] = [];
    const parkBuckets: Record<"grass" | "forestGround" | "gardenGrass" | "sportsTurf", THREE.BufferGeometry[]> = {
      forestGround: [],
      gardenGrass: [],
      grass: [],
      sportsTurf: [],
    };
    const railingGeos: THREE.BufferGeometry[] = [];
    const lotLineVerts: number[] = [];

    const tankSpecs: Array<{ x: number; y: number; z: number; rot: number }> = [];
    const chimneySpecs: Array<{ x: number; y: number; z: number; h: number }> = [];
    const hvacSpecs: Array<{ x: number; y: number; z: number; w: number; h: number; d: number }> = [];
    const antennaSpecs: Array<{ x: number; y: number; z: number; h: number }> = [];

    const allRoads: TourRoad[] = [];
    const allCrossings: Array<[number, number]> = [];
    const pedEndpoints: Array<[number, number]> = [];
    const signalPositions: Array<[number, number]> = [];
    const lampPositions: Array<[number, number]> = [];
    const benchPositions: Array<[number, number]> = [];

    const minimapVector: TourMinimapVectorData = {
      buildings: [],
      parks: [],
      roads: [],
      water: [],
    };

    this.waterPolys = [];
    this.plazaPerimeters = [];
    this.plazaTerraces = [];

    // 0. Deduplicate nested/overlapping "casas adentro de edificios" BEFORE extrusion!
    // Skip any smaller non-landmark building contained inside a larger building with similar/lower height
    // (keeps true taller towers like Hotel Guaraní rising above their podium!).
    const polyArea2D = (pts: Array<[number, number]>): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        a += x0 * z1 - x1 * z0;
      }
      return Math.abs(a) * 0.5;
    };
    const allBldgMeta: Array<{
      b: TourBuilding;
      area: number;
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      isLm: boolean;
    }> = [];
    for (const tile of tiles) {
      for (const b of tile.buildings) {
        if (b.pts.length < 3 || shouldSkipDuplicateLandmark(b)) continue;
        const isLm = isBespokeLandmark(b);
        if (!isLm && !isPointInTrustPoly(b.cx, b.cz, TRUSTED_ZONE_POLY)) continue;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, z] of b.pts) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        allBldgMeta.push({ area: polyArea2D(b.pts), b, isLm, maxX, maxZ, minX, minZ });
      }
    }
    const skippedNestedIds = new Set<string>();
    for (let i = 0; i < allBldgMeta.length; i++) {
      const A = allBldgMeta[i];
      if (A.isLm) continue;
      for (let j = 0; j < allBldgMeta.length; j++) {
        if (i === j) continue;
        const B = allBldgMeta[j];
        if (B.area <= A.area * 1.12) continue;
        if (A.maxX < B.minX || A.minX > B.maxX || A.maxZ < B.minZ || A.minZ > B.maxZ) continue;
        const aTop = A.b.y + A.b.h;
        const bTop = B.b.y + B.b.h;
        if (aTop > bTop + 2.8) continue;
        // Skip if centroid lies inside B OR majority of vertices overlap B with similar roof height
        const centInside = pointInPolygonXZ(A.b.cx, A.b.cz, B.b.pts);
        if (centInside) {
          skippedNestedIds.add(A.b.id);
          break;
        }
        let insideVerts = 0;
        for (const [vx, vz] of A.b.pts) {
          if (pointInPolygonXZ(vx, vz, B.b.pts)) insideVerts++;
        }
        if (insideVerts >= Math.ceil(A.b.pts.length * 0.6) && Math.abs(aTop - bTop) <= 3.0) {
          skippedNestedIds.add(A.b.id);
          break;
        }
      }
    }
    if (skippedNestedIds.size > 0) {
      console.info(`[buildings] deduplicated ${skippedNestedIds.size} nested/overlapping footprints`);
    }

    // 1. Buildings first so building collision polygons exist before clipping service/pedestrian roads
    for (let ti = 0; ti < tiles.length; ti++) {
      if (this.disposed) return [];
      const tile = tiles[ti];

      for (const r of tile.roads) {
        const clippedRuns = clipPolylineToTrustPoly(r.pts, TRUSTED_ZONE_POLY);
        for (let ri = 0; ri < clippedRuns.length; ri++) {
          const pts = clippedRuns[ri];
          if (pts.length < 2) continue;
          const clippedRoad: TourRoad = {
            ...r,
            id: ri === 0 ? r.id : `${r.id}__c${ri}`,
            pts,
          };
          allRoads.push(clippedRoad);
          const isPed =
            r.kind === "pedestrian" ||
            r.kind === "footway" ||
            r.kind === "path" ||
            r.kind === "steps" ||
            r.kind === "cycleway";
          if (r.kind === "pedestrian" || r.kind === "footway" || r.kind === "steps") {
            pedEndpoints.push(pts[0], pts[pts.length - 1]);
          }
          minimapVector.roads.push({ isPed, pts, width: r.w });
        }
      }
      allCrossings.push(...tile.crossings.filter(([cx, cz]) => isPointInTrustPoly(cx, cz, TRUSTED_ZONE_POLY)));

      for (const b of tile.buildings) {
        if (b.pts.length < 3 || shouldSkipDuplicateLandmark(b) || skippedNestedIds.has(b.id)) continue;
        if (!isBespokeLandmark(b) && !isPointInTrustPoly(b.cx, b.cz, TRUSTED_ZONE_POLY)) continue;
        minimapVector.buildings.push(b.pts);

        if (isBespokeLandmark(b)) {
          const built = buildBespokeLandmark(b, this.dem);
          this.landmarkGroup.add(built.group);
          this.landmarkPickMeshes.push(built.pickMesh);
          this.addCollisionPoly(b.pts, built.building);

          if (MONUMENT_GLB_CONFIG[b.id]) {
            void loadMonumentGlb(b, built.group, built.pickMesh, (mesh) => {
              const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const m of ms) {
                if (m instanceof THREE.MeshStandardMaterial) this.patchMaterialForSdf(m);
              }
            });
          }
          continue;
        }

        const shape = new THREE.Shape();
        shape.moveTo(b.pts[0][0], -b.pts[0][1]);
        for (let i = 1; i < b.pts.length; i++) shape.lineTo(b.pts[i][0], -b.pts[i][1]);
        shape.closePath();

        let minGroundY = Infinity;
        let maxGroundY = -Infinity;
        let sumGroundY = 0;
        let sampleCount = 0;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let i = 0; i < b.pts.length; i++) {
          const [x0, z0] = b.pts[i];
          const [x1, z1] = b.pts[(i + 1) % b.pts.length];
          if (x0 < minX) minX = x0;
          if (x0 > maxX) maxX = x0;
          if (z0 < minZ) minZ = z0;
          if (z0 > maxZ) maxZ = z0;
          for (const [sx, sz] of [[x0, z0], [(x0 + x1) * 0.5, (z0 + z1) * 0.5]]) {
            const hy = sampleDem(this.dem, sx, sz);
            if (hy < minGroundY) minGroundY = hy;
            if (hy > maxGroundY) maxGroundY = hy;
            sumGroundY += hy;
            sampleCount++;
          }
        }
        const cGroundY = sampleDem(this.dem, b.cx, b.cz);
        if (cGroundY < minGroundY) minGroundY = cGroundY;
        if (cGroundY > maxGroundY) maxGroundY = cGroundY;
        const avgGroundY = (sumGroundY + cGroundY) / (sampleCount + 1);
        const slopeDelta = maxGroundY - minGroundY;

        const plinthTopY =
          slopeDelta > 1.2
            ? Math.min(maxGroundY + 0.25, avgGroundY + Math.min(2.2, slopeDelta * 0.45))
            : maxGroundY + 0.15;
        const foundationBotY = minGroundY - 2.4;
        const roofY = Math.max(plinthTopY + 3.0, b.y + b.h);
        const facadeH = roofY - plinthTopY;

        const wallMatKey = pickBuildingFacadeKey(b);
        const h = hashId(b.id);
        const bldgSeed = (h % 997) / 997;
        const floorH = b.style === "tower" ? 3.4 : 3.6;
        const bayW = b.style === "commercial" ? 3.6 : 3.2;
        const wallTint = buildBuildingTint(b.id, wallMatKey);
        const usePitchedRoof = b.style !== "tower" && b.style !== "apartments" && b.roof === "pitched";
        const roofKind: "flat" | "pitched" | "metal" = usePitchedRoof
          ? h % 5 === 0
            ? "metal"
            : "pitched"
          : "flat";
        const roofTint = buildRoofTint(b.id, roofKind);

        // 1) Separate rusticated masonry stone plinth (foundationBotY -> plinthTopY): zero windows in cliffs!
        const plinthH = Math.max(0.4, plinthTopY - foundationBotY);
        const plinthGeo = new THREE.ExtrudeGeometry(shape, {
          bevelEnabled: false,
          depth: plinthH,
          steps: 1,
        });
        plinthGeo.rotateX(-Math.PI / 2);
        plinthGeo.translate(0, foundationBotY, 0);
        plinthGeo.computeVertexNormals();
        applyBuildingFacadeUVs(plinthGeo, 2.2, 2.2, 2, 2, foundationBotY);
        const pTone = 0.88 + bldgSeed * 0.14;
        fillVertexColor(plinthGeo, pTone, pTone * 0.99, pTone * 0.96);
        plinthGeos.push(plinthGeo);

        // 2) Building facade starting cleanly right on top of the stone plinth with corner-snapped bay UVs
        const fullGeo = new THREE.ExtrudeGeometry(shape, {
          bevelEnabled: false,
          depth: facadeH,
          steps: 1,
        });
        fullGeo.rotateX(-Math.PI / 2);
        fullGeo.translate(0, plinthTopY, 0);
        fullGeo.computeVertexNormals();

        const nonIdx = fullGeo.index ? fullGeo.toNonIndexed() : fullGeo;
        applyFacadeBayUvs(nonIdx, floorH, bayW, plinthTopY);
        const pos = nonIdx.attributes.position as THREE.BufferAttribute;
        const nrm = nonIdx.attributes.normal as THREE.BufferAttribute;
        const uv = nonIdx.attributes.uv as THREE.BufferAttribute;

        const wallP: number[] = [];
        const wallN: number[] = [];
        const wallU: number[] = [];
        const wallC: number[] = [];
        const wallB: number[] = [];
        const roofP: number[] = [];
        const roofN: number[] = [];
        const roofU: number[] = [];
        const roofC: number[] = [];

        for (let i = 0; i < pos.count; i += 3) {
          const avgNy = (nrm.getY(i) + nrm.getY(i + 1) + nrm.getY(i + 2)) / 3;
          const isTop = avgNy > 0.7;
          const isBot = avgNy < -0.7;
          if (isBot) continue;
          if (isTop && usePitchedRoof) continue;
          for (let k = 0; k < 3; k++) {
            const vi = i + k;
            const vx = pos.getX(vi);
            const vy = pos.getY(vi);
            const vz = pos.getZ(vi);
            if (isTop) {
              roofP.push(vx, vy, vz);
              roofN.push(nrm.getX(vi), nrm.getY(vi), nrm.getZ(vi));
              roofU.push(uv.getX(vi), uv.getY(vi));
              roofC.push(roofTint[0], roofTint[1], roofTint[2]);
            } else {
              wallP.push(vx, vy, vz);
              wallN.push(nrm.getX(vi), nrm.getY(vi), nrm.getZ(vi));
              wallU.push(uv.getX(vi), uv.getY(vi));
              wallC.push(wallTint[0], wallTint[1], wallTint[2]);
              wallB.push(Math.max(0, vy - plinthTopY), Math.max(0, roofY - vy), bldgSeed);
            }
          }
        }
        fullGeo.dispose();
        if (nonIdx !== fullGeo) nonIdx.dispose();

        if (wallP.length > 0) {
          const wg = new THREE.BufferGeometry();
          wg.setAttribute("position", new THREE.Float32BufferAttribute(wallP, 3));
          wg.setAttribute("normal", new THREE.Float32BufferAttribute(wallN, 3));
          wg.setAttribute("uv", new THREE.Float32BufferAttribute(wallU, 2));
          wg.setAttribute("color", new THREE.Float32BufferAttribute(wallC, 3));
          wg.setAttribute("aWallBand", new THREE.Float32BufferAttribute(wallB, 3));
          const list = facadeBuckets.get(wallMatKey);
          if (list) list.push(wg);
          else facadeBuckets.set(wallMatKey, [wg]);
        }

        kitInputs.push({
          bayWidthM: bayW,
          facadeH,
          floorHeightM: floorH,
          id: b.id,
          plinthTopY,
          pts: b.pts,
          roofKind,
          roofY,
          style: b.style,
          wallMatKey,
        });

        if (usePitchedRoof) {
          const rf = buildPitchedRoofGeometry(b.pts, roofY, facadeH, b.id);
          const rGeo = arraysToBufferGeometry(rf.roofPos, rf.roofNrm, rf.roofUv);
          if (rGeo) {
            fillVertexColor(rGeo, roofTint[0], roofTint[1], roofTint[2]);
            roofBuckets[roofKind].push(rGeo);
          }
          const gGeo = arraysToBufferGeometry(rf.gablePos, rf.gableNrm, rf.gableUv);
          if (gGeo) {
            fillVertexColor(gGeo, wallTint[0], wallTint[1], wallTint[2]);
            const gvCount = rf.gablePos.length / 3;
            const gBand = new Float32Array(gvCount * 3);
            for (let k = 0; k < gvCount; k++) {
              gBand[k * 3 + 0] = 8.0;
              gBand[k * 3 + 1] = 0.2;
              gBand[k * 3 + 2] = bldgSeed;
            }
            gGeo.setAttribute("aWallBand", new THREE.BufferAttribute(gBand, 3));
            const list = facadeBuckets.get(wallMatKey);
            if (list) list.push(gGeo);
            else facadeBuckets.set(wallMatKey, [gGeo]);
          }
          if (rf.eavePos && rf.eaveNrm && rf.eaveUv && rf.eavePos.length > 0) {
            const eGeo = arraysToBufferGeometry(rf.eavePos, rf.eaveNrm, rf.eaveUv);
            if (eGeo) {
              fillVertexColor(eGeo, 0.55, 0.45, 0.36);
              eaveGeos.push(eGeo);
            }
          }
          if (rf.gutterPos && rf.gutterNrm && rf.gutterUv && rf.gutterPos.length > 0) {
            const gtGeo = arraysToBufferGeometry(rf.gutterPos, rf.gutterNrm, rf.gutterUv);
            if (gtGeo) {
              fillVertexColor(gtGeo, 0.88, 0.92, 0.95);
              gutterGeos.push(gtGeo);
            }
          }
        } else {
          if (roofP.length > 0) {
            const rg = new THREE.BufferGeometry();
            rg.setAttribute("position", new THREE.Float32BufferAttribute(roofP, 3));
            rg.setAttribute("normal", new THREE.Float32BufferAttribute(roofN, 3));
            rg.setAttribute("uv", new THREE.Float32BufferAttribute(roofU, 2));
            rg.setAttribute("color", new THREE.Float32BufferAttribute(roofC, 3));
            roofBuckets.flat.push(rg);
          }
          if (b.h >= 6) {
            const lip = 0.45;
            const ringP: number[] = [];
            const ringN: number[] = [];
            const ringU: number[] = [];
            const y0 = roofY;
            const y1 = y0 + lip;
            for (let i = 0; i < b.pts.length; i++) {
              const [x0, z0] = b.pts[i];
              const [x1, z1] = b.pts[(i + 1) % b.pts.length];
              const segL = Math.hypot(x1 - x0, z1 - z0);
              if (segL < 0.3) continue;
              const nx = (z1 - z0) / segL;
              const nz = -(x1 - x0) / segL;
              const o = 0.12;
              ringP.push(
                x0 + nx * o, y0, z0 + nz * o,
                x1 + nx * o, y0, z1 + nz * o,
                x1 + nx * o, y1, z1 + nz * o,
                x0 + nx * o, y0, z0 + nz * o,
                x1 + nx * o, y1, z1 + nz * o,
                x0 + nx * o, y1, z0 + nz * o
              );
              for (let k = 0; k < 6; k++) ringN.push(nx, 0, nz);
              ringU.push(0, 0, segL / 4, 0, segL / 4, 0.2, 0, 0, segL / 4, 0.2, 0, 0.2);
            }
            if (ringP.length > 0) {
              const lg = new THREE.BufferGeometry();
              lg.setAttribute("position", new THREE.Float32BufferAttribute(ringP, 3));
              lg.setAttribute("normal", new THREE.Float32BufferAttribute(ringN, 3));
              lg.setAttribute("uv", new THREE.Float32BufferAttribute(ringU, 2));
              fillVertexColor(lg, roofTint[0], roofTint[1], roofTint[2]);
              roofBuckets.flat.push(lg);
            }
          }
        }

        const bboxW = maxX - minX;
        const bboxD = maxZ - minZ;
        const bboxArea = bboxW * bboxD;

        if (b.h >= 14 && bboxW > 10 && bboxD > 10) {
          const pw = Math.min(8, bboxW * 0.34);
          const pd = Math.min(8, bboxD * 0.34);
          const ph = 2.4 + (h % 3) * 0.6;
          const pg = new THREE.BoxGeometry(pw, ph, pd);
          pg.translate(b.cx, roofY + ph / 2, b.cz);
          roofBuckets.flat.push(pg);
        }

        // Authentic Asunción rooftop silhouettes (water tanks, chimneys, HVAC, antennas)
        if (b.h >= 6 && bboxArea >= 60 && pointInPolygonXZ(b.cx, b.cz, b.pts)) {
          const r0 = h % 100;
          const r1 = (h >> 7) % 100;
          const r2 = (h >> 13) % 100;
          const r3 = (h >> 19) % 100;
          const ox = (((h >> 5) % 11) - 5) * Math.min(0.6, bboxW * 0.04);
          const oz = (((h >> 9) % 11) - 5) * Math.min(0.6, bboxD * 0.04);
          if (!usePitchedRoof && r0 < 28) {
            tankSpecs.push({ rot: (h % 314) * 0.01, x: b.cx + ox, y: roofY, z: b.cz + oz });
          }
          if (r1 < 35) {
            chimneySpecs.push({
              h: 1.4 + (h % 4) * 0.35,
              x: b.cx - ox * 0.85,
              y: roofY + (usePitchedRoof ? 1.1 : 0),
              z: b.cz - oz * 0.85,
            });
          }
          if (!usePitchedRoof && b.h >= 10 && (b.style === "commercial" || b.style === "apartments" || b.style === "tower") && r2 < 40) {
            hvacSpecs.push({
              d: 1.8 + (h % 3) * 0.5,
              h: 1.05 + (h % 2) * 0.45,
              w: 2.0 + (h % 3) * 0.6,
              x: b.cx + oz * 0.7,
              y: roofY,
              z: b.cz - ox * 0.7,
            });
          }
          if ((b.style === "tower" || b.style === "apartments") && r3 < 15) {
            antennaSpecs.push({
              h: 4.5 + (h % 4) * 1.4,
              x: b.cx + ox * 0.4,
              y: roofY + (b.h >= 14 ? 2.6 : 0.2),
              z: b.cz + oz * 0.4,
            });
          }
        }

        if (b.minH <= 1.0) this.addCollisionPoly(b.pts, b);
      }

      if ((ti + 1) % 8 === 0) {
        await yieldToMain();
      }
    }

    // Collect park/garden/wood polygons BEFORE road generation so garden paths render flush & narrow
    const allParkPolys: Array<Array<[number, number]>> = [];
    for (const tile of tiles) {
      for (const pk of tile.parks) {
        if (pk.pts.length < 3) continue;
        if (!isPointInTrustPoly(pk.cx, pk.cz, TRUSTED_ZONE_POLY)) continue;
        const isPlaza = Boolean(pk.name && CIVIC_PLAZA_NAMES[pk.name.trim().toLowerCase()]);
        if (!isPlaza || pk.kind === "garden" || pk.kind === "wood") {
          allParkPolys.push(pk.pts);
        }
      }
    }
    const isInsideAnyPark = (x: number, z: number): boolean => {
      for (const poly of allParkPolys) {
        if (pointInPolygonXZ(x, z, poly)) return true;
      }
      return false;
    };

    // 2. Hierarchical mitered road network + aprons + steps + flush cycleways + zebra crossings
    const roadNet = buildRoadNetworkGeometry(
      allRoads,
      this.dem,
      (x, z) => this.collides(x, z),
      allCrossings,
      isInsideAnyPark
    );
    for (const seg of roadNet.vehicularSegs) {
      this.addRoadSeg(
        seg.x0,
        seg.z0,
        seg.x1,
        seg.z1,
        seg.halfW,
        seg.hasSidewalk ?? false,
        seg.sidewalkPad ?? 0,
        seg.yOff
      );
    }

    const mountRoadBucket = (arr: { pos: Float32Array; nrm: Float32Array; uv: Float32Array }, mat: THREE.Material, castShadow = false) => {
      const g = arraysToBufferGeometry(arr.pos, arr.nrm, arr.uv);
      if (!g) return;
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.castShadow = castShadow;
      this.meshCityGroup.add(m);
    };
    mountRoadBucket(roadNet.sidewalk, this.mats.sidewalk);
    mountRoadBucket(roadNet.curbCap, this.mats.curbStone, true);
    mountRoadBucket(roadNet.tactile, this.mats.tactile);
    mountRoadBucket(roadNet.ironDetail, this.mats.ironDrain);
    mountRoadBucket(roadNet.asphaltPlain, this.mats.asphaltPlain);
    mountRoadBucket(roadNet.asphaltLane, this.mats.asphalt);
    mountRoadBucket(roadNet.cobble, this.mats.cobble);
    mountRoadBucket(roadNet.cycleway, this.mats.cycleway);
    mountRoadBucket(roadNet.earth, this.mats.earthRoad);
    mountRoadBucket(roadNet.curbSkirt, this.mats.curbStone, true);
    mountRoadBucket(roadNet.steps, this.mats.curbStone, true);
    mountRoadBucket(
      roadNet.crossings,
      new THREE.MeshBasicMaterial({
        color: 0xf6f6f2,
        opacity: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        transparent: true,
      })
    );

    // 2b. Merged 3D architectural kits (roadGrid is now complete for street-facing checks)
    const kitBuckets = createBuildingKitBuckets();
    const isStreet = (mx: number, mz: number, nx: number, nz: number) =>
      this.isEdgeStreetFacing(mx, mz, nx, nz);
    for (const inp of kitInputs) {
      buildBuildingKitDetails(inp, isStreet, kitBuckets);
    }
    const kitDefs: Array<[THREE.BufferGeometry[], THREE.Material, boolean]> = [
      [[kitBucketToGeometry(kitBuckets.trimStone)].filter((x): x is THREE.BufferGeometry => x !== null), this.mats.trimStone, true],
      [[kitBucketToGeometry(kitBuckets.wroughtIron)].filter((x): x is THREE.BufferGeometry => x !== null), this.mats.wroughtIron, true],
      [
        [...eaveGeos, kitBucketToGeometry(kitBuckets.timberDoor)].filter((x): x is THREE.BufferGeometry => x !== null),
        this.mats.timberDoor,
        false,
      ],
      [[kitBucketToGeometry(kitBuckets.awningRed)].filter((x): x is THREE.BufferGeometry => x !== null), this.mats.awningRed, true],
      [[kitBucketToGeometry(kitBuckets.awningGreen)].filter((x): x is THREE.BufferGeometry => x !== null), this.mats.awningGreen, true],
      [
        [...gutterGeos, kitBucketToGeometry(kitBuckets.gutterMetal)].filter((x): x is THREE.BufferGeometry => x !== null),
        this.mats.gutterMetal,
        false,
      ],
    ];
    for (const [geos, mat, castShadow] of kitDefs) {
      const merged = mergeStaticGeometries(geos);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = castShadow;
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }

    // 3. Terraced Civic Plazas & Interior-Subdivided Draped Parks
    const addQuadP = (
      list: THREE.BufferGeometry[],
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
      u0: number, u1: number, v0: number, v1: number
    ) => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array([
        ax, ay, az, bx, by, bz, cx, cy, cz,
        ax, ay, az, cx, cy, cz, dx, dy, dz,
      ]);
      const uv = new Float32Array([u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1]);
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      g.computeVertexNormals();
      list.push(g);
    };

    for (const tile of tiles) {
      for (const pk of tile.parks) {
        if (pk.pts.length < 3) continue;
        if (!isPointInTrustPoly(pk.cx, pk.cz, TRUSTED_ZONE_POLY)) continue;
        const isPlaza = Boolean(pk.name && CIVIC_PLAZA_NAMES[pk.name.trim().toLowerCase()]);
        minimapVector.parks.push({ isPlaza, pts: pk.pts });
        if (isPlaza) this.plazaPerimeters.push(pk.pts);
        else if (pk.kind !== "pitch") {
          this.parkUnderstoryPolys.push({ cx: pk.cx, cz: pk.cz, kind: pk.kind ?? "grass", pts: pk.pts });
        }

        const edgeSamples: number[] = [];
        let pMinX = Infinity, pMaxX = -Infinity, pMinZ = Infinity, pMaxZ = -Infinity;
        for (const [x, z] of pk.pts) {
          edgeSamples.push(sampleDem(this.dem, x, z));
          if (x < pMinX) pMinX = x;
          if (x > pMaxX) pMaxX = x;
          if (z < pMinZ) pMinZ = z;
          if (z > pMaxZ) pMaxZ = z;
        }
        const minEdgeY = Math.min(...edgeSamples);
        const maxEdgeY = Math.max(...edgeSamples);
        const tri = triangulatePolygonOnGrid(pk.pts, 8);
        if (tri.triangles.length === 0) continue;

        // Always drape civic plazas smoothly onto the graded DEM terrain so no fortress retaining walls
        // or outward stair flights ever collide with asphalt roads or sidewalks.
        if (false && isPlaza && maxEdgeY - minEdgeY > 2.2) {
          // Keep civic plaza terracing gentle (median height) so landmarks like Panteón stay flush to adjacent streets
          const sorted = edgeSamples.slice().sort((a, b) => a - b);
          const pct50 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5))];
          const terraceY = pct50 + 0.24;
          this.plazaTerraces.push({
            maxX: pMaxX,
            maxZ: pMaxZ,
            minX: pMinX,
            minZ: pMinZ,
            pts: pk.pts,
            terraceY,
          });

          const pPos = new Float32Array(tri.triangles.length * 9);
          const pUv = new Float32Array(tri.triangles.length * 6);
          tri.triangles.forEach(([i0, i1, i2], ti) => {
            const v0 = tri.vertices[i0], v1 = tri.vertices[i1], v2 = tri.vertices[i2];
            pPos[ti * 9 + 0] = v0[0]; pPos[ti * 9 + 1] = terraceY; pPos[ti * 9 + 2] = v0[1];
            pPos[ti * 9 + 3] = v1[0]; pPos[ti * 9 + 4] = terraceY; pPos[ti * 9 + 5] = v1[1];
            pPos[ti * 9 + 6] = v2[0]; pPos[ti * 9 + 7] = terraceY; pPos[ti * 9 + 8] = v2[1];
            pUv[ti * 6 + 0] = v0[0] / 8; pUv[ti * 6 + 1] = v0[1] / 8;
            pUv[ti * 6 + 2] = v1[0] / 8; pUv[ti * 6 + 3] = v1[1] / 8;
            pUv[ti * 6 + 4] = v2[0] / 8; pUv[ti * 6 + 5] = v2[1] / 8;
          });
          const pg = new THREE.BufferGeometry();
          pg.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
          pg.setAttribute("uv", new THREE.BufferAttribute(pUv, 2));
          pg.computeVertexNormals();
          plazaGeos.push(pg);

          // Retaining stone walls, coping rim, wrought-iron railings & connecting stairs
          for (let i = 0; i < pk.pts.length; i++) {
            const [x0, z0] = pk.pts[i];
            const [x1, z1] = pk.pts[(i + 1) % pk.pts.length];
            const segL = Math.hypot(x1 - x0, z1 - z0);
            if (segL < 0.4) continue;
            const eY0 = sampleDem(this.dem, x0, z0);
            const eY1 = sampleDem(this.dem, x1, z1);
            const wallBot = Math.min(eY0, eY1) - 1.8;
            const midX = (x0 + x1) * 0.5;
            const midZ = (z0 + z1) * 0.5;
            const midDem = sampleDem(this.dem, midX, midZ);
            const nx = -(z1 - z0) / segL;
            const nz = (x1 - x0) / segL;

            addQuadP(curbRetainGeos, x0, terraceY, z0, x1, terraceY, z1, x1, wallBot, z1, x0, wallBot, z0, 0, segL / 4, (terraceY - wallBot) / 2.2, 0);
            addQuadP(curbRetainGeos, x1, terraceY, z1, x0, terraceY, z0, x0, wallBot, z0, x1, wallBot, z1, 0, segL / 4, (terraceY - wallBot) / 2.2, 0);
            // 0.24 m stone coping rim
            addQuadP(
              curbRetainGeos,
              x0 - nx * 0.14, terraceY + 0.14, z0 - nz * 0.14,
              x1 - nx * 0.14, terraceY + 0.14, z1 - nz * 0.14,
              x1 + nx * 0.14, terraceY + 0.14, z1 + nz * 0.14,
              x0 + nx * 0.14, terraceY + 0.14, z0 + nz * 0.14,
              0, segL / 4, 0, 0.2
            );

            // Parapet railing on drops > 0.75 m
            if (terraceY - midDem > 0.75) {
              const rail = new THREE.BoxGeometry(segL, 0.06, 0.06);
              rail.rotateY(Math.atan2(-(z1 - z0), x1 - x0));
              rail.translate(midX, terraceY + 1.02, midZ);
              railingGeos.push(rail);
              const postCnt = Math.max(2, Math.floor(segL / 2.8) + 1);
              for (let p = 0; p < postCnt; p++) {
                const t = p / Math.max(1, postCnt - 1);
                const post = new THREE.BoxGeometry(0.07, 0.95, 0.07);
                post.translate(x0 + (x1 - x0) * t, terraceY + 0.56, z0 + (z1 - z0) * t);
                railingGeos.push(post);
              }
            }

            // Connecting stone access stair flight where a ped/footway endpoint meets edge with drop > 0.45 m
            if (terraceY - midDem > 0.45) {
              const hasAccess = pedEndpoints.some(([ex, ez]) => {
                const t = Math.max(0, Math.min(1, ((ex - x0) * (x1 - x0) + (ez - z0) * (z1 - z0)) / (segL * segL)));
                return Math.hypot(ex - (x0 + (x1 - x0) * t), ez - (z0 + (z1 - z0) * t)) <= 3.5;
              });
              if (hasAccess) {
                const drop = terraceY - midDem;
                const sc = Math.max(3, Math.ceil(drop / 0.18));
                const stairAng = Math.atan2(-(z1 - z0), x1 - x0);
                // Orient outward away from plaza center
                const outSign = (midX - (pMinX + pMaxX) * 0.5) * nx + (midZ - (pMinZ + pMaxZ) * 0.5) * nz >= 0 ? 1 : -1;
                for (let s = 0; s < sc; s++) {
                  const t = (s + 0.5) / sc;
                  const dist = 0.2 + s * 0.34;
                  const sx = midX + nx * outSign * dist;
                  const sz = midZ + nz * outSign * dist;
                  const treadH = Math.max(0.25, terraceY - drop * t - midDem + 0.3);
                  const stepGeo = new THREE.BoxGeometry(2.8, treadH, 0.36);
                  stepGeo.rotateY(stairAng);
                  stepGeo.translate(sx, midDem - 0.3 + treadH * 0.5, sz);
                  curbRetainGeos.push(stepGeo);
                }
              }
            }
          }
        } else {
          const yOff = isPlaza
            ? 0.16
            : pk.kind === "pitch"
              ? 0.15
              : pk.kind === "garden"
                ? 0.14
                : pk.kind === "wood"
                  ? 0.11
                  : 0.13;
          const pPos = new Float32Array(tri.triangles.length * 9);
          const pUv = new Float32Array(tri.triangles.length * 6);
          tri.triangles.forEach(([i0, i1, i2], ti) => {
            const v0 = tri.vertices[i0], v1 = tri.vertices[i1], v2 = tri.vertices[i2];
            pPos[ti * 9 + 0] = v0[0]; pPos[ti * 9 + 1] = sampleDem(this.dem, v0[0], v0[1]) + yOff; pPos[ti * 9 + 2] = v0[1];
            pPos[ti * 9 + 3] = v1[0]; pPos[ti * 9 + 4] = sampleDem(this.dem, v1[0], v1[1]) + yOff; pPos[ti * 9 + 5] = v1[1];
            pPos[ti * 9 + 6] = v2[0]; pPos[ti * 9 + 7] = sampleDem(this.dem, v2[0], v2[1]) + yOff; pPos[ti * 9 + 8] = v2[1];
            pUv[ti * 6 + 0] = v0[0] / 8; pUv[ti * 6 + 1] = v0[1] / 8;
            pUv[ti * 6 + 2] = v1[0] / 8; pUv[ti * 6 + 3] = v1[1] / 8;
            pUv[ti * 6 + 4] = v2[0] / 8; pUv[ti * 6 + 5] = v2[1] / 8;
          });
          const pg = new THREE.BufferGeometry();
          pg.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
          pg.setAttribute("uv", new THREE.BufferAttribute(pUv, 2));
          pg.computeVertexNormals();
          if (isPlaza) plazaGeos.push(pg);
          else if (pk.kind === "wood") parkBuckets.forestGround.push(pg);
          else if (pk.kind === "garden") parkBuckets.gardenGrass.push(pg);
          else if (pk.kind === "pitch") parkBuckets.sportsTurf.push(pg);
          else parkBuckets.grass.push(pg);
        }
      }

      for (const wt of tile.water) {
        if (wt.pts.length < 3) continue;
        minimapVector.water.push(wt.pts);
        this.waterPolys.push(wt.pts);

        const shape = new THREE.Shape();
        shape.moveTo(wt.pts[0][0], -wt.pts[0][1]);
        for (let i = 1; i < wt.pts.length; i++) shape.lineTo(wt.pts[i][0], -wt.pts[i][1]);
        shape.closePath();
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position as THREE.BufferAttribute;
        const sd = new Float32Array(pos.count).fill(18.0);
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, sampleDem(this.dem, pos.getX(i), pos.getZ(i)) + 0.24);
        }
        geo.setAttribute("aShoreDist", new THREE.BufferAttribute(sd, 1));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, this.waterMat);
        this.meshCityGroup.add(m);
        this.waterMeshes.push({ baseY: 0, mesh: m });
      }

      for (const ring of tile.lots) {
        for (let i = 0; i < ring.length; i++) {
          const [x0, z0] = ring[i];
          const [x1, z1] = ring[(i + 1) % ring.length];
          lotLineVerts.push(x0, sampleDem(this.dem, x0, z0) + 0.34, z0, x1, sampleDem(this.dem, x1, z1) + 0.34, z1);
        }
      }

      signalPositions.push(...tile.signals);
      lampPositions.push(...tile.lamps);
      benchPositions.push(...tile.benches);
    }

    // 4. Costanera de Asunción Hero Waterfront (Bahía, Playa, seawall, pier, boats, ASUNCION sign)
    let palmCandidates: Array<[number, number, number]> = [];
    if (this.shoreline) {
      this.costanera = buildCostaneraHero({
        canPlaceProp: (x, z, r) => !this.isOnVehicularRoad(x, z, r) && this.hasBuildingClearance(x, z, r),
        dem: this.dem,
        lampBulbMat: this.lampBulbMat,
        mats: this.mats,
        shoreline: this.shoreline,
        waterMat: this.waterMat,
      });
      this.meshCityGroup.add(this.costanera.group);
      this.costanera.setNightGlow(TIME_PRESETS[this.timeOfDay].nightFactor);
      palmCandidates = this.costanera.palmCandidates;
      minimapVector.bayMinimapPoly = this.costanera.bayMinimapPoly;
    }

    // Add procedural heritage streetlamps & benches along civic plaza perimeters
    // (old hardcoded z = -542 Costanera loop removed; replaced by real-alignment Costanera lamps)
    for (const ring of this.plazaPerimeters) {
      let acc = 0;
      for (let i = 0; i < ring.length; i++) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[(i + 1) % ring.length];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 8) continue;
        const steps = Math.floor(L / 18);
        for (let s = 1; s <= steps; s++) {
          const t = s / (steps + 1);
          const lx = x0 + (x1 - x0) * t;
          const lz = z0 + (z1 - z0) * t;
          if (!this.isOnVehicularRoad(lx, lz, 2.2) && this.hasBuildingClearance(lx, lz, 1.8)) {
            if (acc % 2 === 0) lampPositions.push([lx, lz]);
            else benchPositions.push([lx, lz]);
            acc++;
          }
        }
      }
    }

    this.callbacks.onMinimapVectorData?.(minimapVector);

    for (const [key, geos] of facadeBuckets.entries()) {
      const merged = mergeStaticGeometries(geos);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, this.mats.facades[key] ?? this.mats.facades.colonial_cream);
      m.castShadow = true;
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }

    const mergedPlinths = mergeStaticGeometries(plinthGeos);
    if (mergedPlinths) {
      const m = new THREE.Mesh(mergedPlinths, this.mats.plinthStone);
      m.castShadow = true;
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }

    const roofDefs: Array<[keyof typeof roofBuckets, THREE.Material]> = [
      ["flat", this.mats.flatRoof],
      ["pitched", this.mats.pitchedRoof],
      ["metal", this.mats.metalRoof],
    ];
    for (const [rk, mat] of roofDefs) {
      const merged = mergeStaticGeometries(roofBuckets[rk]);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = rk !== "flat";
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }

    const mergedPlazas = mergeStaticGeometries(plazaGeos);
    if (mergedPlazas) {
      const m = new THREE.Mesh(mergedPlazas, this.mats.plazaFlagstone);
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }
    const mergedCurbRetain = mergeStaticGeometries(curbRetainGeos);
    if (mergedCurbRetain) {
      const m = new THREE.Mesh(mergedCurbRetain, this.mats.curbStone);
      m.castShadow = true;
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }
    const mergedRailings = mergeStaticGeometries(railingGeos);
    if (mergedRailings) {
      const m = new THREE.Mesh(mergedRailings, new THREE.MeshStandardMaterial({ color: 0x242a32, metalness: 0.65, roughness: 0.48 }));
      m.castShadow = true;
      this.meshCityGroup.add(m);
    }

    const parkDefs: Array<[keyof typeof parkBuckets, THREE.Material]> = [
      ["grass", this.mats.grass],
      ["forestGround", this.mats.forestGround],
      ["gardenGrass", this.mats.gardenGrass],
      ["sportsTurf", this.mats.sportsTurf],
    ];
    for (const [pkKey, mat] of parkDefs) {
      const merged = mergeStaticGeometries(parkBuckets[pkKey]);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat);
      m.receiveShadow = true;
      this.meshCityGroup.add(m);
    }

    // 5. Instanced rooftop details (elevated water tanks, chimneys, HVAC units, antennas)
    const dummy = new THREE.Object3D();
    if (tankSpecs.length > 0) {
      const tankMat = new THREE.MeshStandardMaterial({ color: 0x8ea0b2, metalness: 0.25, roughness: 0.58 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0x4b5158, metalness: 0.4, roughness: 0.72 });
      const tanks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.75, 0.75, 1.35, 10), tankMat, tankSpecs.length);
      const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 1.2, 0.11), legMat, tankSpecs.length * 4);
      tankSpecs.forEach((tk, i) => {
        dummy.position.set(tk.x, tk.y + 1.85, tk.z);
        dummy.rotation.set(0, tk.rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tanks.setMatrixAt(i, dummy.matrix);
        for (let l = 0; l < 4; l++) {
          const a = tk.rot + (l * Math.PI) / 2 + Math.PI / 4;
          dummy.position.set(tk.x + Math.cos(a) * 0.52, tk.y + 0.6, tk.z + Math.sin(a) * 0.52);
          dummy.updateMatrix();
          legs.setMatrixAt(i * 4 + l, dummy.matrix);
        }
      });
      this.meshCityGroup.add(tanks, legs);
    }
    if (chimneySpecs.length > 0) {
      // Schuiten-style flared brick crown + twin terracotta chimney pots
      const chBrickMat = new THREE.MeshStandardMaterial({ color: 0x8a5846, roughness: 0.92 });
      const chPotMat = new THREE.MeshStandardMaterial({ color: 0xb05d3f, roughness: 0.84 });
      const shafts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 1, 0.44), chBrickMat, chimneySpecs.length);
      const flares = new THREE.InstancedMesh(new THREE.BoxGeometry(0.76, 0.12, 0.56), chBrickMat, chimneySpecs.length);
      const crowns = new THREE.InstancedMesh(new THREE.BoxGeometry(0.84, 0.10, 0.64), this.mats.curbStone, chimneySpecs.length);
      const pots = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.085, 0.115, 0.42, 7),
        chPotMat,
        chimneySpecs.length * 2
      );
      chimneySpecs.forEach((ch, i) => {
        dummy.position.set(ch.x, ch.y + ch.h * 0.5, ch.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, ch.h, 1);
        dummy.updateMatrix();
        shafts.setMatrixAt(i, dummy.matrix);

        dummy.position.set(ch.x, ch.y + ch.h + 0.06, ch.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        flares.setMatrixAt(i, dummy.matrix);

        dummy.position.set(ch.x, ch.y + ch.h + 0.17, ch.z);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);

        for (let p = 0; p < 2; p++) {
          const ox = p === 0 ? -0.18 : 0.18;
          dummy.position.set(ch.x + ox, ch.y + ch.h + 0.41, ch.z);
          dummy.updateMatrix();
          pots.setMatrixAt(i * 2 + p, dummy.matrix);
        }
      });
      this.meshCityGroup.add(shafts, flares, crowns, pots);
    }
    if (hvacSpecs.length > 0) {
      const hvacMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ab, metalness: 0.35, roughness: 0.6 });
      const hvacs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), hvacMat, hvacSpecs.length);
      hvacSpecs.forEach((hv, i) => {
        dummy.position.set(hv.x, hv.y + hv.h * 0.5, hv.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(hv.w, hv.h, hv.d);
        dummy.updateMatrix();
        hvacs.setMatrixAt(i, dummy.matrix);
      });
      this.meshCityGroup.add(hvacs);
    }
    if (antennaSpecs.length > 0) {
      const antMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.7, roughness: 0.4 });
      const ants = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.06, 1, 5), antMat, antennaSpecs.length);
      antennaSpecs.forEach((an, i) => {
        dummy.position.set(an.x, an.y + an.h * 0.5, an.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, an.h, 1);
        dummy.updateMatrix();
        ants.setMatrixAt(i, dummy.matrix);
      });
      this.meshCityGroup.add(ants);
    }

    if (lotLineVerts.length > 0) {
      const lGeo = new THREE.BufferGeometry();
      lGeo.setAttribute("position", new THREE.Float32BufferAttribute(lotLineVerts, 3));
      this.lotGroup.add(new THREE.LineSegments(lGeo, this.mats.lotLine));
    }

    if (signalPositions.length > 0) {
      const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.6, 6);
      const headGeo = new THREE.BoxGeometry(0.32, 0.85, 0.28);
      const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x333942, roughness: 0.65 }), signalPositions.length);
      const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0x1e2229, emissive: 0x22c55e, emissiveIntensity: 0.4 }), signalPositions.length);
      signalPositions.forEach(([x, z], i) => {
        const y = this.sampleWalkGroundY(x, z);
        dummy.position.set(x, y + 2.3, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x, y + 4.3, z);
        dummy.updateMatrix();
        heads.setMatrixAt(i, dummy.matrix);
      });
      this.meshCityGroup.add(poles, heads);
    }

    if (lampPositions.length > 0) {
      const poleGeo = new THREE.CylinderGeometry(0.06, 0.09, 5.2, 6);
      const bulbGeo = new THREE.SphereGeometry(0.24, 8, 6);
      const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x323a44, roughness: 0.6, metalness: 0.4 }), lampPositions.length);
      const bulbs = new THREE.InstancedMesh(bulbGeo, this.lampBulbMat, lampPositions.length);
      lampPositions.forEach(([x, z], i) => {
        const y = this.sampleWalkGroundY(x, z);
        dummy.position.set(x, y + 2.6, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x, y + 5.3, z);
        dummy.updateMatrix();
        bulbs.setMatrixAt(i, dummy.matrix);
      });
      this.meshCityGroup.add(poles, bulbs);
    }

    if (benchPositions.length > 0) {
      const seatGeo = new THREE.BoxGeometry(1.75, 0.14, 0.56);
      const legGeo = new THREE.BoxGeometry(0.12, 0.46, 0.48);
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5132, roughness: 0.88 });
      const ironMat = new THREE.MeshStandardMaterial({ color: 0x262b33, metalness: 0.6, roughness: 0.55 });
      const seats = new THREE.InstancedMesh(seatGeo, woodMat, benchPositions.length);
      const legs = new THREE.InstancedMesh(legGeo, ironMat, benchPositions.length * 2);
      benchPositions.forEach(([x, z], i) => {
        const y = this.sampleWalkGroundY(x, z);
        const yaw = (i * 0.7) % Math.PI;
        dummy.position.set(x, y + 0.48, z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        seats.setMatrixAt(i, dummy.matrix);

        const ox = Math.cos(yaw) * 0.68;
        const oz = -Math.sin(yaw) * 0.68;
        dummy.position.set(x - ox, y + 0.23, z - oz);
        dummy.updateMatrix();
        legs.setMatrixAt(i * 2, dummy.matrix);
        dummy.position.set(x + ox, y + 0.23, z + oz);
        dummy.updateMatrix();
        legs.setMatrixAt(i * 2 + 1, dummy.matrix);
      });
      this.meshCityGroup.add(seats, legs);
    }

    return palmCandidates;
  }

  private isNearWater(x: number, z: number): boolean {
    if (z < -300) return true;
    for (const poly of this.waterPolys) {
      for (let i = 0; i < poly.length; i += Math.max(1, Math.floor(poly.length / 8))) {
        if (Math.hypot(x - poly[i][0], z - poly[i][1]) < 95) return true;
      }
    }
    return false;
  }

  /**
   * Filters ALL trees across ALL tiles AFTER road & building indices are complete.
   * Upgraded Paraguayan broadleaf canopies (lapacho, jacaranda, green) + Palmera Pindó.
   * Guarantees ZERO trees on vehicular streets and ZERO trees inside buildings!
   */
  private buildAllValidTrees(
    tiles: TourTile[],
    palmCandidates: Array<[number, number, number]> = []
  ): Array<[number, number, number]> {
    const valid: Array<[number, number, number]> = [];
    for (const tile of tiles) {
      for (const tree of tile.trees) {
        const [x, z] = tree;
        if (!isPointInTrustPoly(x, z, TRUSTED_ZONE_POLY)) continue;
        if (!this.hasBuildingClearance(x, z, 1.4)) continue;
        if (this.isOnVehicularRoad(x, z, 1.8)) continue;
        if (this.shoreline && z < sampleShoreZ(this.shoreline, x) + 1.5) continue;
        valid.push(tree);
      }
    }

    const validCoastalPalms: Array<[number, number, number]> = [];
    for (const palm of palmCandidates) {
      const [x, z] = palm;
      if (!isPointInTrustPoly(x, z, TRUSTED_ZONE_POLY)) continue;
      if (!this.hasBuildingClearance(x, z, 2.2)) continue;
      if (this.isOnVehicularRoad(x, z, 2.2)) continue;
      if (this.shoreline && z < sampleShoreZ(this.shoreline, x) + 2.0) continue;
      valid.push(palm);
      validCoastalPalms.push(palm);
    }

    const osmCount = valid.length;

    // Deterministic canopy fill inside real OSM wood/park/garden polygons (labeled honestly vs OSM nodes)
    const isTooCloseToExisting = (tx: number, tz: number, minD: number): boolean => {
      const m2 = minD * minD;
      for (const [ex, ez] of valid) {
        const dx = tx - ex;
        const dz = tz - ez;
        if (dx * dx + dz * dz < m2) return true;
      }
      return false;
    };

    let parkCanopyFill = 0;
    for (const pk of this.parkUnderstoryPolys) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of pk.pts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const areaApprox = Math.max(100, (maxX - minX) * (maxZ - minZ) * 0.65);
      const spacingM = pk.kind === "wood" ? 8.5 : pk.kind === "garden" ? 11.5 : 14.5;
      const budget = Math.min(48, Math.max(2, Math.floor(areaApprox / (spacingM * spacingM))));
      for (let k = 0; k < budget * 3 && parkCanopyFill < 720; k++) {
        const r0 = Math.sin((pk.cx * 1.13 + k * 19.7) * 12.9898) * 43758.5453;
        const r1 = Math.sin((pk.cz * 0.91 + k * 11.3) * 78.233) * 43758.5453;
        const r2 = Math.sin((pk.cx + pk.cz + k * 5.9) * 39.425) * 43758.5453;
        const u = r0 - Math.floor(r0);
        const v = r1 - Math.floor(r1);
        const w = r2 - Math.floor(r2);
        const sx = minX + (maxX - minX) * u;
        const sz = minZ + (maxZ - minZ) * v;
        if (!pointInPolygonXZ(sx, sz, pk.pts)) continue;
        if (!isPointInTrustPoly(sx, sz, TRUSTED_ZONE_POLY)) continue;
        if (!this.hasBuildingClearance(sx, sz, 2.8)) continue;
        if (this.isOnVehicularRoad(sx, sz, 2.6)) continue;
        if (this.shoreline && sz < sampleShoreZ(this.shoreline, sx) + 3.0) continue;
        if (isTooCloseToExisting(sx, sz, pk.kind === "wood" ? 6.5 : 9.0)) continue;
        const treeH = pk.kind === "wood" ? 6.8 + w * 5.4 : 5.8 + w * 4.8;
        valid.push([sx, sz, treeH]);
        parkCanopyFill++;
      }
    }

    // Spaced avenue trees along real wide sidewalks (never on roads or inside buildings)
    let streetFill = 0;
    for (const [, segs] of this.roadGrid.entries()) {
      if (streetFill >= 180) break;
      for (const seg of segs) {
        if (!seg.hasSidewalk || seg.sidewalkPad < 1.7) continue;
        const dx = seg.x1 - seg.x0;
        const dz = seg.z1 - seg.z0;
        const len = Math.hypot(dx, dz);
        if (len < 3.0) continue;
        const nx = -dz / len;
        const nz = dx / len;
        const side = (Math.round(seg.x0 + seg.z0) & 1) === 0 ? 1 : -1;
        const tx = (seg.x0 + seg.x1) * 0.5 + nx * side * (seg.halfW + 1.85);
        const tz = (seg.z0 + seg.z1) * 0.5 + nz * side * (seg.halfW + 1.85);
        if (!isPointInTrustPoly(tx, tz, TRUSTED_ZONE_POLY)) continue;
        if (!this.hasBuildingClearance(tx, tz, 1.45)) continue;
        if (this.isOnVehicularRoad(tx, tz, 1.85)) continue;
        if (isTooCloseToExisting(tx, tz, 24.0)) continue;
        valid.push([tx, tz, 5.8 + ((Math.round(Math.abs(tx * 3 + tz * 5)) & 7) * 0.42)]);
        streetFill++;
        break;
      }
    }

    let onRoads = 0;
    let inBuildings = 0;
    for (const [x, z] of valid) {
      if (this.isOnVehicularRoad(x, z, 1.8)) onRoads++;
      if (!this.hasBuildingClearance(x, z, 1.4)) inBuildings++;
    }
    this.callbacks.onTreeAudit?.({ inBuildings, onRoads, placed: valid.length });
    console.info(
      `[trees] audit: placed=${valid.length} (osm=${osmCount}, parkFill=${parkCanopyFill}, streetFill=${streetFill}) on_roads=${onRoads} in_buildings=${inBuildings}`
    );

    if (valid.length === 0) return valid;

    const broadleaf: Array<{ x: number; z: number; h: number; baseY: number; species: "green" | "lapacho" | "jacaranda"; seed: number }> = [];
    const palms: Array<{ x: number; z: number; h: number; baseY: number; seed: number }> = [];
    const forcedPalmSet = new Set(validCoastalPalms);

    valid.forEach((entry, i) => {
      const [x, z, th] = entry;
      const baseY = this.sampleWalkGroundY(x, z);
      const h = Math.max(4.4, Math.min(12.5, th));
      const hCode = Math.abs(Math.round(x * 7 + z * 13 + i * 3));
      if (forcedPalmSet.has(entry) || (this.isNearWater(x, z) && hCode % 100 < 18)) {
        palms.push({ baseY, h: Math.max(7.2, h * 1.1), seed: i, x, z });
        return;
      }
      const mod = Math.abs(Math.round(x * 3 + z * 5)) % 14;
      const species = mod === 0 ? "lapacho" : mod === 5 ? "jacaranda" : "green";
      broadleaf.push({ baseY, h, seed: i, species, x, z });
    });

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    // 1. Broadleaf trees: tapered curved trunk + 2-3 diverging limbs + 5 organic crown sub-clusters
    if (broadleaf.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.14, 0.27, 1, 7);
      const limbGeo = new THREE.CylinderGeometry(0.06, 0.11, 1, 5);
      const crownGeo = buildDisplacedCrownGeo();

      const trunks = new THREE.InstancedMesh(trunkGeo, this.mats.trunk, broadleaf.length);
      trunks.castShadow = true;
      trunks.receiveShadow = true;

      const limbCount = broadleaf.length * 3;
      const limbs = new THREE.InstancedMesh(limbGeo, this.mats.trunk, limbCount);

      const speciesGroups: Record<"green" | "lapacho" | "jacaranda", typeof broadleaf> = {
        green: [],
        jacaranda: [],
        lapacho: [],
      };

      broadleaf.forEach((tr, i) => {
        speciesGroups[tr.species].push(tr);
        const tilt = ((tr.seed % 5) - 2) * 0.035;
        dummy.position.set(tr.x, tr.baseY + tr.h * 0.3, tr.z);
        dummy.rotation.set(tilt, (tr.seed * 1.7) % 6.28, -tilt * 0.8);
        dummy.scale.set(1, tr.h * 0.62, 1);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        for (let b = 0; b < 3; b++) {
          const ang = (b / 3) * Math.PI * 2 + tr.seed * 1.1;
          const bLen = tr.h * 0.28;
          dummy.position.set(
            tr.x + Math.cos(ang) * bLen * 0.32,
            tr.baseY + tr.h * 0.56,
            tr.z + Math.sin(ang) * bLen * 0.32
          );
          dummy.rotation.set(Math.sin(ang) * 0.62, 0, -Math.cos(ang) * 0.62);
          dummy.scale.set(1, bLen, 1);
          dummy.updateMatrix();
          limbs.setMatrixAt(i * 3 + b, dummy.matrix);
        }
      });
      trunks.instanceMatrix.needsUpdate = true;
      limbs.instanceMatrix.needsUpdate = true;
      this.treesGroup.add(trunks, limbs);

      const emitCrowns = (list: typeof broadleaf, mat: THREE.MeshStandardMaterial) => {
        if (list.length === 0) return;
        const clustersPerTree = 7;
        const inst = new THREE.InstancedMesh(crownGeo, mat, list.length * clustersPerTree);
        inst.castShadow = true;
        inst.receiveShadow = true;

        list.forEach((tr, ti) => {
          const rad = tr.h * 0.34;
          for (let k = 0; k < clustersPerTree; k++) {
            const a = (k / 6) * Math.PI * 2 + tr.seed * 0.9;
            const isTop = k === 0;
            const isMid = k >= 1 && k <= 4;
            const rOff = isTop ? 0 : isMid ? rad * 0.66 : rad * 0.92;
            const yOff = isTop ? tr.h * 0.85 : isMid ? tr.h * (0.71 + (k % 2) * 0.08) : tr.h * 0.62;
            const s = isTop ? rad * 0.88 : isMid ? rad * 0.68 : rad * 0.56;
            dummy.position.set(tr.x + Math.cos(a) * rOff, tr.baseY + yOff, tr.z + Math.sin(a) * rOff);
            dummy.rotation.set((k * 0.7) % 3, (tr.seed * 2.1 + k * 1.1) % 6.28, (k % 2 === 0 ? 0.12 : -0.1));
            dummy.scale.set(s * 1.14, s * 0.74, s * 1.08);
            dummy.updateMatrix();
            const idx = ti * clustersPerTree + k;
            inst.setMatrixAt(idx, dummy.matrix);
            const shade = (isTop ? 1.04 : isMid ? 0.92 : 0.82) + ((tr.seed * 13 + k * 7) % 9) * 0.025;
            tint.setRGB(shade, shade * (0.96 + (k % 2) * 0.05), shade * 0.92);
            inst.setColorAt(idx, tint);
          }
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        this.treesGroup.add(inst);
      };

      emitCrowns(speciesGroups.green, this.mats.foliageGreen);
      emitCrowns(speciesGroups.lapacho, this.mats.foliageLapacho);
      emitCrowns(speciesGroups.jacaranda, this.mats.foliageJacaranda);
    }

    // 1b. Cast-iron tree grates (alcorques) around street trees near hasSidewalk road edges
    const grateSpecs: Array<{ x: number; y: number; z: number }> = [];
    for (const tr of broadleaf) {
      if (this.isNearSidewalkRoad(tr.x, tr.z)) {
        grateSpecs.push({ x: tr.x, y: tr.baseY, z: tr.z });
      }
    }
    if (grateSpecs.length > 0) {
      const curbFrameGeo = new THREE.BoxGeometry(1.52, 0.06, 1.52);
      const grateGeo = new THREE.BoxGeometry(1.24, 0.075, 1.24);
      const frames = new THREE.InstancedMesh(curbFrameGeo, this.mats.curbStone, grateSpecs.length);
      const grates = new THREE.InstancedMesh(grateGeo, this.mats.ironDrain, grateSpecs.length);
      frames.receiveShadow = true;
      grates.receiveShadow = true;
      grateSpecs.forEach((gs, i) => {
        dummy.position.set(gs.x, gs.y + 0.025, gs.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        frames.setMatrixAt(i, dummy.matrix);
        dummy.position.set(gs.x, gs.y + 0.032, gs.z);
        dummy.updateMatrix();
        grates.setMatrixAt(i, dummy.matrix);
      });
      this.treesGroup.add(frames, grates);
    }

    // 2. Palmera Pindó near Costanera/Bahía
    if (palms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.11, 0.21, 1, 7);
      const frondGeo = buildPalmFrondClusterGeo();
      const trunks = new THREE.InstancedMesh(trunkGeo, this.mats.palmTrunk, palms.length);
      const crowns = new THREE.InstancedMesh(frondGeo, this.mats.palmFoliage, palms.length);
      trunks.castShadow = true;
      crowns.castShadow = true;
      crowns.receiveShadow = true;

      palms.forEach((p, i) => {
        const lean = ((p.seed % 7) - 3) * 0.025;
        dummy.position.set(p.x, p.baseY + p.h * 0.48, p.z);
        dummy.rotation.set(lean, (p.seed * 1.3) % 6.28, lean * 0.5);
        dummy.scale.set(1, p.h * 0.96, 1);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.x + Math.sin(lean) * p.h * 0.45, p.baseY + p.h * 0.95, p.z + Math.sin(lean) * p.h * 0.22);
        dummy.rotation.set(0, (p.seed * 2.4) % 6.28, 0);
        const fs = 0.85 + (p.seed % 4) * 0.08;
        dummy.scale.set(fs, fs, fs);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);
        const pWarm = (p.seed % 5) * 0.03;
        tint.setRGB(0.84 + pWarm, 0.92 + (p.seed % 3) * 0.03, 0.78 - pWarm * 0.4);
        crowns.setColorAt(i, tint);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      this.treesGroup.add(trunks, crowns);
    }

    // 3. Soft grounded contact-shadow discs beneath every tree & palm (PDF Rule #2: never float)
    if (this.treeShadowTex && (broadleaf.length > 0 || palms.length > 0)) {
      const total = broadleaf.length + palms.length;
      const shGeo = new THREE.PlaneGeometry(1, 1);
      shGeo.rotateX(-Math.PI / 2);
      const shMat = new THREE.MeshBasicMaterial({
        depthWrite: false,
        map: this.treeShadowTex,
        opacity: 0.72,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        transparent: true,
      });
      const shMesh = new THREE.InstancedMesh(shGeo, shMat, total);
      let si = 0;
      for (const tr of broadleaf) {
        const rad = tr.h * 0.88;
        dummy.position.set(tr.x, tr.baseY + 0.08, tr.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(rad, 1, rad);
        dummy.updateMatrix();
        shMesh.setMatrixAt(si++, dummy.matrix);
      }
      for (const p of palms) {
        const rad = p.h * 0.62;
        dummy.position.set(p.x, p.baseY + 0.08, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(rad, 1, rad);
        dummy.updateMatrix();
        shMesh.setMatrixAt(si++, dummy.matrix);
      }
      shMesh.instanceMatrix.needsUpdate = true;
      this.treesGroup.add(shMesh);
    }

    // 4. Low tropical understory shrubs inside verified parks & gardens (strictly off roads & buildings)
    if (this.shrubMat && this.parkUnderstoryPolys.length > 0) {
      const shrubs: Array<{ x: number; z: number; y: number; s: number; seed: number }> = [];
      for (const pk of this.parkUnderstoryPolys) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, z] of pk.pts) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        const span = Math.min(28, Math.max(8, Math.sqrt((maxX - minX) * (maxZ - minZ)) * 0.25));
        const target = Math.min(18, Math.max(3, Math.floor(span)));
        for (let k = 0; k < target; k++) {
          const r0 = Math.sin((pk.cx + k * 13.7) * 12.9898) * 43758.5453;
          const r1 = Math.sin((pk.cz + k * 7.3) * 78.233) * 43758.5453;
          const u = r0 - Math.floor(r0);
          const v = r1 - Math.floor(r1);
          const sx = minX + (maxX - minX) * u;
          const sz = minZ + (maxZ - minZ) * v;
          if (!pointInPolygonXZ(sx, sz, pk.pts)) continue;
          if (!isPointInTrustPoly(sx, sz, TRUSTED_ZONE_POLY)) continue;
          if (!this.hasBuildingClearance(sx, sz, 1.4)) continue;
          if (this.isOnVehicularRoad(sx, sz, 1.8)) continue;
          shrubs.push({
            s: 0.72 + (u * 0.55 + v * 0.35),
            seed: k + Math.round(pk.cx * 0.3),
            x: sx,
            y: this.sampleWalkGroundY(sx, sz),
            z: sz,
          });
        }
      }
      if (shrubs.length > 0) {
        const sGeo = buildShrubClusterGeo();
        const sInst = new THREE.InstancedMesh(sGeo, this.shrubMat, shrubs.length);
        sInst.castShadow = true;
        sInst.receiveShadow = true;
        shrubs.forEach((sh, i) => {
          dummy.position.set(sh.x, sh.y, sh.z);
          dummy.rotation.set(0, (sh.seed * 1.9) % 6.28, 0);
          dummy.scale.set(sh.s * 1.15, sh.s * 0.78, sh.s);
          dummy.updateMatrix();
          sInst.setMatrixAt(i, dummy.matrix);
          const tone = 0.8 + ((sh.seed * 7) % 9) * 0.04;
          tint.setRGB(tone * 0.92, tone * 1.02, tone * 0.86);
          sInst.setColorAt(i, tint);
        });
        sInst.instanceMatrix.needsUpdate = true;
        if (sInst.instanceColor) sInst.instanceColor.needsUpdate = true;
        this.treesGroup.add(sInst);
      }
    }

    return valid;
  }

  private async initGaussianSplats(
    baseUrl: string,
    tiles: TourTile[],
    validTrees: Array<[number, number, number]>
  ) {
    if (!this.renderer.capabilities.isWebGL2) {
      this.splatSource = "unsupported";
      this.callbacks.onSplatInfo?.({ count: 0, source: "unsupported" });
      return;
    }

    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);

    const folBuf = synthesizeFoliageSplatsEwa(this.dem, validTrees);
    if (folBuf.count > 0 && !this.disposed) {
      this.foliageSplatLayer = new GaussianSplatLayer(folBuf, true);
      this.foliageSplatLayer.setViewportSize(w, h);
      this.foliageSplatGroup.add(this.foliageSplatLayer.mesh);
    }

    // Probe order: catedral.bin -> scene.bin -> scene.splat -> synthesized EWA 52 B
    const probes: Array<{ url: string; parse: (buf: ArrayBuffer) => EwaSplatBuffer }> = [
      { parse: (b) => parseStreetShotsBin(b, 120000), url: `${baseUrl}/tour/splats/catedral.bin` },
      { parse: (b) => parseStreetShotsBin(b, 120000), url: `${baseUrl}/tour/splats/scene.bin` },
      { parse: (b) => packDotSplatToEwa52B(b, 120000), url: `${baseUrl}/tour/splats/scene.splat` },
    ];

    for (const p of probes) {
      if (this.disposed) return;
      try {
        const res = await fetch(p.url, { signal: this.abortCtrl.signal });
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        const parsed = p.parse(buf);
        if (parsed.count > 0 && !this.disposed) {
          this.citySplatLayer = new GaussianSplatLayer(parsed, false);
          this.citySplatLayer.setViewportSize(w, h);
          this.splatSource = parsed.source;
          this.citySplatGroup.add(this.citySplatLayer.mesh);
          this.callbacks.onSplatInfo?.({ count: parsed.count, source: parsed.source });
          this.applyRenderMode();
          return;
        }
      } catch {
        // Probe absent or aborted
      }
    }
    if (this.disposed) return;

    const synth = synthesizeCitySplatsEwa(tiles, this.dem, validTrees, 64000);
    this.citySplatLayer = new GaussianSplatLayer(synth, false);
    this.citySplatLayer.setViewportSize(w, h);
    this.splatSource = "synthesized";
    this.citySplatGroup.add(this.citySplatLayer.mesh);
    this.callbacks.onSplatInfo?.({ count: synth.count, source: "synthesized" });
    this.applyRenderMode();
  }

  private buildPhotostopPins(stops: TourPhotostop[]) {
    this.stopPins = [];
    while (this.pinsGroup.children.length > 0) {
      this.pinsGroup.remove(this.pinsGroup.children[0]);
    }
    const markerGeo = new THREE.OctahedronGeometry(1.15, 0);
    const ringGeo = new THREE.RingGeometry(1.5, 2.1, 18);
    ringGeo.rotateX(-Math.PI / 2);

    for (const st of stops) {
      const baseY = sampleDem(this.dem, st.x, st.z);
      const color = st.kind === "street" ? 0x38bdf8 : 0xf59e0b;
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(markerGeo, mat);
      mesh.position.set(st.x, baseY + 4.4, st.z);
      mesh.userData = { photostop: st };
      this.pinsGroup.add(mesh);

      const ringMat = new THREE.MeshBasicMaterial({
        color,
        opacity: 0.6,
        side: THREE.DoubleSide,
        transparent: true,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(st.x, baseY + 0.42, st.z);
      this.pinsGroup.add(ring);

      this.stopPins.push({ baseY, mesh, ring, stop: st });
    }
  }

  private applyRenderMode() {
    if (this.renderMode === "mesh") {
      this.meshCityGroup.visible = true;
      this.landmarkGroup.visible = true;
      this.treesGroup.visible = true;
      this.foliageSplatGroup.visible = false;
      this.citySplatGroup.visible = false;
    } else if (this.renderMode === "hybrid") {
      this.meshCityGroup.visible = true;
      this.landmarkGroup.visible = true;
      this.treesGroup.visible = false;
      this.foliageSplatGroup.visible = Boolean(this.foliageSplatLayer);
      this.citySplatGroup.visible = this.splatSource === "bin52" || this.splatSource === "splat32";
      this.foliageSplatLayer?.setMode(0.96, true);
      if (this.citySplatLayer) this.citySplatLayer.setMode(0.92, true);
    } else {
      this.meshCityGroup.visible = false;
      this.landmarkGroup.visible = false;
      this.treesGroup.visible = false;
      this.foliageSplatGroup.visible = false;
      this.citySplatGroup.visible = Boolean(this.citySplatLayer);
      this.citySplatLayer?.setMode(0.98, false);
    }
  }

  setRenderMode(mode: TourRenderMode) {
    this.renderMode = mode;
    this.applyRenderMode();
  }

  setStarted(val: boolean) {
    this.started = val;
  }

  setLotsVisible(visible: boolean) {
    this.lotGroup.visible = visible;
  }

  setPhotostopsVisible(visible: boolean) {
    this.pinsGroup.visible = visible;
  }

  async setTerrainOverlay(mode: TerrainOverlayMode) {
    this.activeOverlay = mode;
    if (!this.terrainMesh) return;
    if (mode === "procedural") {
      this.terrainMesh.material = this.mats.groundProcedural;
      return;
    }
    let tex = this.overlayCache.get(mode);
    if (!tex) {
      const loaded = await buildDrapedBasemapTexture({
        mode,
        origin: this.manifest.origin,
        xMax: this.dem.xMax,
        xMin: this.dem.xMin,
        zMax: this.dem.zMax,
        zMin: this.dem.zMin,
      });
      if (!loaded || this.disposed) return;
      tex = loaded;
      this.overlayCache.set(mode, tex);
    }
    if (this.activeOverlay === mode) {
      if (this.terrainOverlayMat) {
        this.terrainOverlayMat.map = tex;
        this.terrainOverlayMat.needsUpdate = true;
      } else {
        this.terrainOverlayMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96 });
        if (this.sdfState) this.patchMaterialForSdf(this.terrainOverlayMat);
      }
      this.terrainMesh.material = this.terrainOverlayMat;
    }
  }

  teleportToLatLon(lat: number, lon: number, azimuthDeg?: number, pitchDeg?: number, overlook?: boolean) {
    const [x, z] = llToEnu(this.manifest.origin, lon, lat);
    this.teleportToEnu(x, z, azimuthDeg, pitchDeg, overlook);
  }

  teleportToEnu(x: number, z: number, azimuthDeg?: number, pitchDeg?: number, overlook?: boolean) {
    let [tx, tz] = clampPointToTrustPoly(x, z, TRUSTED_ZONE_POLY, 8);

    if (!overlook) {
      [tx, tz] = this.findNearestOpenStreet(tx, tz, 2.5);
      [tx, tz] = clampPointToTrustPoly(tx, tz, TRUSTED_ZONE_POLY, 4);
    }
    this.px = tx;
    this.pz = tz;
    this.velX = 0;
    this.velZ = 0;
    this.walkTarget = null;
    this.wheelTravel = 0;
    this.panTravel = 0;
    this.eyeOffset = 0;
    this.eyeY = this.sampleWalkGroundY(tx, tz) + EYE_HEIGHT;
    this.eyeInit = true;
    if (typeof azimuthDeg === "number" && Number.isFinite(azimuthDeg)) {
      this.yawDeg = azimuthDeg;
      this.targetYawDeg = azimuthDeg;
    }
    if (typeof pitchDeg === "number" && Number.isFinite(pitchDeg)) {
      if (overlook === true) {
        const pClamped = Math.max(-82, Math.min(42, pitchDeg));
        this.overlookPitchDeg = pClamped;
        this.targetOverlookPitchDeg = pClamped;
      } else {
        const pClamped = Math.max(-78, Math.min(78, pitchDeg));
        this.pitchDeg = pClamped;
        this.targetPitchDeg = pClamped;
      }
    }
    if (typeof overlook === "boolean") {
      this.overlook = overlook;
      this.overlookTarget = overlook ? 1 : 0;
      if (this.prefersReducedMotion) this.overlookBlend = this.overlookTarget;
    }
    this.emitPose(true);
  }

  toggleOverlook() {
    this.overlook = !this.overlook;
    this.overlookTarget = this.overlook ? 1 : 0;
    if (this.prefersReducedMotion) this.overlookBlend = this.overlookTarget;
    this.emitPose(true);
  }

  isOverlook(): boolean {
    return this.overlook;
  }

  private emitPose(force = false) {
    const now = performance.now();
    if (!force && now - this.lastPoseEmit < 250) return;
    this.lastPoseEmit = now;
    const [lon, lat] = enuToLl(this.manifest.origin, this.px, this.pz);
    this.callbacks.onPoseChange?.({
      altitudeM: this.camera.position.y - sampleDem(this.dem, this.px, this.pz),
      azimuthDeg: this.yawDeg,
      lat,
      lon,
      overlook: this.overlook,
      pitchDeg: this.overlook ? this.overlookPitchDeg : this.pitchDeg,
      x: this.px,
      y: this.camera.position.y,
      z: this.pz,
    });
  }

  private pickBuildingFast(clientX: number, clientY: number): TourBuilding | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const lmHits = this.raycaster.intersectObjects(this.landmarkPickMeshes, false);
    if (lmHits.length > 0 && lmHits[0].distance < 320) {
      return (lmHits[0].object.userData.building as TourBuilding) ?? null;
    }

    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;
    for (let t = 4; t <= 160; t += 4) {
      const rx = origin.x + dir.x * t;
      const ry = origin.y + dir.y * t;
      const rz = origin.z + dir.z * t;
      const cell = 25;
      const list = this.collisionGrid.get(`${Math.floor(rx / cell)}_${Math.floor(rz / cell)}`);
      if (!list) continue;
      for (const poly of list) {
        if (!poly.building) continue;
        if (rx < poly.minX || rx > poly.maxX || rz < poly.minZ || rz > poly.maxZ) continue;
        if (ry >= poly.building.y && ry <= poly.building.y + poly.building.h + 1) {
          if (pointInPolygonXZ(rx, rz, poly.pts)) return poly.building;
        }
      }
    }
    return null;
  }

  private pickGroundWalkPoint(clientX: number, clientY: number): [number, number, number] | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const targets: THREE.Object3D[] = [];
    if (this.terrainMesh) targets.push(this.terrainMesh);
    for (const c of this.meshCityGroup.children) {
      if (c instanceof THREE.Mesh) targets.push(c);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      if (hit.distance < 1.2 || hit.distance > 180) continue;
      if (hit.face && hit.face.normal.y < 0.65) continue;
      const [wx, wz] = clampPointToTrustPoly(hit.point.x, hit.point.z, TRUSTED_ZONE_POLY, 4);
      if (this.shoreline && wz < sampleShoreZ(this.shoreline, wx) + 1.0) continue;
      const [sx, sz] = this.findNearestOpenStreet(wx, wz, 1.4);
      return [sx, this.sampleWalkGroundY(sx, sz), sz];
    }
    return null;
  }

  private handleResize() {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.bloomPass?.resolution.set(w, h);
    this.finishPass?.uniforms.uResolution.value.set(Math.max(1, w), Math.max(1, h));
    this.foliageSplatLayer?.setViewportSize(w, h);
    this.citySplatLayer?.setViewportSize(w, h);
  }

  private bindEvents() {
    const dom = this.renderer.domElement;
    const sig = { signal: this.abortCtrl.signal };

    dom.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.callbacks.onContextLost?.(true);
    }, sig);
    dom.addEventListener("webglcontextrestored", () => {
      this.callbacks.onContextLost?.(false);
    }, sig);

    dom.addEventListener("pointerdown", (e) => {
      if (e.button > 2) return;
      // Stops middle-button autoscroll; focus moves off the last pressed toolbar button
      // so that Space slows the walk down instead of pressing that button again.
      if (e.button === 1) e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.dragging = true;
      this.dragMoved = e.button !== 0;
      this.dragDistance = 0;
      this.heldButtons = e.buttons;
      this.pointerDownTime = performance.now();
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    }, sig);

    dom.addEventListener("pointermove", (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.heldButtons = e.buttons;
        this.dragDistance += Math.abs(dx) + Math.abs(dy);
        if (this.dragDistance > CLICK_SLOP_PX) this.dragMoved = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;

        // D5: both buttons change height, the middle button pans, one button looks around
        const bothButtons = (e.buttons & 3) === 3;
        const middleButton = (e.buttons & 4) !== 0;
        if (bothButtons || middleButton) {
          this.dragMoved = true;
          this.changeHeight(-dy * DRAG_PAN_M_PER_PX);
          if (middleButton) this.panTravel += dx * DRAG_PAN_M_PER_PX;
          return;
        }

        if (this.dragMoved) this.callbacks.onInteraction?.("look");
        const baseSens = this.overlook ? 0.16 : 0.22;
        const sens = baseSens / Math.max(0.8, this.zoom);
        // The mouse steers the gaze (D5/Lumion); a finger drags the scene (maps, Street View)
        const dir = e.pointerType === "touch" ? -1 : 1;
        this.targetYawDeg += dir * dx * sens;
        this.tiltBy(-dir * dy * sens);
        return;
      }
      const now = performance.now();
      if (now - this.lastHoverCheck < 120) return;
      this.lastHoverCheck = now;
      const rect = dom.getBoundingClientRect();
      const b = this.pickBuildingFast(e.clientX, e.clientY);
      this.callbacks.onBuildingHover?.(b, e.clientX - rect.left, e.clientY - rect.top);
    }, sig);

    dom.addEventListener("pointerup", (e) => {
      const clickDur = performance.now() - this.pointerDownTime;
      if (this.dragging && !this.dragMoved && clickDur < 380) {
        const rect = dom.getBoundingClientRect();
        this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);

        const pinHits = this.raycaster.intersectObjects(this.stopPins.map((p) => p.mesh), false);
        if (pinHits.length > 0) {
          const st = pinHits[0].object.userData.photostop as TourPhotostop | undefined;
          if (st) {
            this.callbacks.onPhotostopSelect?.(st);
            this.endDrag();
            return;
          }
        }
        const b = this.pickBuildingFast(e.clientX, e.clientY);
        if (b) {
          this.callbacks.onBuildingSelect?.(b);
        } else if (this.started && !this.overlook) {
          // Sunfall-inspired click-on-ground walk with ripple ring
          const gPt = this.pickGroundWalkPoint(e.clientX, e.clientY);
          if (gPt) {
            this.callbacks.onBuildingSelect?.(null);
            this.walkTarget = { x: gPt[0], z: gPt[2] };
            this.walkRipple?.trigger(gPt[0], gPt[1], gPt[2]);
            this.callbacks.onInteraction?.("walk");
          }
        } else {
          this.callbacks.onBuildingSelect?.(null);
        }
      }
      this.endDrag();
    }, sig);
    dom.addEventListener("pointercancel", () => this.endDrag(), sig);
    dom.addEventListener("contextmenu", (e) => e.preventDefault(), sig);

    dom.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (((e.buttons | this.heldButtons) & 2) !== 0) {
        this.speedScale = speedScaleFromWheel(this.speedScale, e.deltaMode ? e.deltaY * 33 : e.deltaY);
        this.callbacks.onSpeedScaleChange?.(this.speedScale);
      } else if (this.overlook) {
        this.overlookAlt = Math.max(OVERLOOK_MIN_ALT, Math.min(OVERLOOK_MAX_ALT, this.overlookAlt + e.deltaY * 0.08));
      } else {
        const dy = e.deltaMode ? e.deltaY * 33 : e.deltaY;
        if (e.ctrlKey) {
          // Ctrl + wheel, which is also what a trackpad pinch sends
          this.targetZoom = zoomFromWheelDelta(this.targetZoom, dy, true);
          this.callbacks.onInteraction?.("zoom");
        } else if (this.started) {
          const notches = Math.max(-1.2, Math.min(1.2, -dy / 100));
          const limit = WHEEL_STEP_M * 4;
          this.wheelTravel = Math.max(-limit, Math.min(limit, this.wheelTravel + notches * WHEEL_STEP_M));
          this.walkTarget = null;
        }
      }
    }, { passive: false, signal: this.abortCtrl.signal });

    window.addEventListener("keydown", (e) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      // Browser shortcuts such as Ctrl+S must not walk (macOS never sends their keyup)
      if (e.ctrlKey || e.metaKey || e.altKey || !isNavigationCode(e.code)) return;
      if (el?.closest("dialog")) return;
      // Space keeps activating a button reached with the keyboard
      if (e.code === "Space" && el?.closest("button, a, summary")) return;
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      this.keys.add(e.code);
    }, sig);
    window.addEventListener("keyup", (e) => {
      if (e.key === "Meta") this.keys.clear();
      else this.keys.delete(e.code);
    }, sig);
    dom.addEventListener("pointerleave", () => this.callbacks.onBuildingHover?.(null, 0, 0), sig);
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.endDrag();
    }, sig);
  }

  private endDrag() {
    this.dragging = false;
    this.heldButtons = 0;
  }

  private tiltBy(deg: number) {
    if (this.overlook) {
      this.targetOverlookPitchDeg = Math.max(-82, Math.min(42, this.targetOverlookPitchDeg + deg));
    } else {
      this.targetPitchDeg = Math.max(-78, Math.min(78, this.targetPitchDeg + deg));
    }
  }

  private changeHeight(metres: number) {
    if (this.overlook) {
      this.overlookAlt = Math.max(OVERLOOK_MIN_ALT, Math.min(OVERLOOK_MAX_ALT, this.overlookAlt + metres * 8));
    } else {
      this.eyeOffset = Math.max(EYE_OFFSET_MIN, Math.min(EYE_OFFSET_MAX, this.eyeOffset + metres));
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const rawFrameMs = now - this.lastTime;
    const dt = Math.min(0.1, Math.max(0.001, rawFrameMs / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    // Smooth startup fade-in + photographer auto-exposure adaptation (Sunfall `fn()`)
    this.sceneFade = this.prefersReducedMotion ? 1.0 : Math.min(1.0, this.sceneFade + dt * 1.45);
    this.currentExposure = dampExp(this.currentExposure, this.targetExposure, 1.65, dt);
    this.renderer.toneMappingExposure = this.currentExposure;

    if (!this.prefersReducedMotion) {
      this.waterMat.uniforms.uTime.value = this.elapsed;
      this.skyMat.uniforms.uTime.value = this.elapsed;
      this.foliageUniforms.uWindTime.value = this.elapsed;
      if (this.motes) {
        this.motes.material.uniforms.uTime.value = this.elapsed;
        this.motes.material.uniforms.uAnchor.value.set(this.px, this.eyeY, this.pz);
      }
      this.coastalFlock?.update(this.elapsed);
    }

    const updateSunPostUniforms = () => {
      if (!this.finishPass) return;
      this.grainSeed = (this.grainSeed + 1) % 4096;
      this.finishPass.uniforms.uSeed.value = this.grainSeed;
      this.finishPass.uniforms.uFade.value = this.sceneFade;
      this.sunProjVec.copy(this.camera.position).addScaledVector(this.sunDir, 2000);
      this.sunProjVec.project(this.camera);
      const fwd = this.camera.getWorldDirection(this.camFwdVec);
      const sunDot = Math.max(0, fwd.dot(this.sunDir));
      const baseShaft = TIME_PRESETS[this.timeOfDay].sunShaftStrength;
      this.finishPass.uniforms.uSunScreen.value.set(
        this.sunProjVec.x * 0.5 + 0.5,
        this.sunProjVec.y * 0.5 + 0.5
      );
      this.finishPass.uniforms.uSunShaftStrength.value =
        this.sunProjVec.z < 1 ? baseShaft * Math.pow(sunDot, 1.35) : 0;
    };

    if (!this.started && !this.dragging) {
      if (!this.prefersReducedMotion) this.autoOrbitAngle += dt * 0.075;
      const center = this.manifest.landmarks[0];
      const radius = 142;
      const cx = center.x + Math.sin(this.autoOrbitAngle) * radius;
      const cz = center.z + Math.cos(this.autoOrbitAngle) * radius;
      const cy = sampleDem(this.dem, center.x, center.z) + 52;
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(center.x, sampleDem(this.dem, center.x, center.z) + 12, center.z);
      updateSunPostUniforms();
      if (this.quality === "high" && this.composer) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
      return;
    }

    const step = dt / OVERLOOK_DURATION;
    if (this.overlookBlend < this.overlookTarget) {
      this.overlookBlend = Math.min(this.overlookTarget, this.overlookBlend + step);
    } else if (this.overlookBlend > this.overlookTarget) {
      this.overlookBlend = Math.max(this.overlookTarget, this.overlookBlend - step);
    }
    const lift = this.overlookBlend * this.overlookBlend * (3 - 2 * this.overlookBlend);

    // Keyboard look (side arrows, R/F) and height (Q/E)
    const input = readNavigationInput(this.keys);
    if (input.turn !== 0) this.targetYawDeg += input.turn * TURN_SPEED_DEG * dt;
    if (input.tilt !== 0) this.tiltBy(input.tilt * 56 * dt);
    if (input.turn !== 0 || input.tilt !== 0) this.callbacks.onInteraction?.("look");
    if (input.rise !== 0) this.changeHeight(input.rise * RISE_SPEED * input.speedMult * dt);

    // Smooth damped look (yaw/pitch)
    const yawDiff = shortestAngleDeltaDeg(this.yawDeg, this.targetYawDeg);
    this.yawDeg = this.prefersReducedMotion ? this.targetYawDeg : this.yawDeg + yawDiff * (1 - Math.exp(-dt * 26));
    if (Math.abs(shortestAngleDeltaDeg(this.yawDeg, this.targetYawDeg)) < 0.002) this.yawDeg = this.targetYawDeg;
    this.pitchDeg = this.prefersReducedMotion
      ? this.targetPitchDeg
      : dampExp(this.pitchDeg, this.targetPitchDeg, 26, dt);
    if (Math.abs(this.targetPitchDeg - this.pitchDeg) < 0.002) this.pitchDeg = this.targetPitchDeg;
    this.overlookPitchDeg = this.prefersReducedMotion
      ? this.targetOverlookPitchDeg
      : dampExp(this.overlookPitchDeg, this.targetOverlookPitchDeg, 26, dt);
    if (Math.abs(this.targetOverlookPitchDeg - this.overlookPitchDeg) < 0.002) {
      this.overlookPitchDeg = this.targetOverlookPitchDeg;
    }

    const yawRad = (this.yawDeg * Math.PI) / 180;
    const fwdX = Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const rightX = Math.cos(yawRad);
    const rightZ = Math.sin(yawRad);

    let mx = fwdX * input.forward + rightX * input.strafe;
    let mz = fwdZ * input.forward + rightZ * input.strafe;

    let targetVX = 0;
    let targetVZ = 0;
    if (input.forward !== 0 || input.strafe !== 0) {
      const len = Math.hypot(mx, mz);
      mx /= len;
      mz /= len;
      const speed = Math.min(
        MAX_MOVE_SPEED,
        WALK_SPEED * input.speedMult * this.speedScale * (1 + lift * 2.2)
      );
      targetVX = mx * speed;
      targetVZ = mz * speed;
      this.walkTarget = null;
      this.callbacks.onInteraction?.("walk");
    } else if (this.walkTarget && lift < 0.35) {
      const dx = this.walkTarget.x - this.px;
      const dz = this.walkTarget.z - this.pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.45) {
        this.walkTarget = null;
      } else {
        const speed = Math.min(CLICK_WALK_SPEED, 1.4 + dist * 1.45);
        targetVX = (dx / dist) * speed;
        targetVZ = (dz / dist) * speed;
        // Gently align gaze toward destination while not manually dragging
        if (!this.dragging && dist > 2.2) {
          const goalYaw = (Math.atan2(dx, -dz) * 180) / Math.PI;
          const dYaw = shortestAngleDeltaDeg(this.targetYawDeg, goalYaw);
          this.targetYawDeg += dYaw * Math.min(1, dt * 1.8);
        }
      }
    }

    // Relax optical zoom smoothly back toward 1.0 when walking (Sunfall `si()`)
    if ((mx !== 0 || mz !== 0 || this.walkTarget) && this.targetZoom > 1.02) {
      this.targetZoom = dampExp(this.targetZoom, 1.0, 2.4, dt);
    }
    this.zoom = this.prefersReducedMotion ? this.targetZoom : dampExp(this.zoom, this.targetZoom, 11, dt);

    // Exponentially damped velocity with wall sliding
    const nextVel = this.prefersReducedMotion
      ? { x: targetVX, z: targetVZ }
      : stepWalkVelocity({ x: this.velX, z: this.velZ }, targetVX, targetVZ, dt, 9.0);
    this.velX = nextVel.x;
    this.velZ = nextVel.z;

    // Queued wheel and pan travel is eased out over a few frames
    const ease = this.prefersReducedMotion ? 1 : 1 - Math.exp(-dt * 9);
    const wheelStep = this.wheelTravel * ease;
    const panStep = this.panTravel * ease;
    this.wheelTravel = Math.abs(this.wheelTravel) < 0.01 ? 0 : this.wheelTravel - wheelStep;
    this.panTravel = Math.abs(this.panTravel) < 0.01 ? 0 : this.panTravel - panStep;
    if (wheelStep !== 0) this.callbacks.onInteraction?.("walk");

    const stepX = this.velX * dt + fwdX * wheelStep + rightX * panStep;
    const stepZ = this.velZ * dt + fwdZ * wheelStep + rightZ * panStep;
    if (Math.hypot(stepX, stepZ) > 0.0002) {
      const [clampedX, clampedZ] = clampPointToTrustPoly(this.px + stepX, this.pz + stepZ, TRUSTED_ZONE_POLY, 2);
      if (lift > 0.35) {
        this.px = clampedX;
        this.pz = clampedZ;
      } else {
        const next = slideMove(
          this.px,
          this.pz,
          clampedX - this.px,
          clampedZ - this.pz,
          (x, z) => this.collides(x, z)
        );
        this.px = next.x;
        this.pz = next.z;
        if (next.blocked) {
          this.velX = 0;
          this.velZ = 0;
          this.wheelTravel = 0;
          this.panTravel = 0;
          this.walkTarget = null;
        }
      }
    }

    this.walkRipple?.update(dt, this.walkTarget !== null);

    // Adaptive pixel-ratio scaling during movement on slow GPUs (Sunfall `bi()`)
    if (this.quality === "high" && rawFrameMs < 200) {
      this.frameSamples.push(rawFrameMs);
      if (this.frameSamples.length >= 28) {
        const sorted = this.frameSamples.slice().sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length * 0.5)];
        this.frameSamples.length = 0;
        const nextDpr = computeAdaptivePixelScale(this.adaptiveDpr, median, this.baseDpr, 22.0);
        if (Math.abs(nextDpr - this.adaptiveDpr) > 0.08) {
          this.adaptiveDpr = nextDpr;
          this.renderer.setPixelRatio(this.adaptiveDpr);
        }
      }
    }

    const groundY = this.sampleWalkGroundY(this.px, this.pz);
    const desiredEyeY = 
      groundY + EYE_HEIGHT + this.eyeOffset * (1 - lift) + (this.overlookAlt - EYE_HEIGHT) * lift;
    if (!this.eyeInit || this.prefersReducedMotion) {
      this.eyeY = desiredEyeY;
      this.eyeInit = true;
    } else {
      this.eyeY = dampExp(this.eyeY, desiredEyeY, 9.5, dt);
    }
    this.camera.position.set(this.px, this.eyeY, this.pz);

    const effectivePitchDeg = this.pitchDeg * (1 - lift) + this.overlookPitchDeg * lift;
    const baseFov = WALK_FOV * (1 - lift) + 56 * lift;
    const effectiveFov = lift > 0.1 ? baseFov : baseFov / Math.max(0.8, this.zoom);
    if (Math.abs(this.camera.fov - effectiveFov) > 0.05) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.rotation.y = -yawRad;
    this.camera.rotation.x = (effectivePitchDeg * Math.PI) / 180;

    // Snap directional shadow camera every 5 m moved along sun direction
    if (Math.hypot(this.px - this.lastShadowSnapX, this.pz - this.lastShadowSnapZ) > 5) {
      const snapX = Math.round(this.px / 5) * 5;
      const snapZ = Math.round(this.pz / 5) * 5;
      this.lastShadowSnapX = snapX;
      this.lastShadowSnapZ = snapZ;
      this.sunLight.position.set(
        snapX + this.sunDir.x * 220,
        groundY + this.sunDir.y * 220,
        snapZ + this.sunDir.z * 220
      );
      this.sunLight.target.position.set(snapX, groundY, snapZ);
    }

    // Photostop pins bob (stopped under prefers-reduced-motion)
    if (!this.prefersReducedMotion) {
      for (let i = 0; i < this.stopPins.length; i++) {
        const p = this.stopPins[i];
        p.mesh.position.y = p.baseY + 4.4 + Math.sin(this.elapsed * 2.2 + i) * 0.35;
        p.mesh.rotation.y = this.elapsed * 1.1 + i;
        const sc = 0.92 + Math.sin(this.elapsed * 3.0 + i) * 0.12;
        p.ring.scale.set(sc, sc, sc);
      }
      for (const wm of this.waterMeshes) {
        wm.mesh.position.y = wm.baseY + Math.sin(this.elapsed * 1.1) * 0.04;
      }
    }

    // 65,536-bin CPU counting sort for visible EWA Gaussian splat layer(s)
    if (this.foliageSplatGroup.visible && this.foliageSplatLayer) {
      this.foliageSplatLayer.updateSort(this.camera);
    }
    if (this.citySplatGroup.visible && this.citySplatLayer) {
      this.citySplatLayer.updateSort(this.camera);
    }

    updateSunPostUniforms();
    if (this.quality === "high" && this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.emitPose(false);
  };

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.abortCtrl.abort();
    this.resizeObserver.disconnect();
    this.composer?.dispose();
    this.finishPass?.dispose();
    this.costanera?.dispose();
    this.motes?.dispose();
    this.coastalFlock?.dispose();
    this.walkRipple?.dispose();
    this.treeShadowTex?.dispose();
    this.shrubMat?.dispose();
    this.foliageSplatLayer?.dispose();
    this.citySplatLayer?.dispose();
    this.terrainOverlayMat?.dispose();
    this.sdfState?.field.dispose();
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.waterMat.dispose();
    this.envSkyMat.dispose();
    this.lampBulbMat.dispose();
    this.farLightsMat?.map?.dispose();
    this.farLightsMat?.dispose();

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.InstancedMesh) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
    for (const tex of this.overlayCache.values()) tex.dispose();
    this.mats.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
