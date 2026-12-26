/**
 * Global extensions to three's built-in materials, so every outdoor surface gets the same sun, haze and lamps without
 * its owner doing anything:
 *  - three stabilised shadow cascades behind one sun light
 *  - cloud shadows drifting over the ground
 *  - physically shaped height fog and haze whose colour is the sky's own colour in that direction
 *  - a baked light field for all street lamps, so the city is lit beyond the few real point lights
 * The chunks are patched when this module loads, before any material compiles. Scenes without the sky rig
 * (benches with a single light, custom shaders that only include the fog chunks) fall back to three's behaviour.
 */
import * as THREE from 'three'

const v4 = () => ({ value: new THREE.Vector4() })
/** Shared by reference with every material: update here, seen everywhere. */
export const fogUniforms = {
  /** rgb in-scatter away from the sun, w = 1 when the sky rig is running */
  uAtmAmb: v4(),
  /** rgb in-scatter lobe around the sun, w = its anisotropy */
  uAtmSun: v4(),
  /** towards the sun or moon */
  uAtmDir: v4(),
  /** haze extinction, 1/scale height, fog extinction, 1/scale height */
  uAtmDen: v4(),
  /** wind-advected fog bank phase xy, bank strength, unused */
  uAtmBank: v4(),
}
export const surfaceUniforms = {
  uCloudShadow: { value: null as THREE.Texture | null },
  /** 1/extent, drift since the map was drawn xz, strength */
  uCloudShadowP: v4(),
  uLampField: { value: null as THREE.Texture | null },
  /** rgb lamp colour × intensity, w = 1/extent */
  uLampFieldP: v4(),
  /** frame index for temporally varying noise, 0 when nothing averages it */
  uShadowFrame: { value: 0 },
}

export const FOG_GLSL = /* glsl */ `
float atmHg(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5); }
vec3 atmInscatter(vec3 dir) { return uAtmAmb.rgb + uAtmSun.rgb * atmHg(dot(dir, uAtmDir.xyz), uAtmSun.w); }
float atmLayer(float y0, float dy, float s, float invH) {
  float k = dy * invH, x = k * s;
  float f = abs(x) < 1e-3 ? s * (1.0 - 0.5 * x) : (1.0 - exp(-clamp(x, -30.0, 30.0))) / k;
  return exp(-max(y0, 0.0) * invH) * f;
}
/** optical depth from height y0 along dir for s metres */
vec2 atmDepth(float y0, vec3 dir, float s) {
  return vec2(uAtmDen.x * atmLayer(y0, dir.y, s, uAtmDen.y), uAtmDen.z * atmLayer(y0, dir.y, s, uAtmDen.w));
}
vec3 atmApply(vec3 col, float y0, vec3 dir, float s, vec3 end) {
  vec2 od = atmDepth(y0, dir, s);
  if (uAtmBank.z > 0.0) {
    vec2 q = end.xz * 0.021 + uAtmBank.xy;
    float n = sin(q.x + 1.7 * sin(q.y * 0.71)) * sin(q.y * 1.13 + 1.3 * sin(q.x * 0.59)) + 0.5 * sin(q.x * 2.3 + q.y * 1.9);
    od.y *= 1.0 + uAtmBank.z * n * exp(-max(end.y, 0.0) * 0.12);
  }
  // haze is mostly molecules and fine dust, so it takes the blue out first
  vec3 T = exp(-od.x * vec3(0.72, 0.95, 1.4) - od.y);
  return col * T + atmInscatter(dir) * (1.0 - T);
}`
const FOG_UNIFORMS = 'uniform vec4 uAtmAmb, uAtmSun, uAtmDir, uAtmDen, uAtmBank;'

const C = THREE.ShaderChunk as Record<string, string>
function patch(name: string, find: string | RegExp, replace: string) {
  const out = C[name].replace(find, replace)
  if (out === C[name]) throw new Error(`three's ${name} chunk changed: cannot attach the sky rig`)
  C[name] = out
}

let installed = false
export function installChunks() {
  if (installed) return
  installed = true

  C.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif`
  C.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif`
  C.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogRay;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  ${FOG_UNIFORMS}
  ${FOG_GLSL}
#endif`
  C.fog_fragment = `
#ifdef USE_FOG
  if ( uAtmAmb.w > 0.5 ) {
    float atmS = length( vFogRay );
    gl_FragColor.rgb = atmApply( gl_FragColor.rgb, cameraPosition.y, vFogRay / max( atmS, 1e-3 ), atmS, cameraPosition + vFogRay );
  } else {
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  }
#endif`

  C.shadowmap_pars_fragment += `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 3
  #define SUN_CASCADES
  uniform float uShadowFrame;
  float sunPcf( sampler2DShadow map, vec2 size, float bias, float radius, vec3 c, float phi ) {
    float s = 0.0;
    vec2 r = radius / size;
    for ( int i = 0; i < 6; i ++ ) s += texture( map, vec3( c.xy + vogelDiskSample( i, 6, phi ) * r, c.z + bias ) );
    return s / 6.0;
  }
  float sunEdge( vec3 c ) { vec2 e = abs( c.xy - 0.5 ) * 2.0; return max( e.x, e.y ); }
  /** Finest cascade that contains the point; the seam is dithered over the outer rim. */
  float sunShadow() {
    float n = interleavedGradientNoise( gl_FragCoord.xy + 5.588238 * uShadowFrame ), phi = n * PI2;
    float d = 1.0 - 0.14 * fract( n * 7.31 + 0.5 );
    vec3 c = vDirectionalShadowCoord[ 0 ].xyz;
    if ( sunEdge( c ) < d && c.z < 1.0 ) return sunPcf( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, c, phi );
    c = vDirectionalShadowCoord[ 1 ].xyz;
    if ( sunEdge( c ) < d && c.z < 1.0 ) return sunPcf( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, c, phi );
    c = vDirectionalShadowCoord[ 2 ].xyz;
    if ( sunEdge( c ) < 1.0 && c.z < 1.0 ) return sunPcf( directionalShadowMap[ 2 ], directionalLightShadows[ 2 ].shadowMapSize, directionalLightShadows[ 2 ].shadowBias, directionalLightShadows[ 2 ].shadowRadius, c, phi );
    return 1.0;
  }
#elif defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 2
  // Phones: one map around the car and one of the whole place. No noise, because nothing averages it there, and few lookups:
  // the hardware blends four texels in each.
  #define SUN_CASCADES
  float sunShadow() {
    vec3 c = vDirectionalShadowCoord[ 0 ].xyz; vec2 e = abs( c.xy - 0.5 ) * 2.0; float rim = max( e.x, e.y ), near = 1.0, far = 1.0;
    float k = c.z < 1.0 ? smoothstep( 1.0, 0.86, rim ) : 0.0;
    if ( k > 0.0 ) {
      vec2 t = directionalLightShadows[ 0 ].shadowRadius / directionalLightShadows[ 0 ].shadowMapSize; float z = c.z + directionalLightShadows[ 0 ].shadowBias;
      near = 0.25 * ( texture( directionalShadowMap[ 0 ], vec3( c.xy + t * vec2( -0.75, -0.25 ), z ) ) + texture( directionalShadowMap[ 0 ], vec3( c.xy + t * vec2( 0.25, -0.75 ), z ) )
        + texture( directionalShadowMap[ 0 ], vec3( c.xy + t * vec2( 0.75, 0.25 ), z ) ) + texture( directionalShadowMap[ 0 ], vec3( c.xy + t * vec2( -0.25, 0.75 ), z ) ) );
    }
    if ( k < 1.0 ) {
      c = vDirectionalShadowCoord[ 1 ].xyz; e = abs( c.xy - 0.5 );
      if ( max( e.x, e.y ) < 0.5 && c.z < 1.0 ) far = texture( directionalShadowMap[ 1 ], vec3( c.xy, c.z + directionalLightShadows[ 1 ].shadowBias ) );
    }
    return mix( far, near, k );
  }
#endif`

  C.lights_pars_begin += `
#ifdef STANDARD
  uniform sampler2D uCloudShadow, uLampField;
  uniform vec4 uCloudShadowP, uLampFieldP;
  float cloudShadow( vec3 wp, vec3 toSun ) {
    vec2 g = wp.xz - toSun.xz * ( wp.y / max( toSun.y, 0.06 ) );
    vec2 uv = ( g + uCloudShadowP.yz ) * uCloudShadowP.x + 0.5;
    return mix( 1.0, texture2D( uCloudShadow, uv ).r, uCloudShadowP.w );
  }
  /** Light arriving from every street lamp, baked top-down. Fades above the lamp heads. */
  vec3 lampField( vec3 wp, vec3 n ) {
    float f = texture2D( uLampField, wp.xz * uLampFieldP.w + 0.5 ).r;
    return uLampFieldP.rgb * f * ( 0.45 + 0.55 * max( n.y, 0.0 ) ) * smoothstep( 11.0, 4.5, wp.y );
  }
#endif`

  const wp = '( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz'
  patch('lights_fragment_begin', '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', `
#if NUM_DIR_LIGHTS > 0 && NUM_DIR_LIGHTS <= 3 && defined( RE_Direct ) && defined( STANDARD )
  // the sky rig: one sun, its cascades are the other lights
  getDirectionalLightInfo( directionalLights[ 0 ], directLight );
  if ( uCloudShadowP.x > 0.0 ) directLight.color *= cloudShadow( ${wp}, transformDirectionByInverseViewMatrix( directLight.direction, viewMatrix ) );
  #ifdef SUN_CASCADES
    if ( receiveShadow ) directLight.color *= sunShadow();
  #elif defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 1
    if ( receiveShadow ) directLight.color *= getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
  #endif
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#elif defined( SUN_CASCADES ) && defined( RE_Direct )
  getDirectionalLightInfo( directionalLights[ 0 ], directLight );
  if ( receiveShadow ) directLight.color *= sunShadow();
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#elif ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`)
  // A pooled lamp that is off, or out of reach, costs a comparison instead of a BRDF.
  // Point and spot lights in a real loop that skips what is dark or out of reach. three unrolls it, and sixteen inlined
  // BRDFs cost every pixel in the city over a millisecond, by day too. Pooled lamps are marked by a decay just under 2:
  // the baked field already carries most of their diffuse light.
  patch('lights_fragment_begin', '#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', `
#if ( NUM_POINT_LIGHTS > 0 ) && NUM_POINT_LIGHT_SHADOWS == 0 && defined( RE_Direct )
  for ( int li = 0; li < NUM_POINT_LIGHTS; li ++ ) {
    if ( pointLights[ li ].color.r + pointLights[ li ].color.b <= 0.0 ) continue;
    vec3 lv = pointLights[ li ].position - geometryPosition; float lr = pointLights[ li ].distance;
    if ( lr > 0.0 && dot( lv, lv ) > lr * lr ) continue;
    getPointLightInfo( pointLights[ li ], geometryPosition, directLight );
    vec3 lampBefore = reflectedLight.directDiffuse;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    if ( lr > 0.0 && pointLights[ li ].decay > 1.98 && pointLights[ li ].decay < 1.995 ) reflectedLight.directDiffuse = mix( lampBefore, reflectedLight.directDiffuse, 0.3 );
  }
#elif ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )`)
  // headlamps carry a beam pattern and stay in the unrolled loop; at least skip them where they do not shine
  patch('lights_fragment_begin', /(SpotLight spotLight;[\s\S]*?)(RE_Direct\()/, '$1if ( directLight.visible ) $2')
  patch('lights_fragment_begin', '#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )', `
#if ( NUM_SPOT_LIGHTS > 0 ) && NUM_SPOT_LIGHT_COORDS == 0 && defined( RE_Direct )
  for ( int li = 0; li < NUM_SPOT_LIGHTS; li ++ ) {
    if ( spotLights[ li ].color.r + spotLights[ li ].color.b <= 0.0 ) continue;
    getSpotLightInfo( spotLights[ li ], geometryPosition, directLight );
    if ( directLight.visible ) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#elif ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )`)
  patch('lights_fragment_begin', 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );', `vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#ifdef STANDARD
		if ( uLampFieldP.r > 0.0 ) irradiance += lampField( ${wp}, transformNormalByInverseViewMatrix( geometryNormal, viewMatrix ) );
	#endif`)

  // Built-in materials clone their uniforms when they compile. Hand each clone the live objects.
  const utils = THREE.UniformsUtils as { clone: (u: any) => any }
  const clone = utils.clone
  utils.clone = (u) => {
    const d = clone(u)
    if (d.fogColor) Object.assign(d, fogUniforms)
    if (d.directionalLights) Object.assign(d, surfaceUniforms)
    return d
  }
}
installChunks()
