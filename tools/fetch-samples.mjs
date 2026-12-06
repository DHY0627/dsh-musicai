#!/usr/bin/env node
/**
 * fetch-samples.mjs — 为 dsh-musicai 构建 assets/samples 真实乐器采样库（可重复执行）
 *
 * 做三件事：
 *   1. 从 github.com/nbrosowsky/tonejs-instruments（master 分支）下载所需的 mp3 采样，
 *      原样保存到 assets/samples/<instrument>/<midi>.mp3（不转码）。
 *   2. 把用户本地的钢琴 88 键 wav 压缩包里的 wav 转成
 *      assets/samples/piano/<midi>.wav（单声道 / 16-bit / 22050 Hz / 最多 1.8s / 60ms 淡出），
 *      每隔 3 个半音取一个（MIDI 21,24,...,108，共 30 个）。
 *   3. 扫描 assets/samples 下真实存在的文件，生成 assets/samples/manifest.json。
 *
 * 用法（本机 PATH 里可能没有 node，用绝对路径调用）：
 *   node tools/fetch-samples.mjs
 *   node tools/fetch-samples.mjs --piano-zip "D:\Users\HW\Downloads\钢琴88键独立音频文件.zip"
 *   node tools/fetch-samples.mjs --skip-download        # 只重做钢琴 + manifest
 *   node tools/fetch-samples.mjs --skip-piano           # 只下 mp3 + manifest
 *   node tools/fetch-samples.mjs --force                # 覆盖已下载/已转换的文件
 *
 * 钢琴 zip 路径解析顺序：--piano-zip 参数 > 环境变量 PIANO_ZIP > 脚本内默认路径。
 * zip 里应为 `钢琴88键独立音频文件/tone (1).wav` … `tone (88).wav`，按 A0(21) → C8(108)
 * 半音递增。脚本会先抽若干文件做自相关基频检测验证映射；如果不符，再逐文件按实测
 * 基频反推 MIDI（正常情况下不会走到这条路径）。找不到 zip 时只跳过钢琴部分。
 *
 * 依赖：仅 Node 内置模块（fs / path / zlib / url）与 Node 18+ 的全局 fetch。
 * 网络：raw.githubusercontent.com（下载）+ api.github.com（确认某乐器有哪些音）。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'assets', 'samples')
const REPO = 'nbrosowsky/tonejs-instruments'
const BRANCH = 'master'
const RAW = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/samples`
const UA = 'dsh-musicai-sample-fetcher'

const DEFAULT_PIANO_ZIP = 'D:\\Users\\HW\\Downloads\\钢琴88键独立音频文件.zip'
const PIANO_STEP = 3
const PIANO_FIRST = 21
const PIANO_LAST = 108
const PIANO_MAX_SECONDS = 1.8
const PIANO_FADE_SECONDS = 0.06
const PIANO_SR = 22050

/**
 * 每个乐器的采样选择（MIDI 由音名换算）。notes 已按音高顺序排列，
 * 相邻间隔除木琴（源仓库只有 G/C，间隔 5~7 个半音）外均 ≤ 4 个半音：
 * 客户端用 playbackRate 做 ±2 半音内补偿，因此尽量保持相邻采样 ≤4 个半音。
 */
const INSTRUMENTS = [
  { id: 'piano', loop: false, gain: 0.9, kind: 'piano' },
  {
    id: 'organ', loop: true, gain: 0.6, kind: 'tonejs',
    notes: ['C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4'],
  },
  {
    id: 'violin', loop: true, gain: 0.55, kind: 'tonejs',
    // 84 以上按编辑器音域（到 C7=96）补到 G6/C7；84→91 的间隔是源仓库可用音名所限。
    notes: ['E4', 'G4', 'A4', 'C5', 'E5', 'G5', 'A5', 'C6', 'G6', 'C7'],
  },
  {
    id: 'guitar-acoustic', loop: false, gain: 0.7, kind: 'tonejs',
    notes: ['E2', 'G2', 'A2', 'B2', 'D3', 'E3', 'G3', 'B3'],
  },
  {
    id: 'bass-electric', loop: false, gain: 0.8, kind: 'tonejs',
    notes: ['E1', 'G1', 'As1', 'Cs2', 'E2', 'G2', 'As2', 'Cs3'],
  },
  {
    id: 'flute', loop: true, gain: 0.6, kind: 'tonejs',
    notes: ['C4', 'E4', 'A4', 'C5', 'E5', 'A5', 'C6', 'E6'],
  },
  {
    id: 'trumpet', loop: true, gain: 0.55, kind: 'tonejs',
    notes: ['C4', 'Ds4', 'G4', 'As4', 'D5', 'F5', 'A5', 'C6'],
  },
  {
    id: 'xylophone', loop: false, gain: 0.5, kind: 'tonejs',
    notes: ['G4', 'C5', 'G5', 'C6', 'G6', 'C7'],
  },
  {
    id: 'harp', loop: false, gain: 0.6, kind: 'tonejs',
    notes: ['G3', 'B3', 'D4', 'F4', 'A4', 'C5', 'E5', 'G5'],
  },
]

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const opts = { skipDownload: false, skipPiano: false, force: false, pianoZip: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--skip-download') opts.skipDownload = true
    else if (a === '--skip-piano') opts.skipPiano = true
    else if (a === '--force') opts.force = true
    else if (a === '--help' || a === '-h') {
      console.log('用法: node tools/fetch-samples.mjs [--piano-zip <path>] [--skip-download] [--skip-piano] [--force]')
      process.exit(0)
    } else if (a === '--piano-zip') opts.pianoZip = argv[++i]
    else if (a.startsWith('--piano-zip=')) opts.pianoZip = a.slice('--piano-zip='.length)
    else console.warn('[warn] 未知参数:', a)
  }
  return opts
}

// ---------------------------------------------------------------- 音名 / 文件

const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** 'C4' / 'As3' / 'Ds2' → MIDI；A4=440 → 69。 */
function noteToMidi(note) {
  const m = /^([A-G])([#sb]?)(-?\d+)$/.exec(note)
  if (!m) throw new Error('无法解析音名: ' + note)
  const acc = m[2] === 's' || m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0
  return (Number(m[3]) + 1) * 12 + LETTER[m[1]] + acc
}

const midiToNote = (midi) => {
  const names = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B']
  return names[midi % 12] + (Math.floor(midi / 12) - 1)
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function isMp3(buf) {
  return (
    buf.length > 800 &&
    ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || // "ID3"
      (buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2)))
  )
}

function readMp3(file) {
  try {
    const buf = fs.readFileSync(file)
    return isMp3(buf) ? buf : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 下载

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchTree() {
  const url = `https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const json = await res.json()
      if (!Array.isArray(json.tree)) throw new Error('响应缺少 tree')
      return json.tree
    } catch (cause) {
      console.warn(`[warn] GitHub tree 第 ${attempt} 次失败: ${cause.message || cause}`)
      if (attempt < 3) await sleep(800 * attempt)
    }
  }
  throw new Error('无法读取 GitHub 仓库目录（api.github.com 不可达或被限流）')
}

/** 下载一个文件，失败重试 2 次；返回校验过的 Buffer。 */
async function download(url) {
  let lastError
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const buf = Buffer.from(await res.arrayBuffer())
      if (!isMp3(buf)) throw new Error(`校验失败（${buf.length} 字节，头 ${buf.subarray(0, 3).toString('hex')}）`)
      return buf
    } catch (cause) {
      lastError = cause
      console.warn(`[warn] 下载失败（第 ${attempt}/3 次）${url}: ${cause.message || cause}`)
      if (attempt < 3) await sleep(600 * attempt)
    }
  }
  throw lastError
}

async function fetchMp3Samples(opts) {
  const tree = await fetchTree()
  const available = new Map() // "organ/C4" -> size
  for (const entry of tree) {
    const m = /^samples\/([^/]+)\/([^/]+)\.mp3$/.exec(entry.path)
    if (m) available.set(`${m[1]}/${m[2]}`, entry.size)
  }

  const summary = []
  for (const inst of INSTRUMENTS) {
    if (inst.kind !== 'tonejs') continue
    const dir = path.join(OUT, inst.id)
    ensureDir(dir)
    const picked = []
    for (const note of inst.notes) {
      const key = `${inst.id}/${note}`
      if (!available.has(key)) {
        console.warn(`[warn] 源仓库没有 ${key}.mp3，跳过`)
        continue
      }
      const midi = noteToMidi(note)
      const file = path.join(dir, `${midi}.mp3`)
      const cached = !opts.force && readMp3(file)
      if (cached) {
        picked.push({ midi, file, bytes: cached.length, cached: true })
        continue
      }
      if (opts.skipDownload) {
        console.warn(`[warn] --skip-download 且本地缺少 ${path.basename(file)}，跳过`)
        continue
      }
      const buf = await download(`${RAW}/${inst.id}/${note}.mp3`)
      fs.writeFileSync(file, buf)
      picked.push({ midi, file, bytes: buf.length, cached: false })
    }
    ensureDir(path.join(OUT, inst.id))
    summary.push({ inst, picked })
  }
  return summary
}

// ---------------------------------------------------------------- ZIP 读取

const ZIP_EOCD = 0x06054b50
const ZIP_CENTRAL = 0x02014b50
const ZIP_LOCAL = 0x04034b50

/** 读取 zip 的中央目录，返回 [{ name, method, compressedSize, size, localOffset }]。 */
function readZipEntries(zip) {
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === ZIP_EOCD) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 zip（找不到 EOCD）')
  const count = zip.readUInt16LE(eocd + 10)
  let off = zip.readUInt32LE(eocd + 16)
  const entries = []
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(off) !== ZIP_CENTRAL) throw new Error('zip 中央目录损坏')
    const method = zip.readUInt16LE(off + 10)
    const compressedSize = zip.readUInt32LE(off + 20)
    const size = zip.readUInt32LE(off + 24)
    const nameLen = zip.readUInt16LE(off + 28)
    const extraLen = zip.readUInt16LE(off + 30)
    const commentLen = zip.readUInt16LE(off + 32)
    const localOffset = zip.readUInt32LE(off + 42)
    const name = zip.toString('utf8', off + 46, off + 46 + nameLen)
    entries.push({ name, method, compressedSize, size, localOffset })
    off += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function readZipEntry(zip, entry) {
  if (zip.readUInt32LE(entry.localOffset) !== ZIP_LOCAL) throw new Error('zip 本地头损坏: ' + entry.name)
  const nameLen = zip.readUInt16LE(entry.localOffset + 26)
  const extraLen = zip.readUInt16LE(entry.localOffset + 28)
  const start = entry.localOffset + 30 + nameLen + extraLen
  const raw = zip.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return Buffer.from(raw)
  if (entry.method === 8) return zlib.inflateRawSync(raw)
  throw new Error('不支持的 zip 压缩方式: ' + entry.method)
}

// ---------------------------------------------------------------- WAV 解析 / 写入

function parseWavBuffer(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是 RIFF/WAVE')
  }
  let pos = 12
  let fmt = null
  let data = null
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    const body = pos + 8
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        byteRate: buf.readUInt32LE(body + 8),
        blockAlign: buf.readUInt16LE(body + 12),
        bitsPerSample: buf.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(buf.length, body + size))
      break
    }
    pos = body + size + (size & 1)
  }
  if (!fmt || !data) throw new Error('WAV 缺少 fmt/data 块')
  return { fmt, data }
}

/** WAV PCM → 单声道 Float32（样本按最大值 1.0 归一）。 */
function wavToMonoFloat(fmt, data) {
  const frames = Math.floor(data.length / fmt.blockAlign)
  const out = new Float32Array(frames)
  const { channels, bitsPerSample, audioFormat, blockAlign } = fmt
  switch (`${audioFormat}/${bitsPerSample}`) {
    case '1/8':
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) sum += (data[i * blockAlign + c] - 128) / 128
        out[i] = sum / channels
      }
      break
    case '1/16':
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) sum += data.readInt16LE(i * blockAlign + c * 2) / 32768
        out[i] = sum / channels
      }
      break
    case '1/24':
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) {
          const o = i * blockAlign + c * 3
          let v = data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)
          if (v & 0x800000) v |= 0xff000000
          sum += v / 8388608
        }
        out[i] = sum / channels
      }
      break
    case '3/32':
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) sum += data.readFloatLE(i * blockAlign + c * 4)
        out[i] = sum / channels
      }
      break
    default:
      throw new Error(`不支持的 WAV 格式: audioFormat=${audioFormat} bits=${bitsPerSample}`)
  }
  return out
}

/** 写 16-bit PCM 单声道 WAV。samples 为 Float32，[-1,1]。 */
function writeWav16(file, samples, sampleRate) {
  const dataLength = samples.length * 2
  const buf = Buffer.alloc(44 + dataLength)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataLength, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16) // fmt 块长度
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // 单声道
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28) // byteRate
  buf.writeUInt16LE(2, 32) // blockAlign
  buf.writeUInt16LE(16, 34) // bitsPerSample
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataLength, 40)
  for (let i = 0; i < samples.length; i++) {
    let v = Math.round(samples[i] * 32768)
    if (v > 32767) v = 32767
    else if (v < -32768) v = -32768
    buf.writeInt16LE(v, 44 + i * 2)
  }
  fs.writeFileSync(file, buf)
  return buf.length
}

// ---------------------------------------------------------------- 重采样

function besselI0(x) {
  let sum = 1
  let term = 1
  for (let k = 1; k < 50; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
    if (term < 1e-12 * sum) break
  }
  return sum
}

/**
 * 设计一个加 Kaiser 窗的对称低通 FIR（截止频率默认 0.45 * 输出采样率），
 * 用于 44100 → 22050 的 2 倍抽取，避免高频折叠。
 */
function designLowpass(taps, cutoffNorm, beta = 7) {
  const h = new Float64Array(taps)
  const M = (taps - 1) / 2
  let sum = 0
  for (let k = 0; k < taps; k++) {
    const n = k - M
    const sinc = n === 0 ? 2 * cutoffNorm : Math.sin(2 * Math.PI * cutoffNorm * n) / (Math.PI * n)
    const w = besselI0(beta * Math.sqrt(Math.max(0, 1 - (n / M) ** 2))) / besselI0(beta)
    h[k] = sinc * w
    sum += h[k]
  }
  for (let k = 0; k < taps; k++) h[k] /= sum
  return h
}

/** 44100 → 22050：FIR 低通后每 2 个取 1。返回 { samples, clipped }。 */
function downsample2x(input, srIn, srOut) {
  const h = designLowpass(65, 0.45 * (srOut / srIn))
  const taps = h.length
  const M = (taps - 1) / 2
  const ratio = srIn / srOut
  const outLen = Math.floor((input.length - 1) / ratio) + 1
  const out = new Float32Array(outLen)
  for (let j = 0; j < outLen; j++) {
    const center = j * ratio
    let acc = 0
    for (let k = 0; k < taps; k++) {
      const idx = Math.round(center + k - M)
      if (idx >= 0 && idx < input.length) acc += input[idx] * h[k]
    }
    out[j] = acc
  }
  return out
}

// ---------------------------------------------------------------- 基频检测（验证钢琴映射）

function estimateF0(samples, sampleRate, minHz = 24, maxHz = 5000) {
  // 找能量最大的 0.4s 窗口（跳过最开始的起音）
  const win = Math.min(Math.floor(sampleRate * 0.4), samples.length)
  const hop = Math.max(1, Math.floor(sampleRate * 0.02))
  let start = 0
  let best = -1
  for (let s = 0; s + win <= samples.length; s += hop) {
    let e = 0
    for (let i = s; i < s + win; i += 4) e += samples[i] * samples[i]
    if (e > best) { best = e; start = s }
  }
  const seg = samples.subarray(start, start + win)
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  const maxLag = Math.min(Math.floor(sampleRate / minHz), seg.length - 2)
  const r = new Float64Array(maxLag + 1)
  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0
    let e1 = 0
    let e2 = 0
    for (let i = 0; i + lag < seg.length; i++) {
      dot += seg[i] * seg[i + lag]
      e1 += seg[i] * seg[i]
      e2 += seg[i + lag] * seg[i + lag]
    }
    r[lag] = dot / Math.sqrt(e1 * e2 + 1e-12)
  }
  let peak = -1
  for (let lag = minLag; lag <= maxLag; lag++) if (r[lag] > peak) peak = r[lag]
  let lag = -1
  for (let l = minLag + 1; l < maxLag; l++) {
    if (r[l] > r[l - 1] && r[l] >= r[l + 1] && r[l] > peak * 0.9) { lag = l; break }
  }
  if (lag < 0) {
    for (let l = minLag; l <= maxLag; l++) if (r[l] >= peak) { lag = l; break }
  }
  if (lag < 0) return null
  const y0 = r[lag - 1]
  const y1 = r[lag]
  const y2 = r[lag + 1]
  const denom = 2 * (y0 - 2 * y1 + y2)
  const delta = denom === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom))
  return { f0: sampleRate / (lag + delta), corr: y1 }
}

/**
 * 在“预期基频 ±4 个半音”的窄范围内找自相关峰。钢琴最低音 A0 只有 27.5 Hz，
 * 全范围搜索容易被低延迟的谐波峰骗到（尤其 44.1k 采样下 lag<10 的平滑段），
 * 窄窗口既稳健又能直接量出音分偏差。
 */
function estimateF0Near(samples, sampleRate, expectedHz, centsRange = 400) {
  const win = Math.min(Math.floor(sampleRate * 0.4), samples.length)
  const hop = Math.max(1, Math.floor(sampleRate * 0.02))
  let start = 0
  let best = -1
  for (let s = 0; s + win <= samples.length; s += hop) {
    let e = 0
    for (let i = s; i < s + win; i += 4) e += samples[i] * samples[i]
    if (e > best) { best = e; start = s }
  }
  const seg = samples.subarray(start, start + win)
  const lo = expectedHz * 2 ** (-centsRange / 1200)
  const hi = expectedHz * 2 ** (centsRange / 1200)
  const minLag = Math.max(2, Math.floor(sampleRate / hi))
  const maxLag = Math.min(Math.ceil(sampleRate / lo), seg.length - 2)
  if (maxLag <= minLag) return null
  const r = new Float64Array(maxLag + 2)
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let dot = 0
    let e1 = 0
    let e2 = 0
    for (let i = 0; i + lag < seg.length; i++) {
      dot += seg[i] * seg[i + lag]
      e1 += seg[i] * seg[i]
      e2 += seg[i + lag] * seg[i + lag]
    }
    r[lag] = dot / Math.sqrt(e1 * e2 + 1e-12)
  }
  let lag = minLag
  for (let l = minLag; l <= maxLag; l++) if (r[l] > r[lag]) lag = l
  const y0 = r[lag - 1]
  const y1 = r[lag]
  const y2 = r[lag + 1]
  const denom = 2 * (y0 - 2 * y1 + y2)
  const delta = denom === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom))
  return { f0: sampleRate / (lag + delta), corr: y1 }
}

const midiOfFreq = (f) => 69 + 12 * Math.log2(f / 440)
const centsBetween = (a, b) => 1200 * Math.log2(a / b)

// ---------------------------------------------------------------- 钢琴

async function buildPiano(opts) {
  const zipPath = opts.pianoZip || process.env.PIANO_ZIP || DEFAULT_PIANO_ZIP
  const dir = path.join(OUT, 'piano')
  ensureDir(dir)

  if (opts.skipPiano) {
    console.log('[piano] --skip-piano，跳过')
    return null
  }
  if (!fs.existsSync(zipPath)) {
    const existing = fs.readdirSync(dir).filter((f) => f.endsWith('.wav'))
    console.warn(`[piano] 找不到钢琴 zip：${zipPath}`)
    console.warn(`[piano] ${existing.length ? `保留已有 ${existing.length} 个 wav` : '且本地没有已生成的 wav，钢琴将被跳过'}`)
    console.warn('[piano] 用 --piano-zip <path> 或环境变量 PIANO_ZIP 指定压缩包')
    return null
  }

  console.log('[piano] 读取 zip:', zipPath)
  const zip = fs.readFileSync(zipPath)
  const entries = readZipEntries(zip)
  const byIndex = new Map()
  for (const entry of entries) {
    const m = /tone \((\d+)\)\.wav$/i.exec(entry.name)
    if (m) byIndex.set(Number(m[1]), entry)
  }
  if (byIndex.size !== 88) console.warn(`[piano] 预期 88 个 wav，实际找到 ${byIndex.size} 个`)

  const sources = new Map()
  const readSource = (i, check) => {
    if (sources.has(i)) return sources.get(i)
    const entry = byIndex.get(i)
    if (!entry) throw new Error(`zip 里缺少 tone (${i}).wav`)
    const wavBuf = readZipEntry(zip, entry)
    const { fmt, data } = parseWavBuffer(wavBuf)
    const mono = wavToMonoFloat(fmt, data)
    const record = { fmt, mono, name: entry.name }
    if (check) console.log(`[piano] tone (${i}).wav: ${fmt.sampleRate} Hz / ${fmt.channels}ch / ${fmt.bitsPerSample}bit / ${(mono.length / fmt.sampleRate).toFixed(2)}s`)
    sources.set(i, record)
    return record
  }

  // 验证顺序：A0(21) → C8(108)，第 i 个文件应为 MIDI 20+i。
  const probes = [1, 2, 21, 44, 66, 88]
  const required = new Set([1, 2, 21, 44, 66])
  let mappingOk = true
  console.log('[piano] 基频检测（预期 A0..C8 半音递增）:')
  for (const i of probes) {
    const src = readSource(i)
    const expected = 20 + i
    const expectedHz = 440 * 2 ** ((expected - 69) / 12)
    const est = estimateF0Near(src.mono, src.fmt.sampleRate, expectedHz)
    if (!est) {
      if (required.has(i)) mappingOk = false
      console.warn(`[piano] tone (${i}).wav 基频检测失败`)
      continue
    }
    const measured = midiOfFreq(est.f0)
    const cents = centsBetween(est.f0, expectedHz)
    const ok = Math.abs(cents) < 50
    const isRequired = required.has(i)
    if (isRequired && !ok) mappingOk = false
    console.log(
      `[piano]   tone (${i}).wav → ${est.f0.toFixed(2)} Hz = MIDI ${measured.toFixed(2)}，预期 ${expected} (${midiToNote(expected)})，` +
        `偏差 ${cents.toFixed(1)} cents ${ok ? '✓' : '✗'}${isRequired ? '' : '（仅记录：源文件高音区调音偏高）'}`,
    )
  }
  let fileToMidi
  if (mappingOk) {
    fileToMidi = (i) => 20 + i
    console.log('[piano] 结论：文件顺序与 A0(21)..C8(108) 一致，按序号换算 MIDI。')
  } else {
    console.warn('[piano] 顺序与 A0..C8 假设不符，改为按实测基频反推每个文件的 MIDI。')
    const map = new Map()
    for (let i = 1; i <= 88; i++) {
      const src = readSource(i)
      const est = estimateF0(src.mono, src.fmt.sampleRate)
      if (!est) throw new Error(`无法估计 tone (${i}).wav 的基频`)
      map.set(i, Math.round(midiOfFreq(est.f0)))
    }
    fileToMidi = (i) => {
      if (!map.has(i)) {
        const est = estimateF0(readSource(i).mono, readSource(i).fmt.sampleRate)
        map.set(i, Math.round(midiOfFreq(est.f0)))
      }
      return map.get(i)
    }
  }

  const wantedMidi = []
  for (let midi = PIANO_FIRST; midi <= PIANO_LAST; midi += PIANO_STEP) wantedMidi.push(midi)
  const wanted = new Set(wantedMidi)
  const out = []
  for (let i = 1; i <= 88; i++) {
    const midi = fileToMidi(i)
    if (!wanted.has(midi)) continue
    const file = path.join(dir, `${midi}.wav`)
    if (!opts.force && fs.existsSync(file) && fs.statSync(file).size > 44) {
      out.push({ midi, file, bytes: fs.statSync(file).size, cached: true })
      continue
    }
    const src = readSource(i)
    if (src.fmt.channels < 1) throw new Error('非法声道数')
    let samples = src.mono
    if (src.fmt.sampleRate !== PIANO_SR) {
      if (src.fmt.sampleRate % PIANO_SR === 0) {
        const ratio = src.fmt.sampleRate / PIANO_SR
        samples = ratio === 2 ? downsample2x(samples, src.fmt.sampleRate, PIANO_SR) : decimate(samples, ratio, src.fmt.sampleRate, PIANO_SR)
      } else {
        samples = resampleLinear(samples, src.fmt.sampleRate, PIANO_SR)
      }
    }
    const maxLen = Math.floor(PIANO_MAX_SECONDS * PIANO_SR)
    if (samples.length > maxLen) {
      samples = samples.slice(0, maxLen)
      const fadeLen = Math.min(Math.floor(PIANO_FADE_SECONDS * PIANO_SR), samples.length)
      for (let k = 0; k < fadeLen; k++) {
        const t = k / fadeLen
        samples[samples.length - fadeLen + k] *= 1 - t
      }
    } else {
      // 即使没截断，也给结尾 60ms 淡出，避免文件尾部爆音
      const fadeLen = Math.min(Math.floor(PIANO_FADE_SECONDS * PIANO_SR), samples.length)
      for (let k = 0; k < fadeLen; k++) {
        const t = k / fadeLen
        samples[samples.length - fadeLen + k] *= 1 - t
      }
    }
    let peak = 0
    for (let k = 0; k < samples.length; k++) peak = Math.max(peak, Math.abs(samples[k]))
    if (peak > 0.98) {
      const g = 0.98 / peak
      for (let k = 0; k < samples.length; k++) samples[k] *= g
    }
    const bytes = writeWav16(file, samples, PIANO_SR)
    out.push({ midi, file, bytes, cached: false, srcRate: src.fmt.sampleRate })
  }
  out.sort((a, b) => a.midi - b.midi)
  console.log(`[piano] 生成 ${out.length} 个 wav（22050 Hz / 单声道 / 16-bit / ≤ ${PIANO_MAX_SECONDS}s）`)
  return out
}

// 整数倍抽取（2 倍以外的兜底；本数据集不会用到）
function decimate(input, ratio, srIn, srOut) {
  const h = designLowpass(65, 0.45 * (srOut / srIn))
  const taps = h.length
  const M = (taps - 1) / 2
  const outLen = Math.floor((input.length - 1) / ratio) + 1
  const out = new Float32Array(outLen)
  for (let j = 0; j < outLen; j++) {
    const center = j * ratio
    let acc = 0
    for (let k = 0; k < taps; k++) {
      const idx = Math.round(center + k - M)
      if (idx >= 0 && idx < input.length) acc += input[idx] * h[k]
    }
    out[j] = acc
  }
  return out
}

// 非整数倍线性插值兜底（本数据集不会用到）
function resampleLinear(input, srIn, srOut) {
  const ratio = srIn / srOut
  const outLen = Math.max(1, Math.floor((input.length - 1) / ratio) + 1)
  const out = new Float32Array(outLen)
  for (let j = 0; j < outLen; j++) {
    const x = j * ratio
    const i0 = Math.floor(x)
    const i1 = Math.min(i0 + 1, input.length - 1)
    const t = x - i0
    out[j] = input[i0] * (1 - t) + input[i1] * t
  }
  return out
}

// ---------------------------------------------------------------- manifest

function buildManifest() {
  const instruments = {}
  for (const inst of INSTRUMENTS) {
    const dir = path.join(OUT, inst.id)
    if (!fs.existsSync(dir)) continue
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^\d+\.(wav|mp3)$/.test(f))
      .map((f) => ({ midi: Number(f.replace(/\.(wav|mp3)$/, '')), file: `${inst.id}/${f}`, bytes: fs.statSync(path.join(dir, f)).size }))
      .filter((s) => s.bytes > 0)
      .sort((a, b) => a.midi - b.midi)
    if (!files.length) continue
    instruments[inst.id] = {
      loop: Boolean(inst.loop),
      gain: inst.gain,
      samples: files.map(({ midi, file }) => ({ midi, file })),
    }
  }
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    instruments,
  }
  ensureDir(OUT)
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

// ---------------------------------------------------------------- 主流程

function directoryStats() {
  const rows = []
  let total = 0
  let totalFiles = 0
  for (const name of fs.readdirSync(OUT).sort()) {
    const dir = path.join(OUT, name)
    if (!fs.statSync(dir).isDirectory()) continue
    const files = fs.readdirSync(dir).filter((f) => /\.(wav|mp3)$/.test(f))
    let bytes = 0
    for (const f of files) bytes += fs.statSync(path.join(dir, f)).size
    rows.push({ name, files: files.length, bytes })
    total += bytes
    totalFiles += files.length
  }
  return { rows, total, totalFiles }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  ensureDir(OUT)

  if (!opts.skipDownload) {
    const summary = await fetchMp3Samples(opts)
    for (const { inst, picked } of summary) {
      console.log(`[mp3] ${inst.id}: ${picked.length} 个，${(picked.reduce((a, p) => a + p.bytes, 0) / 1024).toFixed(0)} KB（新下载 ${picked.filter((p) => !p.cached).length}）`)
    }
  } else {
    console.log('[mp3] --skip-download，沿用本地已有文件')
  }

  await buildPiano(opts)
  const manifest = buildManifest()

  const { rows, total, totalFiles } = directoryStats()
  console.log('\n=== assets/samples ===')
  for (const r of rows) console.log(`  ${r.name.padEnd(16)} ${String(r.files).padStart(2)} 个文件  ${(r.bytes / 1024).toFixed(0).padStart(6)} KB`)
  console.log(`  合计 ${totalFiles} 个文件，${(total / 1048576).toFixed(2)} MB`)
  console.log(`  manifest: ${Object.keys(manifest.instruments).join(', ')}`)
}

main().catch((error) => {
  console.error('[fatal]', error)
  process.exit(1)
})
