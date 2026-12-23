/**
 * @license three.js r187 (MIT License, https://threejs.org)
 * 同时使用同协议模块：OrbitControls、RoundedBoxGeometry、BufferGeometryUtils（MIT）。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildRoom, releaseTree, type Room } from './build'
import { defaultOfficeKits } from './default-kits'
import type { Anchor, OfficeKits, Robot } from './kits'
import { FLOOR_CAPACITY, officeFloors } from './layout'
import type { SceneTheme } from './scene-palette'
import { buildSceneContent } from './scene-content'
import { resolveAppState, type AppStateView } from './state'
import { studioBackdropTexture } from './textures'
import type { Workstation } from './workstation'
import { createWallScreen } from './wall-screen'
import { OfficeOverlay, type OfficeRecent, type OfficeThemeMode, type OfficeView } from './overlay'
import type { AppsFilter } from '../apps/overview-bar'
import { actionLabel } from '../plain'
import type { AgentTraceRepository, AppSummary, Approval } from '../../domain/agenttrace'
import './office.css'

type Props = {
  apps: AppSummary[]
  filter: AppsFilter
  sort: 'disk' | null
  approvals: Approval[]
  repository: AgentTraceRepository
  revision: number
  onOpenApp: (id: string) => void
  onOpenApprovals: () => void
  onAction: (app: AppSummary, action: 'start' | 'stop' | 'run') => void
  onFallback: (reason: string) => void
  /** 办公室素材接口：配色、小人与 6 种状态动作、门口审批机器人；不传就用内置默认实现。 */
  kits?: OfficeKits
}

// 精确相机参数：主视角与俯视各一组，巡视在主视角附近缓慢摆动。
// 俯视沿原方向退到 45：1280×720 下房间四角与后墙大屏都完整入画，上下留边，不贴边不裁切。
const VIEWS = {
  main: { pos: [14.4, 13.4, 19.9], tgt: [-0.4, 0.9, 0.1] },
  top: { pos: [0.77, 46.2, 10.2], tgt: [0, 0, -0.3] },
} as const

type Tween = { t0: number; dur: number; p0: THREE.Vector3; q0: THREE.Vector3; p1: THREE.Vector3; q1: THREE.Vector3 }

export default function OfficeStage({
  apps,
  filter,
  sort,
  approvals,
  repository,
  revision,
  onOpenApp,
  onOpenApprovals,
  onAction,
  onFallback,
  kits = defaultOfficeKits,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const labelLayerRef = useRef<HTMLDivElement>(null)
  const quickRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<OfficeView>('main')
  const [floor, setFloor] = useState(1)
  const [themeMode, setThemeMode] = useState<OfficeThemeMode>('auto')
  const [dark, setDark] = useState(() => document.documentElement.dataset.dark === 'true')
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [recent, setRecent] = useState<OfficeRecent[]>([])

  const viewRef = useRef<OfficeView>('main')
  const floorRef = useRef(1)
  const hoverRef = useRef<string | null>(null)
  const apiRef = useRef<{
    fly: (view: OfficeView) => void
    flyFloor: (delta: number) => void
    refresh: () => void
    keepHover: () => void
    scheduleCloseHover: () => void
  } | null>(null)

  const states = useMemo(() => {
    const map = new Map<string, AppStateView>()
    for (const app of apps) map.set(app.id, resolveAppState(app))
    return map
  }, [apps])
  const visible = useMemo(() => {
    const filtered = apps.filter((app) => {
      if (filter === 'all') return true
      const state = states.get(app.id) ?? resolveAppState(app)
      return filter === 'running' ? state.running : state.needsAttention
    })
    if (sort !== 'disk') return filtered
    return [...filtered].sort((a, b) => b.disk.totalBytes - a.disk.totalBytes)
  }, [apps, filter, sort, states])
  const { floors, totalFloors } = useMemo(() => officeFloors(visible, FLOOR_CAPACITY), [visible])
  const safeFloor = Math.min(Math.max(1, floor), totalFloors)
  const shown = floors[safeFloor - 1] ?? []
  const signature = shown
    .map((app) => `${app.id}:${states.get(app.id)?.kind}:${Math.round(app.memMB ?? 0)}:${app.daysIdle}:${app.name}`)
    .join('|')

  useEffect(() => {
    if (floor !== safeFloor) setFloor(safeFloor)
  }, [floor, safeFloor])

  const latest = useRef({ shown, states, approvals, apps, floor: safeFloor, totalFloors })
  latest.current = { shown, states, approvals, apps, floor: safeFloor, totalFloors }
  const callbacks = useRef({ onOpenApp, onOpenApprovals, onFallback })
  callbacks.current = { onOpenApp, onOpenApprovals, onFallback }

  // 自动模式跟随界面深浅；用户也可手动锁白天 / 深夜。
  useEffect(() => {
    if (themeMode !== 'auto') return
    const root = document.documentElement
    setDark(root.dataset.dark === 'true')
    const observer = new MutationObserver(() => setDark(root.dataset.dark === 'true'))
    observer.observe(root, { attributes: true, attributeFilter: ['data-dark'] })
    return () => observer.disconnect()
  }, [themeMode])
  const theme: SceneTheme = themeMode === 'auto' ? (dark ? 'night' : 'day') : themeMode
  const themeRef = useRef<SceneTheme>('day')
  themeRef.current = theme
  // 素材接口跟着 props 走，舞台重建内容时永远读最新的一份。
  const kitsRef = useRef(kits)
  kitsRef.current = kits
  const tokens = kits.theme.resolve(theme)

  useEffect(() => {
    viewRef.current = view
    apiRef.current?.fly(view)
  }, [view])

  const approvalKey = approvals.map((item) => `${item.id}:${item.kind}:${item.appId}`).join('|')
  useEffect(() => {
    const prev = floorRef.current
    floorRef.current = safeFloor
    if (prev !== safeFloor) {
      apiRef.current?.flyFloor(safeFloor - prev)
    }
    apiRef.current?.refresh()
  }, [signature, theme, approvalKey, safeFloor])

  // 最近动态用真实操作账本，取最近 3 条。
  useEffect(() => {
    let stop = false
    repository
      .systemLogs({ limit: 3 })
      .then((page) => {
        if (stop) return
        const names = new Map(latest.current.apps.map((app) => [app.id, app.name]))
        setRecent(
          page.entries.map((entry) => ({
            id: entry.id,
            at: entry.at,
            text: `${actionLabel(entry.action)}${entry.appId && names.get(entry.appId) ? ` · ${names.get(entry.appId)}` : ''}`,
          })),
        )
      })
      .catch(() => {
        if (!stop) setRecent([])
      })
    return () => {
      stop = true
    }
  }, [repository, revision])

  useEffect(() => {
    const host = hostRef.current
    const labels = labelLayerRef.current
    if (!host || !labels) return
    const stage: HTMLDivElement = host
    const labelLayer: HTMLDivElement = labels
    const probe = document.createElement('canvas')
    const gl = probe.getContext('webgl2') ?? probe.getContext('webgl')
    if (!gl) {
      callbacks.current.onFallback('浏览器画不出 3D 画面')
      return
    }

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch {
      callbacks.current.onFallback('3D 画面没能启动')
      return
    }
    let failed = false
    const fail = (reason: string) => {
      if (failed) return
      failed = true
      callbacks.current.onFallback(reason)
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    const canvas = renderer.domElement
    canvas.className = 'officeCanvas'
    // 画布放最底层：浮标层与覆盖层都排在它后面，叠在画面之上。
    stage.prepend(canvas)
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      fail('浏览器画不出 3D 画面')
    })

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(30, 16 / 9, 2, 140)
    const controls = new OrbitControls(camera, canvas)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.enablePan = false
    controls.minDistance = 15
    controls.maxDistance = 46
    controls.minPolarAngle = 0.2
    controls.maxPolarAngle = 1.22
    controls.minAzimuthAngle = -0.45
    controls.maxAzimuthAngle = 1.45
    controls.rotateSpeed = 0.7
    controls.zoomSpeed = 0.8

    const screen = createWallScreen()
    scene.add(screen.mesh)

    let env: Room | null = null
    let built: SceneTheme | null = null
    let builtFloor = 0
    let dyn: THREE.Group | null = null
    let chars: Workstation[] = []
    let robot: Robot | null = null
    let tween: Tween | null = null
    let tourT = 0
    let raf = 0
    let visible = true
    let down: { x: number; y: number; t: number } | null = null
    let bodyHoverId: string | null = null
    let closeTimer = 0
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const proj = new THREE.Vector3()
    const reduced = () =>
      document.documentElement.dataset.reduceMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    function syncCharacterFocus() {
      const activeId = hoverRef.current ?? bodyHoverId
      for (const c of chars) {
        c.ring.visible = activeId === c.id
      }
    }

    function setHover(id: string | null) {
      if (hoverRef.current === id) return
      hoverRef.current = id
      syncCharacterFocus()
      setHoverId(id)
    }

    function openTagHover(id: string) {
      window.clearTimeout(closeTimer)
      setHover(id)
    }

    function keepHover() {
      window.clearTimeout(closeTimer)
    }

    function scheduleCloseHover() {
      window.clearTimeout(closeTimer)
      closeTimer = window.setTimeout(() => {
        if (!quickRef.current?.matches(':hover') && !labelLayer.querySelector('.officeTag:hover')) {
          setHover(null)
        }
      }, 140)
    }

    function measure() {
      for (const c of chars) {
        c.w = c.tag.offsetWidth
        c.h = c.tag.offsetHeight
      }
      if (robot) {
        robot.w = robot.tag.offsetWidth
        robot.h = robot.tag.offsetHeight
      }
    }

    // 房间随昼夜或楼层重建；大屏、工位、小人、机器人随软件列表与审批重建。
    function refresh() {
      const {
        shown: list,
        states: map,
        approvals: pending,
        apps: all,
        floor: curFloor,
        totalFloors: totFloors,
      } = latest.current
      const want = themeRef.current
      const kits = kitsRef.current
      const themeTokens = kits.theme.resolve(want)
      if (!env || built !== want || builtFloor !== curFloor) {
        if (env) {
          scene.remove(env.group)
          releaseTree(env.group)
          for (const light of [env.lights.hemi, env.lights.amb, env.lights.sun, ...env.lights.lamps]) {
            light.removeFromParent()
            light.dispose()
          }
        }
        env = buildRoom(themeTokens, { floor: curFloor })
        built = want
        builtFloor = curFloor
        scene.add(env.group)
        scene.add(env.lights.hemi, env.lights.amb, env.lights.sun, ...env.lights.lamps)
        if (scene.background && (scene.background as THREE.Texture).isTexture) {
          ;(scene.background as THREE.Texture).dispose()
        }
        scene.background = studioBackdropTexture(themeTokens.palette)
        scene.fog = new THREE.Fog(themeTokens.palette.bg, 38, 86)
      }
      if (dyn) {
        scene.remove(dyn)
        releaseTree(dyn)
      }
      labelLayer.textContent = ''
      setHover(null)
      const content = buildSceneContent(
        themeTokens,
        { apps: list, states: map, approvals: pending, allApps: all },
        labelLayer,
        kits,
      )
      dyn = content.group
      chars = content.chars
      robot = content.robot
      scene.add(dyn)
      measure()
      screen.draw({
        apps: all,
        states: map,
        palette: themeTokens.palette,
        ink: themeTokens.ink,
        key: want,
        floor: curFloor,
        totalFloors: totFloors,
        floorApps: list,
      })
    }

    function flyFloor(delta: number) {
      if (reduced() || delta === 0) return
      const offsetY = delta > 0 ? 1.8 : -1.8
      const endPos = camera.position.clone()
      const endTgt = controls.target.clone()
      camera.position.y -= offsetY
      controls.target.y -= offsetY * 0.65
      tween = {
        t0: performance.now(),
        dur: 420,
        p0: camera.position.clone(),
        q0: controls.target.clone(),
        p1: endPos,
        q1: endTgt,
      }
    }

    function fly(next: OfficeView) {
      if (next === 'tour') {
        tourT = 0
        tween = null
        return
      }
      if (next === 'free') return
      const preset = VIEWS[next]
      tween = {
        t0: performance.now(),
        dur: 700,
        p0: camera.position.clone(),
        q0: controls.target.clone(),
        p1: new THREE.Vector3(...preset.pos),
        q1: new THREE.Vector3(...preset.tgt),
      }
    }

    function resize() {
      const width = stage.clientWidth
      const height = stage.clientHeight
      if (!width || !height) return
      renderer.setSize(width, height, false)
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(stage)
    const crossing = new IntersectionObserver(
      (entries) => {
        visible = entries[0].isIntersecting
      },
      { threshold: 0.02 },
    )
    crossing.observe(stage)
    resize()

    function pick(event: { clientX: number; clientY: number }) {
      if (!dyn) return null
      const rect = canvas.getBoundingClientRect()
      ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const hits = ray
        .intersectObjects(dyn.children, true)
        .filter((hit) => hit.object.userData.id || hit.object.userData.approval)
      return hits.length ? (hits[0].object.userData as { id?: string; approval?: boolean }) : null
    }

    function onPointerMove(event: PointerEvent) {
      const target = pick(event)
      const nextBodyId = target?.id ?? null
      if (bodyHoverId !== nextBodyId) {
        bodyHoverId = nextBodyId
        syncCharacterFocus()
      }
      canvas.style.cursor = target ? 'pointer' : 'grab'
    }
    function onPointerLeave() {
      if (bodyHoverId !== null) {
        bodyHoverId = null
        syncCharacterFocus()
      }
    }
    function onPointerDown(event: PointerEvent) {
      down = { x: event.clientX, y: event.clientY, t: performance.now() }
    }
    function onPointerUp(event: PointerEvent) {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 || performance.now() - down.t > 500)
        return
      const target = pick(event)
      down = null
      if (target?.approval) callbacks.current.onOpenApprovals()
      else if (target?.id) callbacks.current.onOpenApp(target.id)
    }
    function onLabelsOver(event: PointerEvent) {
      const tag = (event.target as HTMLElement).closest('.officeTag')
      if (tag instanceof HTMLElement && tag.dataset.id) openTagHover(tag.dataset.id)
    }
    function onLabelsOut(event: PointerEvent) {
      const tag = (event.target as HTMLElement).closest('.officeTag')
      if (tag instanceof HTMLElement && tag.dataset.id) scheduleCloseHover()
    }
    function onLabelsClick(event: MouseEvent) {
      const tag = (event.target as HTMLElement).closest('.officeTag')
      if (!(tag instanceof HTMLElement)) return
      if (tag.classList.contains('approval')) callbacks.current.onOpenApprovals()
      else if (tag.dataset.id) callbacks.current.onOpenApp(tag.dataset.id)
    }
    // 用户一动手（拖动或缩放），巡视就停下，交还控制权。
    function onControlsStart() {
      if (viewRef.current !== 'tour') return
      viewRef.current = 'free'
      setView('free')
    }

    controls.addEventListener('start', onControlsStart)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerleave', onPointerLeave)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointerup', onPointerUp)
    labelLayer.addEventListener('pointerover', onLabelsOver)
    labelLayer.addEventListener('pointerout', onLabelsOut)
    labelLayer.addEventListener('click', onLabelsClick)

    function placeLabels() {
      const width = stage.clientWidth
      const height = stage.clientHeight
      if (!width || !height) return
      const items: Anchor[] = []
      const push = (item: Anchor) => {
        proj.copy(item.anchor).project(camera)
        if (proj.z > 1) return
        item.sx = (proj.x * 0.5 + 0.5) * width
        item.sy = (-proj.y * 0.5 + 0.5) * height
        item.depth = proj.z
        items.push(item)
      }
      chars.forEach(push)
      if (robot) push(robot)
      items.sort((a, b) => a.depth - b.depth) // 远的先放，近的后放
      const placed: { x: number; y: number; w: number; h: number }[] = []
      for (const item of items) {
        const x = Math.min(width - item.w / 2 - 6, Math.max(item.w / 2 + 6, item.sx))
        let y = item.sy
        for (let k = 0; k < 8; k++) {
          const hit = placed.find(
            (box) => Math.abs(box.x - x) < (box.w + item.w) / 2 + 4 && Math.abs(box.y - y) < (box.h + item.h) / 2 + 2,
          )
          if (!hit) break
          y = hit.y - (hit.h + item.h) / 2 - 3
        }
        y = Math.max(item.h + 4, y)
        item.tx = x
        item.ty = y
        item.tag.style.transform = `translate3d(${Math.round(x - item.w / 2)}px,${Math.round(y - item.h)}px,0)`
        item.tag.style.zIndex = String(Math.round((1 - item.depth) * 1000))
        // 浮标被挤高时，用一根细线连回小人头顶。
        const gap = Math.round(item.sy - y)
        item.stem.style.transform = `translate3d(${Math.round(item.sx - 1)}px,${Math.round(y)}px,0)`
        item.stem.style.height = Math.max(0, gap) + 'px'
        placed.push({ x, y: y - item.h / 2, w: item.w, h: item.h })
      }
      const hovered = chars.find((c) => c.id === hoverRef.current)
      const quick = quickRef.current
      if (hovered && quick) {
        const quickWidth = quick.offsetWidth
        const quickHeight = quick.offsetHeight
        const left = Math.min(width - quickWidth - 8, Math.max(8, hovered.tx - quickWidth / 2))
        let top = hovered.ty + 6
        if (top + quickHeight > height - 8) {
          top = Math.max(8, hovered.ty - hovered.h - quickHeight - 6)
        }
        quick.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`
      }
    }

    let last = performance.now()
    let t = 0
    const headPos = new THREE.Vector3()
    function animate(now: number) {
      raf = requestAnimationFrame(animate)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!visible || document.hidden) return
      const still = reduced()
      if (!still) t += dt

      if (tween) {
        const k = Math.min(1, (now - tween.t0) / tween.dur)
        const ease = 1 - Math.pow(1 - k, 3)
        camera.position.lerpVectors(tween.p0, tween.p1, ease)
        controls.target.lerpVectors(tween.q0, tween.q1, ease)
        if (k >= 1) tween = null
      } else if (!still && viewRef.current === 'tour') {
        // 巡视：镜头缓慢左右摆动、轻微推拉，不离开房间正面。
        tourT += dt
        const az = 0.62 + 0.7 * Math.sin(tourT * 0.24)
        const pol = 0.93 + 0.08 * Math.sin(tourT * 0.33)
        const radius = 29 + 2.5 * Math.sin(tourT * 0.19)
        camera.position.set(
          controls.target.x + radius * Math.sin(pol) * Math.sin(az),
          controls.target.y + radius * Math.cos(pol),
          controls.target.z + radius * Math.sin(pol) * Math.cos(az),
        )
      }
      controls.update()
      if (chars.length && !chars[0].w) measure()

      // 挂钟走真实时间。
      const clock = new Date()
      if (env) {
        env.clockHands[0].rotation.z = -(((clock.getHours() % 12) + clock.getMinutes() / 60) / 12) * Math.PI * 2
        env.clockHands[1].rotation.z = -((clock.getMinutes() + clock.getSeconds() / 60) / 60) * Math.PI * 2
        env.clockHands[2].rotation.z = -(clock.getSeconds() / 60) * Math.PI * 2
        if (env.serverLeds) {
          env.serverLeds.forEach((led) => {
            const ph = (led.userData.phase as number) ?? 0
            led.material.opacity = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3.2 + ph))
          })
        }
      }

      const characterKit = kitsRef.current.character
      for (const c of chars) {
        const hoveredChar = (hoverRef.current ?? bodyHoverId) === c.id
        characterKit.pose(c.character, c.state.kind, t, hoveredChar, still)
        c.character.head.getWorldPosition(headPos)
        const g = c.character.greet ?? 0
        // 悬停在名牌文字本身时只抬高不横向溜走（防抽搐）；悬停 3D 小人时名牌随小人一起侧步起身并避开挥手
        if (hoverRef.current === c.id) {
          c.anchor.set(c.baseAnchor.x, Math.max(c.baseAnchor.y, headPos.y + 0.62) + g * 0.28, c.baseAnchor.z)
        } else {
          c.anchor.set(headPos.x, headPos.y + 0.62 + g * 0.24, headPos.z)
        }
        if (c.bang) c.bang.position.y = 1.9 + Math.sin(t * 4 + c.character.seed) * 0.04
        if (c.state.kind === 'failed') c.screen.material.opacity = 0.6 + 0.4 * Math.sin(t * 7)
        if (c.led) {
          const speed = c.state.kind === 'failed' ? 8 : c.state.kind === 'write-alert' ? 6 : 2.2
          c.led.material.opacity = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * speed + c.character.seed))
        }
        for (const puff of c.smoke) {
          const p = (t * 0.42 + puff.p) % 1
          puff.mesh.position.set(puff.x + Math.sin(p * 6 + puff.p * 9) * 0.12, 0.55 + p * 1.7, puff.z)
          puff.mesh.scale.setScalar(0.1 + p * 0.26)
          puff.mesh.material.opacity = (1 - p) * 0.55
        }
        for (const spark of c.sparks ?? []) {
          const p = (t * 0.9 + spark.p) % 1
          spark.mesh.position.set(spark.x + Math.sin(p * 12 + spark.p * 7) * 0.18, 0.52 + p * 0.75, spark.z)
          spark.mesh.scale.setScalar(0.045 * (1 - p * 0.6))
          spark.mesh.material.opacity = (1 - p) * 0.9
        }
        for (const mark of c.sleeps) {
          const p = (t * 0.28 + mark.p) % 1
          mark.sprite.position.set(mark.x + p * 0.5, 1.25 + p * 1.0, mark.z)
          mark.sprite.scale.setScalar(0.16 + p * 0.2)
          mark.sprite.material.opacity = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85
        }
        if (c.ring.visible) c.ring.material.opacity = 0.6 + 0.25 * Math.sin(t * 3)
      }
      if (robot) {
        robot.group.position.y = Math.sin(t * 1.6) * 0.04
        robot.ball.scale.setScalar(0.07 + Math.sin(t * 5) * 0.012)
        robot.halo.material.opacity = 0.35 + 0.25 * Math.sin(t * 2.4)
        robot.halo.scale.setScalar(1 + 0.08 * Math.sin(t * 2.4))
        robot.sign.rotation.z = Math.sin(t * 1.6) * 0.03
      }

      placeLabels()
      renderer.render(scene, camera)
    }

    camera.position.set(...VIEWS.main.pos)
    controls.target.set(...VIEWS.main.tgt)
    controls.update()
    refresh()
    apiRef.current = { fly, flyFloor, refresh, keepHover, scheduleCloseHover }
    raf = requestAnimationFrame(animate)

    return () => {
      window.clearTimeout(closeTimer)
      cancelAnimationFrame(raf)
      observer.disconnect()
      crossing.disconnect()
      controls.removeEventListener('start', onControlsStart)
      controls.dispose()
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      labelLayer.removeEventListener('pointerover', onLabelsOver)
      labelLayer.removeEventListener('pointerout', onLabelsOut)
      labelLayer.removeEventListener('click', onLabelsClick)
      labelLayer.textContent = ''
      if (dyn) releaseTree(dyn)
      if (env) {
        releaseTree(env.group)
        for (const light of [env.lights.hemi, env.lights.amb, env.lights.sun, ...env.lights.lamps]) light.dispose()
      }
      if (scene.background && (scene.background as THREE.Texture).isTexture) {
        ;(scene.background as THREE.Texture).dispose()
      }
      screen.dispose()
      renderer.dispose()
      canvas.remove()
      apiRef.current = null
    }
  }, [])

  return (
    <div className="officeStage" ref={hostRef}>
      <div className="officeLabelLayer" ref={labelLayerRef} />
      <OfficeOverlay
        apps={apps}
        states={states}
        approvals={approvals}
        floor={safeFloor}
        floors={floors}
        onFloor={setFloor}
        themeMode={themeMode}
        onThemeMode={setThemeMode}
        view={view}
        onView={setView}
        recent={recent}
        hoverId={hoverId}
        quickRef={quickRef}
        palette={tokens.palette}
        onOpenApp={onOpenApp}
        onHoverKeep={() => apiRef.current?.keepHover()}
        onHoverClose={() => apiRef.current?.scheduleCloseHover()}
        onAction={onAction}
      />
    </div>
  )
}
