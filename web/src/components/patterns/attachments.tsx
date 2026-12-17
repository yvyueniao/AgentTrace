import './attachments.css'
import { InlineError } from '../overlays/feedback-controls'
import { useEffect, useState } from 'react'
import { Modal, Upload, type UploadFile } from '../primitives/ui'
import { CloudUpload, FileText, FileImage } from 'lucide-react'

type Inspection = { blob: Blob } | { error: string }

async function inspect(file: UploadFile): Promise<Inspection> {
  const source = file.originFileObj
  if (!source) return { error: '无法读取原文件，请重新选择。' }
  const pdf = /\.pdf$/i.test(file.name)
  const png = /\.png$/i.test(file.name)
  const signature = pdf ? [37, 80, 68, 70, 45] : png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
  try {
    const bytes = new Uint8Array(await source.slice(0, signature.length).arrayBuffer())
    if (!signature.every((byte, i) => bytes[i] === byte)) return { error: '文件头与扩展名不符，请检查格式。' }
    const blob = source.slice(0, source.size, pdf ? 'application/pdf' : png ? 'image/png' : 'image/jpeg')
    if (!pdf) {
      const url = URL.createObjectURL(blob)
      try {
        const image = new Image()
        image.src = url
        await image.decode()
      } catch {
        return { error: '图片无法解码，请检查文件是否损坏。' }
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    return { blob }
  } catch {
    return { error: '无法读取文件，请重新选择。' }
  }
}

// A list entry owns its check and preview, so removing or resetting it drops late results.
function AttachmentRow({ file, disabled, remove }: { file: UploadFile; disabled: boolean; remove: () => void }) {
  const [preview, open] = useState(false)
  const [result, setResult] = useState<Inspection>()
  const pdf = /\.pdf$/i.test(file.name)
  useEffect(() => {
    let active = true
    setResult(undefined)
    inspect(file).then((next) => {
      if (active) setResult(next)
    })
    return () => {
      active = false
    }
  }, [file.originFileObj, file.name])
  const error = result && 'error' in result ? result.error : ''
  return (
    <li>
      <div className="attachmentActions">
        {pdf ? <FileText size={17} /> : <FileImage size={17} />}
        <button className="attachmentName" type="button" title={file.name} onClick={() => open(true)}>
          {file.name}
        </button>
        <button type="button" aria-label={'预览' + file.name} onClick={() => open(true)}>
          预览
        </button>
        <button
          type="button"
          className="attachmentRemove"
          disabled={disabled}
          aria-label={'移除' + file.name}
          onClick={remove}
        >
          移除
        </button>
      </div>
      {error ? (
        <div role="alert">{error} 仍保留在列表中。</div>
      ) : result && pdf && navigator.pdfViewerEnabled === false ? (
        <div role="status">浏览器不支持内嵌 PDF，可在预览中下载。</div>
      ) : null}
      {preview && <AttachmentPreview file={file} result={result} close={() => open(false)} />}
    </li>
  )
}

function AttachmentPreview({ file, result, close }: { file: UploadFile; result?: Inspection; close: () => void }) {
  const pdf = /\.pdf$/i.test(file.name)
  const [url, setUrl] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!result || 'error' in result) return
    const local = URL.createObjectURL(result.blob)
    setUrl(local)
    return () => URL.revokeObjectURL(local)
  }, [result])
  return (
    <Modal
      interaction="view"
      open
      centered
      width={pdf ? 940 : 800}
      title={
        <span className="attachmentTitle" title={file.name}>
          {file.name}
        </span>
      }
      onCancel={close}
      footer={null}
    >
      <div className="attachmentPreview">
        {failed || (result && 'error' in result) ? (
          <p role="alert">无法预览，请检查文件格式或文件是否损坏。</p>
        ) : !url ? (
          <p role="status">正在打开预览…</p>
        ) : pdf ? (
          navigator.pdfViewerEnabled === false ? (
            <p>当前浏览器不支持内嵌 PDF 预览。</p>
          ) : (
            <object aria-label="PDF 预览" data={url + '#view=Fit'} type="application/pdf">
              <p>无法内嵌显示，请在新标签页打开。</p>
            </object>
          )
        ) : (
          <img src={url} alt={file.name} onError={() => fail(true)} />
        )}
      </div>
      {url && !failed && (
        <div className="attachmentFooter">
          <span>{Math.max(1, Math.ceil((file.size ?? 0) / 1024))} KB</span>
          <a href={url} target="_blank" rel="noopener noreferrer">
            在新标签页打开
          </a>
          <a href={url} download={file.name}>
            下载
          </a>
        </div>
      )}
    </Modal>
  )
}

const extensions = { PDF: ['.pdf'], PNG: ['.png'], JPG: ['.jpg', '.jpeg'] }
type Format = keyof typeof extensions

export function Attachments({
  id,
  value = [],
  onChange,
  disabled = false,
  limit = 3,
  formats = ['PDF', 'PNG', 'JPG'],
  maxMB = 5,
}: {
  id?: string
  value?: UploadFile[]
  onChange?: (files: UploadFile[]) => void
  disabled?: boolean
  limit?: number
  formats?: readonly [Format, ...Format[]]
  maxMB?: number
}) {
  const [error, warn] = useState('')
  const allowed = formats.flatMap((format) => extensions[format])
  const label = formats.join('、')
  return (
    <div className="attachments">
      <Upload.Dragger
        id={id}
        multiple={limit > 1}
        disabled={disabled || value.length >= limit}
        accept={allowed.join(',')}
        fileList={value}
        beforeUpload={(file, batch) => {
          if (file === batch[0]) warn('')
          if (!allowed.some((ext) => file.name.toLowerCase().endsWith(ext))) {
            warn('仅支持 ' + label.replace(/、([^、]+)$/, ' 和 $1') + ' 文件')
            return Upload.LIST_IGNORE
          }
          if (file.size > maxMB * 1024 * 1024) {
            warn('单个文件不能超过 ' + maxMB + ' MB')
            return Upload.LIST_IGNORE
          }
          return false
        }}
        onChange={({ fileList }) => {
          if (fileList.length > limit) warn('最多添加 ' + limit + ' 个附件')
          onChange?.(fileList.slice(0, limit))
        }}
        showUploadList={false}
      >
        <div className="dropZone">
          <CloudUpload size={22} />
          <div>
            <strong>{value.length >= limit ? '已达到附件上限' : '点击选择或拖入文件'}</strong>
            <small>
              {label} · 每个最多 {maxMB} MB · 最多 {limit} 个
            </small>
          </div>
        </div>
      </Upload.Dragger>
      {value.length > 0 && (
        <>
          <ul>
            {value.map((file) => (
              <AttachmentRow
                key={file.uid}
                file={file}
                disabled={disabled}
                remove={() => {
                  warn('')
                  onChange?.(value.filter((v) => v.uid !== file.uid))
                }}
              />
            ))}
          </ul>
          <small>附件仅保留在本页内存中，刷新后会丢失。</small>
        </>
      )}
      {error && <InlineError>{error}</InlineError>}
    </div>
  )
}
