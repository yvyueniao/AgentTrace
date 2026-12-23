import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { writeTextAtomic } from './fsx.mjs'

// 可调参数与密钥。普通参数值随说明书落盘（文件即真相源），
// 密钥只写笼子本地的 app/.env，任何接口都只回传「是否已配置」。
export const PARAM_TYPES = ['text', 'path', 'number', 'switch', 'select', 'secret']
const PARAM_KEY = /^[a-z][A-Za-z0-9._-]{1,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const MAX_PARAMS = 32
const MAX_TEXT = 500
const MAX_SECRET = 4096
const ENV_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

function text(value) {
  return typeof value === 'string' ? value : undefined
}

function defaultEnvKey(key) {
  return key.toUpperCase().replace(/[.\-]/g, '_')
}

function defaultFor(param) {
  if (param.type === 'number') return param.min
  if (param.type === 'switch') return false
  if (param.type === 'select') return param.options[0][0]
  return ''
}

// 说明书里保存过的取值优先于类型默认值，避免用户上次调好的参数在下次启动时被重置。
function savedOrDefault(param) {
  return param.value !== undefined && param.value !== null ? param.value : defaultFor(param)
}

function checkValue(param, value, code = 'INVALID_PARAM_VALUE') {
  if (param.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < param.min || value > param.max) {
      throw new AppError(code, `参数「${param.label}」必须是 ${param.min}～${param.max} 之间的数字`, 400)
    }
    return value
  }
  if (param.type === 'switch') {
    if (typeof value !== 'boolean') throw new AppError(code, `参数「${param.label}」只能是开启或关闭`, 400)
    return value
  }
  if (param.type === 'select') {
    const allowed = param.options.map((option) => option[0])
    if (typeof value !== 'string' || !allowed.includes(value)) {
      throw new AppError(code, `参数「${param.label}」不在可选范围内`, 400)
    }
    return value
  }
  if (typeof value !== 'string') throw new AppError(code, `参数「${param.label}」必须是文字`, 400)
  if (value.length > MAX_TEXT) throw new AppError(code, `参数「${param.label}」最多 ${MAX_TEXT} 个字`, 400)
  return value
}

function normalizeOne(input, index) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('INVALID_PARAMS', `第 ${index + 1} 个参数必须是对象`, 400)
  }
  const key = text(input.key)
  if (!key || !PARAM_KEY.test(key)) {
    throw new AppError('INVALID_PARAM_KEY', `参数 key 必须小写字母开头，只能包含字母、数字、点、下划线、连字符：${key ?? '(空)'}`, 400)
  }
  const type = input.type
  if (!PARAM_TYPES.includes(type)) {
    throw new AppError('INVALID_PARAM_TYPE', `参数「${key}」的类型只能是 ${PARAM_TYPES.join(' / ')}`, 400)
  }
  const label = text(input.label)?.trim()
  if (!label || label.length > 40) {
    throw new AppError('INVALID_PARAM_LABEL', `参数「${key}」必须有名称为 label，且不超过 40 字`, 400)
  }
  const desc = text(input.desc)?.trim()
  if (desc && desc.length > 120) throw new AppError('INVALID_PARAM_DESC', `参数「${key}」的说明最多 120 字`, 400)

  if (type === 'secret') {
    if (input.value !== undefined && input.value !== null && input.value !== '') {
      throw new AppError('SECRET_VALUE_IN_MANIFEST', `密钥「${label}」不能写进说明书，只允许在笼子本地的 .env 里填写`, 400)
    }
    if (input.arg !== undefined || input.flag !== undefined || input.quote !== undefined) {
      throw new AppError('SECRET_NOT_CLI_PARAM', `密钥「${label}」只能通过环境变量传入，不能作为命令行参数`, 400)
    }
    const envKey = text(input.envKey) ?? defaultEnvKey(key)
    if (!ENV_NAME.test(envKey)) {
      throw new AppError('INVALID_PARAM_ENV_KEY', `密钥「${label}」的环境变量名不合法：${envKey}`, 400)
    }
    return { key, label, ...(desc ? { desc } : {}), ...(input.required === true ? { required: true } : {}), type, envKey }
  }

  const param = { key, label, ...(desc ? { desc } : {}), ...(input.required === true ? { required: true } : {}), type }
  if (input.envKey !== undefined) {
    const envKey = text(input.envKey)
    if (!envKey || !ENV_NAME.test(envKey)) {
      throw new AppError('INVALID_PARAM_ENV_KEY', `参数「${label}」的环境变量名不合法：${input.envKey}`, 400)
    }
    param.envKey = envKey
  }
  if (input.arg !== undefined) {
    if (typeof input.arg !== 'string') throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」的 arg 必须是字符串`, 400)
    param.arg = input.arg
  }
  if (input.flag !== undefined) {
    if (typeof input.flag !== 'string' || input.flag === '') {
      throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」的 flag 必须是非空字符串`, 400)
    }
    param.flag = input.flag
  }
  if (input.quote !== undefined) {
    if (typeof input.quote !== 'boolean') throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」的 quote 只能是 true 或 false`, 400)
    param.quote = input.quote
  }
  if (input.unit !== undefined) param.unit = String(input.unit).slice(0, 16)

  if (type === 'number') {
    const min = Number(input.min)
    const max = Number(input.max)
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
      throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」必须给合法的 min 与 max，且 min 不能大于 max`, 400)
    }
    param.min = min
    param.max = max
    if (input.step !== undefined) {
      const step = Number(input.step)
      if (!Number.isFinite(step) || step <= 0) throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」的 step 必须是正数`, 400)
      param.step = step
    }
    param.value = input.value === undefined || input.value === null ? min : checkValue({ ...param, label }, Number(input.value))
  } else if (type === 'switch') {
    param.value = input.value === undefined || input.value === null ? false : checkValue({ ...param, label }, input.value)
  } else if (type === 'select') {
    if (!Array.isArray(input.options) || input.options.length < 1 || input.options.length > 20) {
      throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」必须给 1–20 个选项`, 400)
    }
    param.options = input.options.map((option, order) => {
      if (!Array.isArray(option) || option.length < 2 || typeof option[0] !== 'string' || typeof option[1] !== 'string') {
        throw new AppError('INVALID_PARAM_VALUE', `参数「${label}」第 ${order + 1} 个选项必须是 [值, 名称]`, 400)
      }
      return [option[0], option[1]]
    })
    param.value = input.value === undefined || input.value === null ? param.options[0][0] : checkValue({ ...param, label }, input.value)
  } else {
    param.value = input.value === undefined || input.value === null ? '' : checkValue({ ...param, label }, input.value)
  }
  return param
}

// 说明书里的 params 字段。static_web 没有独立进程，声明参数只会变成假功能，直接拒绝。
export function normalizeParams(input, appType) {
  if (appType === 'static_web' && Array.isArray(input) && input.length > 0) {
    throw new AppError('PARAMS_NOT_SUPPORTED', '静态网页没有独立进程，不能声明可调参数', 400)
  }
  if (!Array.isArray(input)) throw new AppError('INVALID_PARAMS', 'params 必须是数组', 400)
  if (input.length > MAX_PARAMS) throw new AppError('INVALID_PARAMS', `参数最多 ${MAX_PARAMS} 个`, 400)
  const seen = new Set()
  return input.map((item, index) => {
    const param = normalizeOne(item, index)
    if (seen.has(param.key)) throw new AppError('INVALID_PARAM_KEY', `参数 key 重复：${param.key}`, 400)
    seen.add(param.key)
    return param
  })
}

// 把调用方传来的临时值合并到默认值上；密钥不接受覆盖。
export function validateParamValues(params, values) {
  const input = values ?? {}
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('INVALID_PARAM_VALUE', '参数值必须是对象', 400)
  }
  const known = new Map((params ?? []).map((param) => [param.key, param]))
  for (const key of Object.keys(input)) {
    const param = known.get(key)
    if (!param) throw new AppError('INVALID_PARAM_VALUE', `未知参数：${key}`, 400)
    if (param.type === 'secret') {
      throw new AppError('SECRET_NOT_OVERRIDABLE', `密钥「${param.label}」只能在本机填写，不能通过接口临时传入`, 400)
    }
  }
  const merged = new Map()
  for (const param of params ?? []) {
    if (param.type === 'secret') continue
    // 调用方没传临时值时要保留说明书里保存的默认取值，而不是退回 min/0。
    const value = input[param.key] === undefined ? savedOrDefault(param) : input[param.key]
    merged.set(param.key, checkValue(param, value))
  }
  return merged
}

// args 给 spawn 用（原始值、不加引号），displayArgs 只用于预览与复制。
export function buildParamArgs(params, values) {
  const args = []
  const displayArgs = []
  const env = {}
  for (const param of params ?? []) {
    if (param.type === 'secret') continue
    const value = values.get(param.key)
    const real = value === undefined ? savedOrDefault(param) : value
    if (param.envKey) env[param.envKey] = String(real)
    if (param.type === 'switch') {
      if (real === true && param.flag) {
        args.push(param.flag)
        displayArgs.push(param.flag)
      }
      continue
    }
    if (param.arg === undefined) continue
    const token = String(real)
    if (param.arg !== '') args.push(param.arg)
    if (param.arg !== '') displayArgs.push(param.arg)
    args.push(token)
    displayArgs.push(param.quote ? `"${token.replaceAll('"', '\\"')}"` : token)
  }
  return { args, displayArgs, env }
}

export function envFileFor(cageDir) {
  return path.join(cageDir, 'app', '.env')
}

function stripQuotes(value) {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

export function readEnvFile(file) {
  const values = new Map()
  let raw = ''
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return values
  }
  for (const line of raw.split(/\r?\n/)) {
    const match = ENV_LINE.exec(line)
    if (match) values.set(match[1], stripQuotes(match[2]))
  }
  return values
}

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/)
  } catch {
    return []
  }
}

// 只改目标键所在行，其余行、注释与空行原样保留。
export function writeEnvKey(file, key, value) {
  if (!ENV_NAME.test(key)) throw new AppError('INVALID_PARAM_ENV_KEY', `环境变量名不合法：${key}`, 400)
  if (typeof value !== 'string' || value === '') throw new AppError('INVALID_PARAM_VALUE', '密钥不能为空', 400)
  if (/[\r\n]/.test(value)) throw new AppError('INVALID_PARAM_VALUE', '密钥不能包含换行', 400)
  if (value.length > MAX_SECRET) throw new AppError('INVALID_PARAM_VALUE', `密钥最多 ${MAX_SECRET} 个字符`, 400)
  const lines = readLines(file)
  if (lines.length > 0 && lines.at(-1) === '') lines.pop()
  const next = `${key}=${value}`
  let replaced = false
  const output = lines.map((line) => {
    const match = ENV_LINE.exec(line)
    if (match && match[1] === key) {
      replaced = true
      return next
    }
    return line
  })
  if (!replaced) output.push(next)
  writeTextAtomic(file, output.join('\n') + '\n')
}

export function removeEnvKey(file, key) {
  const lines = readLines(file)
  if (lines.length === 0) return
  const kept = lines.filter((line) => {
    const match = ENV_LINE.exec(line)
    return !(match && match[1] === key)
  })
  writeTextAtomic(file, kept.length > 0 ? kept.join('\n').replace(/\n+$/, '') + '\n' : '')
}

// 对外的说明书视图：secret 项永远不带值，只带 configured。
export function describeParams(manifest, cageDir) {
  const secrets = {}
  const secretParams = (manifest.params ?? []).filter((param) => param.type === 'secret')
  const stored = secretParams.length > 0 ? readEnvFile(envFileFor(cageDir)) : new Map()
  const params = (manifest.params ?? []).map((param) => {
    if (param.type !== 'secret') return { ...param }
    const value = stored.get(param.envKey)
    const configured = typeof value === 'string' && value !== ''
    secrets[param.key] = configured
    return { ...param, configured }
  })
  return { params, secrets }
}

function expand(value, context) {
  return String(value).replace(/\$\{(CAGE|ROOT|APP|ENV|DATA|OUTPUTS|LOGS)\}/g, (_, key) => context[key.toLowerCase()])
}

// 纯计算，不执行任何东西：给「复制启动命令」用。
export function previewCommand(manifest, context, values) {
  const launch = manifest.launch ?? {}
  const params = manifest.params ?? []
  const merged = validateParamValues(params, values ?? {})
  const built = buildParamArgs(params, merged)
  const cwd = path.resolve(context.cage, launch.cwd ?? 'app')
  let program = expand(launch.command ?? '', context)
  if (program === 'node' || program === 'node.exe') program = process.execPath
  else if (/[\\/]/.test(program)) program = path.resolve(context.cage, program)
  const base = (launch.args ?? []).map((arg) => expand(arg, context))
  // displayArgs 已按 quote 处理过，这里只给程序与基础参数补引号，避免二次包裹。
  const quoteToken = (token) => (/\s/.test(token) ? `"${token.replaceAll('"', '\\"')}"` : token)
  const command = [...[program, ...base].map(quoteToken), ...built.displayArgs].join(' ')
  return { command, args: [...base, ...built.args], program, cwd }
}
