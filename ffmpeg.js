/**
 * ffmpeg 的查找与自动下载。
 *
 * 导出 MP3 要用 ffmpeg。查找顺序：
 *  1. 环境变量 `FFMPEG_PATH`；
 *  2. PATH 里的 `ffmpeg`（能跑 `-version` 才算）；
 *  3. 常见安装位置（`D:\ffmpeg\bin`、`C:\ffmpeg\bin`、`%ProgramFiles%\ffmpeg\bin`、
 *     插件自己的缓存目录 `<LOCALAPPDATA>/dsh-musicai/bin`）；
 *  4. 都没有就自动下载：优先 npmmirror 上的 `@ffmpeg-installer/<platform>` 包
 *     （tgz 内含 ffmpeg 二进制，国内下载快），失败再退回 GitHub release 的 `.gz`。
 *
 * 下载走系统 curl / PowerShell，因为 Node 自带根证书在装了杀毒/代理证书的机器上
 * 会报 `unable to verify the first certificate`；Windows 上还要 `--ssl-no-revoke`
 * 才能过吊销检查。
 */

import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { homedir, platform, arch, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { unlink } from 'node:fs/promises'

const CACHE_DIR = join(process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || homedir(), 'dsh-musicai', 'bin')
const BINARY_NAME = platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'

/** npmmirror 上的包名（每个平台一个包，tgz 里带二进制）。 */
function npmPackage() {
  const os = platform() === 'win32' ? 'win32' : platform() === 'darwin' ? 'darwin' : 'linux'
  const cpu = arch() === 'arm64' ? 'arm64' : arch() === 'ia32' ? 'ia32' : 'x64'
  return `@ffmpeg-installer/${os}-${cpu}`
}

/** npmmirror 的 tgz 地址（取 latest 元数据太绕，直接固定一个已知版本再退回 latest）。 */
const NPM_MIRROR = 'https://registry.npmmirror.com'
const NPM_VERSION = '4.1.0'
const GITHUB_GZ = 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download'

function npmUrl() {
  const name = npmPackage()
  return `${NPM_MIRROR}/${name}/-/${name.split('/')[1]}-${NPM_VERSION}.tgz`
}

function githubUrl() {
  const os = platform() === 'win32' ? 'win32' : platform() === 'darwin' ? 'darwin' : 'linux'
  const cpu = arch() === 'arm64' ? 'arm64' : 'x64'
  return `${GITHUB_GZ}/ffmpeg-${os}-${cpu}.gz`
}

function runVersion(binary) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(binary, ['-version'], { windowsHide: true })
    } catch {
      resolve(null)
      return
    }
    let output = ''
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // 忽略
      }
      resolve(null)
    }, 10000)
    child.stdout?.on('data', (chunk) => {
      output += String(chunk)
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && /ffmpeg version/i.test(output)) resolve(output.split('\n')[0].trim())
      else resolve(null)
    })
  })
}

/** 可能装着 ffmpeg 的路径（按优先级）。 */
function candidates() {
  const list = []
  if (process.env.FFMPEG_PATH) list.push(process.env.FFMPEG_PATH)
  list.push(BINARY_NAME, 'ffmpeg')
  const dirs =
    platform() === 'win32'
      ? [
          'D:\\ffmpeg\\bin',
          'C:\\ffmpeg\\bin',
          join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin'),
          join(process.env.LOCALAPPDATA || '', 'ffmpeg', 'bin'),
        ]
      : ['/usr/local/bin', '/usr/bin', '/opt/homebrew/bin']
  for (const dir of dirs) {
    if (!dir) continue
    list.push(join(dir, BINARY_NAME))
  }
  list.push(join(CACHE_DIR, BINARY_NAME))
  return list
}

/** 找一个可用的 ffmpeg：返回 { path, source, version } 或 null。 */
export async function findFfmpeg() {
  const seen = new Set()
  for (const candidate of candidates()) {
    if (seen.has(candidate)) continue
    seen.add(candidate)
    if (candidate !== 'ffmpeg' && candidate !== BINARY_NAME && !existsSync(candidate)) continue
    const version = await runVersion(candidate)
    if (version === null) continue
    const source = candidate === join(CACHE_DIR, BINARY_NAME) ? 'cached' : 'system'
    return { path: candidate, source, version }
  }
  return null
}

/** 用系统工具下载到文件（Node fetch 会被中间证书拦下）。 */
function downloadToFile(url, dest) {
  return new Promise((resolve, reject) => {
    const attempts = []
    if (platform() === 'win32') {
      attempts.push({
        bin: 'curl.exe',
        args: ['-L', '--fail', '--silent', '--show-error', '--ssl-no-revoke', '--retry', '2', '-o', dest, url],
      })
      attempts.push({
        bin: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '${url}' -OutFile '${dest}' -UseBasicParsing`,
        ],
      })
    } else {
      attempts.push({ bin: 'curl', args: ['-L', '--fail', '--silent', '--show-error', '--retry', '2', '-o', dest, url] })
      attempts.push({ bin: 'wget', args: ['-q', '-O', dest, url] })
    }

    const tryNext = (index, lastError) => {
      if (index >= attempts.length) {
        reject(new Error('下载 ffmpeg 失败：' + (lastError || 'curl / 系统下载工具都不可用')))
        return
      }
      const attempt = attempts[index]
      let child
      try {
        child = spawn(attempt.bin, attempt.args, { windowsHide: true })
      } catch {
        tryNext(index + 1, lastError)
        return
      }
      let stderr = ''
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.on('error', () => tryNext(index + 1, lastError))
      child.on('close', (code) => {
        if (code === 0 && existsSync(dest) && statSync(dest).size > 512 * 1024) {
          resolve(dest)
          return
        }
        try {
          unlinkSync(dest)
        } catch {
          // 忽略
        }
        const message = stderr.trim().slice(0, 300) || 'exit ' + code
        console.error('[musicai] 下载失败', attempt.bin, message)
        tryNext(index + 1, message)
      })
    }
    tryNext(0, null)
  })
}

/** 从 tar 字节流里取出 tv 里的那个可执行文件。 */
function extractFromTar(buffer, wanted) {
  let offset = 0
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    const name = header.toString('utf8', 0, 100).replace(/\0+$/, '')
    if (name === '') break
    const sizeField = header.toString('ascii', 124, 136).replace(/\0+$/, '').trim()
    const size = parseInt(sizeField, 8) || 0
    const type = header.toString('ascii', 156, 157)
    const dataStart = offset + 512
    if ((type === '0' || type === '\0' || type === '') && name.endsWith(wanted)) {
      return buffer.subarray(dataStart, dataStart + size)
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  return null
}

function installBinary(bytes) {
  mkdirSync(CACHE_DIR, { recursive: true })
  const target = join(CACHE_DIR, BINARY_NAME)
  writeFileSync(target, bytes)
  if (platform() !== 'win32') {
    try {
      chmodSync(target, 0o755)
    } catch {
      // 权限设不上就由用户自己处理
    }
  }
  return target
}

let downloading = null

/**
 * 确保有 ffmpeg，没有就下载。`onProgress` 收到 { phase: 'download'|'extract', url }。
 * @returns {Promise<{path: string, source: string, version: string}>}
 */
export function ensureFfmpeg(onProgress) {
  if (downloading !== null) return downloading
  downloading = (async () => {
    const found = await findFfmpeg()
    if (found !== null) return found

    const sources = [
      { kind: 'tgz', url: npmUrl() },
      { kind: 'gz', url: githubUrl() },
    ]
    let lastError = null
    for (const source of sources) {
      const file = join(tmpdir(), 'dsh-musicai-ffmpeg-' + Date.now() + (source.kind === 'tgz' ? '.tgz' : '.gz'))
      try {
        onProgress?.({ phase: 'download', url: source.url })
        await downloadToFile(source.url, file)
        onProgress?.({ phase: 'extract', url: source.url })
        const raw = readFileSync(file)
        const bytes =
          source.kind === 'tgz'
            ? extractFromTar(gunzipSync(raw), BINARY_NAME)
            : gunzipSync(raw)
        if (bytes === null || bytes.length < 1024 * 1024) throw new Error('包里没有找到 ffmpeg 二进制')
        const binaryPath = installBinary(bytes)
        const version = await runVersion(binaryPath)
        if (version === null) throw new Error('下载的 ffmpeg 无法运行')
        return { path: binaryPath, source: 'download', version }
      } catch (cause) {
        lastError = cause instanceof Error ? cause.message : String(cause)
        console.error('[musicai] ffmpeg 下载源失败', source.url, lastError)
      } finally {
        try {
          unlinkSync(file)
        } catch {
          // 忽略
        }
      }
    }
    throw new Error('没有可用的 ffmpeg：' + (lastError || '未知原因'))
  })()
  downloading.catch(() => {
    downloading = null
  })
  return downloading
}

/**
 * 把 WAV 转成 MP3。
 * @returns {Promise<{bytes: number}>}
 */
export function convertWavToMp3(binary, wavPath, mp3Path, options) {
  const quality = options && options.bitrate ? String(options.bitrate) : '192k'
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'wav', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', quality, mp3Path]
    let child
    try {
      child = spawn(binary, args, { windowsHide: true })
    } catch (cause) {
      reject(new Error('无法启动 ffmpeg：' + (cause instanceof Error ? cause.message : String(cause))))
      return
    }
    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (cause) => reject(new Error('ffmpeg 启动失败：' + cause.message)))
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error('ffmpeg 转码失败（' + code + '）：' + (stderr.trim() || '没有输出')))
        return
      }
      try {
        resolve({ bytes: statSync(mp3Path).size })
      } catch (cause) {
        reject(new Error('ffmpeg 没有产出文件：' + (cause instanceof Error ? cause.message : String(cause))))
      }
    })
  })
}

/** 临时目录里的一个唯一 wav 路径。 */
export function tempWavPath() {
  return join(tmpdir(), 'dsh-musicai-export-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.wav')
}

/** 临时目录里的一个唯一 mp3 路径。 */
export function tempMp3Path() {
  return join(tmpdir(), 'dsh-musicai-export-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.mp3')
}

/** 删临时文件，失败静默。 */
export async function removeTemp(path) {
  try {
    await unlink(path)
  } catch {
    // 忽略
  }
}

export const ffmpegInfo = { cacheDir: CACHE_DIR, package: npmPackage(), binaryName: BINARY_NAME, dirname: dirname(join(CACHE_DIR, BINARY_NAME)) }
