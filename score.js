/**
 * `.musicai` 文档格式：校验、规范化与新建。
 *
 * 宿主半边（HTTP 端点与 `musicai` 工具）与客户端编辑器共用同一份定义，
 * 所以这里只放纯函数，不引用任何运行时服务。
 * 规范化会丢弃未知字段：文件就是下面 `Score` 里那些键，AI 写多了不会带进下一次保存。
 */

/** 格式标记，写进每个文件，便于人眼识别。 */
export const FORMAT = 'dsh-musicai'

/** 格式版本；结构变更时递增。 */
export const FORMAT_VERSION = 2

/** 面板与工具只认这个扩展名。 */
export const EXTENSION = '.musicai'

/** 可用的乐器 id（客户端负责合成音色，这里负责约束取值）。 */
export const INSTRUMENTS = [
  'piano',
  'electric-piano',
  'organ',
  'strings',
  'guitar',
  'bass',
  'synth-lead',
  'synth-pad',
  'flute',
  'brass',
  'bell',
  'pluck',
  'drums',
]

/**
 * 每种乐器的音符颜色：不同乐器在卷帘里一眼分得开。
 * 颜色只用于显示，不进文件；文件里的颜色由乐器推导。
 */
export const INSTRUMENT_COLORS = {
  piano: '#5b8def',
  'electric-piano': '#8f6bf5',
  organ: '#2aa7a0',
  strings: '#d0567e',
  guitar: '#e0832b',
  bass: '#4a7fd4',
  'synth-lead': '#c4589b',
  'synth-pad': '#6d8bf0',
  flute: '#3fae8b',
  brass: '#d99a2b',
  bell: '#9b74e0',
  pluck: '#e0655b',
  drums: '#7a8ca8',
}

/** 新建文件的默认速度（拍/分）。 */
export const DEFAULT_BPM = 100

/** 新建文件的默认小节数。 */
export const DEFAULT_BARS = 100

/** 每拍时间分度的数量：编辑器把 start/dur 吸附到 1/4 拍，这里按更细的 1/48 保留。 */
export const TICK = 48

/** 轨道类型：音符轨由卷帘编辑，音频轨引用工作区里的一个音频文件。 */
export const TRACK_KINDS = ['notes', 'audio']

const MIN_BPM = 30
const MAX_BPM = 300
const MIN_BARS = 1
const MAX_BARS = 4096
const MAX_TRACKS = 32
const MAX_NOTES_PER_TRACK = 20000
const MAX_TITLE = 120
const MAX_TRACK_NAME = 40
const MAX_AUDIO_PATH = 512
const DEFAULT_VELOCITY = 0.8
const DEFAULT_VOLUME = 0.8

/** 每小节拍数允许的取值。 */
export const BEATS_PER_BAR_OPTIONS = [2, 3, 4, 6]

/**
 * 构造一条可读的校验错误。
 * @param message - 面向用户的说明。
 * @returns 带 MUSICAI_INVALID 标记的错误。
 */
function invalid(message) {
  const error = new Error(message)
  error.code = 'MUSICAI_INVALID'
  return error
}

function roundTicks(value) {
  return Math.round(value * TICK) / TICK
}

function clampNumber(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function text(value, fallback, maxLength) {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (trimmed.length === 0) return fallback
  return trimmed.slice(0, maxLength)
}

function noteId(index) {
  return 'n' + (index + 1)
}

/**
 * 规范化一条音频轨的引用。
 * @param input - 原始对象。
 * @param index - 轨道下标。
 * @param totalBeats - 全曲总拍数，用于夹住偏移。
 * @returns 音频引用，缺字段时给默认值。
 */
function normalizeAudio(input, index, totalBeats) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('第 ' + (index + 1) + ' 轨的 audio 不是对象')
  }
  const path = text(input.path, '', MAX_AUDIO_PATH)
  if (path.length === 0) throw invalid('第 ' + (index + 1) + ' 轨的 audio.path 不能为空')
  const offset = Math.min(totalBeats, Math.max(0, roundTicks(clampNumber(input.offset, 0, totalBeats, 0))))
  const duration = Math.max(0, roundTicks(clampNumber(input.duration, 0, totalBeats * 64, 0)))
  const gain = clampNumber(input.gain, 0, 2, 1)
  return { path, offset, duration, gain }
}

/**
 * 规范化一个 track。
 * @param input - 原始对象。
 * @param index - 轨道下标，用于兜底 id/名称。
 * @param totalBeats - 全曲总拍数，用于拒绝越界音符。
 * @returns 规范化后的轨道。
 */
function normalizeTrack(input, index, totalBeats) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('第 ' + (index + 1) + ' 轨不是对象')
  }
  const kind = TRACK_KINDS.includes(input.kind) ? input.kind : 'notes'
  const instrument = INSTRUMENTS.includes(input.instrument) ? input.instrument : 'piano'
  const id = text(input.id, 't' + (index + 1), 40)
  const name = text(input.name, kind === 'audio' ? '音频' : '轨道 ' + (index + 1), MAX_TRACK_NAME)
  const volume = clampNumber(input.volume, 0, 1, DEFAULT_VOLUME)
  const muted = input.muted === true
  const audio = kind === 'audio' ? normalizeAudio(input.audio, index, totalBeats) : null
  const notesInput = kind === 'audio' ? [] : Array.isArray(input.notes) ? input.notes : []
  if (notesInput.length > MAX_NOTES_PER_TRACK) {
    throw invalid('第 ' + (index + 1) + ' 轨音符超过 ' + MAX_NOTES_PER_TRACK + ' 个')
  }
  const notes = []
  for (let i = 0; i < notesInput.length; i += 1) {
    const raw = notesInput[i]
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw invalid('第 ' + (index + 1) + ' 轨第 ' + (i + 1) + ' 个音符不是对象')
    }
    const pitch = Math.round(Number(raw.pitch))
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
      throw invalid('第 ' + (index + 1) + ' 轨第 ' + (i + 1) + ' 个音符的 pitch 必须是 0–127 的整数（MIDI 音高）')
    }
    const startNumber = Number(raw.start)
    if (!Number.isFinite(startNumber) || startNumber < 0) {
      throw invalid('第 ' + (index + 1) + ' 轨第 ' + (i + 1) + ' 个音符的 start 必须是从 0 开始的拍数')
    }
    const start = roundTicks(startNumber)
    if (start >= totalBeats) {
      throw invalid('第 ' + (index + 1) + ' 轨第 ' + (i + 1) + ' 个音符超出乐曲长度（start ' + start + ' ≥ ' + totalBeats + ' 拍）')
    }
    const durNumber = Number(raw.dur)
    if (!Number.isFinite(durNumber) || durNumber <= 0) {
      throw invalid('第 ' + (index + 1) + ' 轨第 ' + (i + 1) + ' 个音符的 dur 必须是大于 0 的拍数')
    }
    const dur = Math.min(roundTicks(durNumber), totalBeats - start)
    const velocity = clampNumber(raw.velocity, 0.05, 1, DEFAULT_VELOCITY)
    notes.push({
      id: text(raw.id, noteId(i), 40),
      pitch,
      start,
      dur,
      velocity,
    })
  }
  return { id, name, kind, instrument, volume, muted, notes, audio }
}

/**
 * 把任意输入规范化成可保存的乐谱。
 * @param input - 原始对象（来自文件或工具调用）。
 * @returns 规范化后的乐谱。
 * @throws 输入不是对象或字段越界时抛 MUSICAI_INVALID。
 */
export function normalizeScore(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('乐谱必须是对象')
  }
  const bpm = clampNumber(input.bpm, MIN_BPM, MAX_BPM, DEFAULT_BPM)
  const beatsPerBar = BEATS_PER_BAR_OPTIONS.includes(input.beatsPerBar) ? input.beatsPerBar : 4
  const bars = Math.round(clampNumber(input.bars, MIN_BARS, MAX_BARS, DEFAULT_BARS))
  const totalBeats = beatsPerBar * bars
  const tracksInput = Array.isArray(input.tracks) ? input.tracks : []
  if (tracksInput.length > MAX_TRACKS) throw invalid('轨道数超过 ' + MAX_TRACKS)
  const tracks = tracksInput.map((track, index) => normalizeTrack(track, index, totalBeats))
  if (tracks.length === 0) {
    tracks.push(normalizeTrack({ name: '旋律', instrument: 'piano' }, 0, totalBeats))
  }
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    title: text(input.title, '未命名乐曲', MAX_TITLE),
    bpm,
    beatsPerBar,
    bars,
    tracks,
    meta: {
      createdAt: typeof input.meta === 'object' && input.meta !== null && typeof input.meta.createdAt === 'string' ? input.meta.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }
}

/**
 * 新建一份空乐谱。
 * @param title - 标题，缺省为“未命名乐曲”。
 * @returns 规范化后的空乐谱。
 */
export function createScore(title) {
  return normalizeScore({
    title: title === undefined ? '未命名乐曲' : title,
    bpm: DEFAULT_BPM,
    beatsPerBar: 4,
    bars: DEFAULT_BARS,
    tracks: [{ name: '旋律', instrument: 'piano' }],
  })
}

/**
 * 序列化成文件内容：两空格缩进的 JSON 加一个尾换行，便于人眼与 git 阅读。
 * @param score - 乐谱。
 * @returns 文件文本。
 */
export function serializeScore(score) {
  return JSON.stringify(score, null, 2) + '\n'
}

/**
 * 解析文件内容。
 * @param source - 文件文本。
 * @returns 规范化后的乐谱。
 * @throws 文本不是合法 JSON 或字段越界时抛 MUSICAI_INVALID。
 */
export function parseScore(source) {
  let raw
  try {
    raw = JSON.parse(source)
  } catch (cause) {
    throw invalid('不是合法 JSON：' + (cause instanceof Error ? cause.message : String(cause)))
  }
  return normalizeScore(raw)
}

/**
 * 生成给工具返回与列表摘要用的多行描述。
 * @param score - 乐谱。
 * @returns 人类可读的摘要。
 */
export function summarizeScore(score) {
  const total = score.tracks.reduce((sum, track) => sum + track.notes.length, 0)
  const lines = [
    '《' + score.title + '》 ' + score.bpm + ' BPM · ' + score.beatsPerBar + '/4 · ' + score.bars + ' 小节 · ' + score.tracks.length + ' 轨 · ' + total + ' 音符',
  ]
  for (const track of score.tracks) {
    if (track.kind === 'audio') {
      lines.push('  ' + track.name + '（音频轨：' + track.audio.path + '，从第 ' + track.audio.offset + ' 拍起' + (track.muted ? '，静音' : '') + '）')
    } else {
      lines.push('  ' + track.name + '（' + track.instrument + '，' + track.notes.length + ' 音符' + (track.muted ? '，静音' : '') + '）')
    }
  }
  return lines.join('\n')
}

/**
 * 轨道颜色：音符轨按乐器取色，音频轨按轨道下标从调色板取。
 * @param track - 轨道。
 * @param index - 轨道下标。
 * @returns CSS 颜色。
 */
export function trackColor(track, index) {
  if (track && track.kind !== 'audio' && INSTRUMENT_COLORS[track.instrument]) return INSTRUMENT_COLORS[track.instrument]
  const palette = ['#5b8def', '#8f6bf5', '#e0655b', '#d99a2b', '#3fae8b', '#c4589b', '#7a8ca8']
  return palette[index % palette.length]
}
