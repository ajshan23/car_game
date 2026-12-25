/** Shader for everything behind the world: scattered light, sun, moon, stars, Milky Way, clouds and the haze line. */
import * as THREE from 'three'
import { SKYVIEW_GLSL } from './atmosphere'
import { FOG_GLSL, fogUniforms } from './chunks'
import { CLOUD_LOOKUP_GLSL, type Clouds } from './clouds'
import { IGN_GLSL } from './fullscreen'

export type DomeUniforms = ReturnType<typeof domeUniforms>
export function domeUniforms(clouds: Clouds) {
  return {
    ...fogUniforms, ...clouds.lookup,
    uSkyView: { value: null as THREE.Texture | null }, uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Color() },
    uMoon: { value: new THREE.Vector3(0, 1, 0) }, uMoonDisc: { value: new THREE.Color() },
    /** irradiance and ambient radiance at cloud height; w of the first fades clouds in */
    uCloudSun: { value: new THREE.Vector4() }, uCloudAmb: { value: new THREE.Vector3() },
    /** e-folding distance of clouds into the haze, m */
    uCloudHaze: { value: 24000 },
    uStars: { value: 0 }, uStarRot: { value: new THREE.Matrix4() }, uGlow: { value: new THREE.Color() },
    /** strike direction, brightness of the clouds around it */
    uBolt: { value: new THREE.Vector4(0, 0, 1, 0) },
    uGround: { value: new THREE.Color() }, uSkyTint: { value: new THREE.Color(1, 1, 1) }, uNoise: { value: null as THREE.Texture | null }, uPixel: { value: 0.001 },
  }
}

const VERT = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`
/** For the reflection cube the dome is drawn like any mesh, by cameras at the origin. */
const FRAG = /* glsl */ `
precision highp float; precision highp sampler3D;
in vec3 vDir; layout(location = 0) out vec4 outColor;
uniform sampler2D uSkyView; uniform sampler3D uNoise; uniform float uTime, uStars, uPixel, uCloudHaze;
uniform vec3 uSun, uSunDisc, uMoon, uMoonDisc, uCloudAmb, uGlow, uGround, uSkyTint; uniform vec4 uCloudSun, uBolt; uniform mat4 uStarRot;
uniform vec4 uAtmAmb, uAtmSun, uAtmDir, uAtmDen, uAtmBank;
${SKYVIEW_GLSL}
${FOG_GLSL}
${CLOUD_LOOKUP_GLSL}
${IGN_GLSL}
uvec3 pcg(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 h3(ivec3 c) { return vec3(pcg(uvec3(c + 4096))) / 4294967295.0; }
/** One star per cell of a cube-mapped grid, few of them bright: magnitudes follow a power law as real counts do. */
vec3 starLayer(vec3 d, float cells, float density, float gain) {
  vec3 a = abs(d); int face; vec2 uv;
  if (a.x > a.y && a.x > a.z) { face = d.x > 0.0 ? 0 : 1; uv = d.yz / a.x; } else if (a.y > a.z) { face = d.y > 0.0 ? 2 : 3; uv = d.xz / a.y; } else { face = d.z > 0.0 ? 4 : 5; uv = d.xy / a.z; }
  vec2 g = uv * cells; ivec2 id = ivec2(floor(g)); vec3 r = h3(ivec3(id, face + int(cells) * 7));
  if (r.z > density) return vec3(0.0);
  vec3 q = h3(ivec3(id, face + 91 + int(cells)));
  float px = uPixel * cells, dist = length(g - vec2(id) - 0.25 - 0.5 * r.xy), sz = max(px * 0.75, 0.02);
  float m = pow(q.x, 9.0) * 6.0 + 0.10 + 0.25 * q.x * q.x;
  float tw = 1.0 + 0.35 * sin(uTime * (3.0 + 5.0 * q.y) + q.z * 40.0) * smoothstep(0.7, 0.1, d.y + 0.3);
  vec3 tint = mix(vec3(1.0, 0.78, 0.58), vec3(0.66, 0.8, 1.0), smoothstep(0.1, 0.8, q.y));
  return tint * m * tw * gain * exp(-dist * dist / (sz * sz) * 1.6);
}
vec3 nightSky(vec3 d) {
  vec3 s = mat3(uStarRot) * d, pole = normalize(vec3(0.45, 0.34, -0.82));
  float lat = dot(s, pole); vec3 q = s * 0.9;
  float n1 = textureLod(uNoise, q * 0.42 + 0.2, 0.0).b, n2 = textureLod(uNoise, q * 1.3 + 0.6, 0.0).b, n3 = textureLod(uNoise, q * 3.7, 0.0).b;
  float band = exp(-lat * lat * 22.0), core = band * (0.6 + 0.8 * max(0.0, dot(s, normalize(cross(pole, vec3(0.3, 1.0, 0.2))))));
  float dust = smoothstep(0.42, 0.66, n1 * 0.45 + n2 * 0.4 + n3 * 0.15 + 0.16 * exp(-lat * lat * 260.0));
  vec3 mw = mix(vec3(0.62, 0.7, 1.0), vec3(1.0, 0.82, 0.62), core * 0.7) * core * (0.45 + 0.9 * n2) * mix(1.0, 0.16, dust);
  vec3 stars = starLayer(s, 30.0, 0.17, 1.15) + starLayer(s.zxy, 92.0, 0.07 + 0.22 * band, 0.34) + starLayer(s.yzx, 230.0, 0.05 + 0.6 * band * (1.0 - 0.8 * dust), 0.12);
  return stars * 0.17 + mw * 0.03;
}
float crater(vec2 p) {
  float n = textureLod(uNoise, vec3(p * 0.16 + 0.37, 0.42), 0.0).b, m = textureLod(uNoise, vec3(p * 0.55 + 0.11, 0.7), 0.0).b;
  return mix(1.0, 0.42, smoothstep(0.47, 0.6, n)) * (0.82 + 0.36 * m);
}
void main() {
  vec3 d = normalize(vDir);
  vec3 up = vec3(d.x, max(d.y, 0.0), d.z);
  vec4 sv = textureLod(uSkyView, skyUv(normalize(up)), 0.0); sv.rgb *= uSkyTint;
  vec3 sky = sv.rgb + uGlow * exp(-max(d.y, 0.0) * 5.0);
  vec4 c = vec4(0.0, 0.0, 1.0, 1.0);
  if (uCloudSun.w > 0.0 && d.y > -0.02) { c = clouds(normalize(vec3(d.x, max(d.y, 0.0015), d.z))); c = mix(vec4(0.0, 0.0, 1.0, 1.0), c, uCloudSun.w); }
  #ifndef ENV
    float vis = smoothstep(-0.02, 0.05, d.y);
    if (uStars > 0.0) sky += nightSky(d) * uStars * vis * vis;
    float cm = dot(d, uMoon);
    if (cm > 0.99985 && uMoonDisc.r > 0.0) {
      // the moon is drawn half a degree wide and lit by where the sun really is
      vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), uMoon)), u = cross(uMoon, r);
      vec2 p = vec2(dot(d, r), dot(d, u)) / 0.0078; float rr = dot(p, p);
      if (rr < 1.0) {
        vec3 n = r * p.x + u * p.y - uMoon * sqrt(1.0 - rr);
        float lit = smoothstep(-0.02, 0.35, dot(n, uSun));
        sky = mix(sky, sky * 0.6 + uMoonDisc * lit * crater(p), smoothstep(1.0, 0.94, rr));
      }
    }
    float cs = dot(d, uSun);
    if (cs > 0.9995) {
      float x = acos(min(cs, 1.0)) / 0.0062, limb = sqrt(max(0.0, 1.0 - x * x));
      sky += uSunDisc * (0.35 + 0.65 * limb) * smoothstep(1.0, 0.9, x) * smoothstep(-0.006, 0.004, d.y);
    }
  #endif
  vec3 lit = uCloudSun.rgb * c.r + (uCloudAmb + uGlow * 1.6) * c.g;
  float strike = uBolt.w * exp(-3.2 * acos(clamp(dot(normalize(vec3(d.x, 0.35 * d.y, d.z)), uBolt.xyz), -1.0, 1.0)));
  lit += vec3(0.62, 0.7, 1.0) * strike * (0.25 + c.g * c.g);
  // distant cloud dissolves into the air in front of it
  float air = exp(-c.b * ${(52000).toFixed(1)} / uCloudHaze);
  vec3 col = sky * c.a + lit * air + sv.rgb * (1.0 - c.a) * (1.0 - air);
  // same haze and fog as the ground gets, so the horizon has no seam
  float s = min(3000.0 / max(abs(d.y), 0.02), 60000.0);
  vec2 od = atmDepth(cameraPosition.y, vec3(d.x, max(d.y, 0.0), d.z), s);
  float hz = 1.0 - exp(-od.x * 0.55 - od.y);
  col = mix(col, atmInscatter(normalize(up)), d.y > 0.0 ? hz : 1.0);
  #ifdef ENV
    // below the horizon reflections see lit ground, not sky
    col = mix(uGround, col, smoothstep(-0.10, 0.01, d.y));
    // and part of the sky's blue has met a façade on its way
    col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 0.84);
  #else
    col += (ign(gl_FragCoord.xy, 0.0) - 0.5) * col * 0.012;
  #endif
  outColor = vec4(min(col, vec3(4000.0)), 1.0);
}`

export function createDome(u: DomeUniforms) {
  const make = (env: boolean) => new THREE.ShaderMaterial({
    name: env ? 'SkyEnvironment' : 'SkyDome', glslVersion: THREE.GLSL3, uniforms: u, vertexShader: VERT, fragmentShader: FRAG, defines: env ? { ENV: 1 } : {},
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  })
  const geometry = new THREE.IcosahedronGeometry(1, 3)
  const dome = new THREE.Mesh(geometry, make(false))
  dome.name = 'sky'
  dome.frustumCulled = false
  // after everything opaque, so covered sky costs nothing
  dome.renderOrder = 1000
  dome.matrixAutoUpdate = false
  const env = new THREE.Mesh(geometry, make(true))
  env.frustumCulled = false
  return { dome, env, dispose() { geometry.dispose(); dome.material.dispose(); env.material.dispose() } }
}
