import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'
import { C, CLASS_ROWS, PART_COUNT } from './parts'
import type { CarAsset } from './carAsset'
import { blankTexture, noiseTexture, plateTexture, whiteTexture } from './textures'

/** Everything about one car the shaders need. Debris cut from a car shares these objects, so its paint and scratches match. */
export interface CarUniforms {
  [k: string]: THREE.IUniform
  uPaint: THREE.IUniform<THREE.Color>
  /** metalness, base roughness, flake strength, flop */
  uPaintFx: THREE.IUniform<THREE.Vector4>
  /** per part: x glow (lamp nits or disc °C), y wheel blur, z glass crack level, w unused */
  uPart: THREE.IUniform<Float32Array>
  /** per glass pane: crack centre xyz in rest space, level */
  uCrack: THREE.IUniform<Float32Array>
  /** the last few dents: contact point + depth, inward normal + radius. Trim and lining inside them is swallowed by the crush */
  uDentA: THREE.IUniform<Float32Array>
  uDentB: THREE.IUniform<Float32Array>
  uHub: THREE.IUniform<Float32Array>
  uHubR: THREE.IUniform<Float32Array>
  uBox: THREE.IUniform<Float32Array>
  uDamage: THREE.IUniform<THREE.Texture>
  /** x dirt, y water film, z airflow over the glass 0..1, w soot */
  uFilm: THREE.IUniform<THREE.Vector4>
  uLiveCube: THREE.IUniform<THREE.Texture | null>
  uLiveMix: THREE.IUniform<number>
  /** view to the rear for the mirrors, and which panes show it: centre + on, half size + where it aims */
  uRear: THREE.IUniform<THREE.Texture | null>
  uMirror: THREE.IUniform<Float32Array>
}

export function createCarUniforms(asset: CarAsset, id: string): CarUniforms {
  return {
    ...sharedUniforms,
    uMatA: { value: asset.tableA }, uMatB: { value: asset.tableB }, uNoise: { value: noiseTexture() }, uPlate: { value: asset.plateText ? whiteTexture() : plateTexture(id) },
    uTyreN: { value: asset.tyreNormal ?? blankTexture() }, uTyreK: { value: asset.tyreNormal ? 1 : 0 }, uScreen: { value: asset.screen ?? blankTexture() },
    uPaint: { value: new THREE.Color('#888') }, uPaintFx: { value: new THREE.Vector4(0.3, 0.42, 1, 0.4) },
    uPart: { value: new Float32Array(PART_COUNT * 4) }, uCrack: { value: new Float32Array(16) }, uDentA: { value: new Float32Array(16) }, uDentB: { value: new Float32Array(16) },
    uHub: { value: new Float32Array(asset.hubs.flatMap((h) => [h.x, h.y, h.z, h.width])) }, uHubR: { value: new Float32Array(asset.hubs.flatMap((h) => [h.radius, h.rimRadius, 0, 0])) },
    uBox: { value: new Float32Array([asset.min.x, asset.min.y, asset.min.z, asset.max.x - asset.min.x, asset.max.y - asset.min.y, asset.max.z - asset.min.z]) },
    uDamage: { value: blankTexture() }, uFilm: { value: new THREE.Vector4() }, uLiveCube: { value: null }, uLiveMix: { value: 0 },
    uRear: { value: null }, uMirror: { value: new Float32Array(asset.mirrors.flatMap((m, i) => [m[0], m[1], m[2], 0, m[3], m[4], m[5], i === 0 ? 1 : i === 1 ? -1 : 0])) },
  }
}

/** Solid colours stay solid, darker saturated ones get more metallic, whites turn pearl. */
export function setPaint(u: CarUniforms, css: string) {
  const c = u.uPaint.value.set(css), l = c.r * 0.21 + c.g * 0.72 + c.b * 0.07, hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl)
  const white = l > 0.5 && hsl.s < 0.35
  u.uPaintFx.value.set(white ? 0.08 : l < 0.06 ? 0.55 : 0.38, white ? 0.5 : 0.4, white ? 0.35 : 1, white ? 0.12 : 0.5)
}

const VERT_PARS = /* glsl */ `
attribute vec3 aRest; attribute vec3 aRestN; attribute vec4 aInfo; attribute vec4 aDmg;
uniform vec4 uPart[${PART_COUNT}];
varying vec3 vRest; varying vec3 vRestN; varying vec4 vDmg; varying vec4 vPart; varying float vAo; varying vec2 vUvCar; varying float vWorldY;
flat varying ivec2 vId;
`
/** One rigid bone per vertex: a quarter of the texture fetches of the stock four-bone path. */
const SKIN_BASE = /* glsl */ `
#ifdef USE_SKINNING
  mat4 boneMatX = getBoneMatrix( skinIndex.x );
#endif
vRest = aRest; vRestN = aRestN; vDmg = aDmg; vId = ivec2( int( aInfo.x + 0.5 ), int( aInfo.y + 0.5 ) ); vAo = aInfo.z / 255.0; vPart = uPart[ vId.y ]; vUvCar = uv;
`
const SKIN_NORMAL = /* glsl */ `
#ifdef USE_SKINNING
  objectNormal = ( boneMatX * vec4( objectNormal, 0.0 ) ).xyz;
#endif
`
const SKIN_POS = /* glsl */ `
#ifdef USE_SKINNING
  transformed = ( boneMatX * vec4( transformed, 1.0 ) ).xyz;
#endif
`

// Shadows are drawn with three's own depth material. Cars are the only skinned things here, so its chunks can take the short way as well.
THREE.ShaderChunk.skinbase_vertex = '#ifdef USE_SKINNING\n  mat4 boneMatX = getBoneMatrix( skinIndex.x );\n#endif'
THREE.ShaderChunk.skinning_vertex = SKIN_POS
THREE.ShaderChunk.skinnormal_vertex = SKIN_NORMAL

const FRAG_PARS = /* glsl */ `
uniform vec4 uMatA[${CLASS_ROWS}]; uniform vec4 uMatB[${CLASS_ROWS}];
uniform vec3 uPaint; uniform vec4 uPaintFx; uniform vec4 uCrack[4]; uniform vec4 uDentA[4]; uniform vec4 uDentB[4]; uniform vec4 uHub[4]; uniform vec4 uHubR[4]; uniform float uBox[6];
uniform sampler2D uNoise; uniform sampler2D uDamage; uniform sampler2D uPlate; uniform sampler2D uTyreN; uniform sampler2D uScreen; uniform float uTyreK;
uniform vec4 uFilm; uniform float uTime; uniform float uRain; uniform float uWetness; uniform float uNight;
#ifdef CAR_LIVE
uniform samplerCube uLiveCube; uniform float uLiveMix; uniform sampler2D uRear; uniform vec4 uMirror[6];
#endif
varying vec3 vRest; varying vec3 vRestN; varying vec4 vDmg; varying vec4 vPart; varying float vAo; varying vec2 vUvCar;
flat varying ivec2 vId;

vec3 hash33( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * vec3( .1031, .1030, .0973 ) ); q += dot( q, q.yxz + 33.33 ); return fract( ( q.xxy + q.yzz ) * q.zyx ); }
float hash21( vec2 p ) { return hash33( p ).x; }

/** box projection of the rest pose, so patterns stick to the metal while it bends */
vec2 boxUv( vec3 p, vec3 n ) { vec3 a = abs( n ); return a.y > a.x && a.y > a.z ? p.xz : a.x > a.z ? p.zy : p.xy; }

/** damage atlas: top 34 %, left, right, then front and rear side by side, 22 % each */
vec2 atlasUv( vec3 p, vec3 n ) {
  vec3 q = clamp( ( p - vec3( uBox[0], uBox[1], uBox[2] ) ) / vec3( uBox[3], uBox[4], uBox[5] ), 0.003, 0.997 ), a = abs( n );
  if ( a.y > a.x && a.y > a.z ) return vec2( q.z, 0.66 + q.x * 0.34 );
  if ( a.x > a.z ) return vec2( q.z, ( n.x > 0.0 ? 0.44 : 0.22 ) + q.y * 0.22 );
  return vec2( q.x * 0.5 + ( n.z > 0.0 ? 0.0 : 0.5 ), q.y * 0.22 );
}
/** tilt a view-space normal by the screen-space gradient of a height in metres */
vec3 bump( vec3 n, float h, float k ) {
  vec3 sx = dFdx( -vViewPosition ), sy = dFdy( -vViewPosition ), r1 = cross( sy, n ), r2 = cross( n, sx );
  float det = dot( sx, r1 );
  vec3 g = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
  return normalize( max( abs( det ), 1e-14 ) * n - k * g );
}
/** x,y normal offset, z coverage. Beads that sit still plus runners pushed by gravity and airflow. */
vec3 raindrops( vec2 uv, float amount, vec2 flow ) {
  vec3 o = vec3( 0.0 );
  vec2 g = uv * 95.0, id = floor( g ), f = fract( g ) - 0.5; vec3 h = hash33( id );
  float life = fract( uTime * ( 0.05 + h.z * 0.12 ) + h.x ), r = 0.36 * h.y * smoothstep( 0.0, 0.1, life ) * smoothstep( 1.0, 0.7, life ) * step( 1.0 - amount, h.z );
  vec2 d = f - ( h.xy - 0.5 ) * 0.5; float m = smoothstep( r, r * 0.6, length( d ) ) * step( 0.02, r );
  o += vec3( d / max( r, 0.05 ) * m, m );
  float fl = length( flow );
  if ( fl > 0.01 ) {
    vec2 dir = flow / fl, q = vec2( dot( uv, vec2( -dir.y, dir.x ) ), dot( uv, dir ) );
    float col = floor( q.x * 28.0 ); vec3 c = hash33( vec2( col, 7.0 ) );
    q.x += sin( q.y * 40.0 + c.x * 6.28 ) * 0.004;
    float y = q.y * ( 3.0 + c.y * 3.0 ) - uTime * fl * ( 0.6 + c.z ) + c.x * 9.0, cy = fract( y ), cx = fract( q.x * 28.0 ) - 0.5;
    float on = step( 1.0 - amount * 0.6, hash21( vec2( col, floor( y ) ) ) ), w = 0.1 * smoothstep( 0.0, 0.9, cy );
    float m2 = on * smoothstep( w, w * 0.4, abs( cx ) ) * smoothstep( 0.0, 0.3, cy ) * smoothstep( 1.0, 0.94, cy );
    o += vec3( ( cx / max( w, 0.02 ) ) * m2, 0.25 * m2, m2 );
  }
  o.z = min( o.z, 1.0 );
  return o;
}
`

const OPAQUE_SURFACE = /* glsl */ `
int cls = vId.x, part = vId.y;
bool lining = cls == ${C.Interior} || cls == ${C.Alcantara} || cls == ${C.Underbody}, trim = part <= 5 && ( cls == ${C.Grille} || cls == ${C.Carbon} || cls == ${C.Chrome} );
if ( lining || trim ) for ( int i = 0; i < 4; i ++ ) if ( uDentA[ i ].w > 0.03 && ( lining || abs( uDentB[ i ].x ) > 0.7 ) ) {
  // coarse linings do not follow the skin, so whatever the skin has been pushed through goes
  vec3 e = vRest - uDentA[ i ].xyz; float u = dot( e, uDentB[ i ].xyz ), r = length( e - uDentB[ i ].xyz * u );
  if ( u < uDentA[ i ].w * ( 1.0 - smoothstep( uDentB[ i ].w * 0.5, uDentB[ i ].w * 1.35, r ) ) + 0.06 && r < uDentB[ i ].w * 1.3 && ( lining || u > 0.05 ) ) discard;
}
vec4 mA = uMatA[ cls ], mB = uMatB[ cls ];
vec3 cBase = mA.rgb, cEmit = vec3( 0.0 );
float cMetal = mA.a, cRough = mB.x, cCoat = mB.y, cCoatR = mB.z, cFlake = 0.0, cBump = 0.0, cBumpAll = 0.0;
vec3 restN = normalize( vRestN );
vec2 bUv = boxUv( vRest, restN );
float px = max( length( dFdx( bUv ) ), length( dFdy( bUv ) ) );
bool wheel = part >= ${30} && part <= ${33};
bool skin = cls == ${C.Paint} || cls == ${C.Carbon} || ( cls <= ${C.Grille} && ! wheel && cls >= ${C.Underbody} ) || cls == ${C.Plate} || ( cls == ${C.Chrome} && ! wheel );
vec4 n1 = texture2D( uNoise, bUv * 0.9 ), n2 = texture2D( uNoise, bUv * 4.3 );

if ( cls == ${C.Paint} ) {
  float nv = saturate( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
  cBase = uPaint * mix( 1.0, 0.55 + 0.55 * nv, uPaintFx.w );
  cMetal = uPaintFx.x; cRough = uPaintFx.y; cFlake = uPaintFx.z;
} else if ( cls == ${C.Carbon} ) {
  // 2×2 twill: tows alternate direction, which shows as alternating sheen
  vec2 w = bUv * 210.0; vec2 iw = floor( w ), fw = fract( w ) - 0.5; float over = mod( iw.x + iw.y, 4.0 ) < 2.0 ? 1.0 : 0.0;
  float fade = smoothstep( 0.0045, 0.0012, px );
  float tow = mix( cos( fw.y * 3.1 ), cos( fw.x * 3.1 ), over );
  cBase *= mix( 1.0, 0.55 + 1.3 * tow * ( 0.6 + 0.8 * over ), fade ); cRough = mix( 0.42, 0.3 + 0.22 * over, fade ); cMetal = 0.25;
} else if ( cls == ${C.Plate} ) {
  cBase = texture2D( uPlate, vUvCar ).rgb;
} else if ( cls == ${C.Interior} || cls == ${C.Alcantara} ) {
  cBase *= 0.75 + 0.5 * n2.g; cBump = n2.g * ( cls == ${C.Alcantara} ? 0.0004 : 0.0002 );
  // footwell and dash lighting: just enough to read the cabin at night
  cEmit = cBase * vec3( 0.5, 0.62, 0.8 ) * 0.25 * uNight * smoothstep( 0.25, 0.75, vRest.y / uBox[4] );
} else if ( cls == ${C.Screen} ) {
  cEmit = texture2D( uScreen, vUvCar ).rgb * mix( 1.6, 0.55, uNight );
}
if ( wheel ) {
  int wi = part - 30; vec3 rel = vRest - uHub[ wi ].xyz; float r = length( rel.yz ) / uHubR[ wi ].x, ang = atan( rel.z, rel.y ), side = rel.x / uHub[ wi ].w;
  if ( cls == ${C.Rubber} ) {
    float tread = smoothstep( 0.93, 0.965, r ) * step( abs( side ), 0.46 ), near = smoothstep( 0.02, 0.004, px ) * ( 1.0 - vPart.y );
    float rib = smoothstep( 0.055, 0.035, abs( abs( side ) - 0.17 ) ) + smoothstep( 0.3, 0.42, abs( fract( ang * 11.14 + abs( side ) * 2.2 ) - 0.5 ) ) * step( 0.2, abs( side ) );
    cBase *= mix( 1.0, 0.25, saturate( rib ) * tread * near * ( 1.0 - uTyreK ) );
    cBase *= 0.9 + 0.35 * n2.r; cRough -= 0.1 * ( 1.0 - tread ) * smoothstep( 0.7, 0.9, r );
    float ring = smoothstep( 0.006, 0.002, abs( r - 0.83 ) ) + smoothstep( 0.006, 0.002, abs( r - 0.9 ) );
    cBase += 0.012 * ring * ( 1.0 - tread );
  } else if ( cls == ${C.Disc} ) {
    float t = vPart.x, rd = length( rel.yz );
    float hole = smoothstep( 0.42, 0.3, length( vec2( fract( ang * 7.64 + rd * 22.0 ) - 0.5, ( fract( rd * 34.0 ) - 0.5 ) ) ) * 1.6 ) * ( 1.0 - vPart.y );
    cBase *= ( 0.8 + 0.4 * texture2D( uNoise, vec2( rd * 9.0, 0.3 ) ).g ) * mix( 1.0, 0.25, hole );
    // black-body ramp: first visible red near 480 °C, orange by 750
    float h = smoothstep( 430.0, 900.0, t ); cEmit = vec3( 1.0, 0.09 + 0.3 * h * h, 0.012 + 0.05 * h * h ) * h * h * 2.0 * ( 1.0 - 0.7 * hole ) * ( 0.45 + 0.9 * texture2D( uNoise, vec2( rd * 7.0, 0.7 ) ).g );
  } else {
    // dither the spokes away while the smeared disc fades in
    float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    if ( cls == ${C.Rim} && length( rel.yz ) < uHubR[ wi ].y * 0.9 && ign < vPart.y * 1.02 ) discard;
  }
}
if ( cls >= ${C.LightHead} && cls <= ${C.LightIndicator} ) {
  float g = vPart.x;
  vec3 tint = cls == ${C.LightHead} ? vec3( 1.0, 0.93, 0.82 ) : cls == ${C.LightReverse} ? vec3( 1.0, 0.97, 0.92 ) : cls == ${C.LightIndicator} ? vec3( 1.0, 0.36, 0.02 ) : vec3( 1.0, 0.03, 0.02 );
  cEmit = tint * g;
  if ( vPart.z > 0.5 ) { cBase = mix( cBase * 0.25, vec3( 0.03 ), n2.b ); cRough = 0.6; cCoat = 0.2; cEmit = vec3( 0.0 ); cBump = n2.b * 0.004; }
}

// crumpled sheet: folds from the crease texture, paint cracking off the sharpest ridges
float crumple = vDmg.x;
if ( crumple > 0.004 ) {
  float fold = ( 1.0 - n1.b ) * 0.011 + ( n1.r - 0.5 ) * 0.016 + ( 1.0 - n2.b ) * 0.0009;
  cBumpAll = fold * crumple;
}
if ( skin ) {
  vec4 dm = texture2D( uDamage, atlasUv( vRest, restN ) );
  float grain = texture2D( uNoise, bUv * 23.0 ).g;
  float crack = smoothstep( 0.55, 1.0, crumple ) * ( 0.75 * smoothstep( 0.045 + px * 2.0, 0.012, n1.b ) * smoothstep( 0.5, 0.62, n2.r ) + smoothstep( 0.66, 0.78, n2.r * 0.6 + grain * 0.4 + 0.08 * crumple ) );
  float primer = saturate( smoothstep( 0.24, 0.6, dm.r + ( grain - 0.5 ) * 0.35 ) + crack ), metalX = saturate( smoothstep( 0.32, 0.62, dm.g + ( grain - 0.5 ) * 0.4 ) + crack * smoothstep( 0.5, 0.7, n2.g ) );
  if ( cls == ${C.Paint} ) {
    cBase = mix( cBase, vec3( 0.3, 0.3, 0.29 ), primer ); cBase = mix( cBase, vec3( 0.42, 0.41, 0.4 ), metalX );
    cMetal = mix( mix( cMetal, 0.0, primer ), 0.95, metalX ); cRough = mix( mix( cRough, 0.62, primer ), 0.34 + 0.3 * grain, metalX );
    cCoat *= 1.0 - max( primer, metalX ); cFlake *= 1.0 - max( primer, metalX );
  } else { cBase = mix( cBase, vec3( 0.09 ), primer * 0.7 ); cCoat *= 1.0 - primer; cRough = mix( cRough, 0.75, primer ); }
  cBump += -0.0006 * dm.r;
  // hairline scratches in the clear coat and transferred black from whatever we hit
  cCoatR += 0.28 * saturate( dm.r * 1.6 ); cBase = mix( cBase, vec3( 0.025 ), saturate( dm.b * ( 0.2 + 0.9 * n2.r ) ) * 0.7 ); cCoat *= 1.0 - 0.7 * dm.b;
  cBase = mix( cBase, vec3( 0.01 ), saturate( uFilm.w * 1.5 * smoothstep( 0.2, 0.8, n1.r + uFilm.w * 0.5 ) ) ); 
}
if ( cls != ${C.LightHead} && cls != ${C.Interior} && cls != ${C.Alcantara} ) {
  // road film: heaviest low down and behind the wheels, broken up by noise
  float low = 1.0 - smoothstep( 0.05, 0.75, ( vRest.y - uBox[1] ) / uBox[4] + ( n1.r - 0.5 ) * 0.5 ), tail = smoothstep( -0.1, -0.5, ( vRest.z - uBox[2] ) / uBox[5] - 0.62 );
  float up = saturate( restN.y ) * 0.35, dirt = saturate( uFilm.x * ( low * 1.25 + tail * 0.35 + up + ( wheel ? 0.5 : 0.0 ) ) * ( 0.45 + 1.1 * n2.r ) );
  dirt = min( dirt, 0.88 );
  vec3 mud = mix( vec3( 0.12, 0.098, 0.075 ), vec3( 0.045, 0.036, 0.027 ), uFilm.y );
  cBase = mix( cBase, mud, dirt ); cRough = mix( cRough, mix( 0.92, 0.5, uFilm.y ), dirt ); cCoat *= 1.0 - dirt * ( 1.0 - 0.4 * uFilm.y ); cMetal *= 1.0 - dirt;
  if ( ! skin || cls == ${C.Underbody} ) { cBase *= mix( 1.0, 0.7, uFilm.y ); cRough = mix( cRough, cRough * 0.55, uFilm.y ); }
}
diffuseColor.rgb = cBase;
`
const OPAQUE_NORMAL = /* glsl */ `
if ( ! gl_FrontFacing && cls <= ${C.Carbon} ) { diffuseColor.rgb = vec3( 0.02 ); metalnessFactor = 0.0; roughnessFactor = 0.8; cCoat = 0.0; cFlake = 0.0; }
normal = bump( normal, cBumpAll + cBump, 1.0 );
if ( cls == ${C.Rubber} && uTyreK > 0.5 ) {
  vec3 dp1 = dFdx( vViewPosition ), dp2 = dFdy( vViewPosition ); vec2 du1 = dFdx( vUvCar ), du2 = dFdy( vUvCar );
  vec3 t2 = cross( dp2, normal ), t1 = cross( normal, dp1 ), T = t2 * du1.x + t1 * du2.x, B = t2 * du1.y + t1 * du2.y;
  vec3 tn = texture2D( uTyreN, vUvCar ).xyz * 2.0 - 1.0; tn.xy *= 1.0 - vPart.y;
  normal = normalize( ( T * -tn.x + B * -tn.y ) * inversesqrt( max( max( dot( T, T ), dot( B, B ) ), 1e-20 ) ) + normal * tn.z );
}
vec3 coatN = normal;
#ifdef CAR_RAIN
if ( uFilm.y > 0.02 && cCoat > 0.1 && px < 0.012 ) {
  vec3 dr = raindrops( bUv * 0.9, uFilm.y * 0.7, vec2( 0.0 ) );
  coatN = bump( normal, dr.z * 0.0011, smoothstep( 0.012, 0.004, px ) );
}
#endif
if ( cFlake > 0.0 ) {
  // flakes stay ~1.5 px wide and calm down with distance: glitter in the garage, a satin sheen from across the street
  float cell = max( px * 1.5, 0.0011 ), lod = log2( cell / 0.0011 ), l0 = floor( lod ), s = 1.0 / ( 0.0011 * exp2( l0 ) );
  vec3 fl = mix( hash33( floor( bUv * s ) ), hash33( floor( bUv * s * 0.5 ) + 17.0 ), lod - l0 ) * 2.0 - 1.0;
  normal = normalize( normal + fl * 0.09 * cFlake * exp( -max( lod, 0.0 ) * 0.9 ) );
}
`
const OPAQUE_MATERIAL = /* glsl */ `
#include <lights_physical_fragment>
material.clearcoat = saturate( cCoat ); material.clearcoatRoughness = clamp( cCoatR + geometryRoughness, 0.045, 1.0 );
`

const GLASS_SURFACE = /* glsl */ `
int cls = vId.x, part = vId.y;
vec3 restN = normalize( vRestN ), cBase = uMatA[ cls ].rgb, cEmit = vec3( 0.0 );
vec2 bUv = boxUv( vRest, restN );
float px = max( length( dFdx( bUv ) ), length( dFdy( bUv ) ) );
float cMetal = uMatA[ cls ].a, cRough = uMatB[ cls ].x, cAlpha = cls == ${C.LightLens} ? 0.06 : 0.42, cFres = 1.0;
vec3 cTilt = vec3( 0.0 ); float cDrop = 0.0, cCrack = 0.0;
if ( cls == ${C.RimBlur} ) {
  cAlpha = pow( vUvCar.x, 0.75 ) * vPart.y; cFres = 0.0;
  cBase *= 1.05 + 0.5 * texture2D( uNoise, vec2( vUvCar.y * 3.0, 0.5 ) ).r;
  if ( cAlpha < 0.01 ) discard;
} else if ( cls == ${C.Glass} ) {
  // the upper edge of a windscreen carries a darker sun band
  if ( part == 14 ) cAlpha = 0.3 + 0.35 * smoothstep( 0.86, 0.97, ( vRest.y - uBox[1] ) / uBox[4] );
  if ( part >= 14 && part <= 17 ) {
    vec4 ck = uCrack[ part - 14 ];
    if ( ck.w > 0.01 ) {
      vec3 e = vRest - ck.xyz; vec2 q = part < 16 ? vec2( e.x, length( e.yz ) * sign( e.y ) ) : vec2( e.z, e.y );
      float r = length( q ), reach = 0.12 + ck.w * 1.5, a = atan( q.y, q.x ), wob = texture2D( uNoise, q * 1.3 ).r - 0.5;
      float an = a * 2.55 + wob * ( 0.5 + 2.0 * r ), ai = floor( an ), af = abs( fract( an ) - 0.5 );
      // radial cracks thin out with distance, rings appear only close to the blow
      float width = 0.0016 + px * 0.7, live = step( r, reach * ( 0.35 + 0.65 * hash21( vec2( mod( ai, 16.0 ), 3.0 ) ) ) );
      float radial = live * smoothstep( width, width * 0.3, ( 0.5 - af ) / 2.55 * r );
      float lr = log( r * 16.0 + 1.0 ) * 3.2 + ( hash21( vec2( mod( ai, 16.0 ), 9.0 ) ) - 0.5 ) * 0.9, rf = abs( fract( lr ) - 0.5 );
      float ring = step( r, reach * 0.5 ) * step( 0.35, hash21( vec2( mod( ai, 16.0 ), floor( lr ) + 21.0 ) ) ) * smoothstep( width, width * 0.3, ( 0.5 - rf ) * ( r + 0.06 ) / 3.2 );
      float crush = smoothstep( 0.05 + 0.05 * ck.w, 0.0, r ) * ( 0.5 + 0.5 * n_crush( q ) );
      cCrack = saturate( max( max( radial, ring ), crush ) );
      cTilt = ( hash33( vec2( mod( ai, 16.0 ), floor( lr ) ) ) - 0.5 ) * 0.16 * step( r, reach ) * ck.w;
    }
  }
}
#ifdef CAR_RAIN
if ( cls != ${C.RimBlur} && uFilm.y > 0.02 && px < 0.02 ) {
  vec2 flow = part == 14 ? vec2( 0.0, mix( -0.25, 1.6, uFilm.z ) ) : part >= 16 && part <= 17 ? vec2( mix( 0.0, -1.8, uFilm.z ), -0.3 ) : vec2( 0.0, -0.25 );
  vec2 gUv = part == 14 || part == 15 ? vec2( vRest.x, length( vec2( vRest.y, vRest.z ) - vec2( 0.4, 0.4 ) ) * ( part == 14 ? -1.0 : 1.0 ) ) : bUv;
  vec3 dr = raindrops( gUv, uFilm.y * ( part == 14 ? 0.6 : 0.85 ), flow ) * smoothstep( 0.02, 0.006, px );
  cTilt += vec3( dr.xy * 0.55, 0.0 ); cDrop = dr.z;
}
#endif
float dirtG = saturate( uFilm.x * 0.5 * texture2D( uNoise, bUv * 3.0 ).r );
cBase = mix( cBase, vec3( 0.1, 0.085, 0.065 ), dirtG ); cRough += dirtG * 0.5; if ( cls != ${C.RimBlur} ) cAlpha = mix( cAlpha, 0.75, dirtG * 0.7 );
diffuseColor.rgb = mix( cBase, vec3( 0.75 ), cCrack );
cRough = mix( cRough, 0.35, cCrack );
`
const GLASS_NORMAL = /* glsl */ `
if ( cTilt != vec3( 0.0 ) ) normal = normalize( normal + ( viewMatrix * vec4( cTilt.x, cTilt.y, cTilt.z, 0.0 ) ).xyz );
`
/** Premultiplied output: reflections add at full strength, only the tint blocks what is behind the pane. */
const GLASS_OUTPUT = /* glsl */ `
float gF = cFres * ( 0.04 + 0.96 * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 ) );
if ( cls == ${C.RimBlur} ) { gl_FragColor = vec4( outgoingLight * cAlpha, cAlpha ); }
else {
  float inside = gl_FrontFacing ? 1.0 : 0.35, a = saturate( max( cAlpha, max( gF, cCrack * 0.85 ) ) );
  vec3 col = totalSpecular * inside + totalDiffuse * a;
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  if ( cDrop > 0.0 ) { vec3 thru = getIBLRadiance( -normalize( vViewPosition ), normalize( normal * 0.4 + normalize( vViewPosition ) ), 0.12 ); col += thru * cDrop * 0.2; a = max( a, cDrop * 0.24 ); }
  #endif
  gl_FragColor = vec4( col, a );
}
`

const LIVE = /* glsl */ `
#include <lights_fragment_maps>
#ifdef CAR_LIVE
if ( uLiveMix > 0.0 ) {
  vec3 lr = inverseTransformDirection( reflect( -geometryViewDir, geometryClearcoatNormal ), viewMatrix ), br = inverseTransformDirection( reflect( -geometryViewDir, geometryNormal ), viewMatrix );
  #ifdef USE_CLEARCOAT
  clearcoatRadiance = mix( clearcoatRadiance, textureLod( uLiveCube, lr, material.clearcoatRoughness * 6.0 ).rgb, uLiveMix );
  #endif
  radiance = mix( radiance, textureLod( uLiveCube, br, material.roughness * 8.0 ).rgb, uLiveMix * ( 1.0 - smoothstep( 0.12, 0.45, material.roughness ) ) );
}
if ( cls == ${C.Chrome} ) for ( int i = 0; i < 3; i ++ ) if ( uMirror[ i * 2 ].w > 0.5 ) {
  // looking into a pane, its outer edge shows what is further out: the picture is laid over the glass, not traced
  vec3 q = ( vRest - uMirror[ i * 2 ].xyz ) / ( uMirror[ i * 2 + 1 ].xyz + 0.004 );
  if ( max( abs( q.x ), max( abs( q.y ), abs( q.z ) ) ) > 1.05 || vRestN.z > -0.4 ) continue;
  float side = uMirror[ i * 2 + 1 ].w;
  vec2 at = side == 0.0 ? vec2( 0.5 + 0.27 * q.x, 0.5 + 0.40 * q.y ) : vec2( 0.5 + 0.27 * side + 0.2 * q.x, 0.46 + 0.42 * q.y );
  radiance = textureLod( uRear, at, 0.0 ).rgb * 1.15;
}
#endif
`

export interface CarMaterialOptions { live?: boolean; rain?: boolean }

export function createCarMaterials(u: CarUniforms, o: CarMaterialOptions = {}) {
  const defines: Record<string, string> = {}
  if (o.live) defines.CAR_LIVE = ''
  if (o.rain) defines.CAR_RAIN = ''
  const patchVertex = (s: string) => VERT_PARS + s
    .replace('#include <skinbase_vertex>', SKIN_BASE).replace('#include <skinnormal_vertex>', SKIN_NORMAL).replace('#include <skinning_vertex>', SKIN_POS)
  const opaque = new THREE.MeshPhysicalMaterial({ clearcoat: 1, side: THREE.DoubleSide })
  opaque.shadowSide = THREE.FrontSide
  opaque.defines = { ...opaque.defines, ...defines }
  opaque.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u)
    s.vertexShader = patchVertex(s.vertexShader)
    s.fragmentShader = s.fragmentShader
      .replace('#include <clearcoat_pars_fragment>', '#include <clearcoat_pars_fragment>\n' + FRAG_PARS)
      .replace('#include <color_fragment>', OPAQUE_SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;')
      .replace('#include <normal_fragment_maps>', OPAQUE_NORMAL)
      .replace('#include <clearcoat_normal_fragment_begin>', 'vec3 clearcoatNormal = coatN;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = cEmit;')
      .replace('#include <lights_physical_fragment>', OPAQUE_MATERIAL)
      .replace('#include <lights_fragment_maps>', LIVE)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vAo; reflectedLight.indirectSpecular *= vAo * vAo; reflectedLight.directDiffuse *= 0.4 + 0.6 * vAo; clearcoatSpecularIndirect *= smoothstep( 0.15, 0.8, vAo );')
  }
  opaque.customProgramCacheKey = () => `car-opaque-${o.live ? 1 : 0}${o.rain ? 1 : 0}`

  const glass = new THREE.MeshPhysicalMaterial({ transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true })
  glass.defines = { ...glass.defines, ...defines }
  glass.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u)
    s.vertexShader = patchVertex(s.vertexShader)
    s.fragmentShader = s.fragmentShader
      .replace('#include <clearcoat_pars_fragment>', '#include <clearcoat_pars_fragment>\n' + FRAG_PARS + 'float n_crush( vec2 q ) { return texture2D( uNoise, q * 9.0 ).g; }')
      .replace('#include <color_fragment>', GLASS_SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;')
      .replace('#include <normal_fragment_maps>', GLASS_NORMAL)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = cEmit;')
      .replace('#include <lights_fragment_maps>', LIVE)
      .replace('#include <opaque_fragment>', GLASS_OUTPUT)
      .replace('#include <premultiplied_alpha_fragment>', '')
  }
  glass.customProgramCacheKey = () => `car-glass-${o.live ? 1 : 0}${o.rain ? 1 : 0}`
  return { opaque, glass }
}
