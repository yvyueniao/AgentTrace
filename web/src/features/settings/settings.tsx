import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react'
import { useOutletContext, useSearchParams } from 'react-router'
import { Button, Modal, Switch } from '../../components/primitives/ui'
import {
  Activity,
  Check,
  FolderKanban,
  ImagePlus,
  Layers3,
  Palette,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react'
import { navigationTheme as tokens } from '../../theme/navigation.generated'
import { background, densities, initial, isCustomHex, modes, useMedia, wallpaperTuning } from '../../theme/appearance'
import type { PreferencesState } from '../../theme/appearance'
import { MAX_WALLPAPERS } from '../../theme/wallpaper'
import { PageActions } from '../../layouts/actions'
import { SectionLinks } from '../../components/patterns/navigation'
import { BusinessSettings, type SettingsTab } from './business-settings'
import './settings.css'

const TABS: { key: SettingsTab; title: string; to: string }[] = [
  { key: 'appearance', title: '外观', to: '/settings?tab=appearance' },
  { key: 'ai', title: 'AI 权限', to: '/settings?tab=ai' },
  { key: 'storage', title: '文件与存储', to: '/settings?tab=storage' },
  { key: 'mcp', title: '连接 AI 助手', to: '/settings?tab=mcp' },
]

function Group({
  title,
  reset,
  children,
  ref,
}: {
  ref?: Ref<HTMLElement>
  title: string
  reset: () => void
  children: ReactNode
}) {
  return (
    <section className="settingGroup" ref={ref} aria-label={title}>
      <div className="groupHeading">
        <h2>{title}</h2>
        <Button type="text" icon={<RotateCcw size={14} />} aria-label={'重置' + title} onClick={reset}>
          重置
        </Button>
      </div>
      {children}
    </section>
  )
}

function Preview({ state }: { state: PreferencesState }) {
  const { value: p, index, customWallpaper } = state
  const isCustom = p.skin === 'custom' && Boolean(customWallpaper)
  const skinName = isCustom
    ? '自定义壁纸'
    : isCustomHex(p.skin)
      ? '自选 ' + p.skin.toUpperCase()
      : (tokens.skins.find((s) => s.id === p.skin)?.name ?? '默认')
  const cardName =
    p.cardSkin === 'follow'
      ? '跟随壁纸'
      : isCustomHex(p.cardSkin)
        ? '自选 ' + p.cardSkin.toUpperCase()
        : (tokens.skins.find((s) => s.id === p.cardSkin)?.name ?? '跟随壁纸')
  const accentName = isCustomHex(p.accent)
    ? '自选 ' + p.accent.toUpperCase()
    : (tokens.accents.find((a) => a.id === p.accent)?.name ?? '海盐蓝')
  return (
    <figure className="livePreview">
      <figcaption>实时预览</figcaption>
      <div className={'liveCanvas' + (p.folded ? ' miniFolded' : '')} aria-hidden="true">
        <div className="miniSidebar">
          <strong>
            <Layers3 size={14} />
            <span>工作台</span>
          </strong>
          <div>
            <FolderKanban size={14} />
            <span>导航一</span>
          </div>
          <div>
            <Activity size={14} />
            <span>导航二</span>
          </div>
          <div>
            <Users size={14} />
            <span>导航三</span>
          </div>
        </div>
        <div className="miniBody">
          <div className="miniHeader">
            页面标题 <span>操作</span>
          </div>
          <div className="miniCard">
            {['条目一', '条目二', '条目三'].map((name, i) => (
              <div key={name}>
                {name}
                <i>
                  <b style={{ width: [78, 52, 36][i] + '%' }} />
                </i>
              </div>
            ))}
          </div>
        </div>
      </div>
      <p>
        {skinName} · 背景 {p.skin === 'default' ? 0 : p.strength}% · 卡片 {p.skin === 'default' ? 0 : p.cardStrength}% ·{' '}
        {isCustom ? `卡片底色 ${cardName} · ` : ''}
        {isCustom ? `遮罩 ${p.wallpaperScrim}% · 模糊 ${p.wallpaperBlur}px · 磨砂 ${p.cardFrost}px · ` : ''}
        {accentName} · {index ? '深色' : '浅色'} · {p.density}
      </p>
    </figure>
  )
}

export function SettingsPage() {
  const { state } = useOutletContext<{ state: PreferencesState }>()
  const {
    value: p,
    change,
    index,
    failed,
    wallpapers,
    customWallpaper,
    pickWallpaper,
    uploadWallpaper,
    swapWallpaper,
    deleteWallpaper,
  } = state
  const [params] = useSearchParams()
  const [confirmReset, askReset] = useState(false)
  const [wallpaperError, setWallpaperError] = useState('')
  const addInput = useRef<HTMLInputElement>(null)
  const swapInput = useRef<HTMLInputElement>(null)
  // 皮肤库里选中的那张：点选切换、更换、单独删除都作用在它身上。
  const active = wallpapers.find((item) => item.id === p.wallpaperId) ?? wallpapers[0] ?? null
  const activeId = active?.id ?? null
  const isCustom = p.skin === 'custom' && Boolean(customWallpaper)
  const full = wallpapers.length >= MAX_WALLPAPERS
  // 减少透明效果（系统或手动）开启时，遮罩、模糊、磨砂一律不生效。
  const reduced = p.reduceTransparency || state.systemTransparency
  const guard = (task: () => Promise<void>) => {
    setWallpaperError('')
    void task().catch((err) => {
      setWallpaperError(err instanceof Error ? err.message : '操作壁纸失败')
    })
  }
  const narrow = useMedia('(max-width: 479px)')
  const layoutRef = useRef<HTMLDivElement>(null)
  const section = params.get('section')
  const tab: SettingsTab = TABS.find((item) => item.key === params.get('tab'))?.key ?? 'appearance'
  useEffect(() => {
    if (tab !== 'appearance') return
    if (section === 'layout') layoutRef.current?.scrollIntoView({ block: 'start' })
  }, [section, tab])
  const neutral = p.skin === 'default'
  function option(
    field: 'mode' | 'skin' | 'density' | 'accent' | 'cardSkin',
    id: string,
    name: string,
    children?: ReactNode,
  ) {
    return (
      <label key={id}>
        <input
          type="radio"
          name={field}
          aria-label={name}
          checked={p[field] === id}
          onChange={() => change({ [field]: id })}
        />
        {children}
        <span>{name}</span>
      </label>
    )
  }
  const resetButton = (
    <Button className="resetInterface" icon={<RotateCcw size={16} />} onClick={() => askReset(true)}>
      恢复默认设置
    </Button>
  )
  return (
    <div className="settingsPage">
      <PageActions>
        <SectionLinks className="sections" current={'/settings?tab=' + tab} label="设置分区" items={TABS} />
        {!narrow && tab === 'appearance' && resetButton}
      </PageActions>
      {tab === 'appearance' && (
        <section className="card options" aria-label="界面设置">
          <div className="preferences">
            <div className="fields">
              <Group
                title="主题与颜色"
                reset={() =>
                  change({
                    skin: initial.skin,
                    strength: initial.strength,
                    cardStrength: initial.cardStrength,
                    cardSkin: initial.cardSkin,
                    wallpaperScrim: initial.wallpaperScrim,
                    wallpaperBlur: initial.wallpaperBlur,
                    cardFrost: initial.cardFrost,
                    accent: initial.accent,
                    mode: initial.mode,
                  })
                }
              >
                <fieldset>
                  <legend>背景主题</legend>
                  <div className="choices skins">
                    {tokens.skins
                      .filter((s) => s.id !== 'warm-sand')
                      .map((s) =>
                        option(
                          'skin',
                          s.id,
                          s.name,
                          <span
                            className="swatch"
                            style={{
                              background: background(s.id, index),
                              backgroundColor: 'var(--color-canvas)',
                            }}
                          >
                            {p.skin === s.id && <Check size={18} />}
                          </span>,
                        ),
                      )}
                    <label
                      className="colorPickerOption"
                      data-selected={isCustomHex(p.skin) ? 'true' : undefined}
                      title={isCustomHex(p.skin) ? '自选背景 ' + p.skin.toUpperCase() : '从颜色盘自选背景主题'}
                    >
                      <input
                        type="color"
                        className="hiddenColorInput"
                        aria-label="自选背景主题"
                        value={isCustomHex(p.skin) ? p.skin : tokens.skins[1].colors[index][0]}
                        onInput={(e) => change({ skin: e.currentTarget.value.toLowerCase() })}
                        onChange={(e) => change({ skin: e.currentTarget.value.toLowerCase() })}
                      />
                      <span
                        className={'swatch' + (isCustomHex(p.skin) ? '' : ' swatchPicker')}
                        style={
                          isCustomHex(p.skin)
                            ? { background: background(p.skin, index), backgroundColor: 'var(--color-canvas)' }
                            : undefined
                        }
                      >
                        {isCustomHex(p.skin) ? <Check size={18} /> : <Palette size={16} className="swatchPickerIcon" />}
                      </span>
                      <span>自选颜色</span>
                    </label>
                    {wallpapers.map((item) => (
                      <label key={item.id}>
                        <input
                          type="radio"
                          name="skin"
                          aria-label={'壁纸 ' + item.name}
                          checked={isCustom && activeId === item.id}
                          onChange={() => pickWallpaper(item.id)}
                        />
                        <span
                          className="swatch"
                          style={{ background: `center / cover no-repeat url("${item.dataUrl}")` }}
                        >
                          {isCustom && activeId === item.id && <Check size={18} />}
                        </span>
                        <span>{item.name}</span>
                      </label>
                    ))}
                    {!full && (
                      <label>
                        <input
                          ref={addInput}
                          className="hiddenFileInput"
                          type="file"
                          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                          aria-label="添加自定义壁纸"
                          onChange={(event) => {
                            const file = event.target.files?.[0]
                            event.target.value = ''
                            if (file) guard(() => uploadWallpaper(file))
                          }}
                        />
                        <span className="swatch swatchCustom">
                          <ImagePlus size={18} className="swatchUploadIcon" />
                        </span>
                        <span>添加壁纸</span>
                      </label>
                    )}
                  </div>
                  <input
                    ref={swapInput}
                    className="hiddenFileInput"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    aria-label="更换当前壁纸"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file && activeId) guard(() => swapWallpaper(activeId, file))
                    }}
                  />
                  {(p.skin === 'custom' || wallpapers.length > 0 || wallpaperError) && (
                    <div className="wallpaperBar">
                      <Button
                        size="small"
                        icon={<ImagePlus size={14} />}
                        disabled={full}
                        onClick={() => addInput.current?.click()}
                      >
                        添加壁纸
                      </Button>
                      {activeId && (
                        <>
                          <Button
                            size="small"
                            icon={<RefreshCw size={14} />}
                            onClick={() => swapInput.current?.click()}
                          >
                            更换这张
                          </Button>
                          <Button
                            size="small"
                            icon={<Trash2 size={14} />}
                            onClick={() => guard(() => deleteWallpaper(activeId))}
                          >
                            删除这张
                          </Button>
                        </>
                      )}
                      <span className="wallpaperNote">
                        {wallpaperError ||
                          `皮肤库 ${wallpapers.length}/${MAX_WALLPAPERS} 张 · 仅保存在本机浏览器，已自动开启磨砂护栏保证文字清晰（PNG/JPG/WebP，单张 5 MB 内）`}
                      </span>
                    </div>
                  )}
                </fieldset>
                {isCustom && (
                  <fieldset>
                    <legend>卡片底色</legend>
                    <div className="choices skins">
                      <label>
                        <input
                          type="radio"
                          name="cardSkin"
                          aria-label="跟随壁纸"
                          checked={p.cardSkin === 'follow'}
                          onChange={() => change({ cardSkin: 'follow' })}
                        />
                        <span className="swatch swatchFollow" />
                        <span>跟随壁纸</span>
                      </label>
                      {tokens.skins
                        .filter((s) => s.id !== 'warm-sand')
                        .map((s) =>
                          option(
                            'cardSkin',
                            s.id,
                            s.name,
                            <span
                              className="swatch"
                              style={{
                                background: background(s.id, index),
                                backgroundColor: 'var(--color-canvas)',
                              }}
                            >
                              {p.cardSkin === s.id && <Check size={18} />}
                            </span>,
                          ),
                        )}
                      <label
                        className="colorPickerOption"
                        data-selected={isCustomHex(p.cardSkin) ? 'true' : undefined}
                        title={
                          isCustomHex(p.cardSkin) ? '自选颜色 ' + p.cardSkin.toUpperCase() : '从颜色盘自选卡片底色'
                        }
                      >
                        <input
                          type="color"
                          className="hiddenColorInput"
                          aria-label="自选卡片底色"
                          value={isCustomHex(p.cardSkin) ? p.cardSkin : tokens.skins[1].colors[index][0]}
                          onInput={(e) => change({ cardSkin: e.currentTarget.value.toLowerCase() })}
                          onChange={(e) => change({ cardSkin: e.currentTarget.value.toLowerCase() })}
                        />
                        <span
                          className={'swatch' + (isCustomHex(p.cardSkin) ? '' : ' swatchPicker')}
                          style={
                            isCustomHex(p.cardSkin)
                              ? { background: 'linear-gradient(135deg, ' + p.cardSkin + ', var(--color-surface))' }
                              : undefined
                          }
                        >
                          {isCustomHex(p.cardSkin) ? (
                            <Check size={18} />
                          ) : (
                            <Palette size={16} className="swatchPickerIcon" />
                          )}
                        </span>
                        <span>自选颜色</span>
                      </label>
                    </div>
                  </fieldset>
                )}
                <label className="strength">
                  背景强度 <output>{neutral ? 0 : p.strength}%</output>
                  <input
                    aria-label="背景强度"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    disabled={neutral}
                    value={neutral ? 0 : p.strength}
                    onChange={(e) => change({ strength: +e.target.value })}
                  />
                </label>
                <label className="strength">
                  卡片背景强度 <output>{neutral ? 0 : p.cardStrength}%</output>
                  <input
                    aria-label="卡片背景强度"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    disabled={neutral}
                    value={neutral ? 0 : p.cardStrength}
                    onChange={(e) => change({ cardStrength: +e.target.value })}
                  />
                </label>
                {isCustom && (
                  <div className="skinTuning" role="group" aria-labelledby="skin-tuning-title">
                    <div className="skinTuningHead">
                      <span id="skin-tuning-title" className="skinTuningTitle">
                        壁纸遮罩与磨砂
                      </span>
                      <Button
                        size="small"
                        icon={<RotateCcw size={14} />}
                        onClick={() =>
                          change({
                            wallpaperScrim: initial.wallpaperScrim,
                            wallpaperBlur: initial.wallpaperBlur,
                            cardFrost: initial.cardFrost,
                          })
                        }
                      >
                        重置
                      </Button>
                    </div>
                    <label className="strength">
                      遮罩强度 <output>{p.wallpaperScrim}%</output>
                      <input
                        aria-label="遮罩强度"
                        type="range"
                        min={wallpaperTuning.scrim.min}
                        max={wallpaperTuning.scrim.max}
                        step="1"
                        value={p.wallpaperScrim}
                        onChange={(e) => change({ wallpaperScrim: +e.target.value })}
                      />
                    </label>
                    <label className="strength">
                      背景模糊 <output>{p.wallpaperBlur} px</output>
                      <input
                        aria-label="背景模糊"
                        type="range"
                        min={wallpaperTuning.blur.min}
                        max={wallpaperTuning.blur.max}
                        step="1"
                        value={p.wallpaperBlur}
                        onChange={(e) => change({ wallpaperBlur: +e.target.value })}
                      />
                    </label>
                    <label className="strength">
                      卡片磨砂强度 <output>{p.cardFrost} px</output>
                      <input
                        aria-label="卡片磨砂强度"
                        type="range"
                        min={wallpaperTuning.frost.min}
                        max={wallpaperTuning.frost.max}
                        step="1"
                        value={p.cardFrost}
                        onChange={(e) => change({ cardFrost: +e.target.value })}
                      />
                    </label>
                    <p className="skinTuningNote">
                      {reduced
                        ? '已开启「减少透明效果」，遮罩、模糊与磨砂暂不生效。'
                        : '只作用于自定义壁纸，整页与右侧预览实时联动。'}
                    </p>
                  </div>
                )}
                <fieldset>
                  <legend>交互主色</legend>
                  <div className="choices accents">
                    {tokens.accents
                      .filter((a) => a.id !== 'indigo')
                      .map((a) =>
                        option(
                          'accent',
                          a.id,
                          a.name,
                          <span className="colorDot" style={{ background: a.colors[index][0] }}>
                            {p.accent === a.id && <Check size={17} />}
                          </span>,
                        ),
                      )}
                    <label
                      className="colorPickerOption"
                      data-selected={isCustomHex(p.accent) ? 'true' : undefined}
                      title={isCustomHex(p.accent) ? '自选主色 ' + p.accent.toUpperCase() : '从颜色盘自选交互主色'}
                    >
                      <input
                        type="color"
                        className="hiddenColorInput"
                        aria-label="自选交互主色"
                        value={isCustomHex(p.accent) ? p.accent : tokens.accents[0].colors[index][0]}
                        onInput={(e) => change({ accent: e.currentTarget.value.toLowerCase() })}
                        onChange={(e) => change({ accent: e.currentTarget.value.toLowerCase() })}
                      />
                      <span
                        className={'colorDot' + (isCustomHex(p.accent) ? '' : ' colorDotPicker')}
                        style={isCustomHex(p.accent) ? { background: p.accent } : undefined}
                      >
                        {isCustomHex(p.accent) && <Check size={17} />}
                      </span>
                      <span>自选颜色</span>
                    </label>
                  </div>
                </fieldset>
                <fieldset>
                  <legend>明暗模式</legend>
                  <div className="modes">{modes.map((name) => option('mode', name, name))}</div>
                </fieldset>
              </Group>
              <div ref={layoutRef} className="layoutGroup">
                <Group title="布局与导航" reset={() => change({ density: initial.density, folded: initial.folded })}>
                  <fieldset>
                    <legend>界面密度</legend>
                    <div className="choices densityChoices">
                      {densities.map((name, i) =>
                        option(
                          'density',
                          name,
                          name,
                          <span className="lines" style={{ gap: 'var(--space-' + (i + 1) + ')' }}>
                            <i />
                            <i />
                            <i />
                          </span>,
                        ),
                      )}
                    </div>
                  </fieldset>
                  <div className="foldChoice">
                    <div>
                      <label htmlFor="fold">折叠左侧导航</label>
                      <p>仅影响桌面端，与侧栏顶部的折叠按钮同步。</p>
                    </div>
                    <Switch
                      id="fold"
                      aria-label="折叠左侧导航"
                      checked={p.folded}
                      onChange={(folded) => change({ folded })}
                    />
                  </div>
                </Group>
              </div>
              <Group
                title="视觉效果"
                reset={() =>
                  change({
                    reduceMotion: initial.reduceMotion,
                    reduceTransparency: initial.reduceTransparency,
                  })
                }
              >
                {(
                  [
                    ['reduceMotion', '减少动效', state.systemMotion, '关闭界面切换和控件过渡动画。'],
                    [
                      'reduceTransparency',
                      '减少透明效果',
                      state.systemTransparency,
                      '侧栏使用实色背景，关闭背景模糊。',
                    ],
                  ] as const
                ).map(([key, label, system, hint]) => (
                  <div className="foldChoice" key={key}>
                    <div>
                      <label htmlFor={key}>{label}</label>
                      <p id={key + 'Hint'}>{system ? '系统已开启，优先使用系统设置。' : hint}</p>
                    </div>
                    <Switch
                      id={key}
                      aria-label={label}
                      aria-describedby={key + 'Hint'}
                      checked={system || p[key]}
                      disabled={system}
                      onChange={(enabled) => change({ [key]: enabled })}
                    />
                  </div>
                ))}
              </Group>
            </div>
            <Preview state={state} />
          </div>
          <footer>
            <p role="status">
              {failed
                ? '当前浏览器无法保存，本次访问仍可使用。'
                : '修改自动保存在当前浏览器。主题色不影响业务状态和图表配色。'}
            </p>
            {narrow && resetButton}
          </footer>
        </section>
      )}
      {tab !== 'appearance' && <BusinessSettings tab={tab} />}
      <Modal
        interaction="confirm"
        centered
        open={confirmReset}
        title="恢复全部默认设置？"
        okText="确认恢复"
        cancelText="取消"
        onCancel={() => askReset(false)}
        onOk={() => {
          change(initial)
          askReset(false)
        }}
      >
        <p>主题、布局和视觉效果将恢复默认值。表格列设置和图表偏好会保留。</p>
      </Modal>
    </div>
  )
}
