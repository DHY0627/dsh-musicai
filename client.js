/**
 * MusicAI —— 右侧栏里的钢琴卷帘音乐编辑器（浏览器半边）。
 *
 * 设计约束（来自真实使用反馈）：
 * - 关键视觉一律走内联样式，不依赖外部样式表的层叠与继承，避免出现"按钮白成一片没有字"。
 * - 插入音符必须只依赖"点在哪一格"，不因为当前选中音频轨而失效。
 * - 音频轨只有一条波形带，只能横向拖动改起始时间，不参与音符编辑。
 * - 打开/保存位置用浏览器原生文件选择器（localhost 是安全上下文，可用 showOpenFilePicker）。
 * - 所有失败都写进插件日志端点，便于自检。
 */

window.__ModuleLoader__.load({
  id: 'dsh-musicai',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const useState = React.useState
    const useEffect = React.useEffect
    const useRef = React.useRef
    const useMemo = React.useMemo
    const useCallback = React.useCallback

    const NS = 'musicai'
    const TAB_ID = 'dsh-musicai'
    const TAB_KIND = 'musicai'
    const API = '/musicai/api'
    const REQUEST_HEADER = 'x-musicai-request'
    const RECENT_PREFIX = 'dsh-musicai:recent:'
    const EXTENSION = '.musicai'
    const SNAP = 0.25
    const ROW_H = 14
    const PITCH_LOW = 36
    const PITCH_HIGH = 96
    const RULER_H = 26
    const KEY_W = 74
    const ZOOM_MIN = 8
    const ZOOM_MAX = 240
    const MARQUEE_MIN = 4
    const UNDO_LIMIT = 120

    const INSTRUMENTS = [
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

    const INSTRUMENT_COLORS = {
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

    const AUDIO_COLORS = ['#4f6ef7', '#2aa7a0', '#d0567e', '#e0832b']

    const BEATS_PER_BAR_OPTIONS = [2, 3, 4, 6]

    const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    const BLACK_CLASS = [1, 3, 6, 8, 10]

    /** 谱子里的乐器名 → 采样库里的乐器目录名（没有条目的乐器走合成音色）。 */
    const SAMPLE_ALIAS = {
      guitar: 'guitar-acoustic',
      bass: 'bass-electric',
      strings: 'violin',
      brass: 'trumpet',
      bell: 'xylophone',
      pluck: 'harp',
    }

    const DRUM_NAMES = {
      35: '底鼓',
      36: '底鼓',
      38: '军鼓',
      39: '拍手',
      41: '落地鼓',
      42: '闭镲',
      43: '落地鼓',
      45: '桶鼓',
      46: '开镲',
      47: '中鼓',
      48: '中鼓',
      49: '吊镲',
      50: '高鼓',
      51: '叮叮镲',
      53: '叮叮镲',
      54: '沙锤',
      56: '牛铃',
      57: '吊镲',
      59: '叮叮镲',
    }

    const PRESETS = {
      piano: { wave: 'triangle', partials: [[2, 0.4], [3, 0.16], [4, 0.07]], attack: 0.004, decay: 0.36, sustain: 0.12, release: 0.5, gain: 0.5 },
      'electric-piano': { wave: 'sine', partials: [[2, 0.3], [3, 0.2], [5, 0.06]], attack: 0.005, decay: 0.5, sustain: 0.22, release: 0.65, gain: 0.48 },
      organ: { wave: 'sine', partials: [[2, 0.55], [3, 0.35], [4, 0.2], [6, 0.1]], attack: 0.02, decay: 0.1, sustain: 0.85, release: 0.18, gain: 0.4 },
      strings: { wave: 'sawtooth', partials: [[2, 0.14]], attack: 0.16, decay: 0.2, sustain: 0.7, release: 0.5, gain: 0.3, filter: 3200, spread: 8 },
      guitar: { wave: 'sawtooth', partials: [[1.5, 0.3], [2, 0.2]], attack: 0.005, decay: 0.32, sustain: 0.08, release: 0.3, gain: 0.4, filter: 2600 },
      bass: { wave: 'triangle', partials: [[2, 0.22]], attack: 0.008, decay: 0.25, sustain: 0.4, release: 0.16, gain: 0.62, filter: 900 },
      'synth-lead': { wave: 'square', partials: [[2, 0.18]], attack: 0.01, decay: 0.18, sustain: 0.55, release: 0.22, gain: 0.24, filter: 3800 },
      'synth-pad': { wave: 'sawtooth', partials: [[2, 0.1], [3, 0.06]], attack: 0.42, decay: 0.4, sustain: 0.62, release: 0.9, gain: 0.24, filter: 1800, spread: 11 },
      flute: { wave: 'sine', partials: [[2, 0.18]], attack: 0.07, decay: 0.1, sustain: 0.75, release: 0.28, gain: 0.4, vibrato: 5 },
      brass: { wave: 'sawtooth', partials: [[2, 0.32], [3, 0.14]], attack: 0.05, decay: 0.2, sustain: 0.68, release: 0.28, gain: 0.3, filter: 2800 },
      bell: { wave: 'sine', partials: [[2.76, 0.5], [5.4, 0.24], [8.9, 0.1]], attack: 0.002, decay: 1.1, sustain: 0.02, release: 1.1, gain: 0.34 },
      pluck: { wave: 'triangle', partials: [[2, 0.26], [3, 0.12]], attack: 0.002, decay: 0.22, sustain: 0.03, release: 0.18, gain: 0.44 },
    }

    const DRUM_VOICES = {
      kick: { kind: 'kick', gain: 0.9 },
      snare: { kind: 'snare', gain: 0.6 },
      clap: { kind: 'clap', gain: 0.5 },
      hat: { kind: 'hat', gain: 0.32 },
      openhat: { kind: 'openhat', gain: 0.3 },
      tom: { kind: 'tom', gain: 0.55 },
      crash: { kind: 'crash', gain: 0.32 },
      ride: { kind: 'ride', gain: 0.24 },
    }

    const ZH = {
      title: 'MusicAI 音乐编辑器',
      subtitle: '左侧琴键试听，右侧格子点一下就是音符；拖动改音高与时值，Ctrl+滚轮缩放。',
      'guide.title': 'MusicAI 音乐编辑',
      'guide.description': '钢琴卷帘里写旋律、加乐器轨或音频轨，存成 .musicai 文件，AI 也能改同一份谱子。',
      'gate.title': '选一个 .musicai 文件',
      'gate.hint': '新建会存在当前工作区；「打开文件…」用系统文件窗口挑任意位置的文件。',
      'gate.empty': '工作区里还没有 .musicai 文件，先新建一个。',
      'gate.loading': '读取工作区文件…',
      'gate.newLabel': '新建文件',
      'gate.namePlaceholder': '曲子名字，例如 星空.musicai',
      'gate.create': '新建',
      'gate.openFile': '打开文件…',
      'gate.openLocal': '从磁盘打开…',
      'gate.refresh': '刷新',
      'gate.tracks': '{n} 轨',
      'gate.invalid': '文件损坏，无法读取',
      'editor.save': '保存',
      'editor.export': '导出 MP3',
      'export.rendering': '正在离线渲染…',
      'export.uploading': '正在上传…',
      'export.converting': '正在转码 MP3…',
      'export.done': '已导出',
      'export.failed': '导出失败',
      'export.needFile': '先打开一个文件再导出',
      'editor.saveAs': '另存为…',
      'editor.saved': '已保存',
      'editor.saving': '保存中…',
      'editor.dirty': '未保存',
      'editor.back': '换文件',
      'editor.leaveConfirm': '还有没保存的修改，确定离开？',
      'editor.titlePlaceholder': '曲子名字',
      'editor.bpm': '速度',
      'editor.signature': '拍号',
      'editor.bars': '小节',
      'editor.zoom': '缩放',
      'editor.external': '文件在磁盘上被改过了（可能是 AI 编辑的）',
      'editor.reload': '重新载入',
      'editor.overwrite': '保存覆盖',
      'editor.saveAsPath': '保存到工作区的位置（相对路径，可省略 .musicai）',
      'editor.confirm': '确定',
      'editor.cancel': '取消',
      'editor.addBars': '+4 小节',
      'editor.colors': '音轨颜色',
      'transport.play': '播放',
      'transport.stop': '停止',
      'transport.loop': '循环',
      'transport.dragHead': '拖动播放头',
      'field.start': '起始拍',
      'field.length': '时长',
      'field.pitch': '音高',
      'field.velocity': '力度',
      'track.add': '+ 乐器轨',
      'track.addAudio': '+ 音频轨',
      'track.name': '轨道名',
      'track.rename': '双击改名',
      'track.instrument': '乐器',
      'track.volume': '音量',
      'track.mute': '静音',
      'track.remove': '删除轨',
      'track.audioLoad': '载入音频…',
      'track.audioMissing': '音频没载入',
      'track.audioHint': '拖动波形改起始时间，宽度是音频长度。',
      'track.audioTag': '音频',
      'track.default': '音轨 {n}',
      'track.audioDefault': '音频 {n}',
      'inspector.none': '选中音符可改起始拍、时长、音高与力度',
      'inspector.selected': '已选 {n} 个音符',
      'inspector.delete': '删除',
      'inspector.clear': '取消选择',
        'hint.tips': '滚轮上下滚、Shift+滚轮左右滚 · Ctrl+滚轮缩放 · 空格播放 · Del 删除 · Ctrl+C/V 复制粘贴',
      'hint.noAudio': '浏览器不支持 Web Audio，无法试听',
      'hint.badNumber': '数值不合法',
      'hint.audioLoaded': '已载入音频：{name}',
      'hint.audioFailed': '音频载入失败：{reason}',
      'hint.outside': '音频文件需要放在工作区里才能载入',
      'audio.unavailable': '音频不可用',
      'instr.piano': '钢琴',
      'instr.electric-piano': '电钢琴',
      'instr.organ': '风琴',
      'instr.strings': '弦乐',
      'instr.guitar': '吉他',
      'instr.bass': '贝斯',
      'instr.synth-lead': '合成主音',
      'instr.synth-pad': '合成铺底',
      'instr.flute': '长笛',
      'instr.brass': '铜管',
      'instr.bell': '钟琴',
      'instr.pluck': '拨奏',
      'instr.drums': '鼓',
    }

    const EN = {
      title: 'MusicAI editor',
      subtitle: 'Left keys preview, click the grid to add notes, drag to move, Ctrl+wheel to zoom.',
      'guide.title': 'MusicAI editor',
      'guide.description': 'Write melodies in a piano roll, add instruments or audio tracks, keep it in a .musicai file the AI can edit too.',
      'gate.title': 'Pick a .musicai file',
      'gate.hint': 'New files land in the workspace; "Open file…" uses the system picker for any location.',
      'gate.empty': 'No .musicai file in this workspace yet.',
      'gate.loading': 'Reading workspace files…',
      'gate.newLabel': 'New file',
      'gate.namePlaceholder': 'Song name, e.g. starlight.musicai',
      'gate.create': 'Create',
      'gate.openFile': 'Open file…',
      'gate.openLocal': 'Open from disk…',
      'gate.refresh': 'Refresh',
      'gate.tracks': '{n} tracks',
      'gate.invalid': 'Broken file',
      'editor.save': 'Save',
      'editor.export': 'Export MP3',
      'export.rendering': 'Rendering offline…',
      'export.uploading': 'Uploading…',
      'export.converting': 'Encoding MP3…',
      'export.done': 'Exported',
      'export.failed': 'Export failed',
      'export.needFile': 'Open a file before exporting',
      'editor.saveAs': 'Save as…',
      'editor.saved': 'Saved',
      'editor.saving': 'Saving…',
      'editor.dirty': 'Unsaved',
      'editor.back': 'Files',
      'editor.leaveConfirm': 'Discard unsaved changes?',
      'editor.titlePlaceholder': 'Song name',
      'editor.bpm': 'BPM',
      'editor.signature': 'Signature',
      'editor.bars': 'Bars',
      'editor.zoom': 'Zoom',
      'editor.external': 'The file changed on disk (maybe the AI edited it)',
      'editor.reload': 'Reload',
      'editor.overwrite': 'Overwrite',
      'editor.saveAsPath': 'Workspace path (relative, .musicai optional)',
      'editor.confirm': 'OK',
      'editor.cancel': 'Cancel',
      'editor.addBars': '+4 bars',
      'editor.colors': 'Track colors',
      'transport.play': 'Play',
      'transport.stop': 'Stop',
      'transport.loop': 'Loop',
      'transport.dragHead': 'Drag the playhead',
      'field.start': 'Start',
      'field.length': 'Length',
      'field.pitch': 'Pitch',
      'field.velocity': 'Velocity',
      'track.add': '+ Instrument',
      'track.addAudio': '+ Audio',
      'track.name': 'Track',
      'track.rename': 'Double-click to rename',
      'track.instrument': 'Instrument',
      'track.volume': 'Volume',
      'track.mute': 'Mute',
      'track.remove': 'Remove track',
      'track.audioLoad': 'Load audio…',
      'track.audioMissing': 'no audio loaded',
      'track.audioHint': 'Drag the waveform to set when it starts.',
      'track.audioTag': 'audio',
      'track.default': 'Track {n}',
      'track.audioDefault': 'Audio {n}',
      'inspector.none': 'Select a note to edit start, length, pitch and velocity',
      'inspector.selected': '{n} notes selected',
      'inspector.delete': 'Delete',
      'inspector.clear': 'Clear',
        'hint.tips': 'Wheel scrolls (Shift = sideways) · Ctrl+wheel zooms at the pointer · Space play · Del deletes',
      'hint.noAudio': 'Web Audio is unavailable here, playback is off',
      'hint.badNumber': 'Invalid value',
      'hint.audioLoaded': 'Audio loaded: {name}',
      'hint.audioFailed': 'Audio load failed: {reason}',
      'hint.outside': 'Audio files must live inside the workspace',
      'audio.unavailable': 'audio unavailable',
      'instr.piano': 'Piano',
      'instr.electric-piano': 'E-Piano',
      'instr.organ': 'Organ',
      'instr.strings': 'Strings',
      'instr.guitar': 'Guitar',
      'instr.bass': 'Bass',
      'instr.synth-lead': 'Synth lead',
      'instr.synth-pad': 'Synth pad',
      'instr.flute': 'Flute',
      'instr.brass': 'Brass',
      'instr.bell': 'Bell',
      'instr.pluck': 'Pluck',
      'instr.drums': 'Drums',
    }

    const DICTS = { zh: ZH, en: EN, ja: EN, es: EN, fr: EN, de: EN, ru: EN, pt: EN }

    // ------------------------------- 小工具 ---------------------------------

    function clamp(value, low, high) {
      if (value < low) return low
      if (value > high) return high
      return value
    }

    function snap(value) {
      return Math.round(value / SNAP) * SNAP
    }

    function isBlack(pitch) {
      return BLACK_CLASS.indexOf(((pitch % 12) + 12) % 12) !== -1
    }

    function noteName(pitch) {
      const octave = Math.floor(pitch / 12) - 1
      return NOTE_NAMES[((pitch % 12) + 12) % 12] + octave
    }

    function ensureExtension(name) {
      const trimmed = String(name || '').trim()
      if (trimmed === '') return ''
      if (trimmed.toLowerCase().endsWith(EXTENSION)) return trimmed
      return trimmed + EXTENSION
    }

    function baseName(path) {
      const parts = String(path || '').split(/[\\/]/)
      return parts[parts.length - 1] || 'music'
    }

    function newId(prefix) {
      return prefix + '-' + Math.random().toString(36).slice(2, 8)
    }

    function clone(value) {
      return JSON.parse(JSON.stringify(value))
    }

    function totalBeats(score) {
      return Math.max(1, score.bars * score.beatsPerBar)
    }

    function maxNoteEnd(track) {
      let end = 0
      for (const note of track.notes) {
        const noteStop = note.start + note.dur
        if (noteStop > end) end = noteStop
      }
      return end
    }

    function instrumentLabel(t, instrument) {
      return t('instr.' + instrument)
    }

    function hexAlpha(hex, alpha) {
      const value = String(hex || '#5b8def').replace('#', '')
      const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
      const red = parseInt(full.slice(0, 2), 16) || 91
      const green = parseInt(full.slice(2, 4), 16) || 141
      const blue = parseInt(full.slice(4, 6), 16) || 239
      return 'rgba(' + red + ', ' + green + ', ' + blue + ', ' + alpha + ')'
    }

    function colorForTrack(track, index) {
      if (track.kind === 'audio') return AUDIO_COLORS[index % AUDIO_COLORS.length]
      if (track.color) return track.color
      return INSTRUMENT_COLORS[track.instrument] || '#5b8def'
    }

    function sortedNotes(track) {
      return track.notes.slice().sort((left, right) => left.start - right.start)
    }

    function firstNoteTrack(score) {
      for (const track of score.tracks) {
        if (track.kind !== 'audio') return track
      }
      return null
    }

    function trackById(score, id) {
      for (const track of score.tracks) {
        if (track.id === id) return track
      }
      return null
    }

    function makeNote(trackId, pitch, start, dur, velocity) {
      return {
        id: newId('n'),
        trackId,
        pitch,
        start,
        dur,
        velocity: typeof velocity === 'number' ? velocity : 0.8,
      }
    }

    function makeTrack(score, kind) {
      const index = score.tracks.length + 1
      const base = {
        id: newId(kind === 'audio' ? 'a' : 't'),
        name: '',
        kind,
        volume: 0.8,
        muted: false,
        notes: [],
      }
      if (kind === 'audio') {
        base.audio = { path: '', offset: 0, duration: 0, gain: 1 }
        base.name = 'Audio ' + index
      } else {
        base.instrument = 'piano'
        base.name = 'Track ' + index
      }
      return base
    }

    // 主题不再依赖 token 名字：直接量出宿主 body 的真实背景色与文字色，
    // 再按对比度算出面板里用到的每个颜色，避免"白底白字"。
    function parseColor(value) {
      const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i.exec(String(value || ''))
      if (!match) return null
      const alpha = match[4] === undefined ? 1 : Number(match[4])
      return [Number(match[1]), Number(match[2]), Number(match[3]), alpha]
    }

    function mixColor(from, to, ratio) {
      return 'rgb(' +
        Math.round(from[0] + (to[0] - from[0]) * ratio) + ',' +
        Math.round(from[1] + (to[1] - from[1]) * ratio) + ',' +
        Math.round(from[2] + (to[2] - from[2]) * ratio) + ')'
    }

    function luminance(color) {
      const channel = (value) => {
        const unit = value / 255
        return unit <= 0.03928 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
    }

    function contrastRatio(left, right) {
      const a = luminance(left) + 0.05
      const b = luminance(right) + 0.05
      return a > b ? a / b : b / a
    }

    function measureBackground() {
      let node = document.body
      let guard = 0
      while (node && guard < 12) {
        try {
          const parsed = parseColor(window.getComputedStyle(node).backgroundColor)
          if (parsed && parsed[3] > 0.5) return parsed
        } catch {
          break
        }
        node = node.parentElement
        guard += 1
      }
      return [255, 255, 255, 1]
    }

    function parseTheme() {
      if (window.__musicaiTheme) return window.__musicaiTheme
      let computed = null
      try {
        computed = document.body ? window.getComputedStyle(document.body).color : null
      } catch {
        computed = null
      }
      const bg = measureBackground()
      const dark = luminance(bg) < 0.45
      const white = [255, 255, 255]
      const black = [17, 19, 26]
      const measuredText = parseColor(computed)
      const text = measuredText && contrastRatio(measuredText, [bg[0], bg[1], bg[2]]) >= 4.5 ? mixColor([measuredText[0], measuredText[1], measuredText[2]], [0, 0, 0], 0) : dark ? '#eef1f7' : '#1b1f27'
      const base = [bg[0], bg[1], bg[2]]
      const toward = dark ? white : black
      const theme = {
        dark,
        text,
        muted: mixColor(parseColor(text) ? [parseColor(text)[0], parseColor(text)[1], parseColor(text)[2]] : base, base, 0.42),
        bg: 'rgb(' + base[0] + ',' + base[1] + ',' + base[2] + ')',
        panel: mixColor(base, toward, 0.07),
        panel2: mixColor(base, toward, 0.13),
        border: mixColor(base, toward, 0.22),
        border2: mixColor(base, toward, 0.34),
        accent: '#4166f5',
        onAccent: '#ffffff',
      }
      window.__musicaiTheme = theme
      logEvent('theme.measured', { dark, bg: theme.bg, text: theme.text })
      return theme
    }

    // ------------------------------ 日志通道 --------------------------------

    const LOG_LIMIT = 400

    function logEvent(event, data) {
      try {
        const body = JSON.stringify({ event: String(event), data: data === undefined ? null : data, at: Date.now() })
        fetch(API + '/log', {
          method: 'POST',
          headers: { 'content-type': 'application/json', [REQUEST_HEADER]: '1' },
          body,
          keepalive: true,
        }).catch(() => {})
      } catch {
        // 日志本身失败不影响面板。
      }
      try {
        const ring = window.__musicaiLog || (window.__musicaiLog = [])
        ring.push({ event: String(event), data: data === undefined ? null : data, at: Date.now() })
        if (ring.length > LOG_LIMIT) ring.splice(0, ring.length - LOG_LIMIT)
      } catch {
        // 没有 window 时忽略。
      }
    }

    // ------------------------------ 音频引擎 --------------------------------

    function createEngine() {
      let ctx = null
      const bufferCache = new Map()

      function ensure() {
        if (host) return host.ctx
        if (ctx) return ctx
        const Ctor = window.AudioContext || window.webkitAudioContext
        if (!Ctor) return null
        ctx = new Ctor()
        return ctx
      }

      function available() {
        return Boolean(window.AudioContext || window.webkitAudioContext)
      }

      let master = null

      // 离线渲染（导出 MP3）时把 ensure()/output() 切到 OfflineAudioContext。
      let host = null

      // 所有声音都过这里：主音量 0.72 + 柔和压缩，避免多轨和弦互相顶到削波。
      function output() {
        if (host) return host.out
        const target = ensure()
        if (!target) return null
        if (master) return master
        master = target.createGain()
        master.gain.value = 0.72
        const limiter = target.createDynamicsCompressor()
        limiter.threshold.value = -6
        limiter.knee.value = 8
        limiter.ratio.value = 8
        limiter.attack.value = 0.003
        limiter.release.value = 0.16
        master.connect(limiter)
        limiter.connect(target.destination)
        return master
      }

      function noiseBuffer(target) {
        const length = Math.max(1, Math.floor(target.sampleRate * 1.2))
        const buffer = target.createBuffer(1, length, target.sampleRate)
        const data = buffer.getChannelData(0)
        for (let index = 0; index < length; index += 1) data[index] = Math.random() * 2 - 1
        return buffer
      }

      function midiToHz(pitch) {
        return 440 * Math.pow(2, (pitch - 69) / 12)
      }

      // ------------------------- 真实乐器采样 -------------------------
      // 采样放在插件自带的 assets/samples 里，由宿主 /musicai/api/sample 提供；
      // 拿不到就整条乐器回退到下面的合成音色，不会没声音。

      const sampleCache = new Map()
      let sampleManifest = null

      async function sampleLibrary() {
        if (sampleManifest) return sampleManifest
        try {
          const response = await fetch(API + '/sample/manifest', { headers: { [REQUEST_HEADER]: '1' } })
          if (!response.ok) throw new Error('HTTP ' + response.status)
          const payload = await response.json()
          sampleManifest = payload && payload.instruments ? payload : { instruments: {} }
        } catch {
          sampleManifest = { instruments: {} }
        }
        return sampleManifest
      }

      function nearestSample(library, instrument, pitch) {
        const entry = library.instruments[SAMPLE_ALIAS[instrument] || instrument]
        if (!entry || !Array.isArray(entry.samples) || entry.samples.length === 0) return null
        let best = entry.samples[0]
        for (const sample of entry.samples) {
          if (Math.abs(sample.midi - pitch) < Math.abs(best.midi - pitch)) best = sample
        }
        if (Math.abs(best.midi - pitch) > 7) return null
        return { entry, sample: best }
      }

      async function loadSample(instrument, pitch) {
        const library = await sampleLibrary()
        const picked = nearestSample(library, instrument, pitch)
        if (!picked) return null
        const key = instrument + '|' + picked.sample.midi
        const cached = sampleCache.get(key)
        if (cached) return cached
        const target = ensure()
        if (!target) return null
        try {
          const response = await fetch(API + '/sample?name=' + encodeURIComponent(picked.sample.file), {
            headers: { [REQUEST_HEADER]: '1' },
          })
          if (!response.ok) throw new Error('HTTP ' + response.status)
          const bytes = await response.arrayBuffer()
          const buffer = await target.decodeAudioData(bytes.slice(0))
          const record = { buffer, midi: picked.sample.midi, entry: picked.entry }
          sampleCache.set(key, record)
          return record
        } catch (cause) {
          logEvent('sample.fail', { instrument, midi: picked.sample.midi, reason: String(cause) })
          return null
        }
      }

      function sampleVoice(record, pitch, startTime, stopTime, level) {
        const target = ensure()
        if (!target || !record) return
        const rate = Math.pow(2, (pitch - record.midi) / 12)
        const source = target.createBufferSource()
        source.buffer = record.buffer
        source.playbackRate.value = rate
        const gain = target.createGain()
        const peak = Math.max(0.004, Math.min(1, level))
        const attack = 0.006
        const holdEnd = Math.max(startTime + attack + 0.03, stopTime)
        gain.gain.setValueAtTime(0.0001, startTime)
        gain.gain.linearRampToValueAtTime(peak, startTime + attack)
        const natural = record.buffer.duration / rate
        const looping = Boolean(record.entry && record.entry.loop)
        source.connect(gain)
        gain.connect(output())
        if (looping) {
          source.loop = true
          source.loopStart = Math.min(record.buffer.duration * 0.35, Math.max(0, record.buffer.duration - 0.08))
          source.loopEnd = Math.max(source.loopStart + 0.05, record.buffer.duration - 0.02)
          gain.gain.setValueAtTime(peak, Math.max(startTime + attack, holdEnd - 0.03))
          gain.gain.setTargetAtTime(0.0001, holdEnd, 0.07)
          source.start(startTime)
          source.stop(holdEnd + 0.5)
          return
        }
        if (holdEnd < startTime + natural) {
          gain.gain.setTargetAtTime(0.0001, Math.max(startTime + attack, holdEnd), 0.05)
          source.start(startTime)
          source.stop(holdEnd + 0.35)
          return
        }
        source.start(startTime)
        source.stop(startTime + natural + 0.05)
      }


      function tone(preset, pitch, startTime, stopTime, velocity) {
        const target = ensure()
        if (!target) return
        const frequency = midiToHz(pitch)
        const envelope = target.createGain()
        const attack = Math.max(0.002, preset.attack)
        const release = Math.max(0.02, preset.release)
        const hold = Math.max(0.02, stopTime - startTime)
        const peak = (velocity === undefined ? 0.8 : velocity) * preset.gain
        envelope.gain.setValueAtTime(0.0001, startTime)
        envelope.gain.linearRampToValueAtTime(peak, startTime + attack)
        envelope.gain.setTargetAtTime(peak * preset.sustain, startTime + attack, Math.max(0.05, preset.decay))
        envelope.gain.setTargetAtTime(0.0001, startTime + hold, release / 3)
        let tail = envelope
        if (preset.filter) {
          const filter = target.createBiquadFilter()
          filter.type = 'lowpass'
          filter.frequency.value = preset.filter
          envelope.connect(filter)
          tail = filter
        }
        tail.connect(output())
        const voices = [[1, 1]].concat(preset.partials || [])
        const spread = preset.spread || 0
        voices.forEach((pair, index) => {
          const ratio = pair[0]
          const level = pair[1]
          const osc = target.createOscillator()
          osc.type = preset.wave
          osc.frequency.value = frequency * ratio
          if (spread) osc.detune.value = (index % 2 === 0 ? 1 : -1) * spread
          const gain = target.createGain()
          gain.gain.value = level
          if (preset.vibrato) {
            const lfo = target.createOscillator()
            const lfoGain = target.createGain()
            lfo.frequency.value = preset.vibrato
            lfoGain.gain.value = 4
            lfo.connect(lfoGain)
            lfoGain.connect(osc.detune)
            lfo.start(startTime)
            lfo.stop(stopTime + release + 0.4)
          }
          osc.connect(gain)
          gain.connect(envelope)
          osc.start(startTime)
          osc.stop(stopTime + release + 0.4)
        })
      }

      function drumVoice(kind, pitch, startTime, stopTime) {
        const target = ensure()
        if (!target) return
        const voice = DRUM_VOICES[kind] || DRUM_VOICES.kick
        const gain = target.createGain()
        gain.connect(output())
        if (voice.kind === 'kick') {
          const osc = target.createOscillator()
          osc.type = 'sine'
          osc.frequency.setValueAtTime(140, startTime)
          osc.frequency.exponentialRampToValueAtTime(45, startTime + 0.16)
          gain.gain.setValueAtTime(voice.gain, startTime)
          gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.34)
          osc.connect(gain)
          osc.start(startTime)
          osc.stop(startTime + 0.4)
          return
        }
        if (voice.kind === 'snare' || voice.kind === 'clap') {
          const source = target.createBufferSource()
          source.buffer = noiseBuffer(target)
          const filter = target.createBiquadFilter()
          filter.type = 'bandpass'
          filter.frequency.value = voice.kind === 'snare' ? 1800 : 1200
          filter.Q.value = voice.kind === 'snare' ? 0.9 : 1.4
          const length = voice.kind === 'snare' ? 0.18 : 0.12
          gain.gain.setValueAtTime(voice.gain, startTime)
          gain.gain.exponentialRampToValueAtTime(0.001, startTime + length)
          source.connect(filter)
          filter.connect(gain)
          source.start(startTime)
          source.stop(startTime + length + 0.05)
          return
        }
        if (voice.kind === 'tom') {
          const osc = target.createOscillator()
          osc.type = 'triangle'
          const base = 120 + (pitch % 12) * 6
          osc.frequency.setValueAtTime(base, startTime)
          osc.frequency.exponentialRampToValueAtTime(base * 0.6, startTime + 0.2)
          gain.gain.setValueAtTime(voice.gain, startTime)
          gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.28)
          osc.connect(gain)
          osc.start(startTime)
          osc.stop(startTime + 0.32)
          return
        }
        const source = target.createBufferSource()
        source.buffer = noiseBuffer(target)
        const filter = target.createBiquadFilter()
        filter.type = 'highpass'
        filter.frequency.value = voice.kind === 'openhat' ? 6000 : 8200
        const length = voice.kind === 'openhat' ? 0.28 : voice.kind === 'crash' ? 0.9 : voice.kind === 'ride' ? 0.5 : 0.06
        gain.gain.setValueAtTime(voice.gain, startTime)
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + length)
        source.connect(filter)
        filter.connect(gain)
        source.start(startTime)
        source.stop(startTime + length + 0.05)
      }

      function drumKind(pitch) {
        if (pitch === 35 || pitch === 36) return 'kick'
        if (pitch === 38) return 'snare'
        if (pitch === 39) return 'clap'
        if (pitch === 42 || pitch === 44) return 'hat'
        if (pitch === 46) return 'openhat'
        if (pitch === 41 || pitch === 43 || pitch === 45 || pitch === 47 || pitch === 48 || pitch === 50) return 'tom'
        if (pitch === 49 || pitch === 57) return 'crash'
        if (pitch === 51 || pitch === 53 || pitch === 59) return 'ride'
        return 'hat'
      }

      async function decode(sessionId, path) {
        const key = sessionId + '|' + path
        const cached = bufferCache.get(key)
        if (cached) return cached
        const target = ensure()
        if (!target) throw new Error('Web Audio unavailable')
        const url = API + '/audio?sessionId=' + encodeURIComponent(sessionId) + '&path=' + encodeURIComponent(path)
        const response = await fetch(url, { headers: { [REQUEST_HEADER]: '1' }, cache: 'no-store' })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const bytes = await response.arrayBuffer()
        const buffer = await target.decodeAudioData(bytes.slice(0))
        bufferCache.set(key, buffer)
        return buffer
      }

      function stop() {
        if (!ctx) return
        try {
          ctx.close()
        } catch {
          // 关不掉就丢掉引用。
        }
        ctx = null
        master = null
      }

      function preview(instrument, pitch) {
        const target = ensure()
        if (!target) return
        const now = target.currentTime + 0.02
        if (instrument === 'drums') {
          drumVoice(drumKind(pitch), pitch, now, now + 0.05)
          return
        }
        const library = sampleManifest
        const picked = library ? nearestSample(library, instrument, pitch) : null
        const cached = picked ? sampleCache.get(instrument + '|' + picked.sample.midi) : null
        if (cached) {
          sampleVoice(cached, pitch, now, now + 0.6, Math.min(1, (picked.entry.gain === undefined ? 0.8 : picked.entry.gain) * 0.9))
          return
        }
        tone(PRESETS[instrument] || PRESETS.piano, pitch, now, now + 0.28, 0.9)
        loadSample(instrument, pitch)
      }

      function now() {
        return ctx ? ctx.currentTime : 0
      }

      // 预载采样与音频轨：采样失败就整条乐器回退合成音，音频轨失败记进 failed。
      async function prepare(score, sessionId, fromBeat) {
        const failed = []
        const buffers = new Map()
        const sampled = new Map()
        const preload = []
        for (const track of score.tracks) {
          if (track.kind === 'audio' || track.muted || track.instrument === 'drums') continue
          const pitches = new Set()
          for (const note of track.notes) {
            if (note.start + note.dur > fromBeat) pitches.add(note.pitch)
          }
          for (const pitch of pitches) {
            preload.push(loadSample(track.instrument, pitch).then((record) => ({ trackId: track.id, pitch, record })))
          }
        }
        if (preload.length > 0) {
          const settled = await Promise.all(preload)
          const grouped = new Map()
          for (const item of settled) {
            if (!grouped.has(item.trackId)) grouped.set(item.trackId, [])
            grouped.get(item.trackId).push(item)
          }
          for (const [trackId, items] of grouped) {
            if (items.length > 0 && items.every((item) => item.record !== null)) sampled.set(trackId, items)
          }
        }
        for (const track of score.tracks) {
          if (track.kind !== 'audio' || !track.audio || !track.audio.path) continue
          try {
            buffers.set(track.id, await decode(sessionId, track.audio.path))
          } catch (cause) {
            failed.push({ trackId: track.id, reason: String(cause && cause.message ? cause.message : cause) })
          }
        }
        return { sampled, buffers, failed }
      }

      // 把整份谱子按 beat → 秒排进当前宿主（在线播放与离线渲染共用）。
      function scheduleAt(score, prepared, fromBeat, startTime, spb) {
        const target = ensure()
        if (!target) return
        for (const track of score.tracks) {
          if (track.kind === 'audio') {
            const buffer = prepared.buffers.get(track.id)
            if (!buffer) continue
            const audio = track.audio
            const clipStart = Math.max(0, audio.offset)
            const clipLength = audio.duration > 0 ? audio.duration : buffer.duration / spb
            const clipEnd = clipStart + clipLength
            if (clipEnd <= fromBeat) continue
            const source = target.createBufferSource()
            source.buffer = buffer
            const gain = target.createGain()
            gain.gain.value = (audio.gain === undefined ? 1 : audio.gain) * track.volume * (track.muted ? 0 : 1)
            source.connect(gain)
            gain.connect(output())
            const skip = Math.max(0, fromBeat - clipStart) * spb
            const when = startTime + Math.max(0, clipStart - fromBeat) * spb
            const until = startTime + (clipEnd - fromBeat) * spb
            if (audio.duration > 0 && until > when) source.stop(until + 0.02)
            source.start(when, skip)
            continue
          }
          if (track.muted) continue
          for (const note of track.notes) {
            const noteEnd = note.start + note.dur
            if (noteEnd <= fromBeat) continue
            const skip = Math.max(0, fromBeat - note.start)
            const at = startTime + Math.max(0, note.start - fromBeat) * spb
            const until = at + (note.dur - skip) * spb
            if (track.instrument === 'drums') {
              drumVoice(drumKind(note.pitch), note.pitch, at, until)
              continue
            }
            const records = prepared.sampled.get(track.id)
            if (records) {
              let pick = records[0]
              for (const item of records) {
                if (Math.abs(item.pitch - note.pitch) < Math.abs(pick.pitch - note.pitch)) pick = item
              }
              const instrumentGain = pick.record.entry && pick.record.entry.gain !== undefined ? pick.record.entry.gain : 0.8
              sampleVoice(pick.record, note.pitch, at, until, note.velocity * track.volume * instrumentGain)
              continue
            }
            tone(PRESETS[track.instrument] || PRESETS.piano, note.pitch, at, until, note.velocity * track.volume)
          }
        }
      }

      async function play(score, sessionId, fromBeat, loop) {
        stop()
        const target = ensure()
        if (!target) return { startTime: 0, spb: 60 / score.bpm, endBeat: fromBeat, failed: [], loop }
        const spb = 60 / score.bpm
        const startTime = target.currentTime + 0.1
        const prepared = await prepare(score, sessionId, fromBeat)
        scheduleAt(score, prepared, fromBeat, startTime, spb)
        return { startTime, spb, endBeat: totalBeats(score), failed: prepared.failed, loop }
      }

      // 离线渲染整份谱子（导出 MP3 用），返回 AudioBuffer。
      async function renderOffline(score, sessionId) {
        const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext
        if (!Offline) throw new Error('浏览器不支持离线渲染')
        const spb = 60 / score.bpm
        const endBeat = Math.max(totalBeats(score), 1)
        const seconds = Math.max(1, endBeat * spb + 2.4)
        const sampleRate = 44100
        const prepared = await prepare(score, sessionId, 0)
        const offline = new Offline(2, Math.ceil(seconds * sampleRate), sampleRate)
        const bus = offline.createGain()
        bus.gain.value = 0.72
        const limiter = offline.createDynamicsCompressor()
        limiter.threshold.value = -6
        limiter.knee.value = 8
        limiter.ratio.value = 8
        limiter.attack.value = 0.003
        limiter.release.value = 0.16
        bus.connect(limiter)
        limiter.connect(offline.destination)
        const previous = host
        host = { ctx: offline, out: bus }
        try {
          scheduleAt(score, prepared, 0, 0.05, spb)
          const buffer = await offline.startRendering()
          return { buffer, spb, endBeat, failed: prepared.failed }
        } finally {
          host = previous
        }
      }

      return { available, ensure, decode, play, preview, stop, now, loadSample, sampleLibrary, renderOffline }
    }

    // 把离线渲染结果编码成 16bit PCM 的 WAV（宿主再用 ffmpeg 转成 mp3）。
    function encodeWav(buffer) {
      const channels = Math.min(2, buffer.numberOfChannels)
      const frames = buffer.length
      const blockAlign = channels * 2
      const dataSize = frames * blockAlign
      const view = new DataView(new ArrayBuffer(44 + dataSize))
      const writeText = (offset, text) => {
        for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index))
      }
      writeText(0, 'RIFF')
      view.setUint32(4, 36 + dataSize, true)
      writeText(8, 'WAVE')
      writeText(12, 'fmt ')
      view.setUint32(16, 16, true)
      view.setUint16(20, 1, true)
      view.setUint16(22, channels, true)
      view.setUint32(24, buffer.sampleRate, true)
      view.setUint32(28, buffer.sampleRate * blockAlign, true)
      view.setUint16(32, blockAlign, true)
      view.setUint16(34, 16, true)
      writeText(36, 'data')
      view.setUint32(40, dataSize, true)
      const data = []
      for (let channel = 0; channel < channels; channel += 1) data.push(buffer.getChannelData(channel))
      let offset = 44
      for (let frame = 0; frame < frames; frame += 1) {
        for (let channel = 0; channel < channels; channel += 1) {
          let sample = data[channel][frame]
          if (sample > 1) sample = 1
          else if (sample < -1) sample = -1
          view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
          offset += 2
        }
      }
      return view.buffer
    }

    // ------------------------------ HTTP 封装 -------------------------------
    class ApiError extends Error {
      constructor(message, status, payload) {
        super(message)
        this.status = status
        this.payload = payload
      }
    }

    function requestFailed(response, payload) {
      const message = payload && typeof payload.error === 'string' ? payload.error : 'HTTP ' + response.status
      return new ApiError(message, response.status, payload)
    }

    function apiGet(route, params) {
      const search = new URLSearchParams()
      for (const key of Object.keys(params || {})) {
        if (params[key] !== undefined && params[key] !== null) search.set(key, String(params[key]))
      }
      const query = search.toString()
      return fetch(API + route + (query ? '?' + query : ''), {
        headers: { [REQUEST_HEADER]: '1' },
        cache: 'no-store',
      }).then(async (response) => {
        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload || payload.ok !== true) throw requestFailed(response, payload)
        return payload
      })
    }

    function apiPost(route, body) {
      return fetch(API + route, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [REQUEST_HEADER]: '1' },
        body: JSON.stringify(body),
      }).then(async (response) => {
        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload || payload.ok !== true) throw requestFailed(response, payload)
        return payload
      })
    }

    function apiPostRaw(route, params, body, contentType) {
      const search = new URLSearchParams()
      for (const key of Object.keys(params || {})) {
        if (params[key] !== undefined && params[key] !== null) search.set(key, String(params[key]))
      }
      const query = search.toString()
      return fetch(API + route + (query ? '?' + query : ''), {
        method: 'POST',
        headers: { 'content-type': contentType || 'application/octet-stream', [REQUEST_HEADER]: '1' },
        body,
      }).then(async (response) => {
        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload || payload.ok !== true) throw requestFailed(response, payload)
        return payload
      })
    }

    function loadRecent(sessionId) {
      try {
        return window.localStorage.getItem(RECENT_PREFIX + sessionId)
      } catch {
        return null
      }
    }

    function saveRecent(sessionId, path) {
      try {
        if (path === null) window.localStorage.removeItem(RECENT_PREFIX + sessionId)
        else window.localStorage.setItem(RECENT_PREFIX + sessionId, path)
      } catch {
        // 隐私模式下忽略。
      }
    }

    function pickOpenFile() {
      if (typeof window.showOpenFilePicker === 'function') {
        return window
          .showOpenFilePicker({
            multiple: false,
            types: [{ description: 'MusicAI score', accept: { 'application/json': ['.musicai'] } }],
          })
          .then(async (handles) => {
            const handle = handles[0]
            const file = await handle.getFile()
            return { name: file.name, text: await file.text(), handle }
          })
      }
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.musicai,application/json'
        input.onchange = () => {
          const file = input.files && input.files[0]
          if (!file) {
            resolve(null)
            return
          }
          file.text().then((text) => resolve({ name: file.name, text, handle: null }))
        }
        input.click()
      })
    }

    function pickSaveFile(suggestedName, text) {
      if (typeof window.showSaveFilePicker === 'function') {
        return window
          .showSaveFilePicker({
            suggestedName,
            types: [{ description: 'MusicAI score', accept: { 'application/json': ['.musicai'] } }],
          })
          .then(async (handle) => {
            const writable = await handle.createWritable()
            await writable.write(text)
            await writable.close()
            return { name: handle.name, handle }
          })
      }
      const blob = new Blob([text], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = suggestedName
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      return Promise.resolve({ name: suggestedName, handle: null })
    }

    // ------------------------------- 样式 ----------------------------------

    const STYLE_ID = 'dsh-musicai-style'

    function injectStyles() {
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        .ma-root { display: flex; flex-direction: column; height: 100%; min-height: 0; font: 12px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
        .ma-root * { box-sizing: border-box; }
        .ma-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
        .ma-row { display: flex; align-items: center; gap: 6px; }
        .ma-col { display: flex; flex-direction: column; gap: 6px; }
        .ma-grow { flex: 1 1 auto; min-width: 0; }
        .ma-pad { padding: 10px; }
        .ma-wrap { flex-wrap: wrap; }
        .ma-gap8 { gap: 8px; }
        .ma-center { display: flex; align-items: center; justify-content: center; }
        .ma-mono { font-family: ui-monospace, Consolas, monospace; }
        .ma-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ma-pointer { cursor: pointer; }
        .ma-roll { position: relative; display: flex; align-items: flex-start; }
        .ma-keys { position: sticky; left: 0; z-index: 5; flex: 0 0 auto; }
        .ma-lanes { position: relative; flex: 0 0 auto; }
        .ma-ruler { position: sticky; top: 0; z-index: 4; }
        .ma-grid { position: relative; }
        .ma-abs { position: absolute; }
        .ma-none { display: none; }
        .ma-inputs { border: 1px solid var(--dsw-alias-border-l1, #d7dae2); border-radius: 6px; padding: 3px 6px; font-size: 12px; outline: none; }
        .ma-inputs:focus { border-color: #4f6ef7; }
        .ma-btn { transition: filter 120ms ease, transform 80ms ease, box-shadow 120ms ease; }
        .ma-btn:hover:not(:disabled) { filter: brightness(1.07); }
        .ma-btn:active:not(:disabled) { transform: translateY(1px); }
        .ma-chip { transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease; }
        .ma-chip:hover { box-shadow: 0 2px 10px rgba(15, 20, 35, 0.14); }
        .ma-scroll { scrollbar-width: thin; scrollbar-color: #9aa3b5 transparent; }
        .ma-scroll::-webkit-scrollbar { width: 12px; height: 12px; }
        .ma-scroll::-webkit-scrollbar-thumb { background: #9aa3b5; border-radius: 6px; border: 3px solid transparent; background-clip: content-box; }
        .ma-scroll::-webkit-scrollbar-thumb:hover { background: #6b7280; background-clip: content-box; }
        .ma-scroll::-webkit-scrollbar-track { background: rgba(127, 137, 160, 0.12); }
        .ma-scroll::-webkit-scrollbar-corner { background: transparent; }
        .ma-note { transition: filter 90ms ease; }
        .ma-note:hover { filter: brightness(1.08); }
        .ma-note-grip { opacity: 0; transition: opacity 90ms ease; }
        .ma-note:hover .ma-note-grip { opacity: 1; }
        .ma-gate-item { transition: background 120ms ease, border-color 120ms ease, transform 80ms ease; }
        .ma-gate-item:hover { transform: translateY(-1px); }
        @media (max-width: 520px) { .ma-hide-narrow { display: none; } }
      `
      document.head.appendChild(style)
    }

    // ------------------------------- 通用件 --------------------------------

    function Button(props) {
      const theme = parseTheme()
      const variant = props.variant || 'default'
      const base = {
        borderRadius: 8,
        padding: '5px 12px',
        fontSize: 12,
        lineHeight: '18px',
        fontWeight: 600,
        cursor: props.disabled ? 'default' : 'pointer',
        border: '1px solid ' + theme.border,
        background: theme.panel,
        color: theme.text,
        opacity: props.disabled ? 0.55 : 1,
        whiteSpace: 'nowrap',
      }
      if (variant === 'primary') {
        base.background = theme.accent
        base.borderColor = theme.accent
        base.color = theme.onAccent
      }
      if (variant === 'danger') {
        base.background = '#fdecec'
        base.borderColor = '#e3b4b4'
        base.color = '#b02a2a'
      }
      if (variant === 'ghost') {
        base.background = 'transparent'
        base.borderColor = 'transparent'
        base.color = theme.muted
      }
      const merged = Object.assign(base, props.style || {})
      return h(
        'button',
        {
          type: 'button',
          disabled: props.disabled,
          title: props.title,
          onClick: props.onClick,
          style: merged,
        },
        props.children,
      )
    }

    function TextInput(props) {
      const theme = parseTheme()
      const merged = Object.assign(
        { background: theme.panel, color: theme.text, minWidth: 0 },
        props.style || {},
      )
      return h('input', {
        className: 'ma-inputs',
        type: props.type || 'text',
        value: props.value,
        placeholder: props.placeholder,
        min: props.min,
        max: props.max,
        step: props.step,
        disabled: props.disabled,
        title: props.title,
        onKeyDown: props.onKeyDown,
        onBlur: props.onBlur,
        onChange: (event) => props.onChange(event.target.value),
        onFocus: props.onFocus,
        style: merged,
      })
    }

    function Select(props) {
      const theme = parseTheme()
      const merged = Object.assign({ background: theme.panel, color: theme.text }, props.style || {})
      return h(
        'select',
        {
          className: 'ma-inputs',
          value: props.value,
          disabled: props.disabled,
          onChange: (event) => props.onChange(event.target.value),
          title: props.title,
          style: merged,
        },
        props.children,
      )
    }

    // --------------------------- 乐器图标（16×16 线稿）---------------------------

    const ICONS = {
      piano: { paths: ['M3 3.2h10v9.6H3z', 'M6 3.2v5.4 M9 3.2v5.4 M12 3.2v5.4', 'M6 8.6v4.2 M9 8.6v4.2'] },
      'electric-piano': { paths: ['M2.6 5.4h10.8M2.6 8.8h10.8'], circles: [[4.4, 5.4, 1], [8, 5.4, 1], [11.6, 5.4, 1]] },
      organ: { paths: ['M4 13V4.4', 'M7.4 13V3.2', 'M10.8 13V4.8'] },
      strings: { paths: ['M4.4 11.6a3 3 0 1 1 4.6-2.6', 'M7.4 9.4l4.4-4.6', 'M11.4 3.4l1.4 1.4'] },
      guitar: { paths: ['M10.6 3.2l2.2 2.2', 'M11.8 4.4l-3.4 3.4'], circles: [[6, 10.4, 3.2]] },
      bass: { paths: ['M10.4 3.4l2.2 2.2', 'M11.6 4.6L9 7.2'], circles: [[6.2, 10.2, 3.6]] },
      'synth-lead': { paths: ['M2.4 11.6l3.2-6 3 4.4 2.2-5.4 2.8 6.4'] },
      'synth-pad': { paths: ['M2.4 8c1.6-3.4 3.2-3.4 4.8 0s3.2 3.4 4.8 0'] },
      flute: { paths: ['M3.4 10.6l8.2-6.6'], circles: [[5.4, 9.4, 0.8], [7.4, 7.8, 0.8], [9.4, 6.2, 0.8]] },
      brass: { paths: ['M3 8c0-2 1.6-3.2 3.6-3.2h1.2v6.4H6.6C4.6 11.2 3 10 3 8z', 'M7.8 5.2l4.6-1.8v9.2L7.8 10.8'] },
      bell: { paths: ['M8 2.6c-2.2 0-3.4 1.8-3.4 4.2 0 2-.8 3-1.4 3.6h9.6c-.6-.6-1.4-1.6-1.4-3.6C11.4 4.4 10.2 2.6 8 2.6z', 'M6.6 12.6a1.4 1.4 0 0 0 2.8 0'] },
      pluck: { paths: ['M8 2.8l1.5 3.3 3.6.4-2.7 2.4.8 3.5L8 10.8l-3.2 1.6.8-3.5L2.9 6.5l3.6-.4z'] },
      drums: { paths: ['M2.6 6.2h10.8v4.4c0 1.2-2.4 2.2-5.4 2.2S2.6 11.8 2.6 10.6z', 'M2.6 6.2c0-1.2 2.4-2.2 5.4-2.2s5.4 1 5.4 2.2'] },
      audio: { paths: ['M2.8 8h1.4 M6 4.6v6.8 M9.2 3.2v9.6 M12.4 5.8v4.4'] },
    }

    function InstrumentIcon(props) {
      const { instrument, size, color } = props
      const spec = ICONS[instrument] || ICONS.piano
      return h(
        'svg',
        {
          width: size || 14,
          height: size || 14,
          viewBox: '0 0 16 16',
          'aria-hidden': 'true',
          style: { flex: '0 0 auto', color: color || 'currentColor', display: 'block' },
        },
        (spec.paths || []).map((d, index) =>
          h('path', {
            key: 'p' + index,
            d,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ),
        (spec.circles || []).map((circle, index) =>
          h('circle', { key: 'c' + index, cx: circle[0], cy: circle[1], r: circle[2], fill: 'currentColor' }),
        ),
      )
    }

    // ------------------------------- 文件门 --------------------------------

    function FileGate(props) {
      const { sessionId, t, onOpen } = props
      const theme = parseTheme()
      const [files, setFiles] = useState([])
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [name, setName] = useState('')

      const refresh = useCallback(() => {
        setLoading(true)
        apiGet('/files', { sessionId })
          .then((payload) => {
            setFiles(payload.files || [])
            setError(null)
            logEvent('gate.files', { count: (payload.files || []).length, root: payload.root })
          })
          .catch((cause) => {
            setError(String(cause.message || cause))
            logEvent('gate.files.failed', { message: String(cause.message || cause) })
          })
          .finally(() => setLoading(false))
      }, [sessionId])

      useEffect(() => {
        refresh()
      }, [refresh])

      const open = useCallback(
        (path) => {
          setBusy(true)
          setError(null)
          apiGet('/file', { sessionId, path })
            .then((payload) => {
              logEvent('gate.open', { path, tracks: payload.score.tracks.length })
              onOpen({ path: payload.path, version: payload.version, score: payload.score, handle: null })
            })
            .catch((cause) => setError(String(cause.message || cause)))
            .finally(() => setBusy(false))
        },
        [sessionId, onOpen],
      )

      const create = useCallback(() => {
        const target = ensureExtension(name)
        if (target === '') return
        setBusy(true)
        setError(null)
        apiPost('/create', { sessionId, path: target })
          .then((payload) => {
            logEvent('gate.create', { path: payload.path })
            onOpen({ path: payload.path, version: payload.version, score: payload.score, handle: null })
          })
          .catch((cause) => setError(String(cause.message || cause)))
          .finally(() => setBusy(false))
      }, [name, sessionId, onOpen])

      const openFromDisk = useCallback(() => {
        setBusy(true)
        setError(null)
        pickOpenFile()
          .then(async (picked) => {
            if (!picked) {
              setBusy(false)
              return null
            }
            let score
            try {
              score = JSON.parse(picked.text)
            } catch {
              throw new Error(t('gate.invalid'))
            }
            const target = ensureExtension(picked.name)
            const body = { sessionId, path: target, score }
            try {
              const payload = await apiPost('/create', body)
              logEvent('gate.import', { path: payload.path, from: picked.name })
              onOpen({ path: payload.path, version: payload.version, score: payload.score, handle: picked.handle })
              return null
            } catch (cause) {
              if (cause.status !== 409) throw cause
              const existing = await apiGet('/file', { sessionId, path: target })
              const overwritten = await apiPost('/save', {
                sessionId,
                path: target,
                baseVersion: existing.version,
                score,
              })
              logEvent('gate.import.overwrite', { path: overwritten.path })
              onOpen({ path: overwritten.path, version: overwritten.version, score, handle: picked.handle })
              return null
            }
          })
          .catch((cause) => setError(String(cause.message || cause)))
          .finally(() => setBusy(false))
      }, [sessionId, onOpen, t])

      return h(
        'div',
        { className: 'ma-root', style: { background: theme.bg } },
        h(
          'div',
          {
            className: 'ma-col ma-pad',
            style: { gap: 8, borderBottom: '1px solid ' + theme.border },
          },
          h('div', { style: { fontSize: 14, fontWeight: 700, color: theme.text } }, t('gate.title')),
          h('div', { style: { fontSize: 11, lineHeight: '16px', color: theme.muted } }, t('gate.hint')),
        ),
        error
          ? h(
              'div',
              {
                style: {
                  margin: '8px 10px 0',
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: '#fdecec',
                  color: '#b02a2a',
                  fontSize: 11,
                },
              },
              error,
            )
          : null,
        h(
          'div',
          { className: 'ma-row ma-pad', style: { paddingBottom: 4 } },
          h(Button, { onClick: refresh, disabled: loading, title: t('gate.refresh') }, loading ? '…' : t('gate.refresh')),
          h('span', { style: { flex: '1 1 auto' } }),
          h(Button, { variant: 'primary', onClick: openFromDisk, disabled: busy }, t('gate.openFile')),
        ),
        h(
          'div',
          { className: 'ma-scroll ma-col', style: { padding: '0 10px 8px', gap: 6 } },
          files.length === 0 && !loading
            ? h('div', { style: { color: theme.muted, fontSize: 11, padding: '6px 0' } }, t('gate.empty'))
            : null,
          files.map((file) => {
            const meta = file.invalid
              ? t('gate.invalid')
              : String(file.bpm) + ' BPM · ' + t('gate.tracks').replace('{n}', String(file.tracks))
            return h(
              'button',
              {
                key: file.path,
                type: 'button',
                disabled: busy,
                onClick: () => open(file.path),
                className: 'ma-gate-item',
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 9,
                  border: '1px solid ' + theme.border,
                  background: theme.panel,
                  color: theme.text,
                  cursor: 'pointer',
                },
              },
              h(
                'span',
                {
                  style: {
                    flex: '0 0 auto',
                    width: 26,
                    height: 26,
                    borderRadius: 8,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: hexAlpha(theme.accent, 0.12),
                  },
                },
                h(InstrumentIcon, { instrument: 'piano', size: 15, color: theme.accent }),
              ),
              h(
                'span',
                { style: { display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: '1 1 auto' } },
                h(
                  'span',
                  {
                    style: {
                      fontWeight: 600,
                      fontSize: 12,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    },
                  },
                  file.title || baseName(file.path),
                ),
                h(
                  'span',
                  {
                    style: {
                      fontSize: 10,
                      color: theme.muted,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    },
                  },
                  meta,
                ),
              ),
              h('span', { style: { flex: '0 0 auto', color: theme.muted, fontSize: 13 } }, '›'),
            )
          }),
        ),
        h(
          'div',
          {
            className: 'ma-col ma-pad',
            style: { gap: 6, borderTop: '1px solid ' + theme.border },
          },
          h('div', { style: { fontSize: 11, color: theme.muted } }, t('gate.newLabel')),
          h(
            'div',
            { className: 'ma-row' },
            h(TextInput, {
              value: name,
              placeholder: t('gate.namePlaceholder'),
              onChange: setName,
              onKeyDown: (event) => {
                if (event.key === 'Enter') create()
              },
              style: { flex: '1 1 auto' },
            }),
            h(Button, { variant: 'primary', onClick: create, disabled: busy || name.trim() === '' }, t('gate.create')),
          ),
        ),
      )
    }

    // ------------------------------ 左侧琴键 -------------------------------

    function PianoKeys(props) {
      const { rowH, downPitches, onPreview } = props
      const theme = parseTheme()
      const keys = []
      const blackHeight = Math.max(6, rowH - Math.max(3, Math.round(rowH * 0.34)))
      for (let pitch = PITCH_HIGH; pitch >= PITCH_LOW; pitch -= 1) {
        const black = isBlack(pitch)
        const isC = ((pitch % 12) + 12) % 12 === 0
        const down = downPitches.has(pitch)
        keys.push(
          h(
            'div',
            {
              key: pitch,
              title: noteName(pitch),
              onMouseDown: (event) => {
                event.preventDefault()
                onPreview(pitch)
              },
              style: {
                position: 'relative',
                height: rowH,
                width: KEY_W,
                flex: '0 0 auto',
                background: down ? '#4166f5' : black ? '#20242f' : '#fbfcfe',
                borderBottom: '1px solid ' + (black ? '#20242f' : '#c9cedb'),
                borderRight: '1px solid #c9cedb',
                boxShadow: isC && !black ? 'inset 0 -1px 0 rgba(65, 102, 245, 0.55)' : 'none',
                cursor: 'pointer',
                userSelect: 'none',
              },
            },
            black
              ? h('div', {
                  style: {
                    position: 'absolute',
                    top: Math.round((rowH - blackHeight) / 2),
                    right: 0,
                    width: Math.round(KEY_W * 0.6),
                    height: blackHeight,
                    borderTopLeftRadius: 3,
                    borderBottomLeftRadius: 3,
                    background: down ? '#2f4fd8' : '#20242f',
                    boxShadow: 'inset 0 -2px 2px rgba(0, 0, 0, 0.35)',
                  },
                })
              : null,
            isC
              ? h(
                  'span',
                  {
                    style: {
                      position: 'absolute',
                      right: 6,
                      top: 0,
                      bottom: 0,
                      display: 'flex',
                      alignItems: 'center',
                      fontSize: 9,
                      fontWeight: 700,
                      color: down ? '#ffffff' : '#5b6478',
                      pointerEvents: 'none',
                    },
                  },
                  noteName(pitch),
                )
              : null,
          ),
        )
      }
      return h(
        'div',
        {
          className: 'ma-keys',
          style: {
            display: 'flex',
            flexDirection: 'column',
            background: theme.panel2,
            borderRight: '1px solid ' + theme.border2,
            boxShadow: '2px 0 6px rgba(15, 20, 35, 0.06)',
          },
        },
        h('div', {
          style: {
            position: 'sticky',
            top: 0,
            zIndex: 6,
            height: RULER_H,
            background: theme.panel,
            borderBottom: '1px solid ' + theme.border,
          },
        }),
        keys,
      )
    }


    // ------------------------------- 编辑器 --------------------------------

    function ensureBars(score) {
      let end = score.bars * score.beatsPerBar
      for (const track of score.tracks) {
        const trackEnd = maxNoteEnd(track)
        if (trackEnd > end) end = trackEnd
        if (track.kind === 'audio' && track.audio) {
          const audioEnd = track.audio.offset + (track.audio.duration > 0 ? track.audio.duration : 0)
          if (audioEnd > end) end = audioEnd
        }
      }
      const needed = Math.ceil(end / score.beatsPerBar)
      if (needed > score.bars) score.bars = Math.min(4096, needed)
    }

    function Editor(props) {
      const { file, sessionId, t, onClose } = props
      const theme = parseTheme()
      const engineRef = useRef(null)
      if (engineRef.current === null) engineRef.current = createEngine()
      const engine = engineRef.current

      const [score, setScore] = useState(file.score)
      const [version, setVersion] = useState(file.version)
      const [path, setPath] = useState(file.path)
      const [dirty, setDirty] = useState(false)
      const [selection, setSelection] = useState([])
      const [activeTrackId, setActiveTrackId] = useState(() => {
        const track = firstNoteTrack(file.score)
        return track ? track.id : file.score.tracks.length > 0 ? file.score.tracks[0].id : ''
      })
      const [zoom, setZoom] = useState(36)
      const [playing, setPlaying] = useState(false)
      const [playhead, setPlayhead] = useState(0)
      const resizeRef = useRef(null)
      const [loop, setLoop] = useState(false)
      const [marquee, setMarquee] = useState(null)
      const [notice, setNotice] = useState(null)
      const [saveState, setSaveState] = useState('idle')
      const [exportState, setExportState] = useState(null)
      const [external, setExternal] = useState(null)
      const [audioBuffers, setAudioBuffers] = useState({})
      const [audioErrors, setAudioErrors] = useState({})
      const [renamingId, setRenamingId] = useState(null)
      const [renameValue, setRenameValue] = useState('')
      const [downPitches, setDownPitches] = useState(() => new Set())

      const scoreRef = useRef(score)
      const versionRef = useRef(version)
      const dirtyRef = useRef(false)
      const pathRef = useRef(path)
      const selectionRef = useRef([])
      const playheadRef = useRef(0)
      const playingRef = useRef(false)
      const loopRef = useRef(false)
      const zoomRef = useRef(zoom)
      const historyRef = useRef([])
      const redoRef = useRef([])
      const clipboardRef = useRef([])
      const saveTimerRef = useRef(null)
      const exportTimerRef = useRef(null)
      const playbackRef = useRef(null)
      const rafRef = useRef(0)
      const rollRef = useRef(null)
      const [rollHeight, setRollHeight] = useState(320)
      const gridRef = useRef(null)
      const activeTrackRef = useRef(activeTrackId)

      scoreRef.current = score
      versionRef.current = version
      dirtyRef.current = dirty
      pathRef.current = path
      selectionRef.current = selection
      playheadRef.current = playhead
      playingRef.current = playing
      loopRef.current = loop
      zoomRef.current = zoom
      activeTrackRef.current = activeTrackId

      const rows = totalBeats(score)
      const barWidth = zoom * score.beatsPerBar
      const horizonBars = Math.max(score.bars, 100)
      const renderBeats = Math.max(rows, horizonBars * score.beatsPerBar)
      const lanesWidth = renderBeats * zoom
      const gridHeight = (PITCH_HIGH - PITCH_LOW + 1) * ROW_H
      const rowH = ROW_H

      const cloneScore = useCallback(() => clone(scoreRef.current), [])

      const commit = useCallback((next, markDirty) => {
        setScore(next)
        scoreRef.current = next
        if (markDirty !== false) {
          setDirty(true)
          dirtyRef.current = true
        }
      }, [])

      const pushHistory = useCallback((snapshot) => {
        historyRef.current.push(snapshot)
        if (historyRef.current.length > UNDO_LIMIT) historyRef.current.shift()
        redoRef.current = []
      }, [])

      const edit = useCallback(
        (mutator) => {
          const draft = clone(scoreRef.current)
          mutator(draft)
          ensureBars(draft)
          pushHistory(clone(scoreRef.current))
          commit(draft)
          return draft
        },
        [commit, pushHistory],
      )

      const applyNoHistory = useCallback(
        (draft) => {
          ensureBars(draft)
          commit(draft)
        },
        [commit],
      )

      const undo = useCallback(() => {
        if (historyRef.current.length === 0) return
        const previous = historyRef.current.pop()
        redoRef.current.push(clone(scoreRef.current))
        commit(previous)
        setSelection([])
      }, [commit])

      const redo = useCallback(() => {
        if (redoRef.current.length === 0) return
        const next = redoRef.current.pop()
        historyRef.current.push(clone(scoreRef.current))
        commit(next)
        setSelection([])
      }, [commit])

      const saveNow = useCallback(
        (forcePath, forceVersion) => {
          const payloadPath = forcePath || pathRef.current
          const baseVersion = forceVersion === undefined ? versionRef.current : forceVersion
          setSaveState('saving')
          return apiPost('/save', { sessionId, path: payloadPath, baseVersion, score: scoreRef.current })
            .then((payload) => {
              setVersion(payload.version)
              versionRef.current = payload.version
              setDirty(false)
              dirtyRef.current = false
              setSaveState('saved')
              setExternal(null)
              setNotice(t('editor.saved') + ' · ' + new Date().toLocaleTimeString())
              logEvent('save.ok', { path: payloadPath, version: payload.version })
              return payload
            })
            .catch(async (cause) => {
              setSaveState('error')
              logEvent('save.failed', { path: payloadPath, status: cause.status, message: String(cause.message || cause) })
              if (cause.status === 409) {
                try {
                  const latest = await apiGet('/file', { sessionId, path: payloadPath })
                  setExternal({ score: latest.score, version: latest.version, path: latest.path })
                } catch {
                  setNotice(String(cause.message || cause))
                }
              } else {
                setNotice(String(cause.message || cause))
              }
            })
        },
        [sessionId, t],
      )

      // 导出 MP3：浏览器里离线渲染整份谱子 → 上传 WAV → 宿主用 ffmpeg 转码 → 轮询进度。
      const exportMp3 = useCallback(async () => {
        const engine = engineRef.current
        if (!engine || typeof engine.renderOffline !== 'function') {
          setNotice(t('audio.unsupported'))
          return
        }
        if (exportTimerRef.current) {
          window.clearInterval(exportTimerRef.current)
          exportTimerRef.current = null
        }
        setExportState({ state: 'rendering', message: t('export.rendering') })
        try {
          if (dirtyRef.current) await saveNow()
          const rendered = await engine.renderOffline(scoreRef.current, sessionId)
          const wav = encodeWav(rendered.buffer)
          logEvent('export.render', {
            seconds: Math.round(rendered.buffer.duration),
            bytes: wav.byteLength,
            failed: rendered.failed.length,
          })
          setExportState({ state: 'uploading', message: t('export.uploading') })
          const started = await apiPostRaw('/export', { sessionId, path: pathRef.current }, wav)
          const poll = () => {
            apiGet('/export/status', { jobId: started.jobId })
              .then((payload) => {
                const job = payload.job
                if (job.state === 'running') {
                  setExportState({ state: 'converting', message: job.message || t('export.converting') })
                  return
                }
                if (exportTimerRef.current) {
                  window.clearInterval(exportTimerRef.current)
                  exportTimerRef.current = null
                }
                if (job.state === 'done') {
                  setExportState({ state: 'done', path: job.path, bytes: job.bytes })
                  setNotice(t('export.done') + ' · ' + job.path)
                  logEvent('export.done', { path: job.path, bytes: job.bytes })
                  return
                }
                setExportState(null)
                setNotice(t('export.failed') + ' · ' + (job.message || ''))
                logEvent('export.failed', { message: job.message })
              })
              .catch((cause) => {
                if (exportTimerRef.current) {
                  window.clearInterval(exportTimerRef.current)
                  exportTimerRef.current = null
                }
                setExportState(null)
                setNotice(t('export.failed') + ' · ' + String(cause.message || cause))
              })
          }
          exportTimerRef.current = window.setInterval(poll, 1200)
          poll()
        } catch (cause) {
          setExportState(null)
          setNotice(t('export.failed') + ' · ' + String(cause.message || cause))
          logEvent('export.failed', { message: String(cause.message || cause) })
        }
      }, [sessionId, saveNow, t])

      const scheduleSave = useCallback(() => {
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null
          saveNow()
        }, 900)
      }, [saveNow])

      useEffect(() => {
        dirtyRef.current = dirty
        if (dirty) scheduleSave()
      }, [dirty, scheduleSave])

      useEffect(() => {
        return () => {
          if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
          if (exportTimerRef.current) window.clearInterval(exportTimerRef.current)
          if (playbackRef.current) cancelAnimationFrame(playbackRef.current)
          engine.stop()
        }
      }, [engine])

      // ----------------------------- 选择与音符 ----------------------------

      const notesOfSelection = useCallback(() => {
        const ids = selectionRef.current
        const found = []
        for (const track of scoreRef.current.tracks) {
          if (track.kind === 'audio') continue
          for (const note of track.notes) {
            if (ids.indexOf(note.id) !== -1) found.push({ trackId: track.id, note })
          }
        }
        return found
      }, [])

      const toggleSelection = useCallback((noteId, additive) => {
        setSelection((current) => {
          if (!additive) return [noteId]
          if (current.indexOf(noteId) === -1) return current.concat([noteId])
          return current.filter((id) => id !== noteId)
        })
      }, [])

      const addNote = useCallback(
        (trackId, pitch, start) => {
          const note = makeNote(trackId, pitch, Math.max(0, snap(start)), SNAP * 2, 0.8)
          edit((draft) => {
            const track = trackById(draft, trackId)
            if (!track || track.kind === 'audio') return
            track.notes.push(note)
          })
          setSelection([note.id])
          setActiveTrackId(trackId)
          const target = trackById(scoreRef.current, trackId)
          try {
            engine.preview(target && target.instrument ? target.instrument : 'piano', pitch)
          } catch {
            // 没有音频也无所谓。
          }
          logEvent('note.add', { trackId, pitch, start: note.start })
          return note
        },
        [edit, engine],
      )

      const deleteSelection = useCallback(() => {
        const ids = selectionRef.current
        if (ids.length === 0) return
        edit((draft) => {
          for (const track of draft.tracks) {
            track.notes = track.notes.filter((note) => ids.indexOf(note.id) === -1)
          }
        })
        setSelection([])
      }, [edit])

      const copySelection = useCallback(() => {
        const picked = notesOfSelection()
        if (picked.length === 0) return
        clipboardRef.current = picked.map(({ trackId, note }) => ({
          trackId,
          pitch: note.pitch,
          start: note.start,
          dur: note.dur,
          velocity: note.velocity,
        }))
        setNotice(t('inspector.selected').replace('{n}', String(picked.length)))
      }, [notesOfSelection, t])

      const pasteClipboard = useCallback(() => {
        const items = clipboardRef.current
        if (items.length === 0) return
        const earliest = items.reduce((low, item) => Math.min(low, item.start), Infinity)
        const target = Math.max(0, snap(playheadRef.current))
        const created = []
        edit((draft) => {
          for (const item of items) {
            const track = trackById(draft, item.trackId) || firstNoteTrack(draft)
            if (!track || track.kind === 'audio') continue
            const note = makeNote(track.id, item.pitch, target + (item.start - earliest), item.dur, item.velocity)
            track.notes.push(note)
            created.push(note.id)
          }
        })
        setSelection(created)
      }, [edit])

      const nudgeSelection = useCallback(
        (deltaBeats, deltaPitch) => {
          const ids = selectionRef.current
          if (ids.length === 0) return
          edit((draft) => {
            for (const track of draft.tracks) {
              for (const note of track.notes) {
                if (ids.indexOf(note.id) === -1) continue
                note.start = Math.max(0, snap(note.start + deltaBeats))
                note.pitch = clamp(note.pitch + deltaPitch, PITCH_LOW, PITCH_HIGH)
              }
            }
          })
        },
        [edit],
      )

      const patchVolume = useCallback(
        (trackId, value) => {
          edit((draft) => {
            const track = trackById(draft, trackId)
            if (track) track.volume = clamp(value, 0, 1)
          })
        },
        [edit],
      )

      // -------------------------------- 轨道 --------------------------------

      const activeTrack = trackById(score, activeTrackId) || score.tracks[0] || null

      const addTrack = useCallback(
        (kind) => {
          const draft = clone(scoreRef.current)
          const track = makeTrack(draft, kind)
          if (kind !== 'audio') track.name = t('track.default').replace('{n}', String(draft.tracks.length + 1))
          else track.name = t('track.audioDefault').replace('{n}', String(draft.tracks.length + 1))
          draft.tracks.push(track)
          pushHistory(clone(scoreRef.current))
          commit(draft)
          setActiveTrackId(track.id)
          logEvent('track.add', { kind, id: track.id })
        },
        [commit, pushHistory, t],
      )

      const removeTrack = useCallback(
        (trackId) => {
          if (scoreRef.current.tracks.length <= 1) return
          edit((draft) => {
            draft.tracks = draft.tracks.filter((track) => track.id !== trackId)
          })
          if (activeTrackRef.current === trackId) {
            const next = firstNoteTrack(scoreRef.current)
            setActiveTrackId(next ? next.id : scoreRef.current.tracks[0].id)
          }
        },
        [edit],
      )

      const setTrackField = useCallback(
        (trackId, field, value) => {
          edit((draft) => {
            const track = trackById(draft, trackId)
            if (!track) return
            track[field] = value
          })
        },
        [edit],
      )

      const commitRename = useCallback(() => {
        if (renamingId === null) return
        const value = renameValue.trim()
        setRenamingId(null)
        if (value === '') return
        setTrackField(renamingId, 'name', value)
      }, [renameValue, renamingId, setTrackField])

      // -------------------------------- 音频 --------------------------------

      const importAudio = useCallback(
        (trackId) => {
          pickOpenAudioFile()
            .then(async (picked) => {
              if (!picked) return
              const query = '?sessionId=' + encodeURIComponent(sessionId) + '&name=' + encodeURIComponent(picked.name)
              const response = await fetch(API + '/audio-import' + query, {
                method: 'POST',
                headers: { 'content-type': 'application/octet-stream', [REQUEST_HEADER]: '1' },
                body: picked.bytes,
              })
              const payload = await response.json().catch(() => null)
              if (!response.ok || !payload || payload.ok !== true) {
                throw new Error((payload && payload.error) || 'HTTP ' + response.status)
              }
              edit((draft) => {
                const track = trackById(draft, trackId)
                if (!track) return
                track.audio = { path: payload.path, offset: track.audio ? track.audio.offset : 0, duration: 0, gain: 1 }
              })
              try {
                const buffer = await engine.decode(sessionId, payload.path)
                setAudioBuffers((current) => Object.assign({}, current, { [trackId]: buffer }))
              } catch (cause) {
                setAudioErrors((current) => Object.assign({}, current, { [trackId]: String(cause.message || cause) }))
              }
              setNotice(t('hint.audioLoaded').replace('{name}', picked.name))
              logEvent('audio.import', { path: payload.path })
            })
            .catch((cause) => {
              setNotice(t('hint.audioFailed').replace('{reason}', String(cause.message || cause)))
              logEvent('audio.import.failed', { message: String(cause.message || cause) })
            })
        },
        [edit, engine, sessionId, t],
      )

      // ------------------------------- 播放控制 ------------------------------

      const startPlayback = useCallback(
        (fromBeat) => {
          if (!engine.available()) {
            setNotice(t('hint.noAudio'))
            return
          }
          const start = clamp(fromBeat, 0, rows)
          engine
            .play(scoreRef.current, sessionId, start, loopRef.current)
            .then((plan) => {
              playbackRef.current && cancelAnimationFrame(playbackRef.current)
              const origin = plan.startTime - 0
              setPlaying(true)
              playingRef.current = true
              setPlayhead(start)
              playheadRef.current = start
              const tick = () => {
                if (!playingRef.current) return
                const elapsed = Math.max(0, engine.now() - origin)
                const beat = start + elapsed / plan.spb
                if (beat >= plan.endBeat) {
                  if (loopRef.current) {
                    setPlayhead(0)
                    playheadRef.current = 0
                    startPlayback(0)
                    return
                  }
                  setPlaying(false)
                  playingRef.current = false
                  setPlayhead(plan.endBeat)
                  playheadRef.current = plan.endBeat
                  return
                }
                setPlayhead(beat)
                playheadRef.current = beat
                playbackRef.current = requestAnimationFrame(tick)
              }
              playbackRef.current = requestAnimationFrame(tick)
              if (plan.failed && plan.failed.length > 0) {
                setNotice(t('hint.audioFailed').replace('{reason}', plan.failed[0].reason))
              }
            })
            .catch((cause) => {
              setNotice(String(cause.message || cause))
              logEvent('play.failed', { message: String(cause.message || cause) })
            })
        },
        [engine, rows, sessionId, t],
      )

      const stopPlayback = useCallback(() => {
        setPlaying(false)
        playingRef.current = false
        if (playbackRef.current) cancelAnimationFrame(playbackRef.current)
        playbackRef.current = 0
        engine.stop()
      }, [engine])

      const togglePlayback = useCallback(() => {
        if (playingRef.current) {
          stopPlayback()
          return
        }
        startPlayback(playheadRef.current % Math.max(1, rows))
      }, [rows, startPlayback, stopPlayback])

      // ------------------------------- 键盘事件 ------------------------------

      useEffect(() => {
        const handler = (event) => {
          const target = event.target
          const tag = target && target.tagName ? target.tagName.toLowerCase() : ''
          if (tag === 'input' || tag === 'select' || tag === 'textarea' || (target && target.isContentEditable)) return
          const mod = event.ctrlKey || event.metaKey
          if (event.key === ' ') {
            event.preventDefault()
            togglePlayback()
            return
          }
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            deleteSelection()
            return
          }
          if (event.key === 'Escape') {
            setSelection([])
            stopPlayback()
            return
          }
          if (mod && (event.key === 'c' || event.key === 'C')) {
            event.preventDefault()
            copySelection()
            return
          }
          if (mod && (event.key === 'v' || event.key === 'V')) {
            event.preventDefault()
            pasteClipboard()
            return
          }
          if (mod && !event.shiftKey && (event.key === 'z' || event.key === 'Z')) {
            event.preventDefault()
            undo()
            return
          }
          if (mod && ((event.shiftKey && (event.key === 'z' || event.key === 'Z')) || event.key === 'y')) {
            event.preventDefault()
            redo()
            return
          }
          if (mod && (event.key === 'a' || event.key === 'A')) {
            event.preventDefault()
            const ids = []
            for (const track of scoreRef.current.tracks) {
              if (track.kind === 'audio') continue
              for (const note of track.notes) ids.push(note.id)
            }
            setSelection(ids)
            return
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            nudgeSelection(0, 1)
            return
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            nudgeSelection(0, -1)
            return
          }
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            nudgeSelection(-SNAP, 0)
            return
          }
          if (event.key === 'ArrowRight') {
            event.preventDefault()
            nudgeSelection(SNAP, 0)
          }
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
      }, [copySelection, deleteSelection, nudgeSelection, pasteClipboard, redo, stopPlayback, togglePlayback, undo])

      // ------------------------------- 滚轮缩放 ------------------------------

      useEffect(() => {
        let alive = true
        engine.sampleLibrary().then(async () => {
          if (!alive) return
          const wanted = []
          const seen = new Set()
          for (const track of scoreRef.current.tracks) {
            if (track.kind === 'audio' || track.instrument === 'drums') continue
            for (const note of track.notes) {
              const key = track.instrument + '|' + note.pitch
              if (seen.has(key)) continue
              seen.add(key)
              wanted.push({ instrument: track.instrument, pitch: note.pitch })
              if (wanted.length >= 24) break
            }
            if (wanted.length >= 24) break
          }
          for (const item of wanted) {
            if (!alive) return
            await engine.loadSample(item.instrument, item.pitch)
          }
          if (wanted.length > 0) logEvent('sample.warm', { count: wanted.length })
        })
        return () => {
          alive = false
        }
      }, [engine])

      useEffect(() => {
        const measure = () => {
          const available = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 900
          setRollHeight(Math.max(260, Math.min(680, Math.round(available * 0.46))))
        }
        measure()
        window.addEventListener('resize', measure)
        logEvent('roll.measure', {
          innerHeight: typeof window !== 'undefined' ? window.innerHeight : 0,
          roll: rollRef.current
            ? {
                clientHeight: rollRef.current.clientHeight,
                clientWidth: rollRef.current.clientWidth,
                scrollHeight: rollRef.current.scrollHeight,
                scrollWidth: rollRef.current.scrollWidth,
                parentHeight: rollRef.current.parentElement ? rollRef.current.parentElement.clientHeight : null,
                rootHeight: rollRef.current.parentElement && rollRef.current.parentElement.parentElement
                  ? rollRef.current.parentElement.parentElement.clientHeight
                  : null,
              }
            : null,
        })
        const track = () => {
          const node = rollRef.current
          if (!node) return
          logEvent('roll.scroll', { left: node.scrollLeft, top: node.scrollTop })
          node.removeEventListener('scroll', track)
        }
        if (rollRef.current) rollRef.current.addEventListener('scroll', track)
        return () => window.removeEventListener('resize', measure)
      }, [])

      useEffect(() => {
        const node = rollRef.current
        if (!node) return
        const timer = window.setTimeout(() => {
          node.scrollTop = Math.max(0, (PITCH_HIGH - 72) * ROW_H - Math.round(node.clientHeight / 2))
        }, 0)
        return () => window.clearTimeout(timer)
      }, [])

      useEffect(() => {
        const node = rollRef.current
        if (!node) return
        const handler = (event) => {
          if (!event.ctrlKey && !event.metaKey) return
          const rect = node.getBoundingClientRect()
          const pointerLaneX = event.clientX - rect.left + node.scrollLeft - KEY_W
          const oldZoom = zoomRef.current
          const step = event.deltaY < 0 ? 1.15 : 1 / 1.15
          const nextZoom = clamp(Math.round(oldZoom * step), ZOOM_MIN, ZOOM_MAX)
          if (nextZoom === oldZoom) return
          const anchorBeat = Math.max(0, pointerLaneX / oldZoom)
          setZoom(nextZoom)
          zoomRef.current = nextZoom
          if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(() => {
              if (!rollRef.current) return
              rollRef.current.scrollLeft = Math.max(0, KEY_W + anchorBeat * nextZoom - (event.clientX - rect.left))
            })
          }
        }
        node.addEventListener('wheel', handler, { passive: false })
        return () => node.removeEventListener('wheel', handler)
      }, [])

      // ------------------------------- 外部变更 ------------------------------

      useEffect(() => {
        let alive = true
        const timer = window.setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          apiGet('/file', { sessionId, path: pathRef.current })
            .then((payload) => {
              if (!alive) return
              if (payload.version === versionRef.current) return
              logEvent('external.change', { version: payload.version })
              if (!dirtyRef.current) {
                setScore(payload.score)
                scoreRef.current = payload.score
                setVersion(payload.version)
                versionRef.current = payload.version
                setNotice(t('editor.external'))
              } else {
                setExternal({ path: payload.path, version: payload.version, score: payload.score })
              }
            })
            .catch(() => {
              // 轮询失败不打扰用户。
            })
        }, 2500)
        return () => {
          alive = false
          window.clearInterval(timer)
        }
      }, [sessionId, t])

      useEffect(() => {
        if (notice === null) return
        const timer = window.setTimeout(() => setNotice(null), 4000)
        return () => window.clearTimeout(timer)
      }, [notice])


      // ------------------------------- 指针交互 ------------------------------

      function beatFromClientX(clientX) {
        const node = gridRef.current
        if (!node) return 0
        const rect = node.getBoundingClientRect()
        return Math.max(0, (clientX - rect.left) / zoomRef.current)
      }

      const insertTrack = useCallback(() => {
        const active = trackById(scoreRef.current, activeTrackRef.current)
        if (active && active.kind !== 'audio') return active
        const first = firstNoteTrack(scoreRef.current)
        if (first) {
          setActiveTrackId(first.id)
          return first
        }
        const draft = clone(scoreRef.current)
        const track = makeTrack(draft, 'notes')
        track.name = t('track.default').replace('{n}', String(draft.tracks.length + 1))
        draft.tracks.push(track)
        pushHistory(clone(scoreRef.current))
        commit(draft)
        setActiveTrackId(track.id)
        return track
      }, [commit, pushHistory, t])

      const beginMarquee = useCallback((event, toggleId) => {
        const node = gridRef.current
        if (!node) return
        event.preventDefault()
        const rect = node.getBoundingClientRect()
        const startX = event.clientX - rect.left
        const startY = event.clientY - rect.top
        let lastX = startX
        let lastY = startY
        let active = false
        const onMove = (moveEvent) => {
          const currentX = moveEvent.clientX - rect.left
          const currentY = moveEvent.clientY - rect.top
          lastX = currentX
          lastY = currentY
          active = Math.abs(currentX - startX) > MARQUEE_MIN || Math.abs(currentY - startY) > MARQUEE_MIN
          if (!active) return
          setMarquee({
            left: Math.min(startX, currentX),
            top: Math.min(startY, currentY),
            width: Math.abs(currentX - startX),
            height: Math.abs(currentY - startY),
          })
        }
        const onUp = () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          setMarquee(null)
          if (!active) {
            if (typeof toggleId === 'string') {
              const current = selectionRef.current
              const next =
                current.indexOf(toggleId) === -1
                  ? current.concat([toggleId])
                  : current.filter((id) => id !== toggleId)
              setSelection(next)
            }
            return
          }
          const beatLow = Math.min(startX, lastX) / zoomRef.current
          const beatHigh = Math.max(startX, lastX) / zoomRef.current
          const pitchHigh = PITCH_HIGH - Math.floor(Math.min(startY, lastY) / ROW_H)
          const pitchLow = PITCH_HIGH - Math.floor(Math.max(startY, lastY) / ROW_H)
          const picked = []
          for (const track of scoreRef.current.tracks) {
            if (track.kind === 'audio') continue
            for (const note of track.notes) {
              const noteEnd = note.start + note.dur
              if (noteEnd < beatLow || note.start > beatHigh) continue
              if (note.pitch > pitchHigh || note.pitch < pitchLow) continue
              if (picked.indexOf(note.id) === -1) picked.push(note.id)
            }
          }
          const base = typeof toggleId === 'string' ? selectionRef.current : []
          const merged = base.slice()
          for (const id of picked) {
            if (merged.indexOf(id) === -1) merged.push(id)
          }
          logEvent('marquee.select', { count: merged.length })
          setSelection(merged)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }, [])

      const onGridMouseDown = useCallback(
        (event) => {
          if (event.button !== 0) return
          const node = gridRef.current
          if (!node) return
          const rect = node.getBoundingClientRect()
          const beat = Math.max(0, (event.clientX - rect.left) / zoomRef.current)
          const row = clamp(Math.floor((event.clientY - rect.top) / ROW_H), 0, PITCH_HIGH - PITCH_LOW)
          const pitch = PITCH_HIGH - row
          logEvent('grid.down', { beat: Math.round(beat * 100) / 100, pitch, width: rect.width, height: rect.height })
          if (event.ctrlKey || event.metaKey) {
            beginMarquee(event)
            return
          }
          const track = insertTrack()
          if (!track) return
          const created = addNote(track.id, pitch, beat)
          if (created && resizeRef.current) resizeRef.current(event, created)
        },
        [addNote, beginMarquee, insertTrack],
      )

      const onRulerMouseDown = useCallback(
        (event) => {
          if (event.button !== 0) return
          const node = gridRef.current
          if (!node) return
          const rect = node.getBoundingClientRect()
          const position = (clientX) => clamp((clientX - rect.left) / zoomRef.current, 0, rows)
          const wasPlaying = playingRef.current
          stopPlayback()
          setPlayhead(position(event.clientX))
          const onMove = (moveEvent) => setPlayhead(position(moveEvent.clientX))
          const onUp = (upEvent) => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
            const beat = position(upEvent.clientX)
            playheadRef.current = beat
            if (wasPlaying) startPlayback(beat)
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        },
        [rows, startPlayback, stopPlayback],
      )

      const beginNoteDrag = useCallback(
        (event, track, note) => {
          if (event.button !== 0) return
          event.stopPropagation()
          if (event.ctrlKey || event.metaKey) {
            beginMarquee(event, note.id)
            return
          }
          const additive = event.shiftKey
          const current = selectionRef.current
          const already = current.indexOf(note.id) !== -1
          const ids = additive ? (already ? current : current.concat([note.id])) : already ? current : [note.id]
          setSelection(ids)
          const origin = clone(scoreRef.current)
          const startBeat = note.start
          const startPitch = note.pitch
          const startX = event.clientX
          const startY = event.clientY
          let moved = false
          const onMove = (moveEvent) => {
            const deltaBeat = snap((moveEvent.clientX - startX) / zoomRef.current)
            const deltaPitch = Math.round((startY - moveEvent.clientY) / ROW_H)
            if (deltaBeat === 0 && deltaPitch === 0 && !moved) return
            moved = true
            const draft = clone(origin)
            for (const item of draft.tracks) {
              if (item.kind === 'audio') continue
              for (const entry of item.notes) {
                if (ids.indexOf(entry.id) === -1) continue
                entry.start = Math.max(0, snap(entry.start + deltaBeat))
                entry.pitch = clamp(entry.pitch + deltaPitch, PITCH_LOW, PITCH_HIGH)
              }
            }
            applyNoHistory(draft)
          }
          const onUp = () => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
            if (moved) pushHistory(origin)
            else if (!additive && !already) setSelection([note.id])
            void startBeat
            void startPitch
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        },
        [applyNoHistory, beginMarquee, pushHistory],
      )

      const beginResize = useCallback(
        (event, note) => {
          if (event.button !== 0) return
          event.stopPropagation()
          const origin = clone(scoreRef.current)
          const startX = event.clientX
          const startDur = note.dur
          let moved = false
          const onMove = (moveEvent) => {
            const delta = snap((moveEvent.clientX - startX) / zoomRef.current)
            if (delta === 0 && !moved) return
            moved = true
            const draft = clone(origin)
            for (const track of draft.tracks) {
              for (const entry of track.notes) {
                if (entry.id !== note.id) continue
                entry.dur = Math.max(SNAP, snap(startDur + delta))
              }
            }
            applyNoHistory(draft)
          }
          const onUp = () => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
            if (moved) pushHistory(origin)
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        },
        [applyNoHistory, pushHistory],
      )
      resizeRef.current = beginResize

      const beginAudioDrag = useCallback(
        (event, track) => {
          if (event.button !== 0) return
          event.stopPropagation()
          const origin = clone(scoreRef.current)
          const startX = event.clientX
          const startOffset = track.audio ? track.audio.offset : 0
          let moved = false
          const onMove = (moveEvent) => {
            const delta = snap((moveEvent.clientX - startX) / zoomRef.current)
            if (delta === 0 && !moved) return
            moved = true
            const draft = clone(origin)
            for (const item of draft.tracks) {
              if (item.id !== track.id || !item.audio) continue
              item.audio.offset = Math.max(0, snap(startOffset + delta))
            }
            applyNoHistory(draft)
          }
          const onUp = () => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
            if (moved) pushHistory(origin)
            logEvent('audio.drag', { moved })
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        },
        [applyNoHistory, pushHistory],
      )

      const setSelectedField = useCallback(
        (field, raw) => {
          const value = Number(raw)
          if (!Number.isFinite(value)) {
            setNotice(t('hint.badNumber'))
            return
          }
          const ids = selectionRef.current
          if (ids.length === 0) return
          edit((draft) => {
            for (const track of draft.tracks) {
              for (const note of track.notes) {
                if (ids.indexOf(note.id) === -1) continue
                if (field === 'start') note.start = Math.max(0, snap(value))
                if (field === 'dur') note.dur = Math.max(SNAP, snap(value))
                if (field === 'pitch') note.pitch = clamp(Math.round(value), PITCH_LOW, PITCH_HIGH)
                if (field === 'velocity') note.velocity = clamp(value, 0.05, 1)
              }
            }
          })
        },
        [edit, t],
      )


      // ------------------------------- 渲染辅助 ------------------------------

      const renderRuler = () => {
        const marks = []
        for (let bar = 0; bar * score.beatsPerBar < renderBeats; bar += 1) {
          marks.push(
            h('div', {
              key: 'band' + bar,
              style: {
                position: 'absolute',
                left: bar * barWidth,
                top: 0,
                bottom: 0,
                width: barWidth,
                background: bar % 2 === 0 ? 'transparent' : hexAlpha(theme.dark ? '#ffffff' : '#0b1220', 0.05),
                pointerEvents: 'none',
              },
            }),
            h(
              'div',
              {
                key: 'b' + bar,
                style: {
                  position: 'absolute',
                  left: bar * barWidth,
                  top: 0,
                  bottom: 0,
                  borderLeft: '1px solid ' + theme.border2,
                  fontSize: 10,
                  lineHeight: RULER_H + 'px',
                  paddingLeft: 5,
                  fontWeight: 700,
                  color: bar === 0 ? theme.text : theme.muted,
                  pointerEvents: 'none',
                  whiteSpace: 'nowrap',
                },
              },
              String(bar + 1),
            ),
          )
        }
        return marks
      }

      const renderRows = () => {
        const marks = []
        for (let pitch = PITCH_HIGH; pitch >= PITCH_LOW; pitch -= 1) {
          const black = isBlack(pitch)
          const isC = ((pitch % 12) + 12) % 12 === 0
          marks.push(
            h('div', {
              key: pitch,
              style: {
                position: 'absolute',
                left: 0,
                right: 0,
                top: (PITCH_HIGH - pitch) * ROW_H,
                height: ROW_H,
                background: black ? hexAlpha(theme.dark ? '#ffffff' : '#0b1220', 0.05) : 'transparent',
                borderBottom: isC ? '1px solid ' + theme.border2 : '1px solid ' + hexAlpha(theme.dark ? '#ffffff' : '#0b1220', 0.045),
                pointerEvents: 'none',
              },
            }),
          )
        }
        return marks
      }

      const renderLines = () => {
        const marks = []
        for (let bar = 0; bar * score.beatsPerBar < renderBeats; bar += 1) {
          marks.push(
            h('div', {
              key: 'bl' + bar,
              style: {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: bar * barWidth,
                width: 1,
                background: hexAlpha(theme.dark ? '#ffffff' : '#0b1220', 0.16),
                pointerEvents: 'none',
              },
            }),
          )
        }
        for (let beat = 0; beat < renderBeats; beat += 1) {
          if (beat % score.beatsPerBar === 0) continue
          marks.push(
            h('div', {
              key: 'bt' + beat,
              style: {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: beat * zoom,
                width: 1,
                background: hexAlpha(theme.dark ? '#ffffff' : '#0b1220', 0.07),
                pointerEvents: 'none',
              },
            }),
          )
        }
        return marks
      }

      const renderNotes = () => {
        const marks = []
        for (const track of score.tracks) {
          if (track.kind === 'audio') continue
          const color = colorForTrack(track, score.tracks.indexOf(track))
          for (const note of track.notes) {
            const selectedNote = selection.indexOf(note.id) !== -1
            const width = Math.max(4, note.dur * zoom - 1)
            marks.push(
              h(
                'div',
                {
                  key: note.id,
                  className: 'ma-note',
                  title: noteName(note.pitch) + ' · ' + note.start.toFixed(2) + ' 拍 · ' + note.dur.toFixed(2) + ' 拍',
                  onMouseDown: (event) => beginNoteDrag(event, track, note),
                  onDoubleClick: (event) => {
                    event.stopPropagation()
                    setSelection([note.id])
                    deleteSelection()
                  },
                  style: {
                    position: 'absolute',
                    left: note.start * zoom,
                    top: (PITCH_HIGH - note.pitch) * ROW_H + 1.5,
                    width,
                    height: ROW_H - 3,
                    borderRadius: 4,
                    background:
                      'linear-gradient(180deg, ' + hexAlpha('#ffffff', 0.3) + ' 0%, ' + hexAlpha('#ffffff', 0) + ' 58%), ' + color,
                    opacity: track.muted ? 0.35 : 1,
                    border: selectedNote ? '1.5px solid #ffffff' : '1px solid ' + hexAlpha('#000000', 0.3),
                    boxShadow: selectedNote
                      ? '0 0 0 2px ' + hexAlpha('#ffffff', 0.92) + ', 0 0 0 4px ' + hexAlpha(color, 0.5) + ', 0 2px 6px rgba(0,0,0,0.25)'
                      : '0 1px 2px rgba(0, 0, 0, 0.16)',
                    cursor: 'grab',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                  },
                },
                width > 30
                  ? h('span', {
                      style: {
                        fontSize: 9,
                        fontWeight: 600,
                        color: '#ffffff',
                        textShadow: '0 1px 2px rgba(0, 0, 0, 0.45)',
                        paddingLeft: 5,
                        pointerEvents: 'none',
                        whiteSpace: 'nowrap',
                      },
                    }, noteName(note.pitch))
                  : null,
                h('div', {
                  className: 'ma-note-grip',
                  onMouseDown: (event) => beginResize(event, note),
                  style: {
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    bottom: 0,
                    width: 7,
                    cursor: 'ew-resize',
                    background: 'rgba(255, 255, 255, 0.55)',
                    borderLeft: '1px solid rgba(255, 255, 255, 0.75)',
                  },
                }),
              ),
            )
          }
        }
        return marks
      }

      const selectedNotes = (() => {
        const found = []
        const ids = selection
        for (const track of score.tracks) {
          if (track.kind === 'audio') continue
          for (const note of track.notes) {
            if (ids.indexOf(note.id) !== -1) found.push({ trackId: track.id, note })
          }
        }
        return found
      })()
      const singleSelected = selectedNotes.length === 1 ? selectedNotes[0].note : null

      const audioTracks = score.tracks.filter((track) => track.kind === 'audio')

      const savedLabel =
        saveState === 'saving' ? t('editor.saving') : dirty ? t('editor.dirty') : saveState === 'saved' ? t('editor.saved') : ''


      return h(
        'div',
        { className: 'ma-root', style: { background: theme.bg, color: theme.text } },
        external
          ? h(
              'div',
              {
                style: {
                  padding: '6px 10px',
                  background: '#fff4e5',
                  color: '#8a4b00',
                  fontSize: 11,
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                },
              },
              h('span', { style: { flex: '1 1 auto' } }, t('editor.external')),
              h(
                Button,
                {
                  onClick: () => {
                    setScore(external.score)
                    scoreRef.current = external.score
                    setVersion(external.version)
                    versionRef.current = external.version
                    setExternal(null)
                    setDirty(false)
                    dirtyRef.current = false
                  },
                },
                t('editor.reload'),
              ),
              h(Button, { variant: 'primary', onClick: () => saveNow(pathRef.current, external.version) }, t('editor.overwrite')),
            )
          : null,
        notice
          ? h(
              'div',
              {
                style: {
                  padding: '5px 10px',
                  background: '#eef2ff',
                  color: '#2c3e8f',
                  fontSize: 11,
                  borderBottom: '1px solid #d5dcff',
                },
              },
              notice,
            )
          : null,
        h(
          'div',
          {
            className: 'ma-row ma-pad',
            style: { gap: 6, paddingBottom: 6, borderBottom: '1px solid ' + theme.border },
          },
          h(Button, { variant: 'ghost', onClick: onClose, title: t('editor.back') }, '← ' + t('editor.back')),
          h(TextInput, {
            value: score.title,
            placeholder: t('editor.titlePlaceholder'),
            onChange: (value) => {
              const draft = clone(scoreRef.current)
              draft.title = value
              pushHistory(clone(scoreRef.current))
              commit(draft)
            },
            style: { flex: '1 1 120px', fontWeight: 600 },
          }),
          h('span', { style: { fontSize: 10, color: theme.muted, whiteSpace: 'nowrap' } }, savedLabel),
          h(Button, { variant: 'primary', onClick: () => saveNow() }, t('editor.save')),
          h(
            Button,
            {
              onClick: () => {
                const text = JSON.stringify(score, null, 2)
                pickSaveFile(ensureExtension(score.title || baseName(path)), text)
                  .then((result) => {
                    if (result) setNotice(t('editor.saveAs') + ' · ' + result.name)
                  })
                  .catch(() => {})
              },
            },
            t('editor.saveAs'),
          ),
          h(
            Button,
            {
              onClick: () => exportMp3(),
              disabled: exportState !== null && exportState.state !== 'done',
              title: exportState && exportState.message ? exportState.message : t('editor.export'),
            },
            exportState && exportState.state === 'rendering'
              ? t('export.rendering')
              : exportState && (exportState.state === 'uploading' || exportState.state === 'converting')
                ? t('export.converting')
                : exportState && exportState.state === 'done'
                  ? '✓ ' + t('editor.export')
                  : t('editor.export'),
          ),
        ),
        h(
          'div',
          { className: 'ma-row ma-wrap ma-pad', style: { gap: 8, paddingTop: 6, paddingBottom: 6 } },
          h(
            Button,
            {
              variant: playing ? 'danger' : 'primary',
              onClick: togglePlayback,
              style: { minWidth: 82, justifyContent: 'center' },
            },
            playing ? '■ ' + t('transport.stop') : '▶ ' + t('transport.play'),
          ),
          h(
            Button,
            {
              variant: loop ? 'primary' : 'default',
              onClick: () => {
                const next = !loopRef.current
                setLoop(next)
                loopRef.current = next
              },
              title: t('transport.loop'),
            },
            '⟲ ' + t('transport.loop'),
          ),
          h('span', { style: { fontSize: 11, color: theme.muted } }, t('editor.bpm')),
          h(TextInput, {
            type: 'number',
            min: 30,
            max: 300,
            value: String(score.bpm),
            onChange: (value) => {
              const parsed = Number(value)
              if (!Number.isFinite(parsed)) return
              const draft = clone(scoreRef.current)
              draft.bpm = clamp(Math.round(parsed), 30, 300)
              pushHistory(clone(scoreRef.current))
              commit(draft)
            },
            style: { width: 58 },
          }),
          h('span', { style: { fontSize: 11, color: theme.muted } }, t('editor.signature')),
          h(
            Select,
            {
              value: String(score.beatsPerBar),
              onChange: (value) => {
                const draft = clone(scoreRef.current)
                draft.beatsPerBar = Number(value)
                pushHistory(clone(scoreRef.current))
                commit(draft)
              },
              style: { width: 58 },
            },
            BEATS_PER_BAR_OPTIONS.map((option) => h('option', { key: option, value: String(option) }, option + '/4')),
          ),
          h('span', { style: { fontSize: 11, color: theme.muted } }, t('editor.bars')),
          h(TextInput, {
            type: 'number',
            min: 1,
            max: 4096,
            value: String(score.bars),
            onChange: (value) => {
              const parsed = Number(value)
              if (!Number.isFinite(parsed)) return
              const draft = clone(scoreRef.current)
              draft.bars = clamp(Math.round(parsed), 1, 128)
              pushHistory(clone(scoreRef.current))
              commit(draft)
            },
            style: { width: 52 },
          }),
          h(
            Button,
            {
              onClick: () => {
                const draft = clone(scoreRef.current)
                draft.bars = Math.min(4096, draft.bars + 4)
                pushHistory(clone(scoreRef.current))
                commit(draft)
              },
            },
            t('editor.addBars'),
          ),
          h('span', { style: { flex: '1 1 auto' } }),
          h('span', { style: { fontSize: 11, color: theme.muted } }, t('editor.zoom')),
          h(Button, { onClick: () => setZoom((value) => clamp(Math.round(value / 1.2), ZOOM_MIN, ZOOM_MAX)) }, '−'),
          h(Button, { onClick: () => setZoom((value) => clamp(Math.round(value * 1.2), ZOOM_MIN, ZOOM_MAX)) }, '+'),
        ),
        h(
          'div',
          { className: 'ma-row ma-wrap', style: { gap: 6, padding: '0 10px 6px' } },
          score.tracks.map((track, index) => {
            const color = colorForTrack(track, index)
            const active = activeTrack && activeTrack.id === track.id
            return h(
              'div',
              {
                key: track.id,
                className: 'ma-chip',
                onClick: () => setActiveTrackId(track.id),
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 8px 3px 4px',
                  borderRadius: 20,
                  border: '1px solid ' + (active ? color : theme.border),
                  background: active ? hexAlpha(color, 0.16) : theme.panel,
                  boxShadow: active ? '0 1px 4px ' + hexAlpha(color, 0.3) : 'none',
                  maxWidth: '100%',
                  cursor: 'pointer',
                },
              },
              h(
                'span',
                {
                  style: {
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    background: hexAlpha(color, active ? 0.32 : 0.16),
                    color,
                  },
                },
                h(InstrumentIcon, { instrument: track.kind === 'audio' ? 'audio' : track.instrument, size: 13 }),
              ),
              renamingId === track.id
                ? h(TextInput, {
                    value: renameValue,
                    onChange: setRenameValue,
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') commitRename()
                      if (event.key === 'Escape') setRenamingId(null)
                    },
                    onBlur: commitRename,
                    style: { width: 92 },
                  })
                : h(
                    'span',
                    {
                      onClick: (event) => {
                        event.stopPropagation()
                        setActiveTrackId(track.id)
                        setRenamingId(track.id)
                        setRenameValue(track.name)
                      },
                      title: t('track.rename'),
                      style: {
                        fontSize: 11,
                        fontWeight: active ? 700 : 500,
                        color: theme.text,
                        cursor: 'text',
                        maxWidth: 108,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        borderBottom: active ? '1px dashed ' + hexAlpha(color, 0.6) : '1px dashed transparent',
                      },
                    },
                    track.name,
                  ),
              h(
                'span',
                {
                  style: { fontSize: 9, color: theme.muted, whiteSpace: 'nowrap' },
                },
                track.kind === 'audio' ? t('track.audioTag') : instrumentLabel(t, track.instrument),
              ),
              h('span', {
                onClick: (event) => {
                  event.stopPropagation()
                  edit((draft) => {
                    const found = trackById(draft, track.id)
                    if (found) found.muted = !found.muted
                  })
                },
                title: t('track.mute'),
                style: {
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 9,
                  cursor: 'pointer',
                  color: track.muted ? '#ffffff' : theme.muted,
                  background: track.muted ? '#c2410c' : 'transparent',
                  border: '1px solid ' + (track.muted ? '#c2410c' : theme.border),
                },
              }, track.muted ? 'M' : ''),
            )
          }),
          h(Button, { onClick: () => addTrack('notes') }, t('track.add')),
          h(Button, { onClick: () => addTrack('audio') }, t('track.addAudio')),
        ),
        activeTrack
          ? h(
              'div',
              { className: 'ma-row ma-wrap', style: { gap: 8, padding: '0 10px 8px' } },
              activeTrack.kind === 'audio'
                ? [
                    h('span', { key: 'hint', style: { fontSize: 10, color: theme.muted } }, t('track.audioHint')),
                    h(
                      Button,
                      { key: 'load', onClick: () => importAudio(activeTrack.id) },
                      t('track.audioLoad'),
                    ),
                    h(
                      'span',
                      { key: 'path', style: { fontSize: 10, color: theme.muted, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                      activeTrack.audio && activeTrack.audio.path ? activeTrack.audio.path : t('track.audioMissing'),
                    ),
                    h(Button, { key: 'remove', variant: 'danger', onClick: () => removeTrack(activeTrack.id) }, t('track.remove')),
                  ]
                : [
                    h(
                      Select,
                      {
                        key: 'instr',
                        value: activeTrack.instrument,
                        onChange: (value) => {
                          edit((draft) => {
                            const found = trackById(draft, activeTrack.id)
                            if (found) {
                              found.instrument = value
                              found.color = undefined
                            }
                          })
                        },
                        style: { width: 110 },
                      },
                      INSTRUMENTS.map((instrument) => h('option', { key: instrument, value: instrument }, instrumentLabel(t, instrument))),
                    ),
                    h(
                      'span',
                      { key: 'volLabel', style: { fontSize: 10, color: theme.muted } },
                      t('track.volume'),
                    ),
                    h('input', {
                      key: 'vol',
                      type: 'range',
                      min: 0,
                      max: 1,
                      step: 0.05,
                      value: activeTrack.volume,
                      onChange: (event) => patchVolume(activeTrack.id, Number(event.target.value)),
                      style: { width: 90 },
                    }),
                    h(Button, { key: 'remove', variant: 'danger', onClick: () => removeTrack(activeTrack.id) }, t('track.remove')),
                  ],
            )
          : null,
        h(
          'div',
          {
            className: 'ma-row ma-wrap',
            style: {
              gap: 8,
              padding: '0 10px 8px',
              fontSize: 11,
              color: theme.muted,
              borderBottom: '1px solid ' + theme.border,
            },
          },
          singleSelected
            ? [
                h('span', { key: 'label' }, t('field.start')),
                h(TextInput, {
                  key: 'start',
                  type: 'number',
                  min: 0,
                  step: 0.25,
                  value: String(singleSelected.start),
                  onChange: (value) => setSelectedField('start', value),
                  style: { width: 62 },
                }),
                h('span', { key: 'label2' }, t('field.length')),
                h(TextInput, {
                  key: 'dur',
                  type: 'number',
                  min: 0.25,
                  step: 0.25,
                  value: String(singleSelected.dur),
                  onChange: (value) => setSelectedField('dur', value),
                  style: { width: 62 },
                }),
                h('span', { key: 'label3' }, t('field.pitch')),
                h(TextInput, {
                  key: 'pitch',
                  type: 'number',
                  min: PITCH_LOW,
                  max: PITCH_HIGH,
                  value: String(singleSelected.pitch),
                  onChange: (value) => setSelectedField('pitch', value),
                  style: { width: 56 },
                }),
                h('span', { key: 'label4' }, t('field.velocity')),
                h(TextInput, {
                  key: 'velocity',
                  type: 'number',
                  min: 0.05,
                  max: 1,
                  step: 0.05,
                  value: String(singleSelected.velocity),
                  onChange: (value) => setSelectedField('velocity', value),
                  style: { width: 56 },
                }),
                h(Button, { key: 'del', variant: 'danger', onClick: deleteSelection }, t('inspector.delete')),
              ]
            : [
                h(
                  'span',
                  { key: 'hint' },
                  selectedNotes.length > 1
                    ? t('inspector.selected').replace('{n}', String(selectedNotes.length))
                    : t('inspector.none'),
                ),
                selectedNotes.length > 1
                  ? h(Button, { key: 'del', variant: 'danger', onClick: deleteSelection }, t('inspector.delete'))
                  : null,
              ],
        ),
        h(
          'div',
          {
            className: 'ma-scroll',
            ref: rollRef,
            style: { background: theme.bg, position: 'relative', height: rollHeight, flex: '0 0 auto', overflow: 'auto' },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'flex-start',
                width: KEY_W + lanesWidth,
                minWidth: '100%',
              },
            },
            h(PianoKeys, {
              rowH,
              downPitches,
              onPreview: (pitch) => {
                setDownPitches((current) => {
                  const next = new Set(current)
                  next.add(pitch)
                  setTimeout(() => {
                    setDownPitches((value) => {
                      const copy = new Set(value)
                      copy.delete(pitch)
                      return copy
                    })
                  }, 150)
                  return next
                })
                try {
                  engine.preview(activeTrack && activeTrack.kind !== 'audio' ? activeTrack.instrument : 'piano', pitch)
                } catch {
                  // 没有音频时只高亮。
                }
              },
            }),
            h(
              'div',
              { style: { position: 'relative', width: lanesWidth, flex: '0 0 auto' } },
              h(
                'div',
                {
                  onMouseDown: onRulerMouseDown,
                  style: {
                    position: 'sticky',
                    top: 0,
                    zIndex: 4,
                    height: RULER_H,
                    width: lanesWidth,
                    background: theme.panel,
                    borderBottom: '1px solid ' + theme.border,
                    cursor: 'ew-resize',
                  },
                },
                renderRuler(),
              ),
              audioTracks.map((track) => {
                const index = score.tracks.indexOf(track)
                return h(AudioTrackLane, {
                  key: track.id,
                  track,
                  zoom,
                  bpm: score.bpm,
                  buffer: audioBuffers[track.id] || null,
                  error: audioErrors[track.id] || null,
                  color: colorForTrack(track, index),
                  t,
                  onDrag: (event) => beginAudioDrag(event, track),
                })
              }),
              h(
                'div',
                {
                  className: 'ma-playhead',
                  style: {
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: playhead * zoom,
                    width: 2,
                    marginLeft: -1,
                    background: '#ef4444',
                    boxShadow: '0 0 8px rgba(239, 68, 68, 0.45)',
                    pointerEvents: 'none',
                    zIndex: 7,
                  },
                },
                h(
                  'div',
                  {
                    onMouseDown: (event) => {
                      event.stopPropagation()
                      onRulerMouseDown(event)
                    },
                    title: t('transport.dragHead'),
                    style: {
                      position: 'absolute',
                      top: 0,
                      left: -8,
                      width: 18,
                      height: RULER_H,
                      display: 'flex',
                      alignItems: 'flex-end',
                      justifyContent: 'center',
                      paddingBottom: 2,
                      cursor: 'ew-resize',
                      pointerEvents: 'auto',
                    },
                  },
                  h('div', {
                    style: {
                      width: 12,
                      height: 12,
                      borderRadius: '50% 50% 50% 0',
                      transform: 'rotate(45deg)',
                      background: '#ef4444',
                      boxShadow: '0 1px 4px rgba(0, 0, 0, 0.35)',
                    },
                  }),
                ),
              ),
              h(
                'div',
                {
                  ref: gridRef,
                  onMouseDown: onGridMouseDown,
                  style: {
                    position: 'relative',
                    width: lanesWidth,
                    height: gridHeight,
                    cursor: 'crosshair',
                    background: theme.bg,
                  },
                },
                renderRows(),
                renderLines(),
                renderNotes(),
                marquee
                  ? h('div', {
                      style: {
                        position: 'absolute',
                        left: marquee.left,
                        top: marquee.top,
                        width: marquee.width,
                        height: marquee.height,
                        border: '1px solid #4f6ef7',
                        background: 'rgba(79, 110, 247, 0.14)',
                        pointerEvents: 'none',
                      },
                    })
                  : null,
              ),
            ),
          ),
        ),
        h(
          'div',
          {
            className: 'ma-row',
            style: {
              gap: 8,
              padding: '5px 10px',
              fontSize: 10,
              color: theme.muted,
              borderTop: '1px solid ' + theme.border,
              background: theme.panel,
            },
          },
          h('span', { className: 'ma-hide-narrow' }, t('hint.tips')),
          h('span', { style: { flex: '1 1 auto' } }),
          h('span', { style: { maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, path),
        ),
      )
    }


    // ------------------------------ 音频轨波形 -----------------------------

    function AudioTrackLane(props) {
      const { track, zoom, bpm, buffer, error, color, t, onDrag } = props
      const theme = parseTheme()
      const canvasRef = useRef(null)
      const audio = track.audio || { offset: 0, duration: 0, gain: 1 }
      const secondsPerBeat = 60 / bpm
      const naturalBeats = buffer ? buffer.duration / secondsPerBeat : 0
      const beats = audio.duration > 0 ? audio.duration : naturalBeats
      const left = audio.offset * zoom
      const width = Math.max(10, beats * zoom)

      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || !buffer) return
        const ratio = window.devicePixelRatio || 1
        const pixels = Math.max(10, Math.floor(width))
        canvas.width = Math.floor(pixels * ratio)
        canvas.height = Math.floor(AUDIO_LANE_H * ratio)
        canvas.style.width = pixels + 'px'
        canvas.style.height = AUDIO_LANE_H + 'px'
        const context = canvas.getContext('2d')
        if (!context) return
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.clearRect(0, 0, pixels, AUDIO_LANE_H)
        const data = buffer.getChannelData(0)
        const step = Math.max(1, Math.floor(data.length / pixels))
        const middle = AUDIO_LANE_H / 2
        context.fillStyle = color
        for (let x = 0; x < pixels; x += 1) {
          let peak = 0
          const from = x * step
          for (let index = 0; index < step; index += 1) {
            const value = Math.abs(data[from + index] || 0)
            if (value > peak) peak = value
          }
          const height = Math.max(1, peak * (AUDIO_LANE_H - 6))
          context.fillRect(x, middle - height / 2, 0.8, height)
        }
      }, [buffer, width, color])

      return h(
        'div',
        {
          style: {
            position: 'relative',
            height: AUDIO_LANE_H,
            width: '100%',
            background: theme.panel2,
            borderBottom: '1px solid ' + theme.border,
          },
        },
        h(
          'div',
          {
            onMouseDown: onDrag,
            title: track.audio && track.audio.path ? track.audio.path : t('track.audioMissing'),
            style: {
              position: 'absolute',
              left,
              top: 3,
              height: AUDIO_LANE_H - 6,
              width,
              borderRadius: 6,
              background: color + '26',
              border: '1px solid ' + color,
              cursor: 'grab',
              overflow: 'hidden',
            },
          },
          h('canvas', { ref: canvasRef, style: { display: 'block' } }),
          error
            ? h(
                'span',
                {
                  style: {
                    position: 'absolute',
                    left: 6,
                    top: 6,
                    fontSize: 10,
                    color: '#b02a2a',
                  },
                },
                error,
              )
            : null,
        ),
        h(
          'span',
          {
            style: {
              position: 'absolute',
              left: 6,
              bottom: 2,
              fontSize: 10,
              color: theme.muted,
              pointerEvents: 'none',
            },
          },
          track.name + (track.muted ? ' · M' : ''),
        ),
      )
    }

    const AUDIO_LANE_H = 56

    function pickOpenAudioFile() {
      if (typeof window.showOpenFilePicker === 'function') {
        return window
          .showOpenFilePicker({
            multiple: false,
            types: [
              {
                description: 'Audio',
                accept: { 'audio/*': ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm'] },
              },
            ],
          })
          .then(async (handles) => {
            const file = await handles[0].getFile()
            return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
          })
          .catch(() => null)
      }
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'audio/*,.mp3,.wav,.ogg,.m4a,.flac'
        input.onchange = () => {
          const file = input.files && input.files[0]
          if (!file) {
            resolve(null)
            return
          }
          file.arrayBuffer().then((bytes) => resolve({ name: file.name, bytes: new Uint8Array(bytes) }))
        }
        input.click()
      })
    }

    // ------------------------------ 面板外壳 -------------------------------

    function MusicPanel(props) {
      const { sessionId, t } = props
      const theme = parseTheme()
      const [file, setFile] = useState(null)
      const [restoring, setRestoring] = useState(true)

      useEffect(() => {
        injectStyles()
        logEvent('panel.mount', { sessionId })
        const onError = (event) => {
          logEvent('window.error', {
            message: event && event.message ? String(event.message) : 'unknown',
            source: event && event.filename ? String(event.filename) : '',
            line: event && event.lineno ? event.lineno : 0,
          })
        }
        window.addEventListener('error', onError)
        return () => window.removeEventListener('error', onError)
      }, [sessionId])

      useEffect(() => {
        let alive = true
        const recent = loadRecent(sessionId)
        if (recent === null) {
          setRestoring(false)
          return () => {
            alive = false
          }
        }
        setRestoring(true)
        apiGet('/file', { sessionId, path: recent })
          .then((payload) => {
            if (!alive) return
            setFile({ path: payload.path, version: payload.version, score: payload.score })
            setRestoring(false)
            logEvent('panel.restore', { path: payload.path })
          })
          .catch(() => {
            saveRecent(sessionId, null)
            if (alive) setRestoring(false)
          })
        return () => {
          alive = false
        }
      }, [sessionId])

      if (restoring) {
        return h(
          'div',
          {
            className: 'ma-root ma-center',
            style: { background: theme.bg, color: theme.muted, fontSize: 11 },
          },
          t('gate.loading'),
        )
      }
      if (file === null) {
        return h(
          'div',
          { className: 'ma-root', style: { background: theme.bg } },
          h(FileGate, {
            sessionId,
            t,
            onOpen: (opened) => {
              saveRecent(sessionId, opened.path)
              setFile(opened)
            },
          }),
        )
      }
      return h(Editor, {
        key: file.path,
        file,
        sessionId,
        t,
        onClose: () => {
          saveRecent(sessionId, null)
          setFile(null)
        },
      })
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(
          () => ctx.locale.register(NS, DICTS),
          'musicai: locale',
        )
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              title: () => t('title'),
              guide: [
                {
                  id: 'musicai',
                  order: 14,
                  title: () => t('guide.title'),
                  description: () => t('guide.description'),
                },
              ],
            }),
          'musicai: tab',
        )
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.right.pane.tab',
                  key: TAB_ID,
                  inject: () => ({ t }),
                },
                MusicPanel,
              ),
            ),
          'musicai: pane',
        )
      },
    }
  },
})

