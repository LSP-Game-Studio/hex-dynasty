# tools/assets：生成的素材

用本机的 ComfyUI 出素材。**游戏没有这些素材也照常跑**（卡面只写字、地面用画布现画、声音全部现合成）；有了就用上。

> **声音没有人听过。** 挑的依据全是读数；图是逐张看过挑的。每一条挑了谁、为什么写在各目录的 `meta.json` 里。

不带任何个人路径：ComfyUI 的地址走环境变量 `COMFYUI_URL`（缺省 `http://127.0.0.1:8188`），输出经它的 HTTP 接口取回来，不需要知道它装在哪。
找不到浏览器时（量声音要用无头 Chrome）设 `CHROME_PATH`。

| | |
|---|---|
| `comfy.mjs` | ComfyUI 的驱动：提交工作流图、等结果、下载输出。`textToImage` 用 Qwen Image 2.1（25 步 euler），`textToAudio` 用 Stable Audio 3 Medium（8 步 lcm） |
| `make-images.mjs` | 23 种建筑的卡面和地面贴图：出候选 → 拼总览 → 看过之后 `pick` 入库 |
| `audio-spec.mjs` | 声音的提示词表：每个名字的提示词、时长、种类、试几个种子、入库几个。**改提示词、加声音改这里** |
| `make-audio.mjs` | 出候选 → 在无头 Chrome 里解码量读数 → 自动挑 → 拷进 `assets/audio/`、写清单 |
| `.cache/` | 候选（不入库） |

## 图

```sh
node tools/assets/make-images.mjs gen all            # 每个名字出两个种子（301 起），已有的不重出
node tools/assets/make-images.mjs sheet              # 拼成 .cache/image-candidates/sheet-*.jpg，一眼看完
node tools/assets/make-images.mjs pick farm 301 "一排排麦田、红仓、风车三样都清楚"
```

卡面入库成 256 见方的 PNG（`assets/icons/<建筑>.png`），游戏启动时拼成一张图集交给界面；地面入库成 512 见方的 JPG（`assets/tex/ground.jpg`），场景里压暗压灰之后铺在陆地上。
卡面的提示词是同一个模板换主语（等距的微缩小景、低多边形玩具风、深蓝底、不要字），所以二十三张是一套。

## 声音

```sh
node tools/assets/make-audio.mjs gen all             # 每个名字出几个种子（101 起），已有的不重出
node tools/assets/make-audio.mjs pick all            # 量、挑、入库、重写 manifest.json 和 meta.json
node tools/assets/make-audio.mjs all horn,bolt       # 两步一起，只做这几个
node apps/web/qa/samples.mjs                         # 开着声音跑一小段，看游戏读进来几条、放过几次
```

名字就是游戏里那一下的名字（`packages/game/src/audio.ts`）：`assets/audio/manifest.json` 里有这一条就放它，没有就现合成。
游戏读进来之后自己跳过开头空着的那一截、把峰值拉到差不多一样响；环境声做成首尾接得上的循环。

怎么挑（听不到，就看这些）：

| 种类 | 挑什么 |
|---|---|
| `hit`（落子、出手、砸中） | 起音最快的：从出声到峰值的毫秒数最小，尾巴不拖 |
| `soft`（号角、齐射、收钱） | 有内容（均方根不低于 −40 dB）、不削波、前面不空着 |
| `bed`（环境声） | 最平稳的：包络起伏超过六成的不要 |

## 没有做的

本机的 ComfyUI 里有出 3D 模型的节点，这一版没有用。建筑要按帝国换材料、按等级垫台基、按神格阶加金饰和光环，兵要按帝国换打扮、按词条换兵器，
代码现搭的形状直接就能做到；换成生成的模型，还缺一条把模型导进引擎、再按这些维度改形和染色的路。

战前连锁那一串往上走的音没有生成：音高要准（五声音阶一拍升一个音），现合成最稳。
