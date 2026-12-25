declare module 'n8ao' {
  import type { Camera, Color, Material, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three'
  interface Quad { material: Material }
  export class N8AOPass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number)
    scene: Scene
    camera: Camera
    beautyRenderTarget: WebGLRenderTarget
    autoDetectTransparency: boolean
    bluenoise: Texture
    // internals, for freeing what the pass itself never does
    writeTargetInternal: WebGLRenderTarget; readTargetInternal: WebGLRenderTarget; accumulationRenderTarget: WebGLRenderTarget; depthDownsampleTarget: WebGLRenderTarget | null
    depthMipAtlas: { dispose(): void } | null
    effectShaderQuad: Quad; poissonBlurQuad: Quad; effectCompositerQuad: Quad; depthDownsampleQuad: Quad | null; accumulationQuad: Quad; copyQuad?: Quad
    configuration: {
      aoSamples: number; aoRadius: number; denoiseSamples: number; denoiseRadius: number; distanceFalloff: number; intensity: number; denoiseIterations: number
      renderMode: number; color: Color; gammaCorrection: boolean; halfRes: boolean; autoRenderBeauty: boolean; transparencyAware: boolean; accumulate: boolean
      biasOffset: number; biasMultiplier: number; screenSpaceRadius: boolean
    }
    setSize(w: number, h: number): void
    render(gl: WebGLRenderer, write: WebGLRenderTarget, read: WebGLRenderTarget | null, dt?: number, mask?: boolean): void
  }
}
