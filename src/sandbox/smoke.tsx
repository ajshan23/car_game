import { Stage } from './Stage'
export default function Smoke() { return <Stage plain><mesh castShadow position={[0, 1, 0]}><boxGeometry args={[2, 2, 2]} /><meshStandardMaterial color="#ff5a00" /></mesh><mesh receiveShadow rotation-x={-Math.PI / 2}><planeGeometry args={[40, 40]} /><meshStandardMaterial color="#555" /></mesh></Stage> }
