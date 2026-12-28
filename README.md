# <img src="icon.svg" width="46" alt=""> 头像工坊 · Avatar Studio

在 **DeepSeek Harness** 里，给自己、主 AI 和子智能体换上会动的头像。等回复时拍拍 AI 的头，或者把自己的头像拖过去跟它击个掌。

[安装](#安装) · [个人分支改动](#本分支新增) · [全局与显示选项](#全局工作区与显示选项) · [存储与迁移](#存储与迁移) · [开发与测试](#开发与测试) · [中文指南](docs/guide.zh.md) · [English](docs/guide.md) · [更新记录](CHANGELOG.md)

![四个助手并行整理新闻的演示。科技组已完成，纸飞机正飞向主 AI，另外三组还在工作。](docs/media/handoff.webp)

几个助手同时干活时，不用挨个点进对话。看输入框上方的**协作栏**就知道谁还在忙、谁在等你确认。上图中，科技组先交了稿，绿勾亮起，纸飞机飞回主 AI。

> **版本线说明**：本仓库是社区项目 [BlackRasion/dsh-chat-avatars](https://github.com/BlackRasion/dsh-chat-avatars) `0.3.0`（commit `6d76fef`，MIT）的个人补丁分支，当前版本 **`0.3.0-beta.1`**，表示「基于原版 0.3.0 的 beta 补丁」，不占用上游后续的 `0.4.x` 等版本号。上游 GitHub 地址安装到的是原版 `0.3.0`，不包含这里的改动。包名仍是 `dsh-chat-avatars`，因此不能和原版同时安装。
>
> **同步上游**：本分支把全部改动收敛为 `6d76fef` 之上的**一条补丁提交**。上游发布新版后，运行 `git fetch upstream --tags`，把这条补丁提交 rebase 到新的上游基线并解决冲突，再把 `package.json` 与锁文件的版本更新为 `<上游版本>-beta.0`（或你选择的本地后缀），重新 `npm run build` 并测试。这样后续上游更新时不会与 `0.4.x` 这类已用过的版本号撞车，也便于按上游变化重新移植补丁。

## 本分支新增

- **DSH 官方 Config 作为唯一设置源**：全局默认 + 工作区覆盖，按字段继承，显式 `false` 也能覆盖全局的 `true`；每个作用域有独立的 revision 与一步撤销。保存走 `configEditor.edit`，所有字段均为 `volatile`，改设置无需重启插件。
- **头像图片托管**：图片实体保存在 `$DSH_HOME/avatar-studio/assets/`（默认 `~/.dsh/avatar-studio/assets/`），按内容哈希命名、先写临时文件再原子改名；Config 只存 `assets/user/<hash>.webp` 这类相对路径与裁剪参数，不存 base64 / Blob。
- **从旧版浏览器存储迁移**：首次读取时只读旧 IndexedDB `avatar-studio-v1`，把头像上传到托管目录、把配置写入官方 Config；旧数据库保留，迁移前记录备份到 `$DSH_HOME/avatar-studio/backups/`。
- **设置页作用域**：顶部下拉框可选「全局」或具体工作区，三个页签都跟随该作用域；选中具体工作区时，底部状态文字旁出现「恢复默认」，可清空该工作区的全部覆盖并重新继承全局。
- **五项显示选项**：粘性跟随头像（用户消息用行内原生 `position: sticky`；带可见过程分组、可见尾部面板或跨多行的 AI 回复用所属 exchange segment 的 rail 内原生 `position: sticky`）、操作栏与消息对齐、两侧对称留白、思考中的占位头像、过程分组头像。全部使用与其他偏好一致的复选框，支持全局默认与工作区覆盖，可任意组合、保存后免刷新生效。
- **更完整的输入与安全**：上传/取图校验真实图片类型与大小，拒绝路径穿越和符号链接逃逸；未引用文件会清理，同时保护历史、撤销快照与正在上传的资产；可选的外部绝对路径引用只读取 Config 中明确记录的文件。

## 安装

支持 DeepSeek Harness **桌面端（Desktop）和网页版（Web）**，要求 DSH `>=0.3.0-rc.2`（本分支在 `0.3.0-rc.3` 上验证）。

### 从本仓库本地安装（推荐）

已安装旧版时先卸载（两者包名相同）：

```powershell
dsh plugin --profile web remove dsh-chat-avatars
dsh plugin --profile web add "link:C:\path\to\dsh-chat-avatars"
```

也可以在 DSH 的 **插件 → 添加插件** 里粘贴本仓库文件夹的完整路径。仓库已提交构建好的 `dist/client.js`，安装时不需要执行 `npm ci` 或构建脚本；如果你修改了 `src/`，请先运行 `npm run build`。

推送到个人 fork 后，也可以直接在 **插件 → 添加插件** 粘贴 `https://github.com/Drelf2018/dsh-chat-avatars` 在线安装本分支。

启用「头像工坊」后，回到对话，**点击标题栏里的主 AI 头像**；也可以从 **设置 → 头像工坊** 进入。如果替换插件后页面仍是旧界面，刷新一次页面（或在插件管理里重新启用一次）。

> 通过 `link:` 安装时，插件的 `index.js` 与 `dist/client.js` 直接读取本目录。修改代码并 `npm run build` 后，客户端会经 HMR 重新加载；改动宿主侧代码时请在插件管理里重新启用一次，或重启 DSH。

### 安装原版

原版地址仍是 https://github.com/BlackRasion/dsh-chat-avatars ，在 **插件 → 添加插件** 粘贴后安装即可；它不包含本分支的官方 Config、作用域和显示效果。

## 第一次打开，试试击掌

1. 在 **个人头像** 里选「我」，拖进一张照片、动图或视频。滚轮缩放，拖动调整位置。视频可以截取最长 15 秒，静音循环播放。
2. 点一下 **试试击掌**，说不定这回是猫爪碰上了熊掌。满意了再点 **保存**，当前作用域（全局或该工作区）的对话都会用上这套头像。
3. 回到聊天，把你的头像拖向同一轮回复里的主 AI，看到亮圈就松手。想试试「贴贴」或「合拍」，右键点头像就能打开动作菜单。

## 一次给整支队伍换头像

在 **团队套装** 里选一套喜欢的风格。新加入的助手会自动分到头像，单独指定过的头像会保留。默认套装叫「蓝色大肥鱼」，主 AI 会在海边跳舞。

<details>
<summary>看看五套头像和协作预览</summary>

![团队套装页，可选林间来客、海上天文台、电波小队、花园野餐和蓝色大肥鱼，下方是模拟分工。](docs/media/team.webp)

</details>

## 全局、工作区与显示选项

设置页顶部的下拉框可以选择 **全局** 或某个具体工作区：

- 从 DSH 官方 **设置 → 头像工坊** 打开时默认选中「全局」；在对话里点击头像打开的快捷编辑默认选中当前会话所属工作区，仍可用下拉框切换。
- **全局** 是所有工作区的默认值，编辑 `global.*`。
- 选择具体工作区后，头像、团队、外观、互动与显示效果都按该工作区编辑；保存时只把与该工作区生效值不同的字段写成覆盖，没改的字段继续跟随全局。全局之后的变化会自动传到没有覆盖的工作区。
- 每个可覆盖字段在存储上区分「未设置（继承）/ 显式开启 / 显式关闭」；工作区的 `false` 不会被当作继承。
- 选中具体工作区时，**底部状态文字旁**有「恢复默认」：点击后草稿回到全局当前值，保存即清空该工作区的全部覆盖（包括头像、历史、团队设置等）；保存前仍可通过「撤销」回到上一步。

### 显示选项（设置 → 头像工坊 → 互动体验）

五个显示选项都在「互动体验」的右侧设置列里，与自带选项使用同样的 `.option` 复选框（与「在输入框上方显示协作栏」相同），并在同一分组内直接并列：

- **粘性跟随头像**、**过程分组头像**：在 **头像互动** 分组末尾，与头像互动、点击方式、自动交接动画同组。
- **思考中的占位头像**：在 **工作状态** 分组末尾，与工作状态、协作栏选项同组。
- **操作栏与消息对齐**、**两侧对称留白**：在 **消息显示** 分组，标题与右上角总开关沿用其他卡片的样式；总开关打开时同时勾选两项，关闭时同时取消，任一项单独勾选时总开关显示为开，也仍可只勾选其中一项。

过程分组提示（例如「已完成分析」「已读取文件」「执行了命令」，DSH 的 `[data-chat-group-key]` 容器）也复用这两个现有选项：两侧对称留白为它补齐左右缩进，操作栏与消息对齐让它的左缘跟 AI 正文对齐，不另加开关。

过程分组也参与头像 rail 的范围计算：如果一轮以可见的「已完成分析」分组开头，rail 的顶部从该分组开始，头像从它旁边出现并跟随贴顶；即使这轮只有一条可见正文行，只要有可见过程分组或可见 `turn-tail` 也会使用 rail；分组折叠且没有可见尾部时，单行正文恢复行内 sticky。

| 选项 | 配置键 | 默认 | 勾选后的效果 |
| --- | --- | --- | --- |
| 粘性跟随头像 | `layout.stickyAvatar` | 关 | 长回复滚动时，头像先随首行移动。首行滚出后吸附在对话顶部，直到消息末尾滚出后随最后一行离开 |
| 操作栏与消息对齐 | `layout.alignActionBar` | 关 | AI 回复下方的操作栏跟正文左缘对齐；用户操作栏原本就与气泡右缘对齐，保持不动 |
| 两侧对称留白 | `layout.symmetricGutter` | 关 | 头像占去一侧多少宽度，另一侧也留出同样距离，消息列保持原中心线；AI 操作栏所在的 `turn-tail` 同级 `flowItem` 也会获得同样的右侧留白 |
| 思考中的占位头像 | `layout.workingAvatar` | **开** | 开启头像占位后，当主 AI 尚未给出回复时，临时显示其头像；取消勾选后不再挂载这个 `.av-working` 按钮，也不响应互动 |
| 过程分组头像 | `layout.processAvatar` | **开** | 当主 AI 这一轮只有可见工作步骤、没有正文回复时，在第一个可见过程分组旁显示头像；关闭后这类回合不显示头像 |

实现要点：

- **粘性头像**只有一种滚动机制：浏览器原生 `position: sticky`，不复制或包裹宿主节点：
  - **用户消息**：头像按钮作为该行第一个在流子元素，用负的浮动外边距放回预留槽位，再直接 `position: sticky; inset-block-start: 8px`。贴顶与顶走全部由浏览器原生排版与合成层完成，**没有任何关键帧动画或逐帧脚本**。普通状态下按钮仍是绝对定位，DOM 顺序调整不改变行高与正文位置。
  - **单行 AI 回复且没有可见过程分组或 `turn-tail`**：按钮留在该行内，同样用行内原生 `position: sticky` 贴顶。
  - **带可见过程分组、可见 `turn-tail` 或跨多行的 AI 回复**：头像按钮移入所属 exchange segment 的 `.av-rail`。rail 位于追加到 DSH 已经相对定位的 `.column[data-chat-flow]` 里的绝对定位 `.av-rails` 层中，`top` / `height` 取该 segment 所有可见 `assistant` / `continuation` 行、可见 `[data-chat-group-key]` 过程分组与可见 `turn-tail` 的并集（包含间距）；按钮在 rail 内使用原生 `position: sticky; top: 8px`，由浏览器限制在该 segment 范围、由末行顶走。**滚动期间没有关键帧动画、没有逐帧脚本，也不依赖 `scrollHeight`**；JS 只在布局变化时更新 rail 几何。关闭该选项时按钮移回行内、rail 全部移除；rail 只承载我们自己的头像按钮，不改动宿主行结构。同一 DSH 回合内插入用户 / steering 消息会切分 exchange segment，每段各自拥有头像与 rail。
- **操作栏对齐**不改变按钮顺序、间距或原生高度；`turn-tail` 行的左侧由本选项控制，右侧由「两侧对称留白」控制，两个选项互不依赖。
- **思考中占位头像**对应的就是用户消息下方那个 `button.av-face[data-who=assistant]`（包在 `.av-working` 中）。关闭只影响这个等待占位，不影响回复后的正常头像和标题栏工作状态。
- **过程分组头像**：当一轮存在可见 `[data-chat-group-key]` 分组、但没有可见的 `assistant` / `continuation` 回复行，且没有正在显示的 `.av-working` 占位时，由 `layout.js` 创建主 AI 头像并挂到第一个可见分组的开头。开启粘性时它同样进入所属 exchange segment 的 rail；关闭粘性时留在分组内并以普通绝对定位显示；关闭该选项或分组折叠时移除。正文回复出现后由 `rows.js` 的正常行头像接管。
- **中途引导消息（steering）**：同一 DSH 回合内如果插入新的用户消息，头像绑定与 rail 范围按用户消息切分为独立的 exchange segment；用户消息之后的回答会有自己的头像，上一段头像在该用户消息前结束，不会跨越用户消息继续贴顶。
- **回复尾部区域**：本轮可见的 `turn-tail`（操作栏、用量、已编辑文件等面板）会并入所属 exchange segment 的 rail 范围，头像会继续贴着这些区域滚动，不会在正文结束后提前离开。
- 前三项排版选项默认关闭，思考中的占位头像与过程分组头像默认开启。所有选项都支持全局默认与工作区覆盖，可任意组合；取消勾选后移除对应根属性、样式、内联变量、监听与观察器，无残留。

## 存储与迁移

- **配置**：保存在 DSH 官方插件 Config（profile 的 `cordis.patch.yml` 中 `dsh-chat-avatars` 行），由宿主 `index.js` 导出 `Config`（所有字段 `.volatile()`），所有修改通过 `configEditor.edit` 串行校验并落盘。插件代码不会直接读取或重写 profile 文件。
- **图片**：托管目录默认 `$DSH_HOME/avatar-studio/assets/<kind>/<sha256>.<ext>`，支持 WebP / PNG / GIF / JPEG；单文件上限 20 MB。路径由内容哈希命名，先写临时文件再原子改名；保存后清理不再被当前配置、历史、收藏、撤销快照或仍在途的上传引用的文件。
- **同源与权限校验**：取图与写配置路由仅允许同源 owner 访问，校验 `Host`、`Origin` 与 `Sec-Fetch-Site`；`/avatar-studio/asset/<path>` 只接受托管目录内白名单形状的图片路径，拒绝 `..`、绝对路径、符号链接和伪造类型。
- **外部引用（高级）**：Config 中的头像项可写 `externalPath` 指向本机绝对路径（例如 `C:\Users\you\face.webp`）；宿主只读取 Config 中明确列出的外部文件，文件移动或缺失时编辑器会提示图片缺失。默认上传始终复制到托管目录，不依赖原文件。
- **从 0.3.x 迁移**：首次读取时客户端只读旧 IndexedDB `avatar-studio-v1`，上传其中的 Blob 并写入官方 Config。迁移以出现最多的旧记录为 `global` 模板，与之不同的工作区保存差异覆盖；`migration.legacyImported` 标记完成，旧库不删除也不再作为数据源。原始记录备份在 `$DSH_HOME/avatar-studio/backups/legacy-indexeddb-*.json`。
- **旧工作区的自定义覆盖**：如果某个工作区在旧版里曾经保存过自己的默认头像（例如新建工作区后旧插件写入的默认套装），迁移会把它当成工作区覆盖保留，这时它不会跟随全局。在设置页选中该工作区，点底部的「恢复默认」再「保存」，即可清空覆盖并继承全局。

### 导出与备份

在 **个人头像 → 头像库** 里点 **导出配置**，会从 Config 与托管目录生成 `.avatar` 文件（当前预览、团队套装、外观、互动偏好、显示选项、收藏和历史；图片字节内嵌其中，不写入 Config）。换机器、重装或迁移前建议先导出。导入时先预览，点「保存」后才把图片写入托管目录并更新配置；成员覆盖只匹配已知的完整身份。

## 常见问题

**只想换头像，怎么关掉声音和互动？**

打开 **互动体验**，分别关掉「互动音效」和「头像互动」。协作栏可以单独关闭。默认拍拍头有声音，助手自动交接时静音。想隐藏 AI 思考时用户消息下方的临时头像，关掉「互动体验 → 工作状态 → 思考中的占位头像」。

**换电脑或换客户端，怎么带走我的头像？**

配置保存在 DSH 官方插件 Config，图片在 `$DSH_HOME/avatar-studio/`，跟着同一个 `DSH_HOME` 走；换浏览器、清站点数据或换端口不会再丢。桌面端和网页版不会自动跨机器同步，请用「导出配置 / 导入配置」迁移 `.avatar` 文件。

**我的照片会发给 AI 吗？**

不会。头像工坊在本地处理图片和视频，取图由本机宿主路由提供；拍拍头、击掌、粘性头像都不会发送消息或调用模型。导出的备份没有加密，可能含裁剪框外的原图；勾选导出成员时还会包含会话编号，请勿公开分享。

**设置页里保存后要重启吗？**

不需要。配置字段全是 `volatile`，保存后当前页面会立即刷新头像、布局与显示选项；切换工作区、刷新页面或重启 DSH 后仍是保存的值。

## 开发与测试

要求 Node.js 24（或本机 DSH 支持的版本）与 npm。仓库已提交 `dist/client.js`，修改 `src/`、`shared/` 或 CSS 后运行构建并一起提交：

```sh
npm ci
npm run check          # npm run build + npm test
```

- **单元测试** `tests/*.test.mjs`：配置模型（全局/覆盖/撤销/迁移）、宿主 HTTP 路由与 `Config`/资产安全/清理、粘性公式与对称规则、原有互动与媒体逻辑。
- **离线浏览器检查**：`scripts/editor.mjs`、`scripts/scopes.mjs` 等直接打开 `dist/avatar-studio.html`，验证编辑器、作用域、恢复默认与五个显示选项；没有宿主时使用 IndexedDB 仅作离线预览存储。
- **隔离真实 DSH**：`npm run smoke` 在临时 `DSH_HOME` 中启动真实 DSH Web 与模拟模型，验证安装、聊天、头像互动、设置保存与迁移。脚本按上游的 Linux 环境编写（依赖 PATH 中的 `dsh`、Playwright Chromium 与 POSIX shell；Windows 上需相应适配），另有 `npm run verify:team`、`npm run verify:package` 与 `npm run bench`；详见 [开发与测试](docs/development.md)。
- **结构**：宿主 [index.js](index.js) 负责 `Config`、`configEditor` 与 HTTP 路由；[shared/model.js](shared/model.js) 是纯配置/覆盖/迁移模型；[lib/assets.js](lib/assets.js) 管理托管文件；[src/store.js](src/store.js) 是浏览器数据适配（离线预览由 [src/local.js](src/local.js) 回退）；[src/layout.js](src/layout.js) 负责测量与显示效果；[src/rows.js](src/rows.js)、[src/editor.js](src/editor.js) 分别负责行绑定与设置页。产品约束见 [docs/product.md](docs/product.md)。

构建脚本只生成客户端与离线预览页 `dist/avatar-studio.html`、 `dist/live.html`；`dist/client.js` 与源码必须同步提交。收尾时删除临时截图与测试配置，不要对 `dist/` 整目录执行清理。

## 版本与许可

版本记录见 [CHANGELOG.md](CHANGELOG.md)。当前版本 `0.3.0-beta.1` 是原版 `0.3.0` 的个人 beta 补丁；上游发布新版本时，以新的上游版本为基线 rebase 补丁提交并更新预发布后缀。本仓库保留上游 MIT 许可与版权声明（见 [LICENSE](LICENSE)）；「蓝色大肥鱼」等社区创作素材不在代码 MIT 许可范围内。上游项目：[BlackRasion/dsh-chat-avatars](https://github.com/BlackRasion/dsh-chat-avatars)。

---

**[在 B 站观看《一拍即合》](https://www.bilibili.com/video/BV1S8UxztE4x/)** · 头像工坊宣传片 · 1 分 44 秒

[![点击前往 B 站观看《一拍即合》](docs/media/cover.webp)](https://www.bilibili.com/video/BV1S8UxztE4x/)
