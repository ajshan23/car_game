import * as THREE from 'three'
import { useGame } from '@/core/store'
import type { VehicleState } from '@/core/types'

/**
 * Live instruments for the car being driven: the modelled display artwork with rev band, gear and speed drawn over it.
 * Positions follow `tex_screen` in blender/cars/kit.py (1024 × 512, tachometer centred at 256, 285).
 */
const CX = 256, CY = 285, BACK = 'rgb(16,18,21)'
const rad = (rpm: number) => ((-122 + (244 * Math.min(rpm, 9000)) / 9000 - 90) * Math.PI) / 180

export class Cluster {
  private readonly canvas = document.createElement('canvas')
  private readonly ctx: CanvasRenderingContext2D
  readonly texture: THREE.CanvasTexture
  private last = ''
  private wait = 0
  constructor(source: THREE.Texture) {
    const img = source.image as CanvasImageSource & { width: number; height: number }
    this.canvas.width = 1024; this.canvas.height = 512
    this.ctx = this.canvas.getContext('2d')!
    this.ctx.drawImage(img, 0, 0, 1024, 512)
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.flipY = source.flipY; this.texture.colorSpace = source.colorSpace; this.texture.wrapS = source.wrapS; this.texture.wrapT = source.wrapT; this.texture.anisotropy = 8
  }
  /** Redraws at most 20 times a second, and only when something readable changed. */
  update(v: VehicleState, dt: number) {
    this.wait -= dt
    if (this.wait > 0) return
    this.wait = 0.05
    const mph = useGame.getState().units === 'mph', speed = Math.round(Math.abs(v.speed) * (mph ? 2.23694 : 3.6)), gear = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear), rpm = Math.round(v.rpm / 60) * 60
    const key = `${speed}|${gear}|${rpm}|${v.limiter}`
    if (key === this.last) return
    this.last = key
    const x = this.ctx, hot = v.rpm > v.spec.engine.redline * 0.94
    x.fillStyle = BACK; x.beginPath(); x.arc(CX, CY, 138, 0, Math.PI * 2); x.fill()
    x.lineWidth = 25; x.strokeStyle = 'rgb(44,49,57)'; x.beginPath(); x.arc(CX, CY, 196, rad(0), rad(9000)); x.stroke()
    x.strokeStyle = hot ? '#ff2a1a' : '#ff9a2e'; x.beginPath(); x.arc(CX, CY, 196, rad(0), rad(v.rpm)); x.stroke()
    x.lineWidth = 7; x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(CX + Math.cos(rad(v.rpm)) * 176, CY + Math.sin(rad(v.rpm)) * 176); x.lineTo(CX + Math.cos(rad(v.rpm)) * 214, CY + Math.sin(rad(v.rpm)) * 214); x.stroke()
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = hot ? '#ff4a34' : '#fff'
    x.font = '700 150px "Archivo Variable", Arial'; x.fillText(gear, CX, CY - 32)
    x.fillStyle = '#d7dde6'; x.font = '600 74px "B612 Mono", Menlo, monospace'; x.fillText(String(speed), CX, CY + 82)
    x.fillStyle = '#7d8794'; x.font = '500 24px "Archivo Variable", Arial'; x.fillText(mph ? 'mph' : 'km/h', CX, CY + 128)
    this.texture.needsUpdate = true
  }
  dispose() { this.texture.dispose() }
}
