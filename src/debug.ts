import * as THREE from 'three'
import { events } from '@/core/events'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import * as highway from '@/world/highway/layout'
import * as layout from '@/world/layout'
/** Console and test handle: window.__apex */
Object.assign(window, { __apex: { runtime, store: useGame, events, clock, physics, layout, highway, THREE } })
