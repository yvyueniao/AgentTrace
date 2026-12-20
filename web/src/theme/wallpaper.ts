// 本地自定义壁纸存储：使用浏览器 IndexedDB 持久化图片（支持本机模式与公网演示模式，不污染后端）。
const DB_NAME = 'agenttrace-appearance'
const STORE_NAME = 'wallpapers'
const KEY = 'current'
const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])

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

export async function loadWallpaper(): Promise<string | null> {
  try {
    const db = await openDb()
    try {
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(KEY)
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null)
        req.onerror = () => resolve(null)
      })
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

export async function saveWallpaper(file: File): Promise<string> {
  if (!ALLOWED_MIMES.has(file.type)) {
    throw new Error('只支持 PNG、JPG 或 WebP 格式的图片')
  }
  if (file.size > MAX_BYTES) {
    throw new Error('图片体积不能超过 5 MB')
  }
  const dataUrl = await readAsDataUrl(file)
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(dataUrl, KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('保存壁纸失败'))
    })
  } finally {
    db.close()
  }
  return dataUrl
}

export async function clearWallpaper(): Promise<void> {
  try {
    const db = await openDb()
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).delete(KEY)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      })
    } finally {
      db.close()
    }
  } catch {
    /* 清理失败不影响恢复默认 */
  }
}
