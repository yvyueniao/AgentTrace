import { describe, expect, it, vi } from 'vitest'
import { Group, Mesh, Vector3 } from 'three'
import { buildRoom } from '../src/features/office/build.ts'
import { CHARACTER_ACTIONS, applyPose, buildCharacter } from '../src/features/office/character.ts'
import { createOfficeKits, defaultOfficeKits } from '../src/features/office/default-kits.ts'
import { buildRobot } from '../src/features/office/robot.ts'
import { buildSceneContent } from '../src/features/office/scene-content.ts'
import { sceneInk, scenePalette } from '../src/features/office/scene-palette.ts'

// 3D 素材只用到画布与几个 DOM 节点，测试里给一份最小替身即可，不需要真实浏览器。
function stubDom() {
  const element = (tag) => ({
    tagName: tag,
    className: '',
    type: '',
    textContent: '',
    dataset: {},
    style: {},
    children: [],
    classList: { contains: () => false },
    setAttribute() {},
    append(...nodes) {
      this.children.push(...nodes)
    },
  })
  vi.stubGlobal('document', {
    createElement: (tag) => (tag === 'canvas' ? { width: 0, height: 0, getContext: () => null } : element(tag)),
    createElementNS: (_ns, tag) => element(tag),
  })
}

describe('office kits', () => {
  it('房间与家具的配色全部来自注入的主题接口，默认实现就是现有色板', () => {
    stubDom()
    expect(defaultOfficeKits.theme.themes).toEqual(['day', 'night'])
    expect(defaultOfficeKits.theme.resolve('day')).toEqual({ palette: scenePalette.day, ink: sceneInk })
    expect(defaultOfficeKits.theme.resolve('night')).toEqual({ palette: scenePalette.night, ink: sceneInk })

    const palette = {
      ...scenePalette.day,
      ground: '#123456',
      sun: '#654321',
      hemiSky: '#abcdef',
      hemiGround: '#fedcba',
    }
    const ink = { ...sceneInk, books: ['#0f0f0f'] }
    const kits = createOfficeKits({ theme: { themes: ['day'], resolve: () => ({ palette, ink }) } })
    const room = buildRoom(kits.theme.resolve('day'))
    expect(room.lights.sun.color.getHexString()).toBe('654321')
    expect(room.lights.hemi.color.getHexString()).toBe('abcdef')
    expect(room.lights.hemi.groundColor.getHexString()).toBe('fedcba')
    const ground = room.group.children.find((child) => child.geometry?.type === 'CircleGeometry')
    expect(ground.material.color.getHexString()).toBe('123456')
  })

  it('工位与门口机器人只用注入的素材接口，默认实现仍是内置小人、6 种动作与举牌机器人', () => {
    stubDom()
    const tokens = { palette: scenePalette.day, ink: sceneInk }
    const built = []
    const characters = []
    const robots = []
    const kits = createOfficeKits({
      theme: { themes: ['day'], resolve: () => tokens },
      character: {
        actions: CHARACTER_ACTIONS,
        build: (app, kindColor, standing, ink) => {
          const character = { root: new Group(), upper: new Group(), head: new Group(), arms: [], seed: 0, lookYaw: 0 }
          built.push({ app, kindColor, standing, ink })
          characters.push(character)
          return character
        },
        pose: () => {},
      },
      robot: {
        build: (themeTokens, request, labels) => {
          robots.push({ themeTokens, request, labels })
          return {
            group: new Group(),
            ball: new Mesh(),
            halo: new Mesh(),
            sign: new Mesh(),
            tag: document.createElement('button'),
            stem: document.createElement('i'),
            anchor: new Vector3(),
            w: 0,
            h: 0,
            sx: 0,
            sy: 0,
            tx: 0,
            ty: 0,
            depth: 0,
          }
        },
      },
    })

    const apps = [
      { id: 'app-1', name: '记账本', type: 'web_service' },
      { id: 'app-2', name: '清理脚本', type: 'script' },
    ]
    const states = new Map([
      ['app-1', { kind: 'running', tone: 'success' }],
      ['app-2', { kind: 'external', tone: 'info' }],
    ])
    const labels = document.createElement('div')
    const content = buildSceneContent(
      tokens,
      { apps, states, approvals: [{ id: 'ap-1', kind: 'uninstall', appId: 'app-2' }], allApps: apps },
      labels,
      kits,
    )

    // 工位把小人建模交给注入的实现，配色也一并传进去。
    expect(built.map((call) => call.app.id)).toEqual(['app-1', 'app-2'])
    expect(built[0].kindColor).toBe(scenePalette.day.kind.web_service)
    expect(built[0].standing).toBe(false)
    expect(built[1].standing).toBe(true)
    expect(built[0].ink).toBe(sceneInk)
    expect(content.chars.map((item) => item.character)).toEqual(characters)
    // 门口机器人同样来自注入的实现，并挂进同一个动态内容组。
    expect(robots).toHaveLength(1)
    expect(robots[0].themeTokens).toBe(tokens)
    expect(robots[0].request).toEqual({ appName: '清理脚本', uninstall: true, count: 1 })
    expect(content.robot.group.parent).toBe(content.group)

    // 默认实现仍是内置素材，6 种状态动作都能驱动小人。
    expect(defaultOfficeKits.character.build).toBe(buildCharacter)
    expect(defaultOfficeKits.character.pose).toBe(applyPose)
    expect(defaultOfficeKits.character.actions).toBe(CHARACTER_ACTIONS)
    expect(defaultOfficeKits.character.actions).toHaveLength(6)
    expect(defaultOfficeKits.robot.build).toBe(buildRobot)
    const model = defaultOfficeKits.character.build(apps[0], '#123456', false, sceneInk)
    const poses = new Map()
    for (const kind of defaultOfficeKits.character.actions) {
      defaultOfficeKits.character.pose(model, kind, 0, false, true)
      poses.set(kind, model.upper.rotation.x)
    }
    expect(poses.get('failed')).not.toBe(poses.get('idle'))
    expect(poses.get('running')).not.toBe(poses.get('stopped'))
  })
})
