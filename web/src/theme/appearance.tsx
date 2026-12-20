import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ConfigProvider, theme } from 'antd'
import { StyleProvider } from '@ant-design/cssinjs'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import { navigationTheme as tokens } from './navigation.generated'
import './navigation.generated.css'
import './surfaces.css'
import { presets, radii, spaces, type as typography } from './measures.generated'
import './measures.generated.css'
import { preferenceKey } from '../app/preference-key'
import { defaultPageSize, resolvePageSize } from '../components/patterns/list-query'
import { clearWallpaper, loadWallpaper, saveWallpaper } from './wallpaper'

dayjs.locale('zh-cn')

export const initial = {
  mode: '浅色',
  skin: 'mist-blue',
  accent: 'sea-salt',
  density: '标准',
  strength: 75,
  cardStrength: 20,
  folded: false,
  reduceMotion: false,
  reduceTransparency: false,
  startup: 'default',
  pageSize: defaultPageSize,
}
type Preferences = typeof initial
type StartPages = readonly { path: string; title: string }[]
const key = preferenceKey('workspace.preferences.v1')
const lastKey = preferenceKey('workspace.last-page.v1')
const PageSize = createContext(defaultPageSize)
export const useDefaultPageSize = () => useContext(PageSize)
export const modes = ['浅色', '深色', '跟随系统']
export const densities: string[] = presets.map((p) => p.name)

function clampPercent(raw: unknown, fallback: number) {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(100, Math.max(0, Math.round(raw))) : fallback
}

function read(pages: StartPages): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    return {
      mode: modes.includes(saved.mode) ? saved.mode : initial.mode,
      density: densities.includes(saved.density) ? saved.density : initial.density,
      strength: clampPercent(saved.strength, initial.strength),
      cardStrength: clampPercent(saved.cardStrength, initial.cardStrength),
      skin:
        saved.skin === 'custom'
          ? 'custom'
          : (tokens.skins.find((s) => s.id === saved.skin)?.id ?? initial.skin),
      accent: tokens.accents.find((s) => s.id === saved.accent)?.id ?? initial.accent,
      folded: saved.folded === true,
      reduceMotion: saved.reduceMotion === true,
      reduceTransparency: saved.reduceTransparency === true,
      startup:
        saved.startup === 'last'
          ? 'last'
          : (pages.find((page) => page.path === saved.startup)?.path ?? initial.startup),
      pageSize: resolvePageSize(saved.pageSize),
    }
  } catch {
    return initial
  }
}

export function useMedia(query: string) {
  const [matches, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const sync = () => set(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [query])
  return matches
}

export function background(id: string, index: number) {
  const [a, b] = tokens.skins.find((s) => s.id === id)!.colors[index]
  if (id === 'default') return a
  return (
    'radial-gradient(85% 76% at 8% 0%, ' +
    a +
    ', transparent 85%), radial-gradient(74% 68% at 100% 5%, ' +
    b +
    ', transparent 88%)'
  )
}

function useStartup(startPages: StartPages, startup: string, pageId?: string) {
  const [lastFailed, failLast] = useState(false)
  const [lastPage, remember] = useState(() => {
    try {
      const path = startup === 'last' && localStorage.getItem(lastKey)
      return startPages.find((page) => page.path === path)?.path
    } catch {
      return undefined
    }
  })
  // Only a matched business route can be remembered. Never persist URL parameters.
  const current = startPages.find((page) => page.path === pageId)?.path
  useEffect(() => {
    if (current) remember(current)
  }, [current])
  const persisted = startup === 'last' ? (current ?? lastPage) : undefined
  useEffect(() => {
    try {
      if (persisted) localStorage.setItem(lastKey, persisted)
      else localStorage.removeItem(lastKey)
      failLast(false)
    } catch {
      failLast(true)
    }
  }, [persisted])
  const startPath = persisted ?? startPages.find((page) => page.path === startup)?.path ?? startPages[0]?.path
  return { startPath, lastFailed }
}

// Ant Design emits numeric tokens as px variables. Measure one rem so text-only
// resizing also updates runtime dimensions, without double scaling page zoom.
function useRootScale() {
  const [scale, setScale] = useState(() => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16)
  useLayoutEffect(() => {
    const probe = document.createElement('span')
    probe.className = 'astraRemProbe'
    probe.setAttribute('aria-hidden', 'true')
    document.body.append(probe)
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setScale(entry.contentRect.width / 16)
    })
    observer.observe(probe)
    return () => {
      observer.disconnect()
      probe.remove()
    }
  }, [])
  return scale
}

export function usePreferences(startPages: StartPages = [], pageId?: string) {
  const [value, set] = useState(() => read(startPages))
  const [customWallpaper, setCustomWallpaper] = useState<string | null>(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let alive = true
    void loadWallpaper().then((url) => {
      if (alive && url) setCustomWallpaper(url)
    })
    return () => {
      alive = false
    }
  }, [])
  const { startPath, lastFailed } = useStartup(startPages, value.startup, pageId)
  const system = useMedia('(prefers-color-scheme: dark)')
  const touch = useMedia('(pointer: coarse)')
  const systemMotion = useMedia('(prefers-reduced-motion: reduce)')
  const systemTransparency = useMedia(
    '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)',
  )
  const reducedMotion = value.reduceMotion || systemMotion
  const reducedTransparency = value.reduceTransparency || systemTransparency
  const dark = value.mode === '深色' || (value.mode === '跟随系统' && system)
  const index = dark ? 1 : 0
  const [accent, hover, active] = tokens.accents.find((a) => a.id === value.accent)!.colors[index]
  // DESIGN_REFERENCE §3.3, error foreground is independent of the interaction accent.
  const colorError = dark ? '#FDA4AF' : '#BE123C'
  const softControl = { colorBorder: tokens.colors['color.border'][index], colorError }
  const checkControl = { colorBorder: tokens.colors['color.border.control'][index], colorError }
  const density = presets[densities.indexOf(value.density)]
  const scale = useRootScale()
  const height = (touch ? presets[2].control : density.control) * scale
  const small = (touch ? presets[2].control : presets[0].control) * scale
  const [size, line] = typography['text.body']
  const fontSize = size * scale
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.removeProperty('background-color')
    root.dataset.dark = String(dark)
    root.dataset.density = density.name
    root.dataset.reduceMotion = String(reducedMotion)
    root.dataset.reduceTransparency = String(reducedTransparency)
    root.style.colorScheme = dark ? 'dark' : 'light'
    for (const [name, pair] of Object.entries(tokens.colors))
      root.style.setProperty('--' + name.replaceAll('.', '-'), pair[index])
    // Use opaque surfaces so the perceived tint stays even across scrolling content.
    const isCustomWallpaper = value.skin === 'custom' && customWallpaper !== null
    const skinEntry = tokens.skins.find((s) => s.id === value.skin) ?? tokens.skins.find((s) => s.id === initial.skin)!
    const [a, b] = skinEntry.colors[index]
    const tint = value.skin === 'default' || isCustomWallpaper ? 0 : Math.sqrt(value.strength / 100)
    const cardRatio = value.skin === 'default' ? 0 : value.cardStrength / 100
    if (isCustomWallpaper) root.dataset.wallpaper = 'true'
    else delete root.dataset.wallpaper
    const safeUrl = isCustomWallpaper ? customWallpaper.replace(/["\\]/g, '\\$&') : ''
    const vars = {
      'skin-tone': 'color-mix(in srgb, ' + a + ' 70%, ' + b + ')',
      'sidebar-weight': tint * (dark ? 74 : 46) + '%',
      'header-weight': tint * (dark ? 60 : 36) + '%',
      'card-weight': cardRatio * (dark ? 56 : 40) + '%',
      'wallpaper-card-opacity': isCustomWallpaper ? Math.round(76 + (value.cardStrength / 100) * 20) + '%' : '100%',
      accent,
      skin: isCustomWallpaper ? `center / cover no-repeat url("${safeUrl}")` : background(skinEntry.id, index),
      strength: String(isCustomWallpaper ? 0.14 + (value.strength / 100) * 0.68 : value.strength / 100),
    }
    for (const [name, v] of Object.entries(vars)) root.style.setProperty('--' + name, v)
  }, [value, customWallpaper, dark, density, index, accent, reducedMotion, reducedTransparency])
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      fail(false)
    } catch {
      fail(true)
    }
  }, [value])
  return {
    value,
    customWallpaper,
    index,
    startPages,
    startPath,
    failed: failed || lastFailed,
    systemMotion,
    systemTransparency,
    change: (patch: Partial<Preferences>) => set((old) => ({ ...old, ...patch })),
    async setWallpaper(file: File) {
      const dataUrl = await saveWallpaper(file)
      setCustomWallpaper(dataUrl)
      set((old) => ({ ...old, skin: 'custom' }))
    },
    async removeWallpaper() {
      await clearWallpaper()
      setCustomWallpaper(null)
      set((old) => (old.skin === 'custom' ? { ...old, skin: initial.skin } : old))
    },
    themeConfig: {
      algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: {
        motion: !reducedMotion,
        colorPrimary: accent,
        controlHeight: height,
        controlHeightSM: small,
        controlHeightLG: presets[2].control * scale,
        fontSize,
        lineHeight: line / size,
        borderRadius: radii.sm,
        borderRadiusSM: radii.sm,
        borderRadiusLG: radii.md,
        fontFamily: 'inherit',
        colorTextPlaceholder: tokens.colors['color.placeholder'][index],
        colorText: tokens.colors['color.text'][index],
        colorTextSecondary: tokens.colors['color.text.secondary'][index],
        colorBgContainer: tokens.colors['color.surface'][index],
        colorBgElevated: tokens.colors['color.surface.elevated'][index],
        colorBorder: tokens.colors['color.border'][index],
        colorTextLightSolid: tokens.colors['color.onAccent'][index],
      },
      components: {
        Modal: { borderRadiusLG: radii.lg },
        Drawer: { borderRadiusLG: radii.lg },
        Segmented: {
          borderRadius: radii.pill,
          borderRadiusSM: radii.pill,
          borderRadiusLG: radii.pill,
          borderRadiusXS: radii.pill,
        },
        Button: {
          colorError,
          colorErrorHover: colorError,
          colorErrorActive: colorError,
          dangerColor: dark ? tokens.colors['color.canvas'][index] : tokens.colors['color.onAccent'][index],
          fontWeight: typography['text.control'][2],
          contentFontSize: fontSize,
          contentLineHeight: line / size,
          paddingInline: spaces[4] * scale,
          iconGap: spaces[2] * scale,
          primaryShadow: 'none',
          defaultShadow: 'none',
          colorPrimary: accent,
          colorPrimaryHover: hover,
          colorPrimaryActive: active,
          primaryColor: tokens.colors['color.onAccent'][index],
        },
        Form: { colorError, itemMarginBottom: density.block * scale, verticalLabelPadding: '0 0 var(--space-2)' },
        Input: { ...softControl, paddingInline: spaces[3] * scale },
        InputNumber: { ...softControl, paddingInline: spaces[3] * scale },
        Select: softControl,
        Checkbox: checkControl,
        Radio: checkControl,
        DatePicker: {
          ...softControl,
          cellWidth: touch ? small : 36 * scale,
          cellHeight: touch ? small : 26 * scale,
          textHeight: touch ? small : 38 * scale,
          withoutTimeCellHeight: (touch ? 60 : 56) * scale,
        },
      },
    },
  }
}
export type PreferencesState = ReturnType<typeof usePreferences>

export function Controls({ state, children }: { state: PreferencesState; children: ReactNode }) {
  return (
    <StyleProvider layer>
      <ConfigProvider
        locale={zhCN}
        button={{ autoInsertSpace: false }}
        wave={{ disabled: !state.themeConfig.token.motion }}
        theme={state.themeConfig}
      >
        <PageSize.Provider value={state.value.pageSize}>{children}</PageSize.Provider>
      </ConfigProvider>
    </StyleProvider>
  )
}
