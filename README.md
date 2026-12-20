# 落音 Luoyin

一款原创的触屏节奏游戏，为 iPad 横屏设计，装到主屏幕后可以离线玩。

屏幕上出现带序号的目标圈，一个光球飞向它；球和圈重合的瞬间按下。音符有三种：点按、长按、滑动。歌曲由你自己提供，谱面由工具根据音频自动生成，分简单、适中、困难三档。

## 在 iPad 上使用

1. 用 Safari 打开发布地址，点"分享" → "添加到主屏幕"。以后都从主屏幕图标进入（主屏幕 App 和 Safari 的存储是分开的，歌曲要在主屏幕 App 里导入）。
2. 把 `.luoyin` 歌曲包传到 iPad 的"文件"里，在游戏首页点"导入歌曲包"选中它。
3. 第一次玩之前到"设置"里做一次"声音偏移"校准。外放和蓝牙耳机各校准一次，切换输出设备时在设置里切换"输出方式"。
4. 如果某首歌整体偏早或偏晚，在歌曲详情页调"本曲偏移"。

游戏本身不联网收发任何数据。歌曲、成绩、设置都只存在设备本地。

## 制作歌曲包

需要 Python 3、`ffmpeg`，以及 `numpy`、`scipy`、`soundfile`、`librosa`。

```bash
python -m chartgen 歌曲.mp3 --title "歌名" --artist "作者" --out 歌曲.luoyin
```

加上 `--debug-dir 目录` 会另外输出节拍报告和带提示音的试听文件，用来检查谱面是否卡在拍子上。同一首歌、同一个种子生成的歌曲包逐字节相同。

歌曲包里的音频是无损 WAV，所以文件比较大（每分钟约 10 MB）。请只使用你有权使用的音乐，歌曲和歌曲包不要提交到本仓库。

## 目录

| 路径 | 内容 |
|---|---|
| `app/` | 可直接部署的静态站点，没有构建步骤，零依赖 |
| `app/js/core/` | 谱面校验、判定、计分、歌曲包解析（纯逻辑） |
| `app/js/game/` | 音频时钟、触摸输入、画面、对局流程、校准 |
| `app/js/ui/`、`app/js/store/` | 界面、本地存储、设置 |
| `chartgen/` | 谱面生成工具 |
| `tests/` | 测试 |
| `docs/SPEC.md` | 完整规格说明 |

## 测试

```bash
node --test tests/core/*.test.mjs tests/game/*.test.mjs tests/ui/*.test.mjs
python -m unittest discover -s chartgen/tests -t .
```

## 发布新版本

`app/sw.js` 采用缓存优先策略。每次发布前必须同时修改 `app/sw.js` 里的 `VERSION` 和 `app/js/version.js` 里的 `APP_VERSION`，否则已安装的设备不会更新。
