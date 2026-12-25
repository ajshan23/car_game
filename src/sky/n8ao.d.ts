declare module 'n8ao' {
  import type { Camera, Color, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three'
  export class N8AOPass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number)
    scene: Scene
    camera: Camera
    beautyRenderTarget: WebGLRenderTarget
    autoDetectTransparency: boolean
    bluenoise: Texture
    configuration: {
      aoSamples: number; aoRadius: number; denoiseSamples: number; denoiseRadius: number; distanceFalloff: number; intensity: number; denoiseIterations: number
      renderMode: number; color: Color; gammaCorrection: boolean; halfRes: boolean; autoRenderBeauty: boolean; transparencyAware: boolean; accumulate: boolean
      biasOffset: number; biasMultiplier: number; screenSpaceRadius: boolean
    }
    setSize(w: number, h: number): void
    render(gl: WebGLRenderer, write: WebGLRenderTarget, read: WebGLRenderTarget | null, dt?: number, mask?: boolean): void
    dispose(): void
  }
}
