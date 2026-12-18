/**
 * @license three.js r187 (MIT License, https://threejs.org)
 * 同时使用同协议模块：OrbitControls（MIT）。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildRoom, buildWorkstation, type PersonRef } from './build'
import { buildRobot } from './robot'
import { createWallScreen } from './wall-screen'
import { layoutSeats, officeApps } from './layout'
import { scenePalette, type ScenePalette, type SceneTheme } from './scene-palette'
import { resolveAppState, type AppStateView } from './state'
import { OfficeOverlay, type OfficeHover, type OfficeRecent, type OfficeThemeMode, type OfficeView } from './overlay'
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
}

const DOT_VAR: Record<string, string> = {
  running: 'var(--status-success)',
  external: 'var(--status-info)',
  'write-alert': 'var(--status-warning)',
  failed: 'var(--status-error)',
  idle: 'var(--status-neutral)',
  stopped: 'var(--status-neutral)',
}

function labelText(app: AppSummary, state: AppStateView) {
  if (state.kind === 'idle') return `Zzz ${app.daysIdle} 天未用`
  if (state.kind === 'failed') return '启动异常'
  if (state.kind === 'write-alert') return `写盘异常 ${app.writeMBpm ?? 0} MB/min`
  if (state.kind === 'external') return `外部启动 · ${Math.round(app.memMB ?? 0)} MB`
  if (state.kind === 'running') return `运行中 · ${Math.round(app.memMB ?? 0)} MB`
  return '已关闭'
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    node.geometry.dispose()
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    for (const item of materials) {
      for (const value of Object.values(item)) {
        if (value instanceof THREE.Texture) value.dispose()
      }
      item.dispose()
    }
  })
}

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
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const labelLayerRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<OfficeView>('main')
  const [themeMode, setThemeMode] = useState<OfficeThemeMode>('auto')
  const [dark, setDark] = useState(() => document.documentElement.dataset.dark === 'true')
  const [hover, setHover] = useState<OfficeHover | null>(null)
  const [recent, setRecent] = useState<OfficeRecent[]>([])
  const [stageWidth, setStageWidth] = useState(0)

  const viewRef = useRef<OfficeView>('main')
  const skipFly = useRef(false)
  const apiRef = useRef<{ fly: (view: OfficeView) => void; rebuild: () => void; setApprovals: (list: Approval[]) => void } | null>(null)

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
  const { shown, hidden } = officeApps(visible)
  const signature = shown
    .map((app) => `${app.id}:${states.get(app.id)?.kind}:${Math.round(app.memMB ?? 0)}:${app.daysIdle}`)
    .join('|')

  const latest = useRef({ shown, states, approvals, apps, visible })
  latest.current = { shown, states, approvals, apps, visible }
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

  useEffect(() => {
    viewRef.current = view
    if (skipFly.current) {
      skipFly.current = false
      return
    }
    apiRef.current?.fly(view)
  }, [view])

  useEffect(() => {
    apiRef.current?.rebuild()
  }, [signature, theme])

  const approvalKey = approvals.map((item) => item.id).join('|')
  useEffect(() => {
    apiRef.current?.setApprovals(latest.current.approvals)
  }, [approvalKey])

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
    if (!host) return
    const stage: HTMLDivElement = host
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
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.02
    stage.append(renderer.domElement)
    renderer.domElement.className = 'officeCanvas'
    renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      fail('浏览器画不出 3D 画面')
    })

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(scenePalette.day.background)
    const camera = new THREE.PerspectiveCamera(30, 1, 2, 140)
    camera.position.set(13.9, 12.9, 18.8)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(-0.6, 0.9, 0.2)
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

    const ambient = new THREE.AmbientLight(0xffffff, 0.9)
    const sun = new THREE.DirectionalLight(0xffffff, 1.5)
    sun.position.set(6, 12, 8)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -16
    sun.shadow.camera.right = 16
    sun.shadow.camera.top = 16
    sun.shadow.camera.bottom = -16
    sun.shadow.bias = -0.0004
    const lamp = new THREE.PointLight(0xffffff, 0, 26, 2)
    lamp.position.set(0, 5.2, 0)
    scene.add(ambient, sun, lamp)

    const world = new THREE.Group()
    scene.add(world)

    let palette: ScenePalette = scenePalette[themeRef.current]
    let screen: ReturnType<typeof createWallScreen> | null = null
    let robot: ReturnType<typeof buildRobot> | null = null
    let robotVisible = false
    let people: PersonRef[] = []
    let labels = new Map<string, { element: HTMLButtonElement; dot: HTMLElement; text: HTMLElement; person: PersonRef }>()
    let flying: { fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number } | null = null
    let tourStart = 0
    let raf = 0
    let hoveredId = ''
    let pointerDown: { x: number; y: number } | null = null
    const clock = new THREE.Clock()
    const raycaster = new THREE.Raycaster()
    const statesNow = () => latest.current.states
    const reduced = () =>
      document.documentElement.dataset.reduceMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    function clearLabels() {
      for (const item of labels.values()) item.element.remove()
      labels = new Map()
    }

    function makeLabel(app: AppSummary, state: AppStateView, person: PersonRef) {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'officeLabel'
      element.dataset.id = app.id
      const dot = document.createElement('i')
      dot.className = 'labelDot'
      dot.style.background = DOT_VAR[state.kind] ?? 'var(--status-neutral)'
      const name = document.createElement('span')
      name.className = 'labelName'
      name.textContent = app.name
      const sep = document.createElement('span')
      sep.className = 'labelSep'
      sep.textContent = '|'
      const text = document.createElement('span')
      text.className = 'labelState'
      text.textContent = labelText(app, state)
      element.append(dot, name, sep, text)
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        callbacks.current.onOpenApp(app.id)
      })
      labelLayerRef.current?.append(element)
      labels.set(app.id, { element, dot, text, person })
    }

    function rebuildPeople() {
      for (const person of people) {
        world.remove(person.group)
        disposeTree(person.group)
      }
      people = []
      clearLabels()
      const seats = layoutSeats(latest.current.shown.length)
      latest.current.shown.forEach((app, index) => {
        const state = statesNow().get(app.id) ?? resolveAppState(app)
        const person = buildWorkstation(palette, app, state, seats[index])
        person.group.userData.appId = app.id
        world.add(person.group)
        people.push(person)
        makeLabel(app, state, person)
      })
      screen?.draw({ apps: latest.current.apps, states: statesNow() })
    }

    function applyPalette() {
      palette = scenePalette[themeRef.current]
      scene.background = new THREE.Color(palette.background)
      ambient.color.set(palette.ambient)
      ambient.intensity = 0.95
      sun.color.set(palette.sun)
      sun.intensity = themeRef.current === 'day' ? 1.55 : 0.55
      lamp.color.set(palette.lamp)
      lamp.intensity = themeRef.current === 'day' ? 0 : 46
      for (const child of [...world.children]) {
        world.remove(child)
        disposeTree(child)
      }
      screen?.dispose()
      robot?.dispose()
      world.add(buildRoom(palette))
      screen = createWallScreen(palette)
      screen.mesh.position.set(0.4, 3.5, -6.36)
      world.add(screen.mesh)
      robot = buildRobot(palette)
      robot.group.position.set(-7.5, 0, 4.6)
      robot.group.scale.setScalar(1.3)
      robot.group.visible = robotVisible
      world.add(robot.group)
      rebuildPeople()
    }

    function setApprovals(list: Approval[]) {
      robotVisible = list.length > 0
      if (!robot) return
      robot.group.visible = robotVisible
      if (!robotVisible) return
      const first = list[0]
      const name = latest.current.apps.find((app) => app.id === first.appId)?.name ?? first.appId ?? '这个软件'
      robot.setSign(['AI 申请', first.kind === 'uninstall' ? `卸载「${name}」` : `越界「${name}」`, '点我处理'])
    }

    function fly(next: OfficeView) {
      if (next === 'tour') {
        tourStart = performance.now()
        flying = null
        controls.enabled = false
        return
      }
      controls.enabled = true
      const preset =
        next === 'top'
          ? { position: new THREE.Vector3(0.6, 34, 7.5), target: new THREE.Vector3(0, 0, -0.3) }
          : { position: new THREE.Vector3(13.9, 12.9, 18.8), target: new THREE.Vector3(-0.6, 0.9, 0.2) }
      flying = {
        fromPos: camera.position.clone(),
        toPos: preset.position,
        fromTarget: controls.target.clone(),
        toTarget: preset.target,
        start: performance.now(),
      }
    }

    function resize() {
      const width = stage.clientWidth
      const height = stage.clientHeight
      if (width === 0 || height === 0) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      setStageWidth(width)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()

    function hit(event: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect()
      const point = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycaster.setFromCamera(point, camera)
      const targets: THREE.Object3D[] = people.map((person) => person.group)
      if (robot?.group.visible) targets.push(robot.group)
      return raycaster.intersectObjects(targets, true)
    }

    function personOf(object: THREE.Object3D) {
      let node: THREE.Object3D | null = object
      while (node) {
        const id = node.userData.appId
        if (typeof id === 'string') return people.find((person) => person.group.userData.appId === id) ?? null
        node = node.parent
      }
      return null
    }

    function onPointerMove(event: PointerEvent) {
      const rect = stage.getBoundingClientRect()
      const hits = hit(event)
      const person = hits.length > 0 ? personOf(hits[0].object) : null
      const id = (person?.group.userData.appId as string | undefined) ?? ''
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : ''
      if (id === hoveredId) return
      hoveredId = id
      if (!person) {
        setHover(null)
        return
      }
      const app = latest.current.shown.find((item) => item.id === id)
      if (!app) return
      setHover({
        app,
        state: statesNow().get(id) ?? resolveAppState(app),
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      })
    }

    function onPointerLeave() {
      hoveredId = ''
      setHover(null)
    }

    function onPointerDown(event: PointerEvent) {
      pointerDown = { x: event.clientX, y: event.clientY }
    }

    function onClick(event: MouseEvent) {
      if (pointerDown && Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > 5) return
      const hits = hit(event as unknown as PointerEvent)
      if (hits.length === 0) return
      if (robot?.group.visible) {
        let node: THREE.Object3D | null = hits[0].object
        while (node) {
          if (node === robot.group) {
            callbacks.current.onOpenApprovals()
            return
          }
          node = node.parent
        }
      }
      const person = personOf(hits[0].object)
      const id = person?.group.userData.appId
      if (typeof id === 'string') callbacks.current.onOpenApp(id)
    }

    controls.addEventListener('start', () => {
      if (viewRef.current === 'tour') {
        skipFly.current = true
        setView('main')
      }
    })
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('click', onClick)

    applyPalette()
    setApprovals(latest.current.approvals)

    const placed: { x: number; y: number; w: number; h: number }[] = []
    function placeLabels() {
      placed.length = 0
      const width = stage.clientWidth
      const height = stage.clientHeight
      if (width === 0 || height === 0) return
      const entries = [...labels.values()]
        .map((item) => {
          const point = new THREE.Vector3()
          item.person.group.getWorldPosition(point)
          point.y += 2.52
          const distance = point.distanceTo(camera.position)
          point.project(camera)
          return { item, point, distance }
        })
        .sort((a, b) => b.distance - a.distance)
      for (const { item, point } of entries) {
        const element = item.element
        if (point.z > 1 || point.z < -1) {
          element.style.display = 'none'
          element.dataset.visible = 'false'
          continue
        }
        element.style.display = ''
        element.dataset.visible = 'true'
        const boxWidth = element.offsetWidth || 150
        let x = Math.min(Math.max(8, (point.x * 0.5 + 0.5) * width), width - boxWidth - 8)
        let y = Math.min(Math.max(8, (-point.y * 0.5 + 0.5) * height), height - 34)
        let lift = 0
        let guard = 0
        while (
          guard < 8 &&
          placed.some(
            (box) => x < box.x + box.w + 4 && x + boxWidth + 4 > box.x && Math.abs(box.y - y) < 27,
          )
        ) {
          y -= 27
          lift += 27
          guard += 1
        }
        y = Math.max(8, y)
        placed.push({ x, y, w: boxWidth, h: 26 })
        element.style.transform = `translate3d(${x}px, ${y}px, 0)`
        if (lift > 0) {
          element.dataset.lifted = 'true'
          element.style.setProperty('--lift', lift + 'px')
        } else {
          delete element.dataset.lifted
          element.style.setProperty('--lift', '0px')
        }
      }
    }

    function animate() {
      raf = requestAnimationFrame(animate)
      const elapsed = clock.getElapsedTime()
      const still = reduced()
      controls.update()

      if (flying) {
        const k = Math.min(1, (performance.now() - flying.start) / 700)
        const ease = 1 - (1 - k) ** 3
        camera.position.lerpVectors(flying.fromPos, flying.toPos, ease)
        controls.target.lerpVectors(flying.fromTarget, flying.toTarget, ease)
        if (k >= 1) flying = null
      } else if (!still && viewRef.current === 'tour') {
        const t = (performance.now() - tourStart) / 1000
        const radius = 29 + 2.5 * Math.sin(0.19 * t)
        const phi = 0.93 + 0.08 * Math.sin(0.33 * t)
        const theta = 0.62 + 0.7 * Math.sin(0.24 * t)
        const target = controls.target
        camera.position.set(
          target.x + radius * Math.sin(phi) * Math.sin(theta),
          target.y + radius * Math.cos(phi),
          target.z + radius * Math.sin(phi) * Math.cos(theta),
        )
        camera.lookAt(target)
      }

      const hovered = hoveredId
      for (const person of people) {
        const id = person.group.userData.appId
        const state = statesNow().get(id)
        if (!state) continue
        if (state.kind === 'running' || state.kind === 'write-alert') {
          const swing = still ? 0 : Math.sin(elapsed * 6 + person.phase * Math.PI * 2) * 0.22
          person.leftArm.rotation.x = -0.75 + swing
          person.rightArm.rotation.x = -0.75 - swing
        }
        if (state.kind === 'idle' && !still) {
          person.head.rotation.x = 0.5 + Math.sin(elapsed * 1.1 + person.phase * 3) * 0.05
        }
        const turning = id === hovered
        const targetYaw = turning
          ? Math.atan2(camera.position.x - person.group.position.x, camera.position.z - person.group.position.z)
          : 0
        person.head.rotation.y += (targetYaw * 0.8 - person.head.rotation.y) * 0.12
        person.body.rotation.y += (targetYaw * 0.2 - person.body.rotation.y) * 0.12
        if (person.smoke && !still) {
          person.smoke.children.forEach((puff, index) => {
            puff.position.y = 1.42 + ((elapsed * 0.5 + index * 0.33 + person.phase) % 1) * 0.7
            const fade = 0.55 - ((puff.position.y - 1.42) / 0.7) * 0.35
            ;(puff as THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>).material.opacity = fade
          })
        }
        if (person.alert && !still) {
          person.alert.rotation.y += 0.02
          person.alert.position.y = 2.28 + Math.sin(elapsed * 2.4 + person.phase * 4) * 0.05
        }
      }

      if (robot?.group.visible && !still) {
        robot.group.position.y = Math.sin(elapsed * 3.9) * 0.06
        robot.ring.rotation.z += 0.008
        robot.antennaLight.scale.setScalar(1 + Math.sin(elapsed * 3) * 0.12)
      }

      placeLabels()
      renderer.render(scene, camera)
    }
    animate()

    let currentTheme = themeRef.current
    apiRef.current = {
      fly,
      rebuild: () => {
        if (themeRef.current !== currentTheme) {
          currentTheme = themeRef.current
          flying = null
          applyPalette()
          return
        }
        rebuildPeople()
        setApprovals(latest.current.approvals)
        screen?.draw({ apps: latest.current.apps, states: statesNow() })
      },
      setApprovals,
    }

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      controls.dispose()
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('click', onClick)
      clearLabels()
      for (const child of [...world.children]) {
        world.remove(child)
        disposeTree(child)
      }
      screen?.dispose()
      robot?.dispose()
      renderer.dispose()
      renderer.domElement.remove()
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
        hidden={hidden}
        themeMode={themeMode}
        onThemeMode={setThemeMode}
        view={view}
        onView={setView}
        recent={recent}
        hover={hover}
        onOpenApp={onOpenApp}
        onOpenApprovals={onOpenApprovals}
        onHoverClose={() => setHover(null)}
        onAction={onAction}
        stageWidth={stageWidth}
      />
    </div>
  )
}
