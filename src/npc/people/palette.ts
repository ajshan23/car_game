const PALETTE = {
  skin: ['#d9ad8d', '#cd9873', '#bb825c', '#a16a46', '#815136', '#5f3b27', '#452b1d', '#dfb79c'],
  hair: ['#1a1512', '#2b1e16', '#47301f', '#6b4a2c', '#a07a48', '#c9a86a', '#8d8a86', '#7a2f1a', '#101014'],
  top: ['#c3c4c0', '#22262c', '#d0cdc5', '#7c2a2c', '#2c4a72', '#3f6552', '#b98a3c', '#6c7683', '#a9a396', '#2b2f36', '#4a4560', '#a85a45', '#d8c3a2', '#3b5566', '#78865f', '#8f4a62', '#8c96a0', '#b4babf', '#56606b'],
  team: ['#d9571c', '#6d9a2c', '#b3202c', '#cfd1ce', '#d09c20', '#2a63a0'],
  bottom: ['#26324a', '#1c1f26', '#3b4a63', '#6d6455', '#8b8577', '#40413f', '#54616e', '#2f2a26'],
}
/** Unpacks a colour, and keeps hair believable for the skin it grows on: colours are drawn independently, but blond on dark skin is rare. */
export const COLOR_GLSL = /* glsl */ `
vec3 unpackColor(float c) { vec3 s = vec3(floor(c / 65536.0), mod(floor(c / 256.0), 256.0), mod(c, 256.0)) / 255.0; return pow(s, vec3(2.2)); }
vec3 hairFor(vec3 hair, vec3 skin, float seed) {
  float fair = smoothstep(0.12, 0.34, dot(skin, vec3(0.3, 0.5, 0.2))), grey = 1.0 - smoothstep(0.02, 0.08, max(hair.r, max(hair.g, hair.b)) - min(hair.r, min(hair.g, hair.b)));
  return fract(seed * 47.3) < 0.05 ? hair : mix(min(hair, vec3(0.035, 0.02, 0.014)), hair, max(fair, grey));
}
`
/**
 * In the shade the sky lights a person from every side alike, which flattens anybody into a paper cut-out. Real ambient light comes from above
 * and is swallowed by folds, armpits and the space between the legs, so the baked occlusion and the way a surface faces both count here,
 * and cloth keeps only a little of the sheen. Expects \`normal\` in view space; replaces three's aomap_fragment.
 */
export const ambientGLSL = (occlusion: string, sheen: string) => /* glsl */ `
{
  float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) * 0.5 + 0.5, occ = ${occlusion};
  reflectedLight.indirectDiffuse *= mix(0.4, 1.12, up * up * (3.0 - 2.0 * up)) * occ;
  reflectedLight.indirectSpecular *= occ * occ * (${sheen});
}`
/** Colours travel as one float each: 24-bit sRGB fits a float exactly. */
export const COLORS = Object.fromEntries(Object.entries(PALETTE).map(([k, list]) => [k, list.map((h) => parseInt(h.slice(1), 16))])) as Record<keyof typeof PALETTE, number[]>
