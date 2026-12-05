import { useId } from 'react'
import './monitor.css'

const outputs = ['3840 × 2160', '1080 × 1920', '3840 × 2160']
const ridges = [
  [190,182,174,181,160,169,149,154,124,141,151,146,162,154,140,151,132,142,145,131,153,149,160,154,167],
  [202,195,186,197,164,179,156,162,145,164,176,168,184,179,173,165,146,155,167,158,177,183,177,193,189],
  [172,165,180,158,128,141,106,119,145,150,171,166,183,174,166,180,159,165,151,166,173,160,179,168,183],
  [216,203,186,191,173,179,158,166,185,176,197,205,186,193,175,182,158,165,140,153,133,145,164,154,175],
  [247,233,216,226,209,221,199,211,219,237,226,246,236,227,217,225,199,207,187,198,181,194,206,199,215],
]

// Each ridge is a continuous surface. Both mesh directions use the same
// projection, so the contour lines stay attached to the folds of the mountain.
function point(layer: number, x: number, depth: number) {
  const heights = ridges[layer]
  const pos = Math.max(0, Math.min(23.999, x / 30))
  const i = Math.floor(pos), f = pos - i
  const crest = heights[i] + (heights[i + 1] - heights[i]) * f
    + 1.8 * Math.sin(x * .19 + layer) + 1.1 * Math.cos(x * .39)
  const shift = Math.sin(x * .018 + layer * 1.4) * 29 - 12
  return `${(x + depth * shift).toFixed(1)},${(crest + depth * (119 + 21 * Math.sin(x * .027 + layer)) + 5 * Math.sin(depth * 7 + x * .027) * depth).toFixed(1)}`
}

const surfaces = ridges.map((_, layer) => {
  const contour = (d: number) => 'M' + Array.from({ length: 193 }, (_, i) => point(layer, i * 4 - 24, d)).join(' ')
  const crest = contour(0)
  return {
    fill: crest + ' L755,355 L-35,355 Z',
    crest,
    contours: Array.from({ length: 25 }, (_, i) => contour(((i + 1) / 25) ** 1.44)).join(' '),
    cross: Array.from({ length: 98 }, (_, i) => 'M' + Array.from({ length: 10 }, (_, j) => point(layer, i * 8 - 24, j / 9)).join(' ')).join(' '),
  }
})

const waveform = Array.from({ length: 233 }, (_, i) => {
  const envelope = .15 + .85 * Math.abs(Math.sin(i * .037) * Math.cos(i * .095))
  const height = 1 + 8.5 * envelope * (.25 + .75 * Math.abs(Math.sin(i * 5.19 + .2)))
  return `M${i * 3},${(10 - height).toFixed(2)}v${(height * 2).toFixed(2)}`
}).join(' ')

function Landscape({ id }: { id: string }) {
  const ink = ['#19191c','#1c191c','#1d1b20','#251a1c','#29191b']
  const pen = ['#625052','#695657','#917a76','#c66f58','#ed8569']
  return <svg className="mpmon-land" viewBox="0 0 720 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id={`${id}sky`} cx="70%" cy="59%" r="80%">
        <stop stopColor="#613a30"/><stop offset=".44" stopColor="#33262a"/><stop offset="1" stopColor="#151519"/>
      </radialGradient>
      <linearGradient id={`${id}sun`} x2="0" y2="1">
        <stop stopColor="#ffba84"/><stop offset=".45" stopColor="#fc8a64"/><stop offset="1" stopColor="#c95443"/>
      </linearGradient>
      <pattern id={`${id}stripe`} width="144" height="6" patternUnits="userSpaceOnUse"><path d="M0 0H144V4.4H0Z" fill="white"/></pattern>
      <mask id={`${id}disc`}><circle cx="505" cy="111" r="44" fill={`url(#${id}stripe)`}/><path d="M461 110a44 44 0 0 1 88 0Z" fill="white"/></mask>
      <filter id={`${id}glow`} x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="17"/></filter>
      <pattern id={`${id}grain`} width="7" height="9" patternUnits="userSpaceOnUse"><path d="M1 1h.65m4 5h.65" stroke="#fdd5a9" strokeWidth=".7"/></pattern>
    </defs>
    <path d="M0 0H720V300H0Z" fill={`url(#${id}sky)`}/>
    <circle cx="505" cy="111" r="47" fill="#ed7452" opacity=".23" filter={`url(#${id}glow)`}/>
    <rect x="458" y="65" width="93" height="93" fill={`url(#${id}sun)`} mask={`url(#${id}disc)`}/>
    <g fill="#e1cbc4" opacity=".4">{Array.from({ length: 48 }, (_, i) => <circle key={i} cx={(i * 317 + 41) % 720} cy={(i * i * 53 + 19) % 144} r={i % 7 === 0 ? .9 : .5}/>)}</g>
    {surfaces.map((s, i) => <g key={i} strokeLinejoin="round">
      <path d={s.fill} fill={ink[i]}/>
      <path d={s.cross} fill="none" stroke={pen[i]} strokeWidth=".55" opacity={i === 4 ? .35 : .23}/>
      <path d={s.contours} fill="none" stroke={pen[i]} strokeWidth=".76" opacity={i > 2 ? .82 : .54}/>
      <path d={s.crest} fill="none" stroke={pen[i]} strokeWidth="1.05"/>
    </g>)}
    <rect width="720" height="300" fill={`url(#${id}grain)`} opacity=".13"/>
  </svg>
}

export default function Monitor({ preset }: { preset: number }) {
  const id = 'mpmon' + useId().replace(/:/g, '')
  return <figure className="mpmon" aria-label="Program monitor preview of a wireframe mountain range at sunset">
    <figcaption className="mpmon-bar">
      <span className="mpmon-title"><i aria-hidden="true"/>PROGRAM MONITOR</span>
      <span className="mpmon-online"><i/>OUTPUT ONLINE</span>
    </figcaption>
    <div className="mpmon-screen">
      <Landscape id={id}/>
      <div className="mpmon-frame" aria-hidden="true"><i/><i/><i/><i/></div>
      <span className="mpmon-shot">CAM 01 <b>/</b> LANDSCAPE</span>
      <span className="mpmon-tc">TC&nbsp; 00:00:12:08</span>
      <span className="mpmon-cross" aria-hidden="true">+</span>
      <span className="mpmon-meta">{outputs[preset] ?? outputs[0]} <b>/</b> 24 FPS</span>
    </div>
    <div className="mpmon-edit" aria-hidden="true">
      <div className="mpmon-seq"><span>SEQUENCE 01</span><span>00:00:30:00</span></div>
      <div className="mpmon-tracks">
        <div className="mpmon-labels"><span>TC</span><span>V1</span><span>A1</span></div>
        <div className="mpmon-lanes">
          <div className="mpmon-scale"><span>00:00</span><span>00:10</span><span>00:20</span><span>00:30</span></div>
          <div className="mpmon-film"><i/><i/><i/><i/></div>
          <svg className="mpmon-wave" viewBox="0 0 700 20" preserveAspectRatio="none"><path d={waveform} stroke="currentColor" strokeWidth="1.6"/></svg>
          <i className="mpmon-playhead"/>
        </div>
      </div>
    </div>
  </figure>
}
