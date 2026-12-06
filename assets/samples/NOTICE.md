# 采样来源与许可（NOTICE）

本目录 `assets/samples/` 是 dsh-musicai 插件自带的真实乐器采样库。
所有文件都由 [`tools/fetch-samples.mjs`](../../tools/fetch-samples.mjs) 生成，可以重复执行来重建。

采样按 `<instrument>/<MIDI 号>.<ext>` 命名，实际选了哪些音见 `manifest.json`。

---

## 钢琴 piano

- 来源：**用户本地提供的 `钢琴88键独立音频文件.zip`**（内含 `钢琴88键独立音频文件/tone (1).wav` … `tone (88).wav`，
  按 A0(21) → C8(108) 半音递增；44.1 kHz / 立体声 / 16-bit）。版权与许可由该文件的提供者负责。
- 本仓库只做了格式转换，未做音高/音色处理：
  - 混为单声道、降采样到 22050 Hz、16-bit PCM；
  - 截断到最多 1.8 秒，末尾加 60 ms 淡出（避免截断爆音）；
  - 每 3 个半音取 1 个，共 30 个：MIDI 21, 24, …, 108。
- 说明：该录音保留了钢琴本身的调音特征，最高一个八度（约 MIDI 99 以上）比十二平均律偏高，
  C8 约 +50 音分（自然伸张调音）；中音区与 A4=440 一致（误差 < 10 音分）。

## 其他乐器

以下采样下载自 GitHub 仓库 **[nbrosowsky/tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments)**
（`master` 分支，`samples/<instrument>/<Note>.mp3`），**mp3 原样保存，未转码**。

该仓库 README 的采样说明原文：

> ## About the samples
>
> These instrument samples come from a variety of public domain sources (see the sample-source-info.txt for more information)
>
> All the samples have been edited for consistency: trimming silence, on/off ramp, volume-matching, normalizing, noise removal, and some pitch-correction where necessary.

该仓库 README 的许可声明原文：

> ## LICENSE
>
> Code: MIT License (see LICENSE.md)
>
> Samples: [CC-by 3.0](https://creativecommons.org/licenses/by/3.0/)

### 各乐器的上游来源

来自该仓库 `sample-source-info.txt`：

| 本仓库乐器 | 上游来源 | 说明 |
| --- | --- | --- |
| organ（风琴） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| violin（弦乐） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| flute（长笛） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| trumpet（铜管） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| xylophone（钟琴） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| harp（拨奏） | VSO2 — Versilian Studios VSCO Community | <http://vis.versilstudios.net/vsco-community.html> |
| guitar-acoustic（吉他） | Iowa — University of Iowa Musical Instrument Samples | <http://theremin.music.uiowa.edu/> |
| bass-electric（贝斯） | Karoryfer Samples | <https://www.karoryfer.com/karoryfer-samples> |

上游项目页面：<https://freesound.org>、<https://www.karoryfer.com/karoryfer-samples>、
<http://vis.versilstudios.net/vsco-community.html>、<http://theremin.music.uiowa.edu/>。

### 采样许可

- 上述 **tonejs-instruments 采样以 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 提供**，
  使用时须保留署名（本文件即署名说明）。
- 上游各来源（Versilian VSCO Community、University of Iowa、Karoryfer）另有各自的许可条款，
  如需再分发采样，请一并遵守对应上游的许可。
- tonejs-instruments 的**代码**为 MIT License（与本目录的音频文件无关）。
