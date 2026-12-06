/**
 * dsh-musicai —— 宿主半边。
 *
 * 职责只有两件：
 *  1. 给右侧栏面板提供同源 HTTP 端点（列出/读取/新建/保存 `.musicai` 文件），
 *     所有读写都经过 `ctx.fs`，因此受会话沙箱与工作区边界约束；
 *  2. 注册 `musicai` 工具，让模型与用户编辑的是同一份文件 —— 面板轮询同一个
 *     端点发现版本变化后自动重载。
 *
 * 浏览器半边的面板在 `client.js`；两边共享 `score.js` 里的格式定义。
 */

import {
  EXTENSION,
  INSTRUMENTS,
  createScore,
  normalizeScore,
  serializeScore,
  summarizeScore,
} from './score.js'
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertWavToMp3, ensureFfmpeg, findFfmpeg, removeTemp } from './ffmpeg.js'

/** 面板使用的接口前缀（prefix 路由）。 */
export const API_PREFIX = '/musicai/api'

/** 写请求必须带的请求头：跨站表单设不了它，起 CSRF 围栏作用。 */
export const REQUEST_HEADER = 'x-musicai-request'

const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_LIST_FILES = 200
const MAX_DETAILS_CHARS = 20000
const MAX_AUDIO_BYTES = 24 * 1024 * 1024
/** 导出时客户端上传的是渲染好的 WAV，立体声 44.1kHz 16bit 每分钟约 10MB。 */
const EXPORT_MAX_BYTES = 160 * 1024 * 1024

/** 音频轨允许引用的扩展名与对应的 Content-Type。 */
const AUDIO_MIME = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  webm: 'audio/webm',
}

const INSTRUMENT_LIST = INSTRUMENTS.join('、')

/** 插件自带的采样库目录（与 index.js 同级）。 */
const SAMPLE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'assets', 'samples')
const SAMPLE_MIME = { mp3: 'audio/mpeg', wav: 'audio/wav' }
/** 只允许 `<instrument>/<midi>.<ext>` 形状，杜绝路径穿越。 */
const SAMPLE_NAME = /^[a-z][a-z0-9-]*\/[0-9]{1,3}\.(?:mp3|wav)$/

export const name = 'musicai'

export const inject = ['tools', 'fs', 'sessions', 'sandboxPolicy', 'webServer']

/**
 * 注册 HTTP 端点与 `musicai` 工具。
 * @param ctx - 插件上下文。
 */
export function apply(ctx) {
  const log = (...args) => console.error('[musicai]', ...args)

  function sessionOf(sessionId) {
    try {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
      const session = ctx.sessions.get(sessionId)
      return session === undefined || session === null ? undefined : session
    } catch {
      return undefined
    }
  }

  function policyFor(sessionId) {
    try {
      const session = sessionOf(sessionId)
      return session === undefined ? ctx.sandboxPolicy.resolve() : ctx.sandboxPolicy.resolve({ session })
    } catch {
      return undefined
    }
  }

  function workspaceRootOf(sessionId) {
    try {
      const policy = policyFor(sessionId)
      if (policy !== undefined && typeof policy.workspaceRoot === 'string' && policy.workspaceRoot.length > 0) {
        return policy.workspaceRoot
      }
      const session = sessionOf(sessionId)
      if (session === undefined) return undefined
      const header = session.header
      if (header === undefined || header === null) return undefined
      return typeof header.cwd === 'string' && header.cwd.length > 0 ? header.cwd : undefined
    } catch {
      return undefined
    }
  }

  function sessionIdOf(exec) {
    try {
      const agent = exec?.agent
      return typeof agent?.id === 'string' && agent.id.length > 0 ? agent.id : undefined
    } catch {
      return undefined
    }
  }

  function httpError(status, message) {
    const error = new Error(message)
    error.status = status
    return error
  }

  function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(Object.assign({ ok: status < 400 }, payload)), {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }

  async function readJsonBody(request) {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) throw httpError(413, '请求体超过 ' + MAX_BODY_BYTES + ' 字节')
    try {
      return JSON.parse(text)
    } catch {
      throw httpError(400, '请求体不是合法 JSON')
    }
  }

  /** 读完 Node 请求体；超过上限先销毁连接再报错。音频导入用二进制，所以按字节返回。 */
  function readNodeBuffer(req, limit) {
    const max = typeof limit === 'number' ? limit : MAX_BODY_BYTES
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > max) {
          reject(httpError(413, '请求体超过 ' + max + ' 字节'))
          if (typeof req.destroy === 'function') req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', reject)
    })
  }

  /** 把一个 Node 请求包装成 handleApi 用到的最小请求视图。 */
  function nodeRequestView(req) {
    const headers = {}
    for (const [key, value] of Object.entries(req.headers ?? {})) headers[key.toLowerCase()] = value
    let cached = null
    const body = async () => {
      if (cached === null) {
        const route = String(req.url ?? '').split('?')[0]
        cached = await readNodeBuffer(req, route.endsWith('/export') ? EXPORT_MAX_BYTES : MAX_AUDIO_BYTES)
      }
      return cached
    }
    return {
      method: typeof req.method === 'string' ? req.method : 'GET',
      url: 'http://localhost' + (typeof req.url === 'string' ? req.url : '/'),
      headers: {
        get(name) {
          const value = headers[String(name).toLowerCase()]
          return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value
        },
      },
      async text() {
        return (await body()).toString('utf8')
      },
      async arrayBuffer() {
        const buffer = await body()
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
      },
    }
  }

  /** 面板日志落到系统临时目录，便于排查真实浏览器里的问题。 */
  async function appendLogLine(entry) {
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'
    await appendFile(join(tmpdir(), 'dsh-musicai-panel.log'), line, 'utf8')
  }

  /** 导出任务：客户端上传 WAV，宿主用 ffmpeg 转 MP3，界面轮询进度。 */
  const exportJobs = new Map()

  function pruneExportJobs() {
    const now = Date.now()
    for (const [id, job] of exportJobs) {
      if (now - job.createdAt > 30 * 60 * 1000) exportJobs.delete(id)
    }
  }

  async function runExport(job, wavBytes, mp3Absolute, mp3Label) {
    const wavPath = join(tmpdir(), job.id + '.wav')
    const mp3Path = join(tmpdir(), job.id + '.mp3')
    try {
      await writeFile(wavPath, wavBytes)
      job.message = '正在查找 ffmpeg…'
      const found = await ensureFfmpeg((event) => {
        job.message = event.phase === 'download' ? '首次导出需要下载 ffmpeg，请稍等…' : '正在解压 ffmpeg…'
      })
      job.ffmpeg = { source: found.source, version: found.version }
      job.message = '正在转码 MP3…'
      const result = await convertWavToMp3(found.path, wavPath, mp3Path, { bitrate: '192k' })
      await writeFile(mp3Absolute, await readFile(mp3Path))
      job.state = 'done'
      job.message = '导出完成'
      job.path = mp3Label
      job.bytes = result.bytes
      log('导出完成', mp3Label, result.bytes + ' 字节')
    } finally {
      await removeTemp(wavPath)
      await removeTemp(mp3Path)
    }
  }

  /** 把 handleApi 的 Response 写回 Node 响应；JSON 走文本，其余按二进制写。 */
  async function handleNodeApi(req, res) {
    try {
      const response = await handleApi(nodeRequestView(req))
      const contentType = response.headers.get('content-type') ?? ''
      res.statusCode = response.status
      for (const [key, value] of response.headers) res.setHeader(key, value)
      if (contentType.includes('application/json')) {
        res.end(await response.text())
      } else {
        res.end(Buffer.from(await response.arrayBuffer()))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log('接口异常', req?.url, message)
      res.statusCode = 500
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: error?.code === 'FS_TOO_LARGE' ? '文件太大，超过 ' + MAX_AUDIO_BYTES + ' 字节' : message }))
    }
  }

  function relativeToRoot(root, absolutePath) {
    const rootPath = root.replace(/[\\/]+$/, '')
    if (absolutePath === rootPath) return ''
    if (absolutePath.startsWith(rootPath + '\\') || absolutePath.startsWith(rootPath + '/')) {
      return absolutePath.slice(rootPath.length + 1).split('\\').join('/')
    }
    return null
  }

  async function resolveScorePath(sessionId, rawPath) {
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0) throw httpError(400, '缺少文件路径')
    const trimmed = rawPath.trim()
    const base = trimmed.split(/[\\/]/).pop() ?? trimmed
    const raw = base.toLowerCase().endsWith(EXTENSION) || base.includes('.') ? trimmed : trimmed + EXTENSION
    const root = workspaceRootOf(sessionId)
    if (root === undefined) {
      throw httpError(400, '无法确定当前会话的工作区；请在带工作目录的会话里打开 MusicAI 面板')
    }
    const target = await ctx.fs.resolve(raw, { cwd: root })
    const absolutePath = ctx.fs.processPath(target)
    if (!absolutePath.toLowerCase().endsWith(EXTENSION)) {
      throw httpError(400, '只支持 ' + EXTENSION + ' 文件')
    }
    const relativePath = relativeToRoot(root, absolutePath)
    if (relativePath !== null) return { target, root, absolutePath, relativePath, outside: false }
    // 工作区外的绝对路径：只有部署策略允许任意位置时才放行（宽权限会话里用户可选任意目录）。
    const policy = policyFor(sessionId)
    if (policy === undefined || policy.mode !== 'danger-full-access') {
      throw httpError(403, '只能访问工作区里的文件；当前策略不允许工作区外的路径')
    }
    return { target, root, absolutePath, relativePath: absolutePath, outside: true }
  }

  /**
   * 解析一个音频文件引用：路径同样支持工作区相对路径与（宽权限下的）绝对路径。
   * @param sessionId - 会话 id。
   * @param rawPath - 用户或乐谱里写的路径。
   * @returns 目标与用于显示的路径。
   */
  async function resolveAudioPath(sessionId, rawPath) {
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0) throw httpError(400, '缺少音频路径')
    const root = workspaceRootOf(sessionId)
    if (root === undefined) {
      throw httpError(400, '无法确定当前会话的工作区；请在带工作目录的会话里打开 MusicAI 面板')
    }
    const target = await ctx.fs.resolve(rawPath.trim(), { cwd: root })
    const absolutePath = ctx.fs.processPath(target)
    const extension = (absolutePath.split('.').pop() ?? '').toLowerCase()
    if (!AUDIO_MIME[extension]) {
      throw httpError(415, '不支持的音频格式：' + (extension || '未知') + '（可用 ' + Object.keys(AUDIO_MIME).join('/') + '）')
    }
    const relativePath = relativeToRoot(root, absolutePath)
    if (relativePath !== null) return { target, absolutePath, relativePath }
    const policy = policyFor(sessionId)
    if (policy === undefined || policy.mode !== 'danger-full-access') {
      throw httpError(403, '只能访问工作区里的音频文件；当前策略不允许工作区外的路径')
    }
    return { target, absolutePath, relativePath: absolutePath }
  }

  async function statTarget(target) {
    const info = await ctx.fs.stat(target)
    return info === undefined || info.type !== 'file' ? undefined : info
  }

  async function readScoreFile(target) {
    const info = await statTarget(target)
    if (info === undefined) throw httpError(404, '文件不存在')
    const text = await ctx.fs.readText(target)
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw httpError(422, '文件不是合法 JSON，可能不是 .musicai 文件')
    }
    return { score: normalizeScore(parsed), version: String(info.version) }
  }

  async function writeScoreFile(sessionId, target, score, baseVersion) {
    const policy = policyFor(sessionId)
    const text = serializeScore(score)
    const info = await statTarget(target)
    try {
      if (info === undefined) {
        return policy === undefined
          ? await ctx.fs.writeText(target, text, { kind: 'createIfAbsent' })
          : await ctx.fs.writeText(target, text, { kind: 'createIfAbsent' }, undefined, policy)
      }
      if (baseVersion !== undefined && String(info.version) !== String(baseVersion)) {
        throw httpError(409, '文件已被外部修改，请重新载入后再保存')
      }
      return policy === undefined
        ? await ctx.fs.writeText(target, text, { kind: 'replaceIfVersion', version: info.version })
        : await ctx.fs.writeText(target, text, { kind: 'replaceIfVersion', version: info.version }, undefined, policy)
    } catch (error) {
      if (error?.code === 'FS_STALE_VERSION') throw httpError(409, '文件已被外部修改，请重新载入后再保存')
      throw error
    }
  }

  async function listFiles(sessionId) {
    const root = workspaceRootOf(sessionId)
    if (root === undefined) {
      throw httpError(400, '无法确定当前会话的工作区；请在带工作目录的会话里打开 MusicAI 面板')
    }
    const rootTarget = await ctx.fs.resolve(root)
    const entries = await ctx.fs.listDir(rootTarget)
    const files = []
    for (const entry of entries) {
      if (entry.type !== 'file') continue
      if (!entry.name.toLowerCase().endsWith(EXTENSION)) continue
      if (files.length >= MAX_LIST_FILES) break
      const absolutePath = ctx.fs.processPath(entry.target)
      const relativePath = relativeToRoot(root, absolutePath)
      if (relativePath === null) continue
      const item = {
        path: relativePath,
        name: entry.name,
        size: entry.size,
      }
      try {
        const parsed = JSON.parse(await ctx.fs.readText(entry.target))
        if (typeof parsed?.title === 'string') item.title = parsed.title
        if (Number.isFinite(parsed?.bpm)) item.bpm = parsed.bpm
        if (Number.isFinite(parsed?.bars)) item.bars = parsed.bars
        if (Array.isArray(parsed?.tracks)) item.tracks = parsed.tracks.length
      } catch {
        item.broken = true
      }
      files.push(item)
    }
    files.sort((a, b) => a.name.localeCompare(b.name))
    return { root, files }
  }

  async function handleApi(request) {
    const url = new URL(request.url)
    const pathname = url.pathname
    const route = pathname.startsWith(API_PREFIX) ? pathname.slice(API_PREFIX.length) || '/' : pathname
    try {
      if (request.method === 'GET') {
        if (route === '/health') return jsonResponse({ ok: true })
        if (route === '/files') {
          const listed = await listFiles(url.searchParams.get('sessionId') ?? undefined)
          return jsonResponse({ ok: true, root: listed.root, files: listed.files })
        }
        if (route === '/file') {
          const resolved = await resolveScorePath(url.searchParams.get('sessionId') ?? undefined, url.searchParams.get('path'))
          const loaded = await readScoreFile(resolved.target)
          return jsonResponse({ ok: true, path: resolved.relativePath, version: loaded.version, score: loaded.score })
        }
        if (route === '/audio') {
          const resolved = await resolveAudioPath(url.searchParams.get('sessionId') ?? undefined, url.searchParams.get('path'))
          const info = await statTarget(resolved.target)
          if (info === undefined) throw httpError(404, '音频文件不存在')
          const bytes = await ctx.fs.readBytes(resolved.target, undefined, MAX_AUDIO_BYTES)
          const extension = (resolved.absolutePath.split('.').pop() ?? '').toLowerCase()
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': AUDIO_MIME[extension] ?? 'application/octet-stream',
              'content-length': String(bytes.byteLength),
              'cache-control': 'no-store',
            },
          })
        }
        if (route === '/export/status') {
          const job = exportJobs.get(url.searchParams.get('jobId') ?? '')
          if (job === undefined) throw httpError(404, '没有这个导出任务')
          return jsonResponse({ ok: true, job })
        }
        if (route === '/export/ffmpeg') {
          const found = await findFfmpeg()
          return jsonResponse({ ok: true, found: found !== null, ffmpeg: found })
        }
        if (route === '/sample/manifest') {
          const text = await readFile(join(SAMPLE_DIR, 'manifest.json'), 'utf8')
          return new Response(text, {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' },
          })
        }
        if (route === '/sample') {
          const raw = String(url.searchParams.get('name') ?? '')
          if (!SAMPLE_NAME.test(raw)) return jsonResponse({ ok: false, error: '采样名不合法' }, 400)
          let bytes = null
          try {
            const info = await stat(join(SAMPLE_DIR, raw))
            if (info.size > MAX_AUDIO_BYTES) return jsonResponse({ ok: false, error: '采样文件过大' }, 413)
            bytes = await readFile(join(SAMPLE_DIR, raw))
          } catch {
            return jsonResponse({ ok: false, error: '没有这个采样' }, 404)
          }
          const extension = raw.split('.').pop().toLowerCase()
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': SAMPLE_MIME[extension] ?? 'application/octet-stream',
              'content-length': String(bytes.byteLength),
              'cache-control': 'public, max-age=31536000, immutable',
            },
          })
        }
        return jsonResponse({ ok: false, error: '未知接口' }, 404)
      }
      if (request.method === 'POST') {
        if (request.headers.get(REQUEST_HEADER) !== '1') {
          return jsonResponse({ ok: false, error: '缺少 ' + REQUEST_HEADER + ' 请求头' }, 403)
        }
        if (route === '/log') {
          let entry = null
          try {
            entry = await readJsonBody(request)
          } catch {
            entry = null
          }
          if (entry !== null && typeof entry === 'object') {
            await appendLogLine({
              event: typeof entry.event === 'string' ? entry.event : 'unknown',
              data: entry.data === undefined ? null : entry.data,
              clientAt: entry.at === undefined ? null : entry.at,
            })
          }
          return jsonResponse({ ok: true })
        }
        if (route === '/audio-import') {
          const sessionId = url.searchParams.get('sessionId') ?? undefined
          const rawName = String(url.searchParams.get('name') ?? 'audio')
          const name = rawName.split(/[\\/]/).pop() || 'audio'
          const extension = (name.split('.').pop() ?? '').toLowerCase()
          if (AUDIO_MIME[extension] === undefined) throw httpError(415, '不支持的音频格式：' + extension)
          const root = workspaceRootOf(sessionId)
          if (root === undefined) throw httpError(400, '当前会话没有工作区，无法导入音频')
          const policy = policyFor(sessionId)
          if (policy !== undefined && policy.mode === 'read-only') throw httpError(403, '当前是只读策略，不能写入音频')
          const bytes = new Uint8Array(await request.arrayBuffer())
          if (bytes.byteLength === 0) throw httpError(400, '音频内容为空')
          if (bytes.byteLength > MAX_AUDIO_BYTES) throw httpError(413, '音频超过 ' + MAX_AUDIO_BYTES + ' 字节')
          const folder = join(root, 'assets')
          await mkdir(folder, { recursive: true })
          const absolute = join(folder, name)
          await writeFile(absolute, bytes)
          const relative = relativeToRoot(root, absolute)
          log('导入音频', relative, String(bytes.byteLength) + ' 字节')
          return jsonResponse({ ok: true, path: relative, bytes: bytes.byteLength })
        }
        if (route === '/export') {
          pruneExportJobs()
          const sessionId = url.searchParams.get('sessionId') ?? undefined
          const scorePath = url.searchParams.get('path')
          const resolved = await resolveScorePath(sessionId, scorePath)
          const bytes = new Uint8Array(await request.arrayBuffer())
          if (bytes.byteLength < 1024) throw httpError(400, '渲染结果为空')
          if (bytes.byteLength > EXPORT_MAX_BYTES) {
            throw httpError(413, '渲染结果超过 ' + EXPORT_MAX_BYTES + ' 字节，请缩短曲子')
          }
          const mp3Absolute = resolved.absolutePath.replace(/\.musicai$/i, '') + '.mp3'
          const mp3Label = resolved.relativePath.replace(/\.musicai$/i, '') + '.mp3'
          const job = {
            id: 'exp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
            state: 'running',
            message: '正在准备…',
            path: mp3Label,
            bytes: 0,
            createdAt: Date.now(),
          }
          exportJobs.set(job.id, job)
          runExport(job, bytes, mp3Absolute, mp3Label).catch((error) => {
            job.state = 'error'
            job.message = error instanceof Error ? error.message : String(error)
            log('导出失败', job.id, job.message)
          })
          return jsonResponse({ ok: true, jobId: job.id, path: mp3Label })
        }
        const body = await readJsonBody(request)
        if (body === null || typeof body !== 'object') throw httpError(400, '请求体必须是 JSON 对象')
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : undefined
        if (route === '/create') {
          const resolved = await resolveScorePath(sessionId, body.path)
          if ((await statTarget(resolved.target)) !== undefined) throw httpError(409, '同名文件已存在')
          const score = createScore({
            title: body.title ?? resolved.relativePath.replace(/\.musicai$/i, ''),
            bpm: body.bpm,
            bars: body.bars,
            beatsPerBar: body.beatsPerBar,
            instrument: body.instrument,
          })
          const written = await writeScoreFile(sessionId, resolved.target, score)
          return jsonResponse({
            ok: true,
            path: resolved.relativePath,
            version: String(written.version),
            score,
          })
        }
        if (route === '/save') {
          const resolved = await resolveScorePath(sessionId, body.path)
          const score = normalizeScore(body.score)
          const written = await writeScoreFile(sessionId, resolved.target, score, body.baseVersion)
          return jsonResponse({
            ok: true,
            path: resolved.relativePath,
            version: String(written.version),
            savedAt: new Date().toISOString(),
          })
        }
        return jsonResponse({ ok: false, error: '未知接口' }, 404)
      }
      return jsonResponse({ ok: false, error: '只支持 GET 与 POST' }, 405)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500
      const message = error instanceof Error ? error.message : String(error)
      if (status >= 500) log('接口失败', route, message)
      return jsonResponse({ ok: false, error: message }, status)
    }
  }

  // 面板端点走 handler 路由：resource 路由只接受 GET，保存与新建需要 POST。
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: (req, res) => handleNodeApi(req, res) }),
    'musicai: ' + API_PREFIX,
  )

  const musicTool = {
    name: 'musicai',
    description:
      '读写工作区里的 .musicai 音乐文件（右侧栏 MusicAI 面板打开的钢琴卷帘文档）。' +
      '文件是 JSON：{ format:"dsh-musicai", version:2, title, bpm(30–300), beatsPerBar(2|3|4|6), bars(1–4096), tracks:[...], meta }。' +
      '音符轨：{ id, name, kind:"notes"(可省略), instrument, volume(0–1), muted, notes:[{ id, pitch(0–127 MIDI), start(拍, ≥0), dur(拍, >0), velocity(0.05–1) }] }；' +
      '音频轨：{ id, name, kind:"audio", volume, muted, audio:{ path(工作区相对路径或音频绝对路径), offset(从第几拍开始), duration(拍，0=整段), gain(0–2) } }。' +
      '乐器取值：' + INSTRUMENT_LIST + '（drums 用 GM 打击乐音高：36 底鼓、38 军鼓、42 闭镲、46 开镲、49 吊镲、45 桶鼓）。' +
      'start/dur 以拍为单位，编辑器吸附到 1/4 拍；音符 start 不能超过 bars × beatsPerBar。' +
      '面板每 2.5 秒轮询文件版本，工具或用户直接改文件后会自动重载，所以改完不用通知面板。' +
      '列表里看不到文件时，先确认用户在带工作目录的会话里打开面板。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read', 'create', 'write'],
          description: 'list 列工作区里的 .musicai 文件；read 读回完整乐谱；create 新建空乐谱；write 用给定 score 整体覆盖文件。',
        },
        path: {
          type: 'string',
          description: '工作区相对路径（或绝对路径），必须以 .musicai 结尾。read/create/write 必填。',
        },
        title: {
          type: 'string',
          description: 'create 时的标题；不传时用文件名。',
        },
        bpm: {
          type: 'number',
          description: 'create 时的速度，默认 100。',
        },
        bars: {
          type: 'number',
          description: 'create 时的小节数，默认 100。',
        },
        instrument: {
          type: 'string',
          enum: INSTRUMENTS,
          description: 'create 时首轨的乐器，默认 piano。',
        },
        score: {
          type: 'object',
          additionalProperties: true,
          description: 'write 时的完整乐谱对象（结构见工具说明）。会先校验再整体写入。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'details'],
        properties: {
          summary: { type: 'string' },
          details: { type: 'string' },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary + '\n\n' + value.details }]
      },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec)
      const action = args?.action
      if (action === 'list') {
        const listed = await listFiles(sessionId)
        if (listed.files.length === 0) {
          return { summary: '工作区里还没有 .musicai 文件。', details: '工作区：' + listed.root }
        }
        const lines = listed.files.map((file) => {
          const bits = []
          if (typeof file.title === 'string') bits.push('《' + file.title + '》')
          if (Number.isFinite(file.bpm)) bits.push(file.bpm + ' BPM')
          if (Number.isFinite(file.bars)) bits.push(file.bars + ' 小节')
          if (Number.isFinite(file.tracks)) bits.push(file.tracks + ' 轨')
          if (file.broken) bits.push('无法解析')
          return file.path + (bits.length > 0 ? '  ' + bits.join(' · ') : '')
        })
        return {
          summary: '找到 ' + listed.files.length + ' 个 .musicai 文件（工作区：' + listed.root + '）',
          details: lines.join('\n'),
        }
      }
      if (action === 'read') {
        const resolved = await resolveScorePath(sessionId, args?.path)
        const loaded = await readScoreFile(resolved.target)
        return {
          summary: summarizeScore(loaded.score) + '\n文件：' + resolved.relativePath + '（版本 ' + loaded.version + '）',
          details: JSON.stringify(loaded.score, null, 2),
        }
      }
      if (action === 'create') {
        const resolved = await resolveScorePath(sessionId, args?.path)
        if ((await statTarget(resolved.target)) !== undefined) throw new Error('同名文件已存在：' + resolved.relativePath)
        const score = createScore({
          title: args?.title ?? resolved.relativePath.replace(/\.musicai$/i, ''),
          bpm: args?.bpm,
          bars: args?.bars,
          instrument: args?.instrument,
        })
        const written = await writeScoreFile(sessionId, resolved.target, score)
        return {
          summary: '已新建 ' + resolved.relativePath + '（版本 ' + written.version + '）\n' + summarizeScore(score),
          details: JSON.stringify(score, null, 2),
        }
      }
      if (action === 'write') {
        if (args?.score === undefined || args.score === null) throw new Error('write 需要 score 参数')
        const resolved = await resolveScorePath(sessionId, args?.path)
        const score = normalizeScore(args.score)
        const written = await writeScoreFile(sessionId, resolved.target, score)
        const details = JSON.stringify(score, null, 2)
        return {
          summary: '已写入 ' + resolved.relativePath + '（版本 ' + written.version + '）\n' + summarizeScore(score),
          details: details.length > MAX_DETAILS_CHARS ? details.slice(0, MAX_DETAILS_CHARS) + '\n…（已截断）' : details,
        }
      }
      throw new Error('未知 action：' + String(action) + '（可用 list/read/create/write）')
    },
  }

  ctx.effect(() => ctx.tools.register(musicTool), 'musicai: tool')
  log('已注册 ' + API_PREFIX + ' 与 musicai 工具')
}
