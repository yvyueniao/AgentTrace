// 本地壁纸皮肤库：浏览器 IndexedDB 持久化，最多 6 张、单张 5 MB 以内（支持本机模式与公网演示模式，不污染后端）。
const DB_NAME = 'agenttrace-appearance'
const STORE_NAME = 'wallpapers'
const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])

export const MAX_WALLPAPERS = 6

export type Wallpaper = { id: string; name: string; dataUrl: string; addedAt: number }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器环境不支持本地壁纸存储'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('打开壁纸存储失败'))
  })
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('读取图片失败'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function newId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'wp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function assertFile(file: File) {
  if (!ALLOWED_MIMES.has(file.type)) {
    throw new Error('只支持 PNG、JPG 或 WebP 格式的图片')
  }
  if (file.size > MAX_BYTES) {
    throw new Error('图片体积不能超过 5 MB')
  }
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('读取壁纸失败'))
  })
}

function commit(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('保存壁纸失败'))
    tx.onabort = () => reject(tx.error ?? new Error('保存壁纸失败'))
  })
}

/** 皮肤库全部壁纸，按加入时间排序；旧版只存的一张会自动迁移进来。 */
export async function listWallpapers(): Promise<Wallpaper[]> {
  try {
    const db = await openDb()
    try {
      const store = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME)
      const [values, keys] = await Promise.all([done(store.getAll()), done(store.getAllKeys())])
      const items: Wallpaper[] = []
      const legacy: { key: IDBValidKey; item: Wallpaper }[] = []
      values.forEach((value, index) => {
        const key = keys[index]
        if (typeof value === 'string') {
          const item: Wallpaper = { id: newId(), name: '我的壁纸', dataUrl: value, addedAt: index }
          legacy.push({ key, item })
          items.push(item)
        } else if (value && typeof value.dataUrl === 'string') {
          items.push({
            id: String(key),
            name: typeof value.name === 'string' ? value.name : '我的壁纸',
            dataUrl: value.dataUrl,
            addedAt: typeof value.addedAt === 'number' ? value.addedAt : index,
          })
        }
      })
      if (legacy.length > 0) {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const writable = tx.objectStore(STORE_NAME)
        for (const { key, item } of legacy) {
          writable.put(item, item.id)
          writable.delete(key)
        }
        await commit(tx)
      }
      return items.sort((a, b) => a.addedAt - b.addedAt)
    } finally {
      db.close()
    }
  } catch {
    return []
  }
}

/** 新增一张壁纸；皮肤库满了就拒绝，不覆盖已有的一张。 */
export async function addWallpaper(file: File): Promise<Wallpaper> {
  assertFile(file)
  if ((await listWallpapers()).length >= MAX_WALLPAPERS) {
    throw new Error(`皮肤库最多保存 ${MAX_WALLPAPERS} 张壁纸，请先删除一张`)
  }
  const item: Wallpaper = {
    id: newId(),
    name: file.name || '我的壁纸',
    dataUrl: await readAsDataUrl(file),
    addedAt: Date.now(),
  }
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(item, item.id)
    await commit(tx)
  } finally {
    db.close()
  }
  return item
}

/** 更换皮肤库里某一张的图片，位置与选中状态保持不变。 */
export async function replaceWallpaper(id: string, file: File): Promise<Wallpaper> {
  assertFile(file)
  const current = (await listWallpapers()).find((item) => item.id === id)
  if (!current) {
    throw new Error('这张壁纸已经不在皮肤库里了')
  }
  const item: Wallpaper = { ...current, name: file.name || current.name, dataUrl: await readAsDataUrl(file) }
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(item, id)
    await commit(tx)
  } finally {
    db.close()
  }
  return item
}

/** 单独删除皮肤库里的某一张。 */
export async function removeWallpaper(id: string): Promise<void> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    await commit(tx)
  } finally {
    db.close()
  }
}
